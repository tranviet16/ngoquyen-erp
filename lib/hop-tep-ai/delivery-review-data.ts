/**
 * Dữ liệu trang duyệt phiếu giao hàng: bản nháp dựng từ kết quả đọc chi tiết, NCC và dự án chủ đã xác nhận (chỉ
 * đọc), danh mục vật tư đang dùng để gán từng dòng, và báo giá đang dùng của NCC — dòng không in đơn giá được điền sẵn
 * giá theo báo giá tại ngày của dòng (`delivery-quote-prefill.ts`, sửa được). Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Không phải file "use server"; quyền (chủ) do trang kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import { deliveryTargetOf } from "./delivery-commit";
import { buildDeliveryDraft, type CatalogItem, type DeliveryDraft } from "./delivery-draft";
import { applyQuotePrice, type SlipQuote } from "./delivery-quote-prefill";
import { deliveryExtractSchema } from "./extract/delivery-extract-schema";

export interface DeliveryReviewModel {
  itemId: number;
  draft: DeliveryDraft;
  items: CatalogItem[];
  supplier: { id: number; name: string; taxCode: string | null };
  project: { id: number; code: string; name: string };
  /** Báo giá đang dùng của NCC (để tra lại giá khi đổi vật tư / ngày của dòng). */
  quotes: SlipQuote[];
}

/** `null` khi tệp không còn chờ duyệt phiếu, hoặc kết quả đọc / lựa chọn không đúng dạng phiếu. */
export async function getDeliveryReview(itemId: number): Promise<DeliveryReviewModel | null> {
  const row = await prisma.aiInboxFile.findFirst({
    where: { id: itemId, status: "extracted" },
    select: { confirmed: true, extraction: true },
  });
  if (!row) return null;
  const target = deliveryTargetOf(row.confirmed);
  const parsed = deliveryExtractSchema.safeParse(row.extraction);
  if (!target || !parsed.success) return null;
  const [items, supplier, project, quoteRows] = await Promise.all([
    prisma.item.findMany({ where: { deletedAt: null }, select: { id: true, code: true, name: true, unit: true }, orderBy: { name: "asc" } }),
    prisma.supplier.findUnique({ where: { id: target.supplierId }, select: { id: true, name: true, taxCode: true } }),
    prisma.project.findUnique({ where: { id: target.projectId }, select: { id: true, code: true, name: true } }),
    prisma.supplierPriceQuote.findMany({
      where: { supplierId: target.supplierId, deletedAt: null },
      select: { id: true, itemId: true, unitPrice: true, effectiveFrom: true },
    }),
  ]);
  if (!supplier || !project) return null;
  const quotes: SlipQuote[] = quoteRows.map((q) => ({
    id: q.id, itemId: q.itemId, unitPrice: q.unitPrice.toFixed(), effectiveFrom: q.effectiveFrom.toISOString().slice(0, 10),
  }));
  const draft = buildDeliveryDraft(parsed.data, items);
  draft.lines = draft.lines.map((l) => applyQuotePrice(l, quotes));
  return { itemId, draft, items, supplier, project, quotes };
}
