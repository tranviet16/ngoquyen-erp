/**
 * Chủ xác nhận thẻ của một tệp đã có đề xuất. Không có "xác nhận nhanh": mỗi tệp một lần, mỗi câu hỏi được trả
 * lời trên thẻ (kể cả "Không có trong danh sách" = null). Server kiểm lại mọi id với ERP rồi định tuyến:
 *
 *   - hóa đơn → `handOffInvoice` (sang luồng duyệt PR #46, cần dự án và PDF);
 *   - loại có bước đọc chi tiết (phase 5–7) → lưu `confirmed`, xếp việc đọc chi tiết;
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
import { DOC_TYPES, type DocType } from "./inbox-types";
import type { Proposal } from "./proposal-resolve";

const CONFIRMABLE = DOC_TYPES.filter((t) => t !== "unreadable") as [Exclude<DocType, "unreadable">, ...Exclude<DocType, "unreadable">[]];

export const COUNTERPARTY_ROLES = ["supplier", "contractor", "owner", "none"] as const;

export const confirmPayloadSchema = z.object({
  docType: z.enum(CONFIRMABLE),
  projectId: z.number().int().positive().nullable(),
  /** Vai trò đối tác do chủ chọn (mặc định theo AI, sửa được). */
  counterpartyRole: z.enum(COUNTERPARTY_ROLES),
  /** NCC (vai trò supplier) hoặc đội (contractor); null = không có trong danh sách / không áp dụng. */
  counterpartyId: z.number().int().positive().nullable(),
}).strict();
export type ConfirmPayload = z.infer<typeof confirmPayloadSchema>;

export type ConfirmOutcome =
  | { kind: "invoice"; invoicePdfId: number; projectId: number; queued: boolean; message: string | null }
  | { kind: "detail_read" }
  | { kind: "summary_only" };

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
  const item = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, proposal: true, handoff: true } });
  if (!item || item.status !== "proposed" || item.handoff !== null || item.proposal === null) throw new Error(ITEM_GONE);
  const confirmed = await checkedConfirmation(item.proposal as unknown as Proposal, payload);

  if (payload.docType === "invoice") {
    if (payload.projectId === null) throw new Error("Hóa đơn cần chọn dự án");
    const res = await handOffInvoice({ itemId, ownerId, projectId: payload.projectId, confirmed });
    return { kind: "invoice", ...res };
  }
  if (detailReaderFor(payload.docType)) {
    if (payload.projectId === null) throw new Error("Cần chọn dự án trước khi cho AI đọc chi tiết");
    await recordConfirmation(itemId, ownerId, confirmed);
    await queueDetailRead(itemId, ownerId);
    return { kind: "detail_read" };
  }
  await withInboxHandoff({ itemId, ownerId, expect: ["proposed"], kind: "summary_only", confirmed }, async () => ({}));
  return { kind: "summary_only" };
}
