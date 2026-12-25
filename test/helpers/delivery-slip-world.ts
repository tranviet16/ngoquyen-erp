/**
 * Dữ liệu dựng sẵn cho test tích hợp phiếu giao hàng của Hộp tệp AI (số liệu tổng hợp): vật tư, NCC thêm, tệp đã đọc chi
 * tiết xong, và payload ghi. Dùng cùng `hop-tep-ai-world.ts`; máy đọc được giả lập nên truyền thư mục spool của test.
 */
import { expect } from "vitest";
import type { Classification } from "@/lib/hop-tep-ai/classify-schema";
import type { StoredSlip } from "@/lib/hop-tep-ai/extract/delivery-extract-schema";
import { commitDeliverySlip, confirmInboxItem, syncInboxJobs } from "@/lib/hop-tep-ai/inbox-service";
import { prisma } from "@/lib/prisma";
import {
  OK_STDOUT, OWNER, STAFF, as, classification, fileOf, inboxRow, jobOf, makeProposed, pngBytes, readTokenFor, upload, workerPublishes, type InboxWorld,
} from "./hop-tep-ai-world";

export interface Catalog { cement: number; sand: number; brick: number }

export async function seedItems(): Promise<Catalog> {
  const cement = await prisma.item.create({ data: { code: "XM-40", name: "Xi măng PCB40", unit: "tấn", type: "material" } });
  const sand = await prisma.item.create({ data: { code: "CV", name: "Cát vàng", unit: "m3", type: "material" } });
  const brick = await prisma.item.create({ data: { code: "GD", name: "Gạch đặc", unit: "viên", type: "material" } });
  return { cement: cement.id, sand: sand.id, brick: brick.id };
}

/** Hai NCC nữa, để một ảnh có phiếu của nhiều NCC. */
export async function seedMoreSuppliers(): Promise<{ s2: number; s3: number }> {
  const s2 = await prisma.supplier.create({ data: { name: "Bãi cát Sông Lam", taxCode: "0200000002" } });
  const s3 = await prisma.supplier.create({ data: { name: "Gạch Đồng Tâm Việt", taxCode: null } });
  return { s2: s2.id, s3: s3.id };
}

/** Tệp đã qua phân loại, xác nhận phiếu giao hàng (P1, NCC s1) và đọc chi tiết xong với kết quả `result`. */
export async function extractedFile(
  spool: string, w: InboxWorld, result: unknown, { proposal = {}, name = "phieu-giao.png" }: { proposal?: Partial<Classification>; name?: string } = {},
): Promise<number> {
  as(STAFF);
  const { id } = await upload(fileOf(pngBytes(), name, "image/png"));
  await makeProposed(id, w, classification({ docType: "delivery_slip", ...proposal }));
  as(OWNER);
  const res = await confirmInboxItem(id, { docType: "delivery_slip", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 });
  expect(res).toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
  workerPublishes(spool, await jobOf(id), OK_STDOUT(result));
  expect(await syncInboxJobs()).toMatchObject({ ok: true });
  expect(await inboxRow(id)).toMatchObject({ status: "extracted" });
  return id;
}

/** Một phiếu trong kết quả đọc nhiều phiếu. Không in tên NCC: in tên một NCC trong danh mục mà ghi cho NCC khác thì phải xác nhận. */
export const readSlip = (over: Partial<StoredSlip> = {}): StoredSlip => ({
  position: "hàng trên, bên trái", slipNumber: "0071", date: "2026-11-20", supplierName: null, supplierTaxCode: null,
  projectText: "Trường mầm non", receiverName: null,
  lines: [{ name: "Cát vàng", unit: "m3", qty: "4", unitPrice: null, amount: null, note: null, date: null }],
  subtotal: null, vatRate: null, vatAmount: null, totalAmount: null, unsure: [], ...over,
});
export const readResult = (slips: StoredSlip[], over: Record<string, unknown> = {}) => ({ slipsSeen: slips.length, slips, warnings: [], ...over });

export interface PayloadLine { date: string; itemId: number; qty: number; unitPrice: number | null; totalAmount: number | null; note: string | null }
export interface PayloadSlip {
  no: number; supplierId: number; projectId: number; date: string; slipNumber: string | null; receiverName: string | null;
  taxCodeConfirmed: boolean; lines: PayloadLine[]; vat: { amount: number; invoiceNo: string } | null;
}
export const payloadLine = (date: string, itemId: number, qty: number, unitPrice: number | null = null): PayloadLine =>
  ({ date, itemId, qty, unitPrice, totalAmount: null, note: null });
export const payloadSlip = (over: Pick<PayloadSlip, "no" | "supplierId" | "projectId" | "date" | "lines"> & Partial<PayloadSlip>): PayloadSlip =>
  ({ slipNumber: null, receiverName: null, taxCodeConfirmed: false, vat: null, ...over });
export const filePayload = (slips: PayloadSlip[], over: Record<string, unknown> = {}) =>
  ({ slips, skipped: [] as number[], held: [] as number[], countConfirmed: false, targetsConfirmed: false, acks: [] as string[], ...over });
/** Ghi bằng payload dựng tay, như trang vừa mở: kèm dấu của lần đọc đang lưu. */
export const commitReviewed = async (id: number, payload: ReturnType<typeof filePayload>) =>
  commitDeliverySlip(id, { readToken: await readTokenFor(id), ...payload });
