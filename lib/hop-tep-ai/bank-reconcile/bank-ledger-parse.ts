/**
 * Đọc một sổ kế toán (bố cục đã nhận diện ở `bank-ledger-layout.ts`) thành bản đọc có trần: chỉ giữ các dòng chi
 * TK 331 (trả NCC) kèm người nhận và mã đối tượng, các dòng hoàn tiền / bút toán đảo TK 331, cùng các con số để kiểm
 * tệp đọc đủ — tổng phát sinh khai báo và số dư (đầu kỳ + Thu − Chi = cuối kỳ, và số dư lũy kế cuối mỗi ngày khớp khi
 * tệp có cột số dư).
 *
 * TK đối ứng của mẫu mới mang mã đối tượng ("33105:<MÃ>" hoặc "33105.<MÃ>"): ô được giải mã theo mã chữ của tệp
 * TRƯỚC khi tách, vì mã có chữ "Đ" (TCVN3 lưu là "§").
 *
 * Số dư cuối ngày, không phải từng dòng: phần mềm kế toán hiện các dòng trong một ngày theo thứ tự khác thứ tự nó
 * tính số dư lũy kế (đã kiểm trên tệp thật: mọi ngày đều là một hoán vị đúng, nhưng hàng chục dòng lệch nếu so từng
 * dòng). Số dư cuối ngày tính được luôn nằm trong các số dư hiện ở ngày đó; một dòng bị xóa làm lệch ngày đó và
 * mọi ngày sau.
 *
 * Chi phí đọc tỷ lệ với số ô thật: vùng khai báo `!ref` quá 20.000 dòng hoặc 40 cột bị từ chối TRƯỚC khi duyệt ô,
 * và chỉ ô ở các cột đã nhận diện được xét. Kênh chi của từng dòng lấy từ Số CT, không suy từ tiêu đề sổ.
 *
 * Hàm thuần; ném Error tiếng Việt khi tệp vượt trần.
 */

import * as XLSX from "xlsx";
import { normHeader } from "@/lib/import/adapters/excel-utils";
import { countResidue } from "@/lib/text/tcvn3";
import { readWorkbookHead } from "../excel-signature";
import { inspectBankLedgerHead, ledgerText, type BankLedgerLayout, type LedgerColumn } from "./bank-ledger-layout";
import {
  BANK_LEDGER_LIMITS, BANK_LEDGER_PARSER_VERSION, type BankCounterEntry, type BankLedgerRead, type BankPayable, type PayableChannel,
} from "./bank-reconcile-types";

export const LEDGER_TOO_LARGE = "Sổ quá dài — xuất từng năm (tối đa 20.000 dòng, 40 cột, 2.000 khoản chi TK 331, 500 dòng hoàn tiền / đảo TK 331)";

type Cells = Partial<Record<LedgerColumn, XLSX.CellObject>>;

