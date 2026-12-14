/**
 * Kiểu dùng chung của tính năng đối chiếu chi ngân hàng trả NCC trong Hộp tệp AI, và schema của bản đọc sổ
 * (`extraction` của tệp đã bàn giao `bank_reconciliation`). Mọi chuỗi và mảng có trần: bản đọc chứa dòng tiền của
 * công ty nên chỉ giữ các dòng TK 331 (chi, hoàn tiền của NCC, bút toán đảo) và các con số kiểm tra, không giữ cả sổ.
 *
 * Module thuần (zod), dùng ở server và giao diện.
 */

import { z } from "zod";

/** Đổi khi cách đọc sổ hoặc dạng bản đọc đổi: bản đọc cũ phải "Đọc lại tệp". */
export const BANK_LEDGER_PARSER_VERSION = 2;

export const BANK_LEDGER_LIMITS = {
  /** Dòng / cột tối đa của vùng khai báo sheet, kiểm trước khi duyệt ô. */
  sheetRows: 20_000,
  sheetCols: 40,
  payables: 2_000,
  titleChars: 120,
  descChars: 300,
  payeeChars: 120,
  objectCodeChars: 60,
  /** Dòng hoàn tiền / bút toán đảo TK 331 giữ từng dòng. */
  counterEntries: 500,
  accountSummary: 10,
  skipped: 50,
  /** JSON của bản đọc tối đa 2 MB. */
  extractionBytes: 2 * 1024 * 1024,
} as const;

export const BANK_BOOK_KINDS = ["bank_all", "account_detail"] as const;
export type BankBookKind = (typeof BANK_BOOK_KINDS)[number];

export const BANK_BOOK_KIND_LABELS: Record<BankBookKind, string> = {
  bank_all: "Sổ tiền gửi ngân hàng (gộp mọi tài khoản)",
  account_detail: "Sổ chi tiết một tài khoản",
};

/** Nhãn loại sổ hiện cho chủ: "Sổ chi tiết tài khoản" không ghi số tài khoản phủ mọi tài khoản ngân hàng. */
export function bookLabelOf(ledger: { bookKind: BankBookKind; wholeBook: boolean }): string {
  if (ledger.bookKind === "account_detail" && ledger.wholeBook) return "Sổ chi tiết tài khoản (mọi tài khoản ngân hàng)";
  return BANK_BOOK_KIND_LABELS[ledger.bookKind];
}

export type LedgerEncoding = "tcvn3" | "unicode";

/** Kênh chi của một dòng, theo Số CT: UNC / BN → ngân hàng, PC → tiền mặt. */
export type PayableChannel = "bank" | "cash" | "other";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const vnd = z.number().int();

export const bankPayableSchema = z.object({
  /** Dòng Excel (đếm từ 1). */
  row: z.number().int().positive(),
  date: isoDate,
  voucher: z.string().max(40),
  channel: z.enum(["bank", "cash", "other"]),
  /** Phần số đầu của TK đối ứng (vd. "33105"). */
  tk: z.string().max(20),
  amount: vnd.positive(),
  desc: z.string().max(BANK_LEDGER_LIMITS.descChars),
  /** Người nhận (cột "Ông bà") đã giải mã, gộp khoảng trắng, giữ dấu và chữ hoa như tệp; null khi tệp không có cột / ô trống. */
  payee: z.string().max(BANK_LEDGER_LIMITS.payeeChars).nullable(),
  /** Mã đối tượng sau TK đối ứng ("33105:<MÃ>" / "33105.<MÃ>"), đã giải mã; null khi không có. */
  objectCode: z.string().max(BANK_LEDGER_LIMITS.objectCodeChars).nullable(),
}).strict();
export type BankPayable = z.infer<typeof bankPayableSchema>;

/** Dòng TK 331 không phải khoản chi: NCC hoàn tiền (Thu) hoặc bút toán đảo (Chi âm). Số tiền luôn dương. */
export const bankCounterEntrySchema = z.object({
  row: z.number().int().positive(),
  date: isoDate,
  amount: vnd.positive(),
  kind: z.enum(["refund", "reversal"]),
  payee: z.string().max(BANK_LEDGER_LIMITS.payeeChars).nullable(),
  objectCode: z.string().max(BANK_LEDGER_LIMITS.objectCodeChars).nullable(),
}).strict();
export type BankCounterEntry = z.infer<typeof bankCounterEntrySchema>;

export const bankLedgerExtractionSchema = z.object({
  version: z.literal(BANK_LEDGER_PARSER_VERSION),
  bookKind: z.enum(BANK_BOOK_KINDS),
  /** Sổ phủ mọi tài khoản ngân hàng (sổ tiền gửi gộp, "Sổ chi tiết tài khoản" không số tài khoản): bật chiều ngược. */
  wholeBook: z.boolean(),
  /** Tệp có cột người nhận ("Ông bà"). */
  hasPayee: z.boolean(),
  encoding: z.enum(["tcvn3", "unicode"]),
  title: z.string().max(BANK_LEDGER_LIMITS.titleChars),
  periodFrom: isoDate.nullable(),
  periodTo: isoDate.nullable(),
  /** Số dòng bút toán (có ngày hợp lệ). */
  rowCount: z.number().int().nonnegative(),
  totals: z.object({
    declaredThu: vnd.nullable(),
    declaredChi: vnd.nullable(),
    parsedThu: vnd,
    parsedChi: vnd,
    openingBalance: vnd.nullable(),
    closingBalance: vnd.nullable(),
    /** Số ngày mà số dư cuối ngày tính được (đầu kỳ + Thu − Chi) không có trong các số dư hiện ở ngày đó. */
    balanceBreaks: z.number().int().nonnegative(),
  }).strict(),
  /** TK đối ứng có nhiều dòng chi nhất. */
  accountSummary: z.array(z.object({ tk: z.string().max(20), count: z.number().int().positive(), chi: vnd }).strict())
    .max(BANK_LEDGER_LIMITS.accountSummary),
  payables: z.array(bankPayableSchema).max(BANK_LEDGER_LIMITS.payables),
  /** Dòng Thu có TK 331 (NCC hoàn tiền): không đối chiếu. */
  refundCount: z.number().int().nonnegative(),
  /** Dòng Chi âm có TK 331 (bút toán đảo / ghi âm): không đối chiếu. */
  reversalCount: z.number().int().nonnegative(),
  /** Từng dòng hoàn tiền / bút toán đảo TK 331, để nhận ra UNC đã bị trả lại hay đảo. */
  counterEntries: z.array(bankCounterEntrySchema).max(BANK_LEDGER_LIMITS.counterEntries),
  /** Số dòng có diễn giải còn ký tự TCVN3 sót sau khi giải mã. */
  residueRows: z.number().int().nonnegative(),
  skipped: z.array(z.object({ row: z.number().int().positive(), reason: z.string().max(120) }).strict()).max(BANK_LEDGER_LIMITS.skipped),
  skippedCount: z.number().int().nonnegative(),
}).strict();
export type BankLedgerRead = z.infer<typeof bankLedgerExtractionSchema>;
