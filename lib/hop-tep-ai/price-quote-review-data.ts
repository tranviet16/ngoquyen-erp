/**
 * Dữ liệu trang duyệt báo giá NCC: bản nháp dựng từ kết quả đọc chi tiết, NCC chủ đã xác nhận (chỉ đọc, phải còn trong
 * danh mục), danh mục vật tư đang dùng để gán từng dòng, — với tệp Excel — bản CSV gửi cho máy đọc có bị cắt không
 * (ghi một lần lúc xếp việc đọc, không đọc lại workbook mỗi lần mở trang), và thuế suất người duyệt đã chọn ở báo giá
 * Hộp tệp AI gần nhất của NCC (nguồn gợi ý thuế suất). Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Không phải file "use server"; quyền (chủ) do trang kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { CatalogItem } from "./delivery-draft";
import { excelDetailTruncated } from "./detail-read";
import { DETAIL_CSV_LIMITS } from "./excel-to-csv";
import { priceQuoteExtractSchema } from "./extract/price-quote-extract-schema";
import { XLSX_MIME } from "./inbox-types";
import { INBOX_NOTE_PREFIX } from "./delivery-duplicates";
import { priceQuoteSupplierOf } from "./price-quote-commit";
import { buildPriceQuoteDraft, type PriceQuoteDraft } from "./price-quote-draft";
import { notedPriceChanged, type LastQuoteVat } from "./price-quote-vat-suggestion";
import { handoffSchema } from "./quote-document-backfill";
import { quoteNoteVat } from "./quote-document-lines";

export interface PriceQuoteReviewModel {
  itemId: number;
  draft: PriceQuoteDraft;
  items: CatalogItem[];
  supplier: { id: number; name: string; taxCode: string | null };
  /**
   * Tệp Excel mà bản CSV gửi cho máy đọc bị cắt (quá số sheet / dòng / cột): `true`; không bị cắt hoặc không phải
   * Excel: `false`; không rõ (lần xếp việc không ghi lại): `null`.
   */
  excelTruncated: boolean | null;
  /**
   * Thuế suất của báo giá Hộp tệp AI gần nhất của NCC (theo lúc ghi), chỉ khi dòng giá đó có trong bàn giao của tệp
   * ghi chú nêu; null khi không có hoặc nguồn không tin được.
   */
  lastVat: LastQuoteVat | null;
}

type InboxQuoteRow = { id: number; note: string | null; unitPrice: Prisma.Decimal; effectiveFrom: Date; createdAt: Date; updatedAt: Date };

/**
 * Nguồn gợi ý thuế suất: dòng giá Hộp tệp AI mới nhất (chưa xóa) của NCC. Ghi chú không phải bằng chứng (nhân viên ghi
 * được chữ tự do vào ghi chú, sửa giá thì ghi chú cũ vẫn còn), nên chỉ tin khi tệp ghi chú nêu đã bàn giao báo giá của
 * đúng NCC này và có id dòng giá đó; dòng mới nhất không đạt thì không lùi về dòng cũ hơn. Dòng đã sửa sau khi ghi
 * (`updatedAt` khác `createdAt` — mọi chỗ sửa dòng giá chưa xóa đều ghi `updatedAt`) vẫn trả về nhưng `edited`: người sửa có thể
 * đổi cả thuế suất lẫn giá in trong ghi chú cho khớp giá lưu, nên trang chỉ hiện chữ, không hiện nút.
 */
async function lastQuoteVat(supplierId: number, quote: InboxQuoteRow | null): Promise<LastQuoteVat | null> {
  const noted = quote ? quoteNoteVat(quote.note) : null;
  if (!quote || !noted) return null;
  const file = await prisma.aiInboxFile.findUnique({ where: { id: noted.inboxItemId }, select: { handoffKind: true, handoff: true } });
  if (file?.handoffKind !== "price_quotes") return null;
  const handoff = handoffSchema.safeParse(file.handoff);
  if (!handoff.success || handoff.data.supplierId !== supplierId || !handoff.data.quoteIds.includes(quote.id)) return null;
  return {
    ...noted,
    effectiveFrom: quote.effectiveFrom.toISOString().slice(0, 10),
    edited: quote.updatedAt.getTime() !== quote.createdAt.getTime(),
    priceChanged: notedPriceChanged(noted, quote.unitPrice.toNumber()),
  };
}

/** NCC đã xác nhận cho báo giá không còn trong danh mục: không dựng trang duyệt (không ghi được). */
export const SUPPLIER_GONE = "supplier_gone";

/**
 * `SUPPLIER_GONE` khi NCC đã xác nhận bị xóa khỏi danh mục; `null` khi tệp không còn chờ duyệt báo giá, hoặc kết quả
 * đọc / lựa chọn không đúng dạng báo giá.
 */
export async function getPriceQuoteReview(itemId: number): Promise<PriceQuoteReviewModel | typeof SUPPLIER_GONE | null> {
  const row = await prisma.aiInboxFile.findFirst({
    where: { id: itemId, status: "extracted" },
    select: { confirmed: true, extraction: true, mimeType: true },
  });
  if (!row) return null;
  const supplierId = priceQuoteSupplierOf(row.confirmed);
  const parsed = priceQuoteExtractSchema.safeParse(row.extraction);
  if (supplierId === null || !parsed.success) return null;
  const [items, supplier, truncated, lastInboxQuote] = await Promise.all([
    prisma.item.findMany({ where: { deletedAt: null }, select: { id: true, code: true, name: true, unit: true }, orderBy: { name: "asc" } }),
    prisma.supplier.findFirst({ where: { id: supplierId, deletedAt: null }, select: { id: true, name: true, taxCode: true } }),
    row.mimeType === XLSX_MIME ? excelDetailTruncated(itemId) : Promise.resolve(false),
    // Gần nhất theo lúc ghi (quyết định mới nhất của chủ), không theo ngày hiệu lực (có thể lùi ngày); bỏ dòng đã xóa —
    // giá bị xóa vì sai VAT không được làm nguồn gợi ý.
    prisma.supplierPriceQuote.findFirst({
      where: { supplierId, deletedAt: null, note: { startsWith: INBOX_NOTE_PREFIX } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, note: true, unitPrice: true, effectiveFrom: true, createdAt: true, updatedAt: true },
    }),
  ]);
  if (!supplier) return SUPPLIER_GONE;
  const lastVat = await lastQuoteVat(supplierId, lastInboxQuote);
  const draft = buildPriceQuoteDraft(parsed.data, items);
  const excelWarning = truncated === true
    ? `Bảng Excel dài hơn phần gửi cho AI (tối đa ${DETAIL_CSV_LIMITS.sheets} sheet × ${DETAIL_CSV_LIMITS.rows} dòng × ${DETAIL_CSV_LIMITS.cols} cột) — các dòng sau bị cắt; nhập tay chúng ở trang Báo giá của NCC.`
    : truncated === null ? "Không rõ bảng Excel gửi cho AI có bị cắt không — so số dòng với tệp." : null;
  if (excelWarning) draft.warnings.unshift(excelWarning);
  return { itemId, draft, items, supplier, excelTruncated: truncated, lastVat };
}
