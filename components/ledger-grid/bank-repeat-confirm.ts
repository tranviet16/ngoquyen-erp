/**
 * Hỏi người nhập khi máy chủ từ chối một khoản thanh toán vì lặp lại khoản đã ghi từ sổ ngân hàng (`code: "bank_repeat"`,
 * `lib/cong-no-vt/bank-payment-repeat-guard.ts`): đồng ý thì ghi lại kèm đúng các dòng sổ đã xem, không thì không ghi gì.
 */

type BankRepeatRefusal = { ok: false; message: string; code: "bank_repeat"; bankLedgerIds: number[] };

function isBankRepeatRefusal(value: unknown): value is BankRepeatRefusal {
  const v = value as Partial<BankRepeatRefusal> | null;
  return typeof v === "object" && v !== null && v.ok === false && v.code === "bank_repeat" && Array.isArray(v.bankLedgerIds);
}

/** Người nhập chọn không ghi. */
export class BankRepeatCancelled extends Error {
  constructor() {
    super("Chưa lưu: khoản này đã được ghi từ sổ ngân hàng.");
    this.name = "BankRepeatCancelled";
  }
}

/**
 * Trả hàm chạy một lần ghi với danh sách đã xác nhận; `ask` hỏi người nhập (`useBankRepeatDialog`). Mỗi câu hỏi chỉ nêu
 * các khoản chưa xác nhận, nên danh sách được cộng dồn. Danh sách được giữ giữa các lần gọi, nên hỏi thêm chuyện khác
 * (kỳ khoá) rồi ghi lại thì không hỏi lại các khoản đã đồng ý. Không đồng ý thì ném `BankRepeatCancelled`.
 */
export function createBankRepeatConfirm(ask: (message: string) => Promise<boolean>) {
  let confirmed: number[] = [];
  return async function run<R>(write: (confirmedBankLedgerIds: number[]) => Promise<R>): Promise<R> {
    for (;;) {
      const result = await write(confirmed);
      if (!isBankRepeatRefusal(result)) return result;
      if (!(await ask(result.message))) throw new BankRepeatCancelled();
      confirmed = [...confirmed, ...result.bankLedgerIds];
    }
  };
}
