/**
 * Dữ liệu trang duyệt báo giá NCC: bản nháp dựng từ kết quả đọc chi tiết, NCC chủ đã xác nhận (chỉ đọc, phải còn trong
 * danh mục), danh mục vật tư đang dùng để gán từng dòng, và — với tệp Excel — bản CSV gửi cho máy đọc có bị cắt không
 * (ghi một lần lúc xếp việc đọc, không đọc lại workbook mỗi lần mở trang). Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Không phải file "use server"; quyền (chủ) do trang kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import type { CatalogItem } from "./delivery-draft";
import { excelDetailTruncated } from "./detail-read";
import { DETAIL_CSV_LIMITS } from "./excel-to-csv";
import { priceQuoteExtractSchema } from "./extract/price-quote-extract-schema";
import { XLSX_MIME } from "./inbox-types";
import { priceQuoteSupplierOf } from "./price-quote-commit";
import { buildPriceQuoteDraft, type PriceQuoteDraft } from "./price-quote-draft";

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
  const [items, supplier, truncated] = await Promise.all([
    prisma.item.findMany({ where: { deletedAt: null }, select: { id: true, code: true, name: true, unit: true }, orderBy: { name: "asc" } }),
    prisma.supplier.findFirst({ where: { id: supplierId, deletedAt: null }, select: { id: true, name: true, taxCode: true } }),
    row.mimeType === XLSX_MIME ? excelDetailTruncated(itemId) : Promise.resolve(false),
  ]);
  if (!supplier) return SUPPLIER_GONE;
  const draft = buildPriceQuoteDraft(parsed.data, items);
  const excelWarning = truncated === true
    ? `Bảng Excel dài hơn phần gửi cho AI (tối đa ${DETAIL_CSV_LIMITS.sheets} sheet × ${DETAIL_CSV_LIMITS.rows} dòng × ${DETAIL_CSV_LIMITS.cols} cột) — các dòng sau bị cắt; nhập tay chúng ở trang Báo giá của NCC.`
    : truncated === null ? "Không rõ bảng Excel gửi cho AI có bị cắt không — so số dòng với tệp." : null;
  if (excelWarning) draft.warnings.unshift(excelWarning);
  return { itemId, draft, items, supplier, excelTruncated: truncated };
}
