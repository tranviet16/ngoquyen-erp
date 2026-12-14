/**
 * Nhận diện sổ kế toán xuất từ phần mềm kế toán (sổ tiền gửi ngân hàng, sổ chi tiết tài khoản) trên phần đầu
 * workbook mà Hộp tệp AI đã đọc (`readWorkbookHead`, tối đa 61 dòng). Không dùng AI.
 *
 *   1. Mã hóa chọn MỘT LẦN cho cả tệp, theo ký tự chỉ TCVN3 mới có (không thử giải mã rồi so tiêu đề: "Sổ chi tiết
 *      TK" và các tên cột không đổi khi giải mã, nên cách đó gắn nhầm tệp Unicode là TCVN3 và làm hỏng diễn giải).
 *   2. Loại sổ theo tiêu đề ở 5 dòng đầu: "Sổ tiền gửi Ngân hàng" → `bank_all`; "Sổ chi tiết TK…" và "Sổ chi tiết tài
 *      khoản" → `account_detail`. Sổ phủ mọi tài khoản ngân hàng (`wholeBook`): sổ tiền gửi gộp, và "Sổ chi tiết tài
 *      khoản" không ghi số tài khoản ở tiêu đề (kế toán xuất cả TK 112).
 *   3. Cột tìm theo TÊN (sau giải mã, bỏ dấu) trong 15 dòng đầu, không theo vị trí; mỗi cột có vài cách gọi (mẫu cũ
 *      "Tài khoản / Thu / Chi", mẫu mới "TK đối ứng / PS nợ / PS có"). Cột "Ông bà" (người nhận) và "Số dư" không bắt buộc.
 *
 * Chỉ đọc ô thật của sheet đầu (không duyệt theo vùng khai báo `!ref`), tối đa 61 dòng × 40 cột. Hàm thuần.
 */

import * as XLSX from "xlsx";
import { normHeader } from "@/lib/import/adapters/excel-utils";
import { countTcvn3Codes, countVietnameseUnicode, decodeTcvn3 } from "@/lib/text/tcvn3";
import type { WorkbookHead } from "../excel-signature";
import { BANK_LEDGER_LIMITS, type BankBookKind, type LedgerEncoding } from "./bank-reconcile-types";

const HEAD_SCAN_ROWS = 61;
const HEADER_SCAN_ROWS = 15;
const TITLE_SCAN_ROWS = 5;

/** Các cách gọi của mỗi cột (đã bỏ dấu, chữ thường) → khóa. `balance` và `payee` không bắt buộc. */
const COLUMN_NAMES = {
  date: ["ngay"],
  voucher: ["so ct"],
  desc: ["dien giai"],
  account: ["tai khoan", "tk doi ung"],
  thu: ["thu", "ps no"],
  chi: ["chi", "ps co"],
  balance: ["so du"],
  payee: ["ong ba"],
} as const satisfies Record<string, readonly string[]>;
export type LedgerColumn = keyof typeof COLUMN_NAMES;
const REQUIRED_COLUMNS: readonly LedgerColumn[] = ["date", "voucher", "desc", "account", "thu", "chi"];

/** Nhãn cột hiện cho chủ khi tệp giống sổ kế toán mà thiếu cột (nêu cả hai cách gọi). */
export const COLUMN_LABELS: Record<LedgerColumn, string> = {
  date: "Ngày", voucher: "Số CT", desc: "Diễn giải", account: "Tài khoản / TK đối ứng", thu: "Thu / PS nợ", chi: "Chi / PS có",
  balance: "Số dư", payee: "Ông bà",
};

/** Các khóa mà một tên cột (đã chuẩn hóa) là một cách gọi. */
const columnsNamed = (name: string): LedgerColumn[] =>
  (Object.entries(COLUMN_NAMES) as [LedgerColumn, readonly string[]][]).filter(([, names]) => names.includes(name)).map(([key]) => key);

export interface BankLedgerLayout {
  bookKind: BankBookKind;
  /** Sổ phủ mọi tài khoản ngân hàng (chiều ngược "ERP có, sổ không có" có nghĩa). */
  wholeBook: boolean;
  encoding: LedgerEncoding;
  /** Tiêu đề nguyên văn sau giải mã (≤ 120 ký tự). */
  title: string;
  sheetName: string;
  /** Dòng tiêu đề cột, tính từ đầu vùng `!ref` (0 = dòng đầu). */
  headerRow: number;
  /** Cột của từng tên, tính từ cột đầu vùng `!ref`; `balance` / `payee` null khi tệp không có cột Số dư / Ông bà. */
  columns: Record<Exclude<LedgerColumn, "balance" | "payee">, number> & { balance: number | null; payee: number | null };
}

export type BankLedgerHeadInspection =
  | { kind: "layout"; layout: BankLedgerLayout }
  /** Tiêu đề giống sổ kế toán nhưng thiếu cột bắt buộc. */
  | { kind: "missing_columns"; title: string; missing: string[] }
  | null;