/** Ô của các cột đã nhận diện, theo dòng (chỉ dòng sau dòng tiêu đề cột). */
function collectCells(ws: XLSX.WorkSheet, layout: BankLedgerLayout, range: XLSX.Range): Map<number, Cells> {
  const byCol = new Map<number, LedgerColumn>();
  for (const [key, col] of Object.entries(layout.columns) as [LedgerColumn, number | null][]) {
    if (col !== null) byCol.set(range.s.c + col, key);
  }
  const firstRow = range.s.r + layout.headerRow + 1;
  const rows = new Map<number, Cells>();
  const visit = (r: number, c: number, cell: XLSX.CellObject | undefined) => {
    const key = byCol.get(c);
    if (!cell || key === undefined || r < firstRow || r > range.e.r) return;
    const row = rows.get(r) ?? {};
    row[key] = cell;
    rows.set(r, row);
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
  return rows;
}

const pad = (n: number) => String(n).padStart(2, "0");

function isoOf(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Ngày của ô: chuỗi `dd/mm/yyyy` (bỏ khoảng trắng đầu) hoặc ô ngày thật. `invalid` khi có dạng ngày mà sai lịch. */
type DateRead = { kind: "date"; iso: string } | { kind: "invalid"; text: string } | { kind: "none" };

function readDate(cell: XLSX.CellObject | undefined): DateRead {
  if (!cell || cell.v === undefined || cell.v === null) return { kind: "none" };
  if (cell.t === "d" && cell.v instanceof Date) {
    const iso = isoOf(cell.v.getFullYear(), cell.v.getMonth() + 1, cell.v.getDate());
    return iso ? { kind: "date", iso } : { kind: "invalid", text: String(cell.v) };
  }
  if (cell.t === "n" && typeof cell.v === "number" && cell.z && XLSX.SSF.is_date(cell.z)) {
    const p = XLSX.SSF.parse_date_code(cell.v);
    const iso = p ? isoOf(p.y, p.m, p.d) : null;
    return iso ? { kind: "date", iso } : { kind: "invalid", text: String(cell.v) };
  }
  const text = String(cell.v).trim();
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (m) {
    const iso = isoOf(Number(m[3]), Number(m[2]), Number(m[1]));
    return iso ? { kind: "date", iso } : { kind: "invalid", text };
  }
  return /\d/.test(text) ? { kind: "invalid", text: text.slice(0, 20) } : { kind: "none" };
}

/** Số tiền VND nguyên: số (kể cả âm) hoặc chuỗi chỉ có chữ số, dấu chấm (phân cách nghìn) và dấu trừ. */
function readAmount(cell: XLSX.CellObject | undefined): number | null {
  if (!cell || cell.v === undefined || cell.v === null || cell.v === "") return 0;
  if (typeof cell.v === "number") return Number.isFinite(cell.v) ? Math.round(cell.v) : null;
  const text = String(cell.v).trim();
  if (text === "") return 0;
  if (!/^-?[\d.]+$/.test(text)) return null;
  const n = Number(text.replace(/\./g, ""));
  return Number.isFinite(n) ? Math.round(n) : null;
}

const cellText = (cell: XLSX.CellObject | undefined): string =>
  !cell || cell.v === undefined || cell.v === null ? "" : typeof cell.v === "number" ? String(Math.trunc(cell.v)) : String(cell.v).trim();

export function channelOf(voucher: string): PayableChannel {
  const v = voucher.trim().toUpperCase();
  if (v.startsWith("UNC") || v.startsWith("BN")) return "bank";
  if (v.startsWith("PC")) return "cash";
  return "other";
}

/** TK đối ứng phải trả người bán (331x), không gồm thuế GTGT phải nộp (3331x). */
export const isPayableAccount = (tk: string): boolean => tk.startsWith("331") && !tk.startsWith("3331");

const COUNTER_ACCOUNT = /^(\d+)\s*(?:[:.]\s*([\s\S]*))?$/;

/**
 * Tách ô TK đối ứng (đã giải mã) thành phần số và mã đối tượng: "33105:CT.A" → 33105 / "CT.A" (mã giữ mọi dấu chấm
 * sau dấu tách đầu tiên). Ô không bắt đầu bằng số thì giữ nguyên (cắt 20 ký tự), không có mã.
 */
export function splitCounterAccount(text: string): { tk: string; objectCode: string | null } {
  const m = COUNTER_ACCOUNT.exec(text.trim());
  if (!m) return { tk: text.trim().slice(0, 20), objectCode: null };
  const code = (m[2] ?? "").trim();
  return { tk: m[1].slice(0, 20), objectCode: code === "" ? null : code.slice(0, BANK_LEDGER_LIMITS.objectCodeChars) };
}

/** Chữ một ô đã giải mã, gộp khoảng trắng; null khi trống. */
const nameText = (s: string, max: number): string | null => {
  const t = s.replace(/\s+/g, " ").trim();
  return t === "" ? null : t.slice(0, max);
};

/** Dòng nhãn ở đầu sổ: số dư đầu kỳ, tổng phát sinh, số dư cuối kỳ (không có ngày). */
function labelOf(desc: string): "opening" | "totals" | "closing" | null {
  const n = normHeader(desc);
  if (/^du (no|co) dau/.test(n) || n.startsWith("so du dau")) return "opening";
  if (n.startsWith("tong ps") || n.startsWith("tong phat sinh") || n.startsWith("cong phat sinh")) return "totals";
  if (/^du (no|co) cuoi/.test(n) || n.startsWith("so du cuoi")) return "closing";
  return null;
}

export function parseBankLedger(workbook: XLSX.WorkBook, layout: BankLedgerLayout): BankLedgerRead {
  const ws = workbook.Sheets[layout.sheetName];
  const ref = ws?.["!ref"];
  if (!ws || !ref) throw new Error("Sheet đầu của sổ trống");
  const range = XLSX.utils.decode_range(ref);
  if (range.e.r - range.s.r + 1 > BANK_LEDGER_LIMITS.sheetRows || range.e.c - range.s.c + 1 > BANK_LEDGER_LIMITS.sheetCols) {
    throw new Error(LEDGER_TOO_LARGE);
  }
  const text = (s: string) => ledgerText(layout.encoding, s);
  const rows = collectCells(ws, layout, range);

  let declaredThu: number | null = null;
  let declaredChi: number | null = null;
  let openingBalance: number | null = null;
  let closingBalance: number | null = null;
  let parsedThu = 0;
  let parsedChi = 0;
  /** Mỗi ngày: Thu − Chi của ngày và các số dư lũy kế hiện trên các dòng của ngày. */
  const days = new Map<string, { net: number; balances: Set<number> }>();
  let rowCount = 0;
  let refundCount = 0;
  let reversalCount = 0;
  const counterEntries: BankCounterEntry[] = [];
  let residueRows = 0;
  let periodFrom: string | null = null;
  let periodTo: string | null = null;
  const payables: BankPayable[] = [];
  const skipped: BankLedgerRead["skipped"] = [];
  let skippedCount = 0;
  const byAccount = new Map<string, { count: number; chi: number }>();
  const skip = (row: number, reason: string) => {
    skippedCount++;
    if (skipped.length < BANK_LEDGER_LIMITS.skipped) skipped.push({ row, reason: reason.slice(0, 120) });
  };

  for (const r of [...rows.keys()].sort((a, b) => a - b)) {
    const cells = rows.get(r)!;
    const excelRow = r + 1;
    const desc = text(String(cells.desc?.v ?? "")).replace(/\s+$/u, "").trim();
    const thu = readAmount(cells.thu);
    const chi = readAmount(cells.chi);
    const date = readDate(cells.date);

    if (date.kind !== "date") {
      const label = labelOf(desc);
      if (label) {
        const net = thu !== null && chi !== null ? thu - chi : null;
        if (label === "opening") openingBalance = net;
        else if (label === "closing") closingBalance = net;
        else {
          declaredThu = thu;
          declaredChi = chi;
        }
        continue;
      }
      if ((thu ?? 1) !== 0 || (chi ?? 1) !== 0) skip(excelRow, date.kind === "invalid" ? `Ngày không hợp lệ: ${date.text}` : "Có số tiền mà không có ngày");
      continue;
    }
    if (thu === null || chi === null) {
      skip(excelRow, "Số tiền Thu / Chi không đọc được");
      continue;
    }

    rowCount++;
    if (periodFrom === null || date.iso < periodFrom) periodFrom = date.iso;
    if (periodTo === null || date.iso > periodTo) periodTo = date.iso;
    parsedThu += thu;
    parsedChi += chi;
    const day = days.get(date.iso) ?? { net: 0, balances: new Set<number>() };
    day.net += thu - chi;
    if (cells.balance && typeof cells.balance.v === "number") day.balances.add(Math.round(cells.balance.v));
    days.set(date.iso, day);
    if (countResidue(desc) > 0) residueRows++;

    const { tk, objectCode } = splitCounterAccount(text(cellText(cells.account)));
    if (chi > 0) {
      const acc = byAccount.get(tk) ?? { count: 0, chi: 0 };
      acc.count++;
      acc.chi += chi;
      byAccount.set(tk, acc);
    }
    if (!isPayableAccount(tk)) continue;
    const payee = nameText(text(cellText(cells.payee)), BANK_LEDGER_LIMITS.payeeChars);
    // Hoàn tiền (Thu) và Chi âm (bút toán đảo / ghi âm) không đối chiếu như một khoản trả; giữ từng dòng để trang cảnh
    // báo và để nhận ra UNC đã bị trả lại hay đảo, không bỏ im lặng.
    const counter = (amount: number, kind: BankCounterEntry["kind"]) => {
      if (counterEntries.length >= BANK_LEDGER_LIMITS.counterEntries) throw new Error(LEDGER_TOO_LARGE);
      counterEntries.push({ row: excelRow, date: date.iso, amount, kind, payee, objectCode });
    };
    if (thu > 0) {
      refundCount++;
      counter(thu, "refund");
    }
    if (chi < 0) {
      reversalCount++;
      counter(-chi, "reversal");
    }
    if (chi <= 0) continue;
    if (payables.length >= BANK_LEDGER_LIMITS.payables) throw new Error(LEDGER_TOO_LARGE);
    const voucher = cellText(cells.voucher).slice(0, 40);
    payables.push({
      row: excelRow, date: date.iso, voucher, channel: channelOf(voucher), tk, amount: chi,
      desc: desc.slice(0, BANK_LEDGER_LIMITS.descChars), payee, objectCode,
    });
  }

  let balanceBreaks = 0;
  if (openingBalance !== null) {
    let running = openingBalance;
    for (const iso of [...days.keys()].sort()) {
      const day = days.get(iso)!;
      running += day.net;
      if (day.balances.size > 0 && !day.balances.has(running)) balanceBreaks++;
    }
  }

  const accountSummary = [...byAccount.entries()]
    .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, BANK_LEDGER_LIMITS.accountSummary)
    .map(([tk, v]) => ({ tk: tk.slice(0, 20), count: v.count, chi: v.chi }));

  return {
    version: BANK_LEDGER_PARSER_VERSION,
    bookKind: layout.bookKind,
    wholeBook: layout.wholeBook,
    hasPayee: layout.columns.payee !== null,
    encoding: layout.encoding,
    title: layout.title,
    periodFrom,
    periodTo,
    rowCount,
    totals: { declaredThu, declaredChi, parsedThu, parsedChi, openingBalance, closingBalance, balanceBreaks },
    accountSummary,
    payables,
    refundCount,
    reversalCount,
    counterEntries,
    residueRows,
    skipped,
    skippedCount,
  };
}

/**
 * Nhận diện rồi đọc cả sổ từ byte của tệp (nơi gọi đã cho tệp qua `checkXlsxZip`). Ném Error tiếng Việt khi tệp
 * không phải sổ kế toán, thiếu cột, hoặc vượt trần.
 */
export function readBankLedgerBuffer(buf: Buffer): { layout: BankLedgerLayout; read: BankLedgerRead } {
  let inspection;
  try {
    inspection = inspectBankLedgerHead(readWorkbookHead(buf));
  } catch {
    throw new Error("Không đọc được nội dung workbook Excel");
  }
  if (inspection === null) throw new Error("Tệp không còn là sổ kế toán (sổ tiền gửi ngân hàng / sổ chi tiết TK)");
  if (inspection.kind === "missing_columns") throw new Error(`Giống sổ kế toán nhưng thiếu cột: ${inspection.missing.join(", ")}`);
  let workbook: XLSX.WorkBook;
  try {
    // cellNF giữ định dạng số của ô (`z`): thiếu nó, ô ngày thật chỉ còn số sê-ri và mọi dòng bị bỏ vì "ngày không hợp lệ".
    workbook = XLSX.read(buf, { type: "buffer", sheets: [inspection.layout.sheetName], cellNF: true });
  } catch {
    throw new Error("Không đọc được nội dung workbook Excel");
  }
  return { layout: inspection.layout, read: parseBankLedger(workbook, inspection.layout) };
}

const fmt = (n: number) => n.toLocaleString("vi-VN");

/**
 * Các phép kiểm tệp đọc đủ bị lệch, thành câu báo cho chủ (rỗng = khớp). Bàn giao bị từ chối khi có câu nào.
 */
export function ledgerCheckFailures(read: BankLedgerRead): string[] {
  const t = read.totals;
  const out: string[] = [];
  if (t.declaredThu === null || t.declaredChi === null) {
    out.push("Không thấy dòng Tổng phát sinh của sổ");
  } else if (t.declaredThu !== t.parsedThu || t.declaredChi !== t.parsedChi) {
    out.push(`Tổng phát sinh lệch: sổ ghi Thu ${fmt(t.declaredThu)} / Chi ${fmt(t.declaredChi)}, đọc được Thu ${fmt(t.parsedThu)} / Chi ${fmt(t.parsedChi)}`);
  }
  if (t.openingBalance === null || t.closingBalance === null) {
    out.push("Không thấy dòng số dư đầu kỳ / cuối kỳ của sổ");
  } else if (t.openingBalance + t.parsedThu - t.parsedChi !== t.closingBalance) {
    out.push(`Số dư lệch: đầu kỳ ${fmt(t.openingBalance)} + Thu − Chi = ${fmt(t.openingBalance + t.parsedThu - t.parsedChi)}, sổ ghi cuối kỳ ${fmt(t.closingBalance)}`);
  }
  if (t.balanceBreaks > 0) out.push(`Số dư cuối ngày không khớp ở ${t.balanceBreaks} ngày (tệp có thể đã bị sửa hoặc xóa dòng)`);
  return out;
}
