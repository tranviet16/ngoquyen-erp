/**
 * Khoản thanh toán nhập tay lặp lại một khoản đã ghi từ sổ ngân hàng: cùng NCC (mọi công trình), cùng số tiền TT hoặc
 * HĐ, lệch tối đa 10 ngày. Một luật cho cả hai nơi: hỏi xác nhận lúc nhập tay (`bank-payment-repeat-guard.ts`) và cờ
 * "nghi trùng" của báo cáo đối chiếu sổ ngân hàng (`reconcile-hints.ts`).
 *
 * Chỉ so với dòng có liên kết ngân hàng, không so hai khoản nhập tay với nhau: trả nhiều đợt cùng số tròn cho một NCC
 * là chuyện thường. Module thuần.
 */

import { formatDate, formatNumber } from "@/lib/utils/format";

export const BANK_REPEAT_WINDOW_DAYS = 10;

/** Một khoản `thanh_toan` để so: `day` là số ngày từ 1970-01-01, tiền là VND nguyên. */
export interface PaymentFacts {
  supplierId: number;
  day: number;
  tt: number;
  hd: number;
}

/** Dòng sổ đã ghi từ sổ ngân hàng (liên kết còn sống), theo số liệu hiện tại của dòng. */
export interface BankPaymentRow extends PaymentFacts {
  ledgerId: number;
  batchId: number;
  projectCode: string | null;
}

/** Một lần ghi tay: dòng mới (`id` null) hoặc sửa dòng `id` từ `before` sang `after`. Không phải thanh toán thì null. */
export interface ManualPaymentWrite {
  id: number | null;
  before: PaymentFacts | null;
  after: PaymentFacts | null;
}

const amountsOf = (x: PaymentFacts): number[] => [x.tt, x.hd].filter((a) => a !== 0);

export function repeatsBankPayment(x: PaymentFacts, bank: PaymentFacts): boolean {
  if (x.supplierId !== bank.supplierId || Math.abs(x.day - bank.day) > BANK_REPEAT_WINDOW_DAYS) return false;
  const amounts = amountsOf(x);
  return amountsOf(bank).some((a) => amounts.includes(a));
}

/**
 * Các khoản ngân hàng mà lần ghi này lặp lại. Sửa dòng nhập tay chỉ tính khoản mà trước khi sửa dòng đó chưa trùng (đã
 * xác nhận một lần thì sửa nội dung, số hoá đơn không bị hỏi lại). Lần sửa chính dòng ngân hàng thì phía gọi bỏ qua.
 */
export function newBankRepeats({ before, after }: ManualPaymentWrite, bankRows: readonly BankPaymentRow[]): BankPaymentRow[] {
  if (after === null) return [];
  return bankRows.filter((b) => repeatsBankPayment(after, b) && !(before !== null && repeatsBankPayment(before, b)));
}

/** Số khoản ngân hàng liệt kê tối đa trong một câu hỏi; nhiều hơn thì hỏi tiếp câu sau. */
export const MAX_LISTED_REPEATS = 10;

/** Một khoản ngân hàng bị lặp và số thứ tự các dòng đang ghi lặp lại nó (đếm từ 1 trong lần dán). */
export interface BankRepeat {
  bank: BankPaymentRow;
  rowNos: number[];
}

const dayAndAmount = ({ day, tt, hd }: PaymentFacts): string => {
  const amount = tt !== 0 && hd !== 0 && tt !== hd
    ? `TT ${formatNumber(tt)} đ, HĐ ${formatNumber(hd)} đ`
    : `${formatNumber(tt !== 0 ? tt : hd)} đ`;
  return `ngày ${formatDate(new Date(day * 86_400_000))}, ${amount}`;
};

/**
 * Câu hỏi cho người nhập. `entry`: khoản đang nhập khi chỉ ghi một dòng; null khi dán nhiều dòng (nêu số thứ tự dòng).
 * `remaining`: số khoản chưa liệt kê, sẽ hỏi ở câu sau.
 */
export function describeBankRepeats(listed: readonly BankRepeat[], entry: PaymentFacts | null, remaining: number): string {
  return [
    entry === null
      ? "Có dòng đang dán cùng NCC, cùng số tiền, gần ngày với khoản thanh toán đã ghi từ sổ ngân hàng:"
      : `Khoản đang nhập (${dayAndAmount(entry)}) cùng số tiền, gần ngày với khoản thanh toán của NCC này đã ghi từ sổ ngân hàng:`,
    ...listed.map(({ bank, rowNos }) =>
      `• ${entry === null ? `Dòng ${rowNos.join(", ")} trùng: ` : ""}${dayAndAmount(bank)}`
      + `${bank.projectCode ? `, công trình ${bank.projectCode}` : ""} (lô #${bank.batchId}, dòng sổ #${bank.ledgerId})`),
    ...(remaining > 0 ? [`Còn ${remaining} khoản nữa, sẽ hỏi tiếp sau câu này.`] : []),
    "Nếu là cùng một lần chuyển tiền thì không nhập lại. Cần bổ sung số tiền HĐ thì sửa chính dòng đó.",
  ].join("\n");
}

/** Từ chối ghi vì chưa xác nhận; `ledgerIds` là các dòng ngân hàng nêu trong câu hỏi này, còn phải xác nhận. */
export class BankPaymentRepeatError extends Error {
  readonly code = "bank_repeat" as const;

  constructor(message: string, readonly ledgerIds: number[]) {
    super(message);
    this.name = "BankPaymentRepeatError";
  }
}