/** Chữ của các ô thật trong `maxRows` dòng × `maxCols` cột đầu của một sheet (giá trị thô, giữ U+00AD). */
export function readHeadMatrix(ws: XLSX.WorkSheet | undefined, maxRows: number, maxCols: number): string[][] {
  const ref = ws?.["!ref"];
  if (!ws || !ref) return [];
  const range = XLSX.utils.decode_range(ref);
  const rows: string[][] = [];
  const visit = (r: number, c: number, cell: XLSX.CellObject | undefined) => {
    if (!cell || cell.v === undefined || cell.v === null) return;
    const rr = r - range.s.r;
    const cc = c - range.s.c;
    if (rr < 0 || cc < 0 || rr >= maxRows || cc >= maxCols || r > range.e.r || c > range.e.c) return;
    const text = typeof cell.v === "string" ? cell.v : XLSX.utils.format_cell(cell);
    (rows[rr] ??= [])[cc] = text;
  };
  const dense = (ws as { "!data"?: (XLSX.CellObject | undefined)[][] })["!data"];
  if (dense) {
    dense.forEach((cells, r) => cells?.forEach((cell, c) => visit(r, c, cell)));
  } else {
    for (const key of Object.keys(ws)) {
      if (key.startsWith("!")) continue;
      const { r, c } = XLSX.utils.decode_cell(key);
      visit(r, c, ws[key] as XLSX.CellObject);
    }
  }
  return Array.from({ length: rows.length }, (_, r) => Array.from({ length: rows[r]?.length ?? 0 }, (_, c) => rows[r]?.[c] ?? ""));
}

/**
 * Mã hóa của cả tệp: `tcvn3` khi chữ có mã TCVN3 (ký tự Latin-1 mà chữ Unicode đúng không dùng) nhiều hơn chữ
 * tiếng Việt chỉ Unicode mới có. Một ký hiệu lạc (×, ·) trong tệp Unicode không lật được kết quả.
 */
export function detectEncoding(texts: readonly string[]): LedgerEncoding {
  let codes = 0;
  let unicode = 0;
  for (const t of texts) {
    codes += countTcvn3Codes(t);
    unicode += countVietnameseUnicode(t);
  }
  return codes > 0 && codes > unicode ? "tcvn3" : "unicode";
}

export const ledgerText = (encoding: LedgerEncoding, s: string): string => (encoding === "tcvn3" ? decodeTcvn3(s) : s);

const WHOLE_ACCOUNT_DETAIL = "so chi tiet tai khoan";

function bookOf(normalizedTitle: string): { bookKind: BankBookKind; wholeBook: boolean } | null {
  if (normalizedTitle.includes("so tien gui ngan hang")) return { bookKind: "bank_all", wholeBook: true };
  if (normalizedTitle.startsWith("so chi tiet tk")) return { bookKind: "account_detail", wholeBook: false };
  if (normalizedTitle.startsWith(WHOLE_ACCOUNT_DETAIL)) {
    // "Sổ chi tiết tài khoản 1121A" là sổ một tài khoản; không có số tài khoản thì là cả TK 112.
    return { bookKind: "account_detail", wholeBook: !/\d/.test(normalizedTitle.slice(WHOLE_ACCOUNT_DETAIL.length)) };
  }
  return null;
}

export function inspectBankLedgerHead(head: WorkbookHead): BankLedgerHeadInspection {
  const sheetName = head.sheetNames[0];
  if (!sheetName) return null;
  const matrix = readHeadMatrix(head.workbook.Sheets[sheetName], HEAD_SCAN_ROWS, BANK_LEDGER_LIMITS.sheetCols);
  const encoding = detectEncoding(matrix.flat());
  const text = (s: string) => ledgerText(encoding, s);

  let title: string | null = null;
  let book: { bookKind: BankBookKind; wholeBook: boolean } | null = null;
  for (const row of matrix.slice(0, TITLE_SCAN_ROWS)) {
    for (const cell of row) {
      book = bookOf(normHeader(text(cell)));
      if (book) {
        title = text(cell).replace(/\s+/g, " ").trim().slice(0, BANK_LEDGER_LIMITS.titleChars);
        break;
      }
    }
    if (book) break;
  }
  if (!book || title === null) return null;

  let best: { row: number; found: Partial<Record<LedgerColumn, number>> } | null = null;
  for (let r = 0; r < Math.min(matrix.length, HEADER_SCAN_ROWS); r++) {
    const found: Partial<Record<LedgerColumn, number>> = {};
    (matrix[r] ?? []).forEach((cell, c) => {
      for (const key of columnsNamed(normHeader(text(cell)))) {
        if (found[key] === undefined) found[key] = c;
      }
    });
    if (!best || Object.keys(found).length > Object.keys(best.found).length) best = { row: r, found };
  }
  const found = best?.found ?? {};
  const missing = REQUIRED_COLUMNS.filter((k) => found[k] === undefined);
  if (!best || missing.length > 0) return { kind: "missing_columns", title, missing: missing.map((k) => COLUMN_LABELS[k]) };
  return {
    kind: "layout",
    layout: {
      bookKind: book.bookKind, wholeBook: book.wholeBook, encoding, title, sheetName, headerRow: best.row,
      columns: {
        date: found.date!, voucher: found.voucher!, desc: found.desc!, account: found.account!, thu: found.thu!, chi: found.chi!,
        balance: found.balance ?? null, payee: found.payee ?? null,
      },
    },
  };
}

/** Bố cục sổ kế toán đọc được, hoặc null (không phải sổ kế toán, hay thiếu cột). */
export function detectBankLedger(head: WorkbookHead): BankLedgerLayout | null {
  const r = inspectBankLedgerHead(head);
  return r?.kind === "layout" ? r.layout : null;
}
