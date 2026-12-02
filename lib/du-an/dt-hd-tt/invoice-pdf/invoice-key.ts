/**
 * Khóa hóa đơn dạng chuẩn (MST bên bán, ký hiệu, số) dùng chống ghi trùng. Cùng một hóa đơn luôn cho ra cùng
 * một khóa, dù AI có đọc được chữ số mẫu số hay không và dù MST có dấu gạch hay không.
 *
 * - MST: số chữ số gốc phải là 10, 12 (MST cá nhân theo CCCD) hoặc 13 (chi nhánh); lưu `normalizeMst`
 *   (10 hoặc 13 chữ số).
 * - Ký hiệu: viết hoa, bỏ khoảng trắng; dạng 7 ký tự `1C26TAA` bỏ chữ số mẫu số đầu → `C26TAA`. Dãy còn
 *   lại phải khớp pattern 6 ký tự (đối chiếu lại với hóa đơn thật khi nghiệm thu).
 * - Số: chỉ giữ chữ số, bỏ số 0 đầu; 1–8 chữ số. Dòng sổ vẫn lưu số đúng như in — chỉ khóa bỏ số 0.
 *
 * Hạn chế đã biết: một bên bán có hai mẫu số cùng dãy, cùng số sẽ trùng khóa (rất hiếm) — nhập tay.
 * Module thuần, dùng được ở client và server.
 */

import { normalizeMst } from "@/lib/import/adapters/du-an-dt-hd-tt/read-mapping-sheets";

export const SYMBOL_PATTERN = /^[CK][0-9]{2}[A-Z][A-Z0-9]{2}$/;
const WITH_FORM_DIGIT = /^[1-9][CK]/;

export interface InvoiceKey {
  sellerTaxCode: string;
  invoiceSymbol: string;
  invoiceNoKey: string;
}

/** Số chữ số của MST như in (bỏ dấu gạch / khoảng trắng). */
export const taxCodeDigits = (raw: string | null | undefined): string => String(raw ?? "").replace(/\D/g, "");

/** MST dạng chuẩn, hoặc `null` khi số chữ số gốc không phải 10 / 12 / 13. */
export function canonicalTaxCode(raw: string | null | undefined): string | null {
  const n = taxCodeDigits(raw).length;
  return n === 10 || n === 12 || n === 13 ? normalizeMst(raw) : null;
}

/** Ký hiệu như in → dãy 6 ký tự (bỏ chữ số mẫu số); `null` khi không khớp pattern. */
export function canonicalSymbol(raw: string | null | undefined): string | null {
  let s = String(raw ?? "").toUpperCase().replace(/\s+/g, "");
  if (s.length === 7 && WITH_FORM_DIGIT.test(s)) s = s.slice(1);
  return SYMBOL_PATTERN.test(s) ? s : null;
}

/** Số hóa đơn như in → chỉ chữ số, bỏ số 0 đầu; `null` khi không còn chữ số nào khác 0 hoặc quá 8 chữ số. */
export function canonicalInvoiceNo(raw: string | null | undefined): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "").replace(/^0+/, "");
  return /^[1-9][0-9]{0,7}$/.test(digits) ? digits : null;
}

/** Năm (2 chữ số) ghi trong ký hiệu dạng chuẩn, vd. `C26TAA` → 26. */
export function symbolYear(symbol: string): number | null {
  return SYMBOL_PATTERN.test(symbol) ? Number(symbol.slice(1, 3)) : null;
}

export interface KeyParts {
  sellerTaxCode: string | null | undefined;
  symbol: string | null | undefined;
  invoiceNo: string | null | undefined;
}

/** Khóa đầy đủ, hoặc `null` khi một trong ba phần không đạt (K4 nêu lý do). */
export function canonicalInvoiceKey(parts: KeyParts): InvoiceKey | null {
  const sellerTaxCode = canonicalTaxCode(parts.sellerTaxCode);
  const invoiceSymbol = canonicalSymbol(parts.symbol);
  const invoiceNoKey = canonicalInvoiceNo(parts.invoiceNo);
  if (!sellerTaxCode || !invoiceSymbol || !invoiceNoKey) return null;
  return { sellerTaxCode, invoiceSymbol, invoiceNoKey };
}
