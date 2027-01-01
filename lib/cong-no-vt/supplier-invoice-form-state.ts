/**
 * Trạng thái của hộp thoại hóa đơn NCC, phần thuần: ô tiền là chữ đang gõ, đổi tiền hàng hay thuế suất thì tính lại VAT,
 * kiểm trước khi gửi, và dựng dữ liệu gửi (thêm: cả hóa đơn; sửa: chỉ các ô đã đổi, để số lẻ của dòng cũ không bị làm tròn).
 */

import { parseNumberText } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { formatPlain } from "@/lib/hop-tep-ai/delivery-draft";
import { computeInvoiceAmounts } from "./supplier-invoice-rules";
import type { RecordedTax } from "./supplier-invoice-taxes";

/** "multi": hóa đơn có nhiều mức thuế, người nhập gõ VAT. "": chưa chọn. */
export type RateChoice = "" | "0" | "0.05" | "0.08" | "0.1" | "multi";

export const RATE_OPTIONS: { value: RateChoice; label: string }[] = [
  { value: "0", label: "0 %" }, { value: "0.05", label: "5 %" }, { value: "0.08", label: "8 %" }, { value: "0.1", label: "10 %" },
  { value: "multi", label: "Nhiều mức (gõ VAT)" },
];

export interface InvoiceFormState {
  invoiceNo: string;
  invoiceDate: string;
  /** null = để máy chủ chọn (chỉ khi thêm). */
  postingDate: string | null;
  net: string;
  rate: RateChoice;
  vat: string;
  /** Phần cộng vào nợ thực tế: ô tick khi thêm, số tiền khi sửa và khi thêm thuế tạm. */
  addVat: boolean;
  amountTt: string;
}

/** `create`: hóa đơn mới; `tax`: thuế tạm, chưa có hóa đơn; `edit`: sửa dòng đã ghi. */
export type InvoiceFormMode = "create" | "tax" | "edit";

export const emptyInvoiceForm = (today: string): InvoiceFormState =>
  ({ invoiceNo: "", invoiceDate: today, postingDate: null, net: "", rate: "", vat: "", addVat: false, amountTt: "" });

export interface EditableInvoice {
  invoiceNo: string | null;
  invoiceDate: string | null;
  postingDate: string;
  net: number;
  rate: number;
  vat: number;
  amountTt: number;
}

export function rateChoiceOf(rate: number | "multi" | null): RateChoice {
  if (rate === null) return "";
  return RATE_OPTIONS.find((o) => o.value !== "multi" && Number(o.value) === rate)?.value ?? "multi";
}

const moneyText = (n: number) => (n === 0 ? "" : formatPlain(n));

export function invoiceFormOf(row: EditableInvoice): InvoiceFormState {
  return {
    invoiceNo: row.invoiceNo ?? "", invoiceDate: row.invoiceDate ?? "", postingDate: row.postingDate,
    net: moneyText(row.net), rate: row.net === 0 ? "" : rateChoiceOf(row.rate === 0 && row.vat > 0 ? "multi" : row.rate),
    vat: moneyText(row.vat), addVat: false, amountTt: moneyText(row.amountTt),
  };
}

/** Ô tiền → số; ô trống là 0; NaN khi không đọc được (kể cả «1,000,000» kiểu Anh). */
export const readMoney = (text: string): number => parseNumberText(text, "vn", { money: true }) ?? 0;

/** Chữ hiện lại khi rời ô; không đọc được thì giữ nguyên để người nhập sửa. */
export function tidyMoney(text: string): string {
  const n = readMoney(text);
  return text.trim() === "" || Number.isNaN(n) ? text : formatPlain(n);
}

/** Đổi tiền hàng hoặc thuế suất: VAT tính lại, trừ khi nhiều mức thuế. */
export function withAmounts(state: InvoiceFormState, change: Partial<Pick<InvoiceFormState, "net" | "rate">>): InvoiceFormState {
  const next = { ...state, ...change };
  const net = readMoney(next.net);
  if (next.rate === "" || next.rate === "multi" || Number.isNaN(net)) return next;
  return { ...next, vat: next.net.trim() === "" ? "" : formatPlain(computeInvoiceAmounts({ net, rate: Number(next.rate) }).vat) };
}

export type InvoiceFormErrors = Partial<Record<"invoiceNo" | "invoiceDate" | "net" | "rate" | "vat" | "amountTt", string>>;

