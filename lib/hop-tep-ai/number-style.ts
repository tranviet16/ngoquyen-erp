/**
 * Số in trên tài liệu → chữ số kiểu Việt Nam cho trang duyệt.
 *
 * Kết quả đọc tài liệu giữ số đúng như in, mà tài liệu có thể viết kiểu Anh (`1,234.5`). Trang duyệt luôn đọc và cho gõ kiểu Việt Nam
 * (`1.234,5`), nên khi cả tài liệu viết kiểu Anh thì ô số được đổi sang kiểu Việt Nam trước khi hiện:
 *   - `chooseNumberStyle` chọn kiểu số của cả tài liệu theo điểm của các dòng (ô không đọc được, dòng sai số học) —
 *     không dùng tổng in, vì tổng in thường đã gồm VAT;
 *   - `toVnNumberText` đổi từng ô bằng thao tác chuỗi (không qua `Intl` hay số thực), và chỉ đổi khi chữ mới đọc kiểu
 *     Việt Nam ra đúng cùng một số — không thì giữ nguyên chữ in để ô vẫn bị chặn như trước.
 *
 * Module thuần, dùng được ở client và server.
 */

import { parseNumberText, type NumberStyle } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";

export type { NumberStyle };

export interface VnNumberTextOptions {
  /** Ô tiền: kiểu Việt Nam đọc nghiêm ngặt (từ chối dạng `…,ddd`). */
  money?: boolean;
  /** Giữ phần thập phân toàn số 0 (`850.00` → `850,00`) để vẫn biết số in đã làm tròn tới đâu. */
  keepZeroFraction?: boolean;
}

/**
 * Chữ số in theo `style` → chữ số kiểu Việt Nam đọc ra đúng cùng một số. Kiểu Anh: bỏ dấu `,` ngăn nghìn, nhóm lại
 * phần nguyên bằng `.`, nối phần thập phân bằng `,`; bỏ khoảng trắng và đơn vị tiền; số âm (dấu `-` hoặc ngoặc đơn)
 * viết `-` ở đầu. Phần thập phân toàn số 0 bị bỏ (`40.0` → `40`) trừ khi `keepZeroFraction`.
 *
 * Trả lại chữ in (đã cắt khoảng trắng hai đầu) khi `style` là "vn", khi ô trống hoặc không đọc được, và khi chữ mới
 * không đọc lại kiểu Việt Nam ra đúng số cũ — ví dụ tiền `1,234.567` thành `1.234,567` mà ô tiền kiểu Việt Nam từ
 * chối, nên ô giữ chữ in và vẫn bị chặn (cột tiền chỉ lưu 2 chữ số thập phân).
 */
export function toVnNumberText(raw: string | null | undefined, style: NumberStyle, opts: VnNumberTextOptions = {}): string {
  const trimmed = (raw ?? "").trim();
  if (style === "vn") return trimmed;
  const parseOpts = { money: opts.money ?? false };
  const value = parseNumberText(trimmed, style, parseOpts);
  if (value === null || Number.isNaN(value)) return trimmed;
  // Bộ parse kiểu Anh đã nhận chuỗi, nên sau khi bỏ mọi ký tự khác chữ số và `.` (dấu, ngoặc, `,` ngăn nghìn, đơn vị
  // tiền, khoảng trắng) chỉ còn phần nguyên và tối đa một `.` thập phân.
  const [intDigits, fraction = ""] = trimmed.replace(/[^\d.]/g, "").split(".");
  const grouped = intDigits.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const keepFraction = fraction !== "" && (opts.keepZeroFraction === true || /[1-9]/.test(fraction));
  const text = `${value < 0 ? "-" : ""}${grouped}${keepFraction ? `,${fraction}` : ""}`;
  return parseNumberText(text, "vn", parseOpts) === value ? text : trimmed;
}

/** Điểm của một kiểu số trên các dòng, nhỏ hơn là tốt hơn: [số ô có chữ mà không đọc được, số dòng sai số học]. */
export type NumberStyleScore = readonly [unreadableCells: number, arithmeticFailures: number];

/**
 * Kiểu số của cả tài liệu. `score(style)` chấm các dòng đúng như trang duyệt sẽ hiện khi đọc theo `style` (đổi chữ
 * bằng `toVnNumberText` rồi parse như trang duyệt). Chọn "en" chỉ khi kiểu Việt Nam có lỗi và kiểu Anh tốt hơn hẳn
 * (so ô không đọc được trước, rồi tới dòng sai số học); hòa thì giữ "vn".
 */
export function chooseNumberStyle(score: (style: NumberStyle) => NumberStyleScore): NumberStyle {
  const vn = score("vn");
  if (vn[0] === 0 && vn[1] === 0) return "vn";
  const en = score("en");
  return en[0] < vn[0] || (en[0] === vn[0] && en[1] < vn[1]) ? "en" : "vn";
}

/** Số ô có chữ mà không đọc được (`NaN`); ô trống (`null`) không tính. */
export function unreadableCount(values: readonly (number | null)[]): number {
  return values.filter((v) => v !== null && Number.isNaN(v)).length;
}

/** Thông báo khi tài liệu viết số kiểu Anh và các ô đã được đổi sang kiểu Việt Nam. */
export function numberStyleWarning(noun: string): string {
  return `Số trên ${noun} viết kiểu 1,234.5 — đã đổi sang kiểu Việt Nam; kiểm lại với ${noun}`;
}
