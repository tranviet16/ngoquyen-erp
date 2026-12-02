/**
 * Dữ liệu dựng sẵn cho test tích hợp "Nhập hóa đơn từ PDF" (số liệu tổng hợp, không phải hóa đơn thật).
 * Gọi sau `truncateAll()`. ACL thật: chỉ phiên đăng nhập là giả lập (`mockSession`).
 */
import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { draftFromExtraction } from "@/lib/du-an/dt-hd-tt/invoice-pdf/draft-from-extraction";
import type { InvoiceExtraction } from "@/lib/du-an/dt-hd-tt/invoice-pdf/extraction-schema";
import type { CommitPayload } from "@/lib/du-an/dt-hd-tt/invoice-pdf/commit-payload-schema";
import { extraction } from "@/lib/du-an/dt-hd-tt/invoice-pdf/__tests__/invoice-fixture";
import { mockSession } from "./session-mock";

export { extraction };

export const ADMIN = "hp-admin";
export const READER = "hp-reader"; // đọc P1
export const CREATOR = "hp-creator"; // thêm dòng P1
export const EDITOR = "hp-editor"; // sửa P1 và P2
export const OUTSIDER = "hp-outsider"; // chỉ đọc P2

export interface World {
  p1: number;
  p2: number;
  /** NCC có MST trùng MST trên hóa đơn mẫu (0100000001). */
  s1: number;
  /** NCC chưa có MST. */
  s2: number;
  /** NCC có MST khác. */
  s3: number;
}

export const as = (id: string) => mockSession({ id, role: id === ADMIN ? "admin" : "viewer" });

export async function seedWorld(): Promise<World> {
  for (const [id, role] of [[ADMIN, "admin"], [READER, "viewer"], [CREATOR, "viewer"], [EDITOR, "viewer"], [OUTSIDER, "viewer"]]) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@test.local`, role } });
  }
  const p1 = await prisma.project.create({ data: { code: "HP-1", name: "CT 1", status: "active" } });
  const p2 = await prisma.project.create({ data: { code: "HP-2", name: "CT 2", status: "active" } });
  for (const p of [p1, p2]) {
    await prisma.projectCategory.create({ data: { projectId: p.id, code: "HM1-VL", name: "Vật liệu" } });
  }
  const grants: [string, number, string][] = [[READER, p1.id, "read"], [CREATOR, p1.id, "create"], [EDITOR, p1.id, "edit"], [EDITOR, p2.id, "edit"], [OUTSIDER, p2.id, "read"]];
  for (const userId of [READER, CREATOR, EDITOR, OUTSIDER]) await prisma.modulePermission.create({ data: { userId, moduleKey: "du-an", level: "edit" } });
  for (const [userId, projectId, level] of grants) await prisma.projectPermission.create({ data: { userId, projectId, level } });
  const s1 = await prisma.supplier.create({ data: { name: "NCC Một", taxCode: "0100000001" } });
  const s2 = await prisma.supplier.create({ data: { name: "NCC Hai" } });
  const s3 = await prisma.supplier.create({ data: { name: "NCC Ba", taxCode: "0300000003" } });
  return { p1: p1.id, p2: p2.id, s1: s1.id, s2: s2.id, s3: s3.id };
}

/** Dòng PDF đã đọc xong (bỏ qua bước tải lên / AI). */
export async function seedExtractedPdf(projectId: number, ext: InvoiceExtraction = extraction()): Promise<number> {
  const row = await prisma.projectInvoicePdf.create({
    data: {
      projectId, uploaderId: ADMIN, filename: "hoa-don.pdf", storedPath: `invoice-pdfs/${projectId}/${randomUUID()}-hoa-don.pdf`,
      sizeBytes: 100, fileSha256: createHash("sha256").update(randomUUID()).digest("hex"), status: "extracted",
      extractAttempts: 1, extractedAt: new Date(), extraction: ext as unknown as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
  return row.id;
}

/** Payload "Ghi vào sổ" như người duyệt gửi khi không sửa gì (đã gõ lại tổng, đã tick, xác nhận lần ghi đầu). */
export function payloadFor(ext: InvoiceExtraction, over: Partial<CommitPayload> & { supplierId: number }): CommitPayload {
  const { draft } = draftFromExtraction(ext);
  return {
    confirmedKind: "goc", draft, retypedGrandTotal: draft.grandTotal, reviewedConfirmed: true, attachTaxCode: false,
    acks: ["K19:first-book-line"], ...over,
  };
}

export const auditCount = (tableName?: string) => prisma.auditLog.count({ where: tableName ? { tableName } : {} });
