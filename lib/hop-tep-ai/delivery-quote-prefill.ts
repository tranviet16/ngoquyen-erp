/**
 * Giá theo báo giá trên trang duyệt phiếu giao hàng: phiếu viết tay thường không in giá, nên dòng TRỐNG CẢ ô đơn giá
 * lẫn ô thành tiền được điền sẵn đơn giá bằng báo giá hiệu lực của NCC trên phiếu cho vật tư và ngày của dòng
 * (`resolveQuote`, như form phiếu ngày), kèm nhãn "giá theo báo giá", sửa được:
 *   - đổi NCC của phiếu, vật tư hoặc ngày của dòng → giá điền sẵn tra lại (không còn báo giá thì ô về trống);
 *   - người duyệt gõ đơn giá → thôi theo báo giá; đơn giá in trên phiếu không bao giờ bị thay;
 *   - dòng có thành tiền (in hoặc gõ) thì không điền: ghi sẽ lưu thành tiền đó trong khi công nợ tính SL × giá, nên
 *     người duyệt tự gõ đơn giá (dòng vẫn bị chặn "có thành tiền nhưng chưa có đơn giá" như trước).
 * Lúc ghi, đơn giá gửi lên là đúng chữ đang hiện trên trang — `delivery-commit.ts` không tự điền gì.
 *
 * Module thuần, dùng được ở client và server.
 */

import { resolveQuote } from "@/lib/vat-tu-ncc/quote-resolver";
import { isBlankCell, isIsoDate, type DraftLine } from "./delivery-draft";

/** Một mức báo giá của NCC truyền sang trang duyệt. */
export interface SlipQuote {
  id: number;
  itemId: number;
  /** Giá dạng chữ số thập phân như cột Decimal(18, 2), ví dụ "72242" hoặc "72242.5". */
  unitPrice: string;
  /** Ngày hiệu lực ISO. */
  effectiveFrom: string;
}

/** "72242.50" → "72.242,5" (kiểu Việt Nam, giữ đúng từng chữ số, bỏ số 0 thừa sau dấu phẩy). */
export function decimalToVnText(value: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) return value;
  const int = m[2].replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const frac = (m[3] ?? "").replace(/0+$/, "");
  return `${m[1]}${int}${frac ? `,${frac}` : ""}`;
}

/** Mức báo giá áp cho dòng (vật tư, ngày của dòng); null khi chưa có vật tư / ngày hợp lệ, hoặc chưa có báo giá. */
export function quoteForLine(line: Pick<DraftLine, "itemId" | "date">, quotes: readonly SlipQuote[]): SlipQuote | null {
  if (line.itemId === null || !isIsoDate(line.date)) return null;
  const candidates = quotes
    .filter((q) => q.itemId === line.itemId)
    .map((q) => ({ id: q.id, itemId: q.itemId, unitPrice: Number(q.unitPrice), effectiveFrom: new Date(`${q.effectiveFrom}T00:00:00Z`), quote: q }));
  return resolveQuote(candidates, line.itemId, new Date(`${line.date}T00:00:00Z`))?.quote ?? null;
}

/**
 * Điền / tra lại giá theo báo giá cho một dòng. Chỉ đụng tới ô đơn giá đang trống hoặc đang là giá hệ thống đã điền
 * (`quotePrice`); ô có số in hoặc số người duyệt gõ giữ nguyên. Dòng có thành tiền: không điền, và giá hệ thống đã
 * điền (nếu có) được gỡ để người duyệt tự gõ.
 */
export function applyQuotePrice<L extends DraftLine>(line: L, quotes: readonly SlipQuote[]): L {
  if (!line.quotePrice && !isBlankCell(line.unitPriceText)) return line;
  const quote = isBlankCell(line.amountText) ? quoteForLine(line, quotes) : null;
  if (quote) return { ...line, unitPriceText: decimalToVnText(quote.unitPrice), quotePrice: { quoteId: quote.id, effectiveFrom: quote.effectiveFrom } };
  return line.quotePrice ? { ...line, unitPriceText: "", quotePrice: null } : line;
}
