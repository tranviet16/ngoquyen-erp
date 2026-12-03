/**
 * Dữ liệu trang duyệt báo giá NCC: bản nháp dựng từ kết quả đọc chi tiết, NCC chủ đã xác nhận (chỉ đọc), danh mục vật
 * tư đang dùng để gán từng dòng, và — với tệp Excel — bản CSV gửi cho máy đọc có bị cắt không (tính lại từ tệp gốc
 * bằng cùng trần đọc chi tiết). Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Không phải file "use server"; quyền (chủ) do trang kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import type { CatalogItem } from "./delivery-draft";
import { DETAIL_CSV_LIMITS, workbookBufferToDetailCsv } from "./excel-to-csv";
import { priceQuoteExtractSchema } from "./extract/price-quote-extract-schema";
import { XLSX_MIME } from "./inbox-types";
import { readInboxFile } from "./inbox-upload";
import { priceQuoteSupplierOf } from "./price-quote-commit";
import { buildPriceQuoteDraft, type PriceQuoteDraft } from "./price-quote-draft";

export interface PriceQuoteReviewModel {
  itemId: number;
  draft: PriceQuoteDraft;
  items: CatalogItem[];
  supplier: { id: number; name: string; taxCode: string | null };
  /**
   * Tệp Excel mà bản CSV gửi cho máy đọc bị cắt (quá số sheet / dòng / cột): `true`; không bị cắt hoặc không phải
   * Excel: `false`; không đọc lại được tệp gốc để kiểm: `null`.
   */
  excelTruncated: boolean | null;
}

async function excelTruncated(mimeType: string, storedPath: string): Promise<boolean | null> {
  if (mimeType !== XLSX_MIME) return false;
  try {
    return workbookBufferToDetailCsv(await readInboxFile(storedPath)).truncated;
  } catch (err) {
    console.error("[hop-tep-ai] không đọc lại được tệp Excel của báo giá", err instanceof Error ? err.message : err);
    return null;
  }
}

/** `null` khi tệp không còn chờ duyệt báo giá, hoặc kết quả đọc / lựa chọn không đúng dạng báo giá. */
export async function getPriceQuoteReview(itemId: number): Promise<PriceQuoteReviewModel | null> {
  const row = await prisma.aiInboxFile.findFirst({
    where: { id: itemId, status: "extracted" },
    select: { confirmed: true, extraction: true, mimeType: true, storedPath: true },
  });
  if (!row) return null;
  const supplierId = priceQuoteSupplierOf(row.confirmed);
  const parsed = priceQuoteExtractSchema.safeParse(row.extraction);
  if (supplierId === null || !parsed.success) return null;
  const [items, supplier, truncated] = await Promise.all([
    prisma.item.findMany({ where: { deletedAt: null }, select: { id: true, code: true, name: true, unit: true }, orderBy: { name: "asc" } }),
    prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true, name: true, taxCode: true } }),
    excelTruncated(row.mimeType, row.storedPath),
  ]);
  if (!supplier) return null;
  const draft = buildPriceQuoteDraft(parsed.data, items);
  const excelWarning = truncated === true
    ? `Bảng Excel dài hơn phần gửi cho AI (tối đa ${DETAIL_CSV_LIMITS.sheets} sheet × ${DETAIL_CSV_LIMITS.rows} dòng × ${DETAIL_CSV_LIMITS.cols} cột) — các dòng sau bị cắt; nhập tay chúng ở trang Báo giá của NCC.`
    : truncated === null ? "Không đọc lại được tệp Excel gốc để kiểm phần bị cắt — so số dòng với tệp." : null;
  if (excelWarning) draft.warnings.unshift(excelWarning);
  return { itemId, draft, items, supplier, excelTruncated: truncated };
}
