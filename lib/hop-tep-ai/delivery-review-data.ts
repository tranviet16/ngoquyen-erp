/**
 * Dữ liệu trang duyệt phiếu giao hàng: mọi phiếu dựng từ kết quả đọc chi tiết, danh mục để chọn (vật tư, NCC, công
 * trình), NCC và công trình đã xác nhận làm mặc định, báo giá đang dùng của mọi NCC, và các dòng sổ đã có vào những ngày
 * đọc được để so sánh. Dòng không in đơn giá được điền sẵn giá theo báo giá của NCC mặc định tại ngày của dòng
 * (`delivery-quote-prefill.ts`, sửa được). Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Không phải file "use server"; quyền (chủ) do trang kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import { deliveryTargetOf, liveDefaults, proposalHasSeveralDocuments } from "./delivery-commit-checks";
import { loadLedgerRows } from "./delivery-duplicates";
import type { LedgerRowForMatch } from "./delivery-duplicate-match";
import { applyQuotePrice, type SlipQuote } from "./delivery-quote-prefill";
import { buildDeliverySlipSet, type SlipDraft } from "./delivery-slip-set";
import type { DeliveryReviewModel } from "./delivery-slip-state";
import { deliveryReaderCopiesAll } from "./extract/delivery-extract-prompt";
import { readStoredDelivery } from "./extract/delivery-extract-schema";

export type { DeliveryReviewModel } from "./delivery-slip-state";

/** Báo giá đang dùng, gom theo NCC. */
async function liveQuotesBySupplier(): Promise<Record<number, SlipQuote[]>> {
  const rows = await prisma.supplierPriceQuote.findMany({
    where: { deletedAt: null },
    select: { id: true, supplierId: true, itemId: true, unitPrice: true, effectiveFrom: true },
    orderBy: { id: "asc" },
  });
  const bySupplier: Record<number, SlipQuote[]> = {};
  for (const q of rows) {
    (bySupplier[q.supplierId] ??= []).push({
      id: q.id, itemId: q.itemId, unitPrice: q.unitPrice.toFixed(), effectiveFrom: q.effectiveFrom.toISOString().slice(0, 10),
    });
  }
  return bySupplier;
}

/** Mọi ngày AI đọc được trong tệp, kể cả ngày còn nghi ngờ. */
function readDates(slips: readonly SlipDraft[]): string[] {
  const dates = slips.flatMap((s) => [s.date, s.suggestedDate, ...s.lines.map((l) => l.date), ...Object.values(s.suggestedLineDates)]);
  return [...new Set(dates.filter((d): d is string => !!d))];
}

/** Dòng sổ của NCC mặc định vào các ngày này. Dòng ở ngày khác không bao giờ là dòng "để so sánh". */
async function comparisonRowsOf(fileId: number, supplierId: number | null, dates: readonly string[]): Promise<LedgerRowForMatch[]> {
  if (supplierId === null || dates.length === 0) return [];
  const wanted = new Set(dates);
  return (await loadLedgerRows(prisma, { fileId, supplierIds: [supplierId], dates })).filter((r) => wanted.has(r.date));
}

/** `null` khi tệp không còn chờ duyệt phiếu, hoặc kết quả đọc / lựa chọn không đúng dạng phiếu. */
export async function getDeliveryReview(itemId: number): Promise<DeliveryReviewModel | null> {
  const row = await prisma.aiInboxFile.findFirst({
    where: { id: itemId, status: "extracted" },
    select: { confirmed: true, extraction: true, proposal: true },
  });
  if (!row) return null;
  const target = deliveryTargetOf(row.confirmed);
  const stored = readStoredDelivery(row.extraction);
  if (!target || !stored) return null;
  const [items, suppliers, projects, defaults, quotesBySupplier] = await Promise.all([
    prisma.item.findMany({ where: { deletedAt: null }, select: { id: true, code: true, name: true, unit: true }, orderBy: { name: "asc" } }),
    prisma.supplier.findMany({ where: { deletedAt: null }, select: { id: true, name: true, taxCode: true }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    // Công trình đã xác nhận cho tệp vẫn chọn được sau khi đóng, như server cho ghi.
    prisma.project.findMany({
      where: { deletedAt: null, OR: [{ status: "active" }, { id: target.projectId }] },
      select: { id: true, code: true, name: true }, orderBy: [{ code: "asc" }, { id: "asc" }],
    }),
    liveDefaults(target),
    liveQuotesBySupplier(),
  ]);
  const set = buildDeliverySlipSet(stored, items, {
    severalDocuments: proposalHasSeveralDocuments(row.proposal), readerCopiesAll: deliveryReaderCopiesAll(),
  });
  const quotes = defaults.supplierId !== null ? quotesBySupplier[defaults.supplierId] ?? [] : [];
  set.slips = set.slips.map((s) => ({ ...s, lines: s.lines.map((l) => applyQuotePrice(l, quotes)) }));
  const comparisonRows = await comparisonRowsOf(itemId, defaults.supplierId, readDates(set.slips));
  return { itemId, set, items, suppliers, projects, defaults, quotesBySupplier, comparisonRows };
}
