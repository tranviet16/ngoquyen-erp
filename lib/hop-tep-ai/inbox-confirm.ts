/**
 * Chủ xác nhận thẻ của một tệp đã có đề xuất. Không có "xác nhận nhanh": mỗi tệp một lần, mỗi câu hỏi được trả
 * lời trên thẻ (kể cả "Không có trong danh sách" = null). Server kiểm lại mọi id với ERP rồi định tuyến:
 *
 *   - hóa đơn → `handOffInvoice` (sang luồng duyệt PR #46, cần dự án và PDF);
 *   - loại có bước đọc chi tiết → lưu `confirmed`, xếp việc đọc chi tiết. Cần dự án — kể cả báo giá NCC: giá ghi vào
 *     trang Báo giá của NCC, còn số lượng là đơn đặt hàng của công trình, so với thực nhập theo cặp NCC × công trình;
 *     phiếu giao hàng và báo giá cần thêm một NCC trong danh mục;
 *   - loại khác → bàn giao "chỉ tóm tắt" (`summary_only`); "Lưu vào hồ sơ dự án" là bước riêng.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { bypassAudit } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { detailReaderFor, queueDetailRead } from "./detail-read";
import { handOffInvoice } from "./handoff-invoice";
import { HANDOFF_STALE, INBOX_TABLE, ITEM_GONE, withInboxHandoff } from "./handoff-tx";
import { READ_REPLACED, readTokenOf } from "./inbox-store";
import { DOC_TYPES, XLSX_MIME, type DocType } from "./inbox-types";
import type { Proposal } from "./proposal-resolve";
import { EXCEL_DOC_TYPES } from "./excel-proposal";
import { handOffImport } from "./handoff-import";
import { handOffContract, type ContractHandoffResult } from "./handoff-contract";

/** Không có `unreadable` và `bank_ledger`: sổ ngân hàng chỉ mở bảng đối chiếu, không xác nhận thành loại nào. */
type ConfirmableType = Exclude<DocType, "unreadable" | "bank_ledger">;
const CONFIRMABLE = DOC_TYPES.filter((t): t is ConfirmableType => t !== "unreadable" && t !== "bank_ledger") as [ConfirmableType, ...ConfirmableType[]];

export const BANK_LEDGER_NOT_CONFIRMABLE = "Tệp là sổ ngân hàng — bấm «Mở bảng đối chiếu», không xác nhận thành loại khác";

/** Loại ghi vào sổ / bảng giá của một NCC: phải chọn NCC trong danh mục trước khi đọc chi tiết. */
const SUPPLIER_REQUIRED: Partial<Record<DocType, string>> = {
  delivery_slip: "Phiếu giao hàng cần chọn nhà cung cấp trong danh mục",
  price_quote: "Báo giá cần chọn nhà cung cấp trong danh mục",
};

export const COUNTERPARTY_ROLES = ["supplier", "contractor", "owner", "none"] as const;

export const confirmPayloadSchema = z.object({
  docType: z.enum(CONFIRMABLE),
  projectId: z.number().int().positive().nullable(),
  /** Vai trò đối tác do chủ chọn (mặc định theo AI, sửa được). */
  counterpartyRole: z.enum(COUNTERPARTY_ROLES),
  /** NCC (vai trò supplier) hoặc đội (contractor); null = không có trong danh sách / không áp dụng. */
  counterpartyId: z.number().int().positive().nullable(),
  /** Mẫu import chủ chọn (chỉ với `import_excel`, trong các mẫu đã khớp). */
  adapter: z.string().min(1).max(64).nullable().optional(),
  /** Chủ đã xác nhận tệp thuộc đúng công trình cố định của mẫu (bắt buộc với mẫu cố định công trình). */
  fixedProjectConfirmed: z.boolean().optional(),
  /** Bản scan hợp đồng: gắn vào hồ sơ có sẵn, hoặc tạo hồ sơ mới (giá trị tiền không lấy từ AI). */
  contract: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("existing"), contractId: z.number().int().positive() }).strict(),
    z.object({
      mode: z.literal("new"),
      docName: z.string().trim().min(1, "Tên hồ sơ không được để trống").max(200),
      signedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      partyName: z.string().trim().max(200).nullable(),
    }).strict(),
  ]).optional(),
}).strict();
export type ConfirmPayload = z.infer<typeof confirmPayloadSchema>;

