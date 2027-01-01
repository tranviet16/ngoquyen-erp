/**
 * Quy tắc của hóa đơn NCC (dòng `thue_hd` của sổ vật tư): tiền VAT, số hóa đơn trùng, tháng để tìm thuế đã ghi, nội dung
 * tự sinh. Module thuần, dùng chung cho hộp thoại nhập và server action.
 *
 * Một hóa đơn là một dòng: cột HĐ = tiền hàng + VAT đúng như hóa đơn; cột TT = VAT nếu cộng VAT vào nợ thực tế, không thì 0.
 * Thuế tạm (chưa có hóa đơn) là dòng chỉ có cột TT.
 */

import { parseIsoDateUtc } from "@/lib/ledger/business-date";
import { formatDmy, standardPeriodContaining } from "@/lib/vat-tu-ncc/period-bounds";

/** Tiền lớn nhất một ô nhận: đủ xa mọi hóa đơn thật, còn nằm trong cột Decimal(18,2). */
export const MAX_INVOICE_AMOUNT = 10_000_000_000_000;

/** VAT làm tròn đồng theo thuế suất (vd. 0.08), trừ khi người nhập gõ VAT. Tiền là số nguyên đồng. */
export function computeInvoiceAmounts({ net, rate, vat }: { net: number; rate: number; vat?: number }) {
  // Nhân thuế suất dạng số nguyên phần vạn để không sai nửa đồng vì số thực.
  const vatAmount = vat ?? Math.round((net * Math.round(rate * 10_000)) / 10_000);
  return { net, vat: vatAmount, total: net + vatAmount };
}

/** Dòng thuế chưa thành hóa đơn: có TT, và HĐ không vượt TT (gồm dòng nhập tay điền thuế vào cả hai cột). */
export const isTaxOnlyRow = (row: { totalTt: number; totalHd: number }): boolean => row.totalTt > 0 && row.totalHd <= row.totalTt;

export interface DayRange {
  /** Ngày đầu và ngày cuối, đều tính vào, UTC 00:00. */
  from: Date;
  to: Date;
}

/** "Tháng đó" của một hóa đơn: tháng dương lịch của ngày hóa đơn, và kỳ 27→26 chứa ngày ghi sổ. */
export function taxWindow(invoiceDate: string, postingDate: string): DayRange[] {
  const day = parseIsoDateUtc(invoiceDate);
  return [
    { from: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1)), to: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)) },
    standardPeriodContaining(parseIsoDateUtc(postingDate)),
  ];
}

/** Ký hiệu hóa đơn điện tử: `1C26TAA`, có người bỏ chữ số đầu thành `C26TAA`. */
const SYMBOL = /(?<![A-Z0-9])([1-9]?)([CK]\d{2}[A-Z]{3})(?![A-Z])/;
const LABELS = /(?<![A-Z])(?:HDDT|HD|GTGT|VAT|SO|KY\s*HIEU|KH)(?![A-Z])/g;

interface ParsedInvoiceNo {
  form: string;
  symbol: string;
  number: string;
}

function parseInvoiceNo(raw: string | null | undefined): ParsedInvoiceNo | null {
  if (!raw) return null;
  const s = raw.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/Đ/g, "D").trim();
  // Số biên bản đối chiếu do người duyệt đặt cho thuế tạm, không phải số hóa đơn.
  if (s.startsWith("BBDC")) return null;
  const symbol = SYMBOL.exec(s);
  const rest = (symbol ? s.replace(symbol[0], " ") : s).replace(/HOA\s*DON/g, " ").replace(LABELS, " ");
  const number = rest.replace(/[^A-Z0-9]/g, "").replace(/^0+/, "");
  return number === "" ? null : { form: symbol?.[1] ?? "", symbol: symbol?.[2] ?? "", number };
}

const differ = (a: string, b: string) => a !== "" && b !== "" && a !== b;

/**
 * Hai số hóa đơn là một: cùng phần số (bỏ nhãn «HĐ», «số» và số 0 đầu), ký hiệu không trái nhau. Một bên không ghi ký hiệu
 * thì coi là trùng để hỏi lại, vì kế toán thường chỉ gõ phần số.
 */
export function sameInvoiceNo(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = parseInvoiceNo(a);
  const y = parseInvoiceNo(b);
  return x !== null && y !== null && x.number === y.number && !differ(x.symbol, y.symbol) && !differ(x.form, y.form);
}

const dmy = (iso: string) => formatDmy(parseIsoDateUtc(iso));

/** Nội dung tự sinh. Không kèm số tiền: sửa tiền thì nội dung không sai theo. */
export function invoiceContent({ invoiceNo, invoiceDate, taxOnly }: { invoiceNo: string; invoiceDate: string; taxOnly: boolean }): string {
  return `${taxOnly ? "Thuế HĐ:" : "Hóa đơn"} ${invoiceNo.trim()} ngày ${dmy(invoiceDate)}`;
}

/** Nội dung do phần mềm sinh (cả kiểu cũ «Thuế HĐ: …»), nên đổi số hay ngày hóa đơn thì sinh lại được. */
export function isGeneratedContent(content: string | null, row: { invoiceNo: string | null; invoiceDate: string | null }): boolean {
  if (!content?.trim()) return true;
  if (!row.invoiceNo || !row.invoiceDate) return false;
  const facts = { invoiceNo: row.invoiceNo, invoiceDate: row.invoiceDate };
  return [true, false].some((taxOnly) => content.trim() === invoiceContent({ ...facts, taxOnly }));
}

/** Một điều phải hỏi trước khi ghi; `key` gửi lại trong `confirmedKeys` khi người nhập đồng ý. */
export interface InvoiceConfirmation {
  key: string;
  text: string;
}

/** Hóa đơn chưa được ghi vì còn điều chưa xác nhận. */
export class SupplierInvoiceConfirmError extends Error {
  readonly code = "invoice_confirm" as const;
  constructor(readonly confirmations: InvoiceConfirmation[]) {
    super(confirmations.map((c) => c.text).join("\n"));
    this.name = "SupplierInvoiceConfirmError";
  }
}
