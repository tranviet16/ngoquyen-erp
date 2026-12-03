/**
 * Xem trước "Đổi ngày báo giá" của một chứng từ báo giá — dùng cho cả nút xem trước lẫn lần kiểm lại dưới khóa NCC
 * trước khi đổi (`quote-document-date-actions.ts`):
 *   - dòng giá gắn với chứng từ (`priceQuoteId`, còn sống, không phải báo giá tự tạo từ phiếu) sẽ đổi ngày hiệu lực;
 *   - báo giá XEN GIỮA: dòng giá còn sống khác của cùng NCC × vật tư có ngày hiệu lực trong [ngày cũ, ngày mới] (gồm hai
 *     đầu — cùng ngày thì id lớn hơn thắng). Sau khi đổi, chúng có thể thắng báo giá này cho phiếu về sau (vd. báo giá
 *     tự tạo từ giá gõ ở một phiếu 21/11 khi báo giá dời từ 23/11 về 20/11), hoặc bị báo giá này đè. Đổi ngày khi có
 *     báo giá xen giữa phải tick xác nhận từng dòng (`quote:<id>`), server kiểm lại;
 *   - phiếu ngày của NCC ở MỌI công trình (báo giá áp cho cả NCC) sẽ tra ra giá báo khác: tách số phiếu sẽ lấy giá của
 *     báo giá này (tác động mong muốn) với số phiếu mà giá báo đổi sang báo giá khác / mất giá báo (tác dụng phụ).
 * Chỉ đọc. Không "use server": nhận client (client transaction khi kiểm lại dưới khóa).
 */

import type { Prisma } from "@prisma/client";
import type { prisma } from "@/lib/prisma";
import { resolveQuote } from "./quote-resolver";

export const DOCUMENT_GONE = "Báo giá không còn — tải lại trang";

export interface QuoteDateConflict {
  /** Khóa tick xác nhận. */
  key: string;
  quoteId: number;
  itemId: number;
  itemCode: string;
  itemName: string;
  effectiveFrom: string;
  unitPrice: string;
  /** Phiếu ngày đã sinh báo giá tự tạo này; null = báo giá nhập tay / từ báo giá khác. */
  sourceDeliveryId: number | null;
}

export interface QuoteDateChangePreview {
  documentId: number;
  currentDate: string;
  newDate: string;
  /** Dòng giá của báo giá này sẽ đổi ngày hiệu lực. */
  quoteRows: number;
  /** Phiếu (mọi công trình của NCC) sẽ tra ra giá của báo giá này — tác động mong muốn. */
  slipsToDocument: number;
  /** Phiếu (mọi công trình) mà giá báo tra ra đổi sang một báo giá khác hoặc không còn giá báo — tác dụng phụ. */
  slipsToOther: number;
  /** Trong hai số trên: phiếu ở công trình khác công trình của báo giá. */
  slipsOtherProjects: number;
  /** Báo giá xen giữa phải tick xác nhận trước khi đổi. */
  conflicts: QuoteDateConflict[];
}

export type QuoteDateReadClient = Pick<typeof prisma, "supplierQuoteDocument" | "supplierPriceQuote" | "supplierDeliveryDaily" | "item">;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const quoteKey = (id: number) => `quote:${id}`;

/** Chứng từ còn sống của NCC cùng các dòng giá còn sống gắn với nó (không gồm báo giá tự tạo từ phiếu). */
export async function loadQuoteDocument(client: QuoteDateReadClient, supplierId: number, documentId: number) {
  const doc = await client.supplierQuoteDocument.findFirst({
    where: { id: documentId, supplierId, deletedAt: null },
    select: { id: true, supplierId: true, projectId: true, quoteDate: true, lines: { select: { priceQuoteId: true } } },
  });
  if (!doc) throw new Error(DOCUMENT_GONE);
  const ids = doc.lines.flatMap((l) => (l.priceQuoteId === null ? [] : [l.priceQuoteId]));
  const quotes = ids.length === 0 ? [] : await client.supplierPriceQuote.findMany({
    where: { id: { in: ids }, supplierId, deletedAt: null, sourceDeliveryId: null },
    select: { id: true, itemId: true, effectiveFrom: true },
    orderBy: { id: "asc" },
  });
  return { doc, quotes };
}

export async function buildQuoteDatePreview(
  client: QuoteDateReadClient,
  supplierId: number,
  documentId: number,
  date: Date,
): Promise<QuoteDateChangePreview> {
  const { doc, quotes } = await loadQuoteDocument(client, supplierId, documentId);
  const linked = new Set(quotes.map((q) => q.id));
  const moving = quotes.filter((q) => q.effectiveFrom.getTime() !== date.getTime());
  const preview: QuoteDateChangePreview = {
    documentId, currentDate: iso(doc.quoteDate), newDate: iso(date), quoteRows: moving.length,
    slipsToDocument: 0, slipsToOther: 0, slipsOtherProjects: 0, conflicts: [],
  };
  if (moving.length === 0) return preview;

  const itemIds = [...new Set(moving.map((q) => q.itemId))];
  const [all, slips] = await Promise.all([
    client.supplierPriceQuote.findMany({
      where: { supplierId, itemId: { in: itemIds }, deletedAt: null },
      select: { id: true, itemId: true, unitPrice: true, effectiveFrom: true, sourceDeliveryId: true },
    }),
    client.supplierDeliveryDaily.findMany({
      where: { supplierId, itemId: { in: itemIds }, deletedAt: null },
      select: { projectId: true, itemId: true, date: true },
    }),
  ]);

  // Báo giá xen giữa: cùng vật tư, khác báo giá này, ngày hiệu lực trong [ngày cũ, ngày mới] của dòng giá dời đi.
  const between = all.filter((o) => !linked.has(o.id) && moving.some((q) => {
    if (q.itemId !== o.itemId) return false;
    const [lo, hi] = [q.effectiveFrom.getTime(), date.getTime()].sort((a, b) => a - b);
    return o.effectiveFrom.getTime() >= lo && o.effectiveFrom.getTime() <= hi;
  }));
  if (between.length > 0) {
    const items = await client.item.findMany({ where: { id: { in: [...new Set(between.map((o) => o.itemId))] } }, select: { id: true, code: true, name: true } });
    const itemById = new Map(items.map((i) => [i.id, i]));
    preview.conflicts = between
      .sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime() || a.id - b.id)
      .map((o) => ({
        key: quoteKey(o.id), quoteId: o.id, itemId: o.itemId, itemCode: itemById.get(o.itemId)?.code ?? `#${o.itemId}`,
        itemName: itemById.get(o.itemId)?.name ?? "", effectiveFrom: iso(o.effectiveFrom), unitPrice: o.unitPrice.toFixed(),
        sourceDeliveryId: o.sourceDeliveryId,
      }));
  }

  const movingIds = new Set(moving.map((q) => q.id));
  const before = all.map((q) => ({ ...q, unitPrice: Number(q.unitPrice), exact: q.unitPrice }));
  const after = before.map((q) => (movingIds.has(q.id) ? { ...q, effectiveFrom: date } : q));
  const priceKey = (q: { exact: Prisma.Decimal } | null) => (q === null ? "—" : q.exact.toFixed());
  for (const s of slips) {
    const was = resolveQuote(before, s.itemId, s.date);
    const now = resolveQuote(after, s.itemId, s.date);
    if (priceKey(was) === priceKey(now)) continue;
    if (now !== null && linked.has(now.id)) preview.slipsToDocument++;
    else preview.slipsToOther++;
    if (s.projectId !== doc.projectId) preview.slipsOtherProjects++;
  }
  return preview;
}