const UNREADABLE = "Không đọc được số tiền (vd. 1.250.000)";

/** `initial`: các ô lúc mở hộp thoại sửa; tiền không đổi thì không bắt dòng cũ theo quy tắc mới. */
export function checkInvoiceForm(state: InvoiceFormState, mode: InvoiceFormMode, initial?: InvoiceFormState): InvoiceFormErrors {
  const errors: InvoiceFormErrors = {};
  if (!state.invoiceNo.trim()) errors.invoiceNo = mode === "tax" ? "Nhập số chứng từ, vd. BBĐC 26/12/2026" : "Nhập số hóa đơn";
  if (!state.invoiceDate) errors.invoiceDate = "Chọn ngày";
  const [net, vat, amountTt] = [readMoney(state.net), readMoney(state.vat), readMoney(state.amountTt)];
  if (mode !== "create" && Number.isNaN(amountTt)) errors.amountTt = UNREADABLE;
  if (mode === "tax") {
    if (amountTt === 0) errors.amountTt = "Nhập tiền thuế";
    return errors;
  }
  if (Number.isNaN(net)) errors.net = UNREADABLE;
  else if (mode === "create" && net === 0) errors.net = "Nhập tiền hàng chưa VAT";
  if (net > 0 && state.rate === "") errors.rate = "Chọn thuế suất";
  if (Number.isNaN(vat)) errors.vat = UNREADABLE;
  else if (state.rate === "multi" && net > 0 && state.vat.trim() === "") errors.vat = "Nhập tiền VAT trên hóa đơn";
  const amountsChanged = !initial || state.net !== initial.net || state.vat !== initial.vat || state.amountTt !== initial.amountTt;
  if (mode === "edit" && amountsChanged && net > 0 && amountTt > vat) errors.amountTt = "Không được lớn hơn tiền VAT của hóa đơn";
  return errors;
}

const rateNumber = (rate: RateChoice) => (rate === "" || rate === "multi" ? 0 : Number(rate));

export function invoiceCreateFields(state: InvoiceFormState, mode: "create" | "tax") {
  const tax = mode === "tax";
  const vat = tax ? 0 : readMoney(state.vat);
  return {
    invoiceNo: state.invoiceNo.trim(), invoiceDate: state.invoiceDate, ...(state.postingDate ? { postingDate: state.postingDate } : {}),
    net: tax ? 0 : readMoney(state.net), rate: tax ? 0 : rateNumber(state.rate), vat,
    amountTt: tax ? readMoney(state.amountTt) : state.addVat ? vat : 0,
  };
}

/** Chỉ các ô khác lúc mở. */
export function invoicePatch(initial: InvoiceFormState, state: InvoiceFormState) {
  return {
    ...(state.invoiceNo.trim() !== initial.invoiceNo.trim() ? { invoiceNo: state.invoiceNo.trim() } : {}),
    ...(state.invoiceDate !== initial.invoiceDate ? { invoiceDate: state.invoiceDate } : {}),
    ...(state.postingDate && state.postingDate !== initial.postingDate ? { postingDate: state.postingDate } : {}),
    ...(state.net !== initial.net ? { net: readMoney(state.net) } : {}),
    ...(state.rate !== initial.rate ? { rate: rateNumber(state.rate) } : {}),
    ...(state.vat !== initial.vat ? { vat: readMoney(state.vat) } : {}),
    ...(state.amountTt !== initial.amountTt ? { amountTt: readMoney(state.amountTt) } : {}),
  };
}

/** Dòng chữ dưới ô «Cộng VAT vào nợ thực tế». */
export function taxHint(taxes: readonly Pick<RecordedTax, "text">[]): string {
  if (taxes.length === 0) return "Tháng này chưa có thuế trong nợ thực tế. Nhập mặt hàng Thuế GTGT ở Vật tư ngày, hoặc tick ô này.";
  return `Tháng này đã ghi thuế ${taxes.map((t) => t.text).join("; ")}. Tick ô này sẽ cộng thuế thêm lần nữa.`;
}

/** Nhãn của dòng mới có thuế, chưa có tổng hóa đơn. */
export const taxOnlyLabel = (invoiceNo: string | null): string =>
  /^\s*bb[đd]c/i.test((invoiceNo ?? "").normalize("NFC")) ? "Thuế tạm, chưa có hóa đơn" : "Mới ghi thuế, chưa ghi tổng hóa đơn";