export type ConfirmOutcome =
  | { kind: "invoice"; invoicePdfId: number; projectId: number; queued: boolean; message: string | null }
  | { kind: "import"; importRunId: number }
  | ({ kind: "contract" } & ContractHandoffResult)
  | { kind: "detail_read" }
  | { kind: "summary_only" };

/**
 * Lựa chọn cho bảng Excel khớp mẫu: mẫu phải nằm trong các mẫu đã khớp; mẫu cố định công trình thì không chọn được
 * dự án khác; mẫu khác chọn công trình ở màn import (dự án trên thẻ để trống).
 */
async function checkedImportConfirmation(proposal: Proposal, p: ConfirmPayload): Promise<{ adapter: string; confirmed: Prisma.InputJsonObject }> {
  const matches = proposal.excel?.matches ?? [];
  const adapter = p.adapter ?? (matches.length === 1 ? matches[0].adapter : null);
  const match = matches.find((m) => m.adapter === adapter);
  if (!match) throw new Error(matches.length > 1 ? "Chọn đúng mẫu import trong các mẫu đã khớp" : "Tệp này không khớp mẫu import nào");
  if (p.counterpartyId !== null) throw new Error("Bảng Excel theo mẫu import không chọn NCC hay đội trên thẻ");
  let projectId: number | null = null;
  if (match.fixedProjectCode) {
    // Mẫu chỉ nhập cho một công trình: chủ phải xác nhận tệp đúng là của công trình đó (đối chiếu dòng "Công trình:").
    if (p.fixedProjectConfirmed !== true) throw new Error(`Xác nhận tệp này thuộc công trình ${match.fixedProjectCode} trước khi chuyển sang màn import`);
    const fixed = await prisma.project.findFirst({ where: { code: match.fixedProjectCode, deletedAt: null }, select: { id: true } });
    if (p.projectId !== null && p.projectId !== fixed?.id) throw new Error(`Mẫu này chỉ nhập cho một công trình cố định (${match.fixedProjectCode})`);
    projectId = fixed?.id ?? null;
  } else if (p.projectId !== null) {
    throw new Error("Mẫu này chọn công trình ở màn import — để trống dự án trên thẻ");
  }
  return {
    adapter: match.adapter,
    confirmed: { docType: "import_excel", adapter: match.adapter, projectId, entityId: null, counterparty: { role: "none", id: null, aiRole: "none" }, entityWarning: false },
  };
}

/** Lựa chọn đã kiểm, lưu vào `confirmed`. Chủ thể lấy theo dự án (không phải câu hỏi). */
async function checkedConfirmation(proposal: Proposal, p: ConfirmPayload): Promise<Prisma.InputJsonObject> {
  let entityId: number | null = null;
  if (p.projectId !== null) {
    const project = await prisma.project.findFirst({ where: { id: p.projectId, deletedAt: null, status: "active" }, select: { entityId: true } });
    if (!project) throw new Error("Dự án đã chọn không còn hoạt động — chọn lại");
    entityId = project.entityId;
  }
  const role = p.counterpartyRole;
  if (p.counterpartyId !== null) {
    const exists = role === "supplier"
      ? await prisma.supplier.findFirst({ where: { id: p.counterpartyId, deletedAt: null }, select: { id: true } })
      : role === "contractor"
        ? await prisma.contractor.findFirst({ where: { id: p.counterpartyId, deletedAt: null }, select: { id: true } })
        : null;
    if (!exists) throw new Error(role === "supplier" || role === "contractor" ? "Đối tác đã chọn không còn trong danh mục — chọn lại" : "Chủ đầu tư / không có đối tác thì không chọn NCC hay đội");
  }
  return {
    docType: p.docType, projectId: p.projectId, entityId,
    counterparty: { role, id: p.counterpartyId, aiRole: proposal.counterparty.role },
    entityWarning: entityId !== null && proposal.entity.aiId !== null && proposal.entity.aiId !== entityId,
  };
}

/** Lưu lựa chọn (chưa bàn giao) cho loại có bước đọc chi tiết. Compare-and-set: dòng còn `proposed`, chưa bàn giao. */
async function recordConfirmation(itemId: number, ownerId: string, confirmed: Prisma.InputJsonObject): Promise<void> {
  const result = await bypassAudit(() =>
    prisma.aiInboxFile.updateMany({
      where: { id: itemId, status: "proposed", handoff: { equals: Prisma.DbNull }, extraction: { equals: Prisma.DbNull } },
      data: { confirmed, confirmedById: ownerId, confirmedAt: new Date() },
    }),
  );
  if (result.count !== 1) throw new Error(HANDOFF_STALE);
  await writeAuditLog({ tableName: INBOX_TABLE, recordId: String(itemId), action: "confirm", userId: ownerId, after: confirmed });
}

