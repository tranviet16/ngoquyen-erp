/**
 * Gợi ý thuế suất cho trang duyệt báo giá NCC khi phiếu in "đã gồm VAT" mà không in thuế suất: lấy thuế suất người
 * duyệt đã chọn ở báo giá Hộp tệp AI gần nhất của cùng NCC (`price-quote-review-data.ts` tìm và kiểm nguồn).
 *   - nút một chạm (`offer`) chỉ khi nguồn tin được: dòng giá đó có trong bàn giao của tệp, chưa sửa lần nào sau khi
 *     ghi (`edited` = false) và giá lưu bằng giá tính lại từ ghi chú (`notedPriceChanged` = false);
 *   - dòng nguồn đã sửa sau khi ghi (trang Báo giá, đổi ngày chứng từ) — kể cả chỉ sửa ghi chú, nên thuế suất trong ghi
 *     chú có thể đã bị đổi — hoặc giá gõ tay / theo thành tiền lúc duyệt → chỉ hiện chữ "kiểm lại";
 *   - 8 % mà ngày hiệu lực sau `VAT_8_REDUCTION_ENDS` → chỉ hiện chữ nhắc hỏi lại NCC (8 % vẫn tự chọn được);
 *   - lần trước "chưa gồm VAT" → không gợi ý (phiếu này in "đã gồm VAT"). Không bao giờ điền sẵn.
 *
 * Module thuần, dùng được ở client (không import gì từ module server-only).
 */

import { isoToDmy } from "./delivery-draft";
import { preVatUnitPrice, type QuoteVatRate } from "./price-quote-draft";
import type { QuoteNoteVat } from "./quote-document-lines";

/**
 * Thuế suất của báo giá Hộp tệp AI gần nhất của NCC; `effectiveFrom` ISO yyyy-mm-dd; `edited`: dòng giá đã sửa sau
 * khi ghi (`updatedAt` khác `createdAt`); `priceChanged`: giá lưu khác giá tính lại từ ghi chú.
 */
export type LastQuoteVat = QuoteNoteVat & { effectiveFrom: string; edited: boolean; priceChanged: boolean };

/**
 * Mức giảm thuế GTGT còn 8 % theo NQ 204/2025/QH15 áp dụng đến hết ngày này (nguồn: thuvienphapluat, luatvietnam,
 * PwC). Quốc hội gia hạn mức giảm thì sửa hằng này.
 */
export const VAT_8_REDUCTION_ENDS = "2026-12-31";

export type VatSuggestion = { kind: "offer"; rate: QuoteVatRate; label: string } | { kind: "info"; text: string };

/** Giá lưu khác giá tính lại từ giá in, %CK và VAT trong ghi chú (giá in / %CK không đọc được cũng tính là khác). */
export function notedPriceChanged(noted: QuoteNoteVat, storedUnitPrice: number): boolean {
  if (noted.printedPrice === null || noted.discount === null) return true;
  return preVatUnitPrice(noted.printedPrice, noted.discount, noted.vat) !== storedUnitPrice;
}

/**
 * Gợi ý hiện dưới lựa chọn thuế suất; null = không hiện gì. `effectiveFrom` là ngày hiệu lực đang chọn trên trang
 * ("" = `today`, ngày Việt Nam).
 */
export function vatSuggestion(last: LastQuoteVat | null, effectiveFrom: string, today: string): VatSuggestion | null {
  if (!last || !last.vat.included) return null;
  const { rate } = last.vat;
  const source = `tệp #${last.inboxItemId}, báo giá ${isoToDmy(last.effectiveFrom)}`;
  if (last.edited) {
    return { kind: "info", text: `Lần trước với NCC này: ${rate}% (${source}) — dòng giá đó đã sửa sau khi ghi; kiểm lại thuế suất.` };
  }
  if (last.priceChanged) {
    return {
      kind: "info",
      text: `Lần trước với NCC này: ${rate}% (${source}) — giá dòng đó khác giá tính từ ghi chú (gõ tay hoặc theo thành tiền lúc duyệt); kiểm lại thuế suất.`,
    };
  }
  if (rate === 8 && (effectiveFrom || today) > VAT_8_REDUCTION_ENDS) {
    return { kind: "info", text: `Lần trước 8% (${source}) — mức 8% chỉ áp dụng đến ${isoToDmy(VAT_8_REDUCTION_ENDS)}; hỏi lại NCC thuế suất.` };
  }
  return { kind: "offer", rate, label: `Lần trước với NCC này: ${rate}% (${source})` };
}
