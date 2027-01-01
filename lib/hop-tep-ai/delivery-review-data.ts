/**
 * Dữ liệu trang duyệt phiếu giao hàng: mọi phiếu dựng từ kết quả đọc chi tiết, danh mục để chọn (vật tư, NCC, công
 * trình), NCC và công trình đã xác nhận làm mặc định, báo giá đang dùng của mọi NCC, và các dòng sổ để so sánh. Vật tư điền
 * sẵn được xét theo NCC mặc định (`delivery-item-suggest.ts`); dòng không in đơn giá được điền sẵn giá theo báo giá của NCC đó
 * tại ngày của dòng (`delivery-quote-prefill.ts`, sửa được). Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Không phải file "use server"; quyền (chủ) do trang kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import { loadTaxItemIds } from "@/lib/vat-tu-ncc/tax-item";
import { deliveryTargetOf, liveDefaults, proposalHasSeveralDocuments } from "./delivery-commit-checks";
import { loadCrossFileNotices } from "./delivery-cross-file";
import { loadFileDecisions } from "./delivery-duplicate-decisions";
import { loadLedgerRows, withOtherShares } from "./delivery-duplicates";
import type { LedgerRowForMatch } from "./delivery-duplicate-match";
import { indexItems, prefillForSupplier } from "./delivery-item-suggest";
import type { SlipQuote } from "./delivery-quote-prefill";
import { compareSlipNumbers } from "./delivery-slip-number";
import { buildDeliverySlipSet, type SlipDraft } from "./delivery-slip-set";
import type { DeliveryReviewModel } from "./delivery-slip-state";
import { deliveryReaderCopiesAll } from "./extract/delivery-extract-prompt";
import { readStoredDelivery } from "./extract/delivery-extract-schema";
import { readTokenOf } from "./inbox-store";

export type { DeliveryReviewModel } from "./delivery-slip-state";

/** Báo giá đang dùng, gom theo NCC. Bỏ mặt hàng thuế: số ở đó là thuế của một hóa đơn trước, không phải giá để điền sẵn. */
async function liveQuotesBySupplier(): Promise<Record<number, SlipQuote[]>> {
  const rows = await prisma.supplierPriceQuote.findMany({
    where: { deletedAt: null, itemId: { notIn: await loadTaxItemIds(prisma) } },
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

/**
 * Dòng sổ để so với ảnh: dòng vào các ngày đọc được, và phiếu đã ghi ở tệp khác mang cùng số với một phiếu của ảnh (báo
 * được ngay khi mở trang, dù khác ngày). Lấy của mọi NCC, vì người duyệt có thể đổi NCC của từng phiếu. Phiếu đã ghi thì
 * giữ đủ các dòng của nó: so một phần của một bảng kê sẽ ra kết luận khác server.
 */
async function comparisonRowsOf(fileId: number, supplierIds: readonly number[], slips: readonly SlipDraft[]): Promise<LedgerRowForMatch[]> {
  const dates = new Set(readDates(slips));
  const rows = await loadLedgerRows(prisma, { fileId, supplierIds, dates: [...dates] });
  const slipKey = (r: LedgerRowForMatch) => (r.recorded ? `${r.recorded.fileId}:${r.recorded.no}` : null);
  const sameNumber = (r: LedgerRowForMatch) => r.recorded !== null && slips.some((s) => compareSlipNumbers(s.slipNumber, r.recorded!.slipNumber) === "same");
  const wanted = (r: LedgerRowForMatch) => dates.has(r.date) || sameNumber(r);
  const wantedSlips = new Set(rows.filter(wanted).map(slipKey));
  return rows.filter((r) => (r.recorded ? wantedSlips.has(slipKey(r)) : wanted(r)));
}

/** `null` khi tệp không còn chờ duyệt phiếu, hoặc kết quả đọc / lựa chọn không đúng dạng phiếu. */
export async function getDeliveryReview(itemId: number): Promise<DeliveryReviewModel | null> {
  const row = await prisma.aiInboxFile.findFirst({
    where: { id: itemId, status: "extracted" },
    select: { confirmed: true, extraction: true, proposal: true, readStartedAt: true },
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
  const itemIndex = indexItems(items);
  set.slips = set.slips.map((s) => ({ ...s, lines: s.lines.map((l) => prefillForSupplier(l, itemIndex, quotes)) }));
  const [comparisonRows, crossFile, decisions] = await Promise.all([
    comparisonRowsOf(itemId, suppliers.map((s) => s.id), set.slips),
    loadCrossFileNotices(),
    loadFileDecisions(prisma, itemId),
  ]);
  return {
    itemId, readToken: readTokenOf(row.readStartedAt), set, items, suppliers, projects, defaults, quotesBySupplier,
    comparisonRows: await withOtherShares(prisma, comparisonRows, crossFile.pool, itemId),
    crossFileHints: crossFile.hintsByFile.get(itemId)?.hints ?? [],
    confirmedCopies: [...decisions.copies].map(([no, kept]) =>
      ({ no, fileId: kept.fileId, filename: kept.filename, otherNo: kept.slipCount > 1 ? kept.no : null })),
    separate: [...decisions.separate],
  };
}