export async function confirmItem(itemId: number, ownerId: string, payload: ConfirmPayload): Promise<ConfirmOutcome> {
  const item = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, proposal: true, handoff: true, mimeType: true } });
  if (!item || item.status !== "proposed" || item.handoff !== null || item.proposal === null) throw new Error(ITEM_GONE);
  const proposal = item.proposal as unknown as Proposal;
  if (proposal.docType === "bank_ledger") throw new Error(BANK_LEDGER_NOT_CONFIRMABLE);
  const isExcel = item.mimeType === XLSX_MIME;
  if (isExcel && !EXCEL_DOC_TYPES.includes(payload.docType)) throw new Error("Tệp Excel chỉ chuyển sang màn import, ghi báo giá NCC hoặc giữ như văn bản khác");
  if (!isExcel && payload.docType === "import_excel") throw new Error("Chỉ bảng Excel khớp mẫu mới chuyển sang màn import");

  if (payload.docType === "import_excel") {
    const { adapter, confirmed } = await checkedImportConfirmation(proposal, payload);
    return { kind: "import", ...(await handOffImport({ itemId, ownerId, adapter, confirmed })) };
  }
  const confirmed = await checkedConfirmation(proposal, payload);

  if (payload.docType === "contract") {
    if (payload.projectId === null) throw new Error("Bản scan hợp đồng cần chọn dự án");
    if (!payload.contract) throw new Error("Chọn hợp đồng có sẵn hoặc tạo hồ sơ mới");
    const res = await handOffContract({
      itemId, ownerId, projectId: payload.projectId, choice: payload.contract, confirmed,
      counterparty: { role: payload.counterpartyRole, id: payload.counterpartyId },
    });
    return { kind: "contract", ...res };
  }
  if (payload.contract) throw new Error("Chỉ bản scan hợp đồng mới gắn vào hồ sơ hợp đồng");
  if (payload.docType === "invoice") {
    if (payload.projectId === null) throw new Error("Hóa đơn cần chọn dự án");
    const res = await handOffInvoice({ itemId, ownerId, projectId: payload.projectId, confirmed });
    return { kind: "invoice", ...res };
  }
  if (detailReaderFor(payload.docType)) {
    if (payload.projectId === null) {
      throw new Error(payload.docType === "price_quote" ? "Báo giá cần chọn công trình đặt hàng (để so với thực nhập)" : "Cần chọn dự án trước khi cho AI đọc chi tiết");
    }
    // Phiếu giao hàng ghi vào sổ phiếu ngày của một NCC, báo giá vào trang Báo giá của một NCC.
    const supplierMissing = SUPPLIER_REQUIRED[payload.docType];
    if (supplierMissing && (payload.counterpartyRole !== "supplier" || payload.counterpartyId === null)) throw new Error(supplierMissing);
    await recordConfirmation(itemId, ownerId, confirmed);
    await queueDetailRead(itemId, ownerId);
    return { kind: "detail_read" };
  }
  await withInboxHandoff({ itemId, ownerId, expect: ["proposed"], kind: "summary_only", confirmed }, async () => ({}));
  return { kind: "summary_only" };
}

/**
 * Tệp đã đọc chi tiết mà chủ không ghi dòng nào (biên bản không có số tiền, AI đọc sai cả tài liệu…): chuyển thành
 * "chỉ tóm tắt" để sau đó bấm "Lưu vào hồ sơ dự án" được. Không ghi dòng nghiệp vụ nào. `readToken` là dấu của lần đọc
 * chủ đang nhìn: trang mở với kết quả cũ không đóng được tệp vừa đọc lại.
 */
export async function keepExtractedAsSummary(itemId: number, ownerId: string, readToken: string): Promise<void> {
  const item = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, handoff: true, confirmed: true, readStartedAt: true } });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  if (item.status !== "extracted" || item.handoff !== null || item.confirmed === null) throw new Error(HANDOFF_STALE);
  if (readTokenOf(item.readStartedAt) !== readToken) throw new Error(READ_REPLACED);
  await withInboxHandoff(
    { itemId, ownerId, expect: ["extracted"], kind: "summary_only", confirmed: item.confirmed as Prisma.InputJsonValue },
    async (_tx, row) => {
      if (readTokenOf(row.readStartedAt) !== readToken) throw new Error(READ_REPLACED);
      return {};
    },
  );
}
