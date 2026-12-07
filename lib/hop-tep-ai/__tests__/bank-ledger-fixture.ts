/**
 * Sổ kế toán TỔNG HỢP cho test (không có tên NCC hay số tiền thật): bố cục giống bản xuất của phần mềm kế toán —
 * dòng 1 tên công ty, dòng 2 tiêu đề, dòng 3 số dư đầu, dòng 5 tên cột, dòng 6–9 dư đầu / tổng phát sinh / dư cuối /
 * dòng trống, rồi các bút toán và 3 dòng ký tên. Chữ có thể mã hóa TCVN3 bằng `encodeTcvn3`.
 */
import * as XLSX from "xlsx";
import { TCVN3_TO_UNICODE } from "@/lib/text/tcvn3";

const UNICODE_TO_TCVN3 = new Map([...TCVN3_TO_UNICODE].map(([code, letter]) => [letter, code]));

/** Unicode → TCVN3 (chữ hoa có dấu dùng mã của chữ thường, như font .VnTimeH). */
export function encodeTcvn3(s: string): string {
  let out = "";
  for (const c of s.normalize("NFC")) out += UNICODE_TO_TCVN3.get(c) ?? UNICODE_TO_TCVN3.get(c.toLowerCase()) ?? c;
  return out;
}

export interface LedgerEntry {
  /** "dd/mm/yyyy" (bản xuất có khoảng trắng đầu), hoặc giá trị ô bất kỳ. */
  date: unknown;
  voucher?: string;
  desc: string;
  tk: string | number;
  thu?: unknown;
  chi?: unknown;
}

export interface LedgerFixture {
  encoding?: "tcvn3" | "unicode";
  title?: string;
  opening?: number;
  entries: LedgerEntry[];
  /** Ghi đè tổng phát sinh khai báo / số dư cuối khai báo (mặc định: đúng). */
  declaredThu?: number;
  declaredChi?: number;
  closing?: number;
  /** Số dòng trống chèn trước dòng tiêu đề cột. */
  headerOffset?: number;
  /** Bỏ một cột (theo tên Unicode, vd "Chi"). */
  dropColumn?: string;
  /** Xóa bút toán thứ i SAU KHI đã tính số dư lũy kế (giả lập tệp bị sửa). */
  deleteEntryAfterBalances?: number;
}

const HEADERS = ["Ngày", "Số CT", "Diễn giải", "Tài khoản", "Thu NT", "Chi NT", "Tỷ giá", "Thu", "Chi", "Số dư", "Số dư NT"];
const BLANK_DATE = "   /  /    ";
const asNumber = (v: unknown) => (typeof v === "number" ? v : 0);

export function ledgerRows(f: LedgerFixture): unknown[][] {
  const enc = (s: string) => (f.encoding === "unicode" ? s : encodeTcvn3(s));
  const opening = f.opening ?? 500_000_000;
  let running = opening;
  let totalThu = 0;
  let totalChi = 0;
  let body = f.entries.map((e) => {
    totalThu += asNumber(e.thu);
    totalChi += asNumber(e.chi);
    running += asNumber(e.thu) - asNumber(e.chi);
    return [e.date, e.voucher ?? "UNC", enc(e.desc), e.tk, 0, 0, 0, e.thu ?? 0, e.chi ?? 0, running, 0];
  });
  const closing = running;
  if (f.deleteEntryAfterBalances !== undefined) {
    const removed = f.entries[f.deleteEntryAfterBalances];
    totalThu -= asNumber(removed.thu);
    totalChi -= asNumber(removed.chi);
    body = body.filter((_, i) => i !== f.deleteEntryAfterBalances);
  }
  const rows: unknown[][] = [
    [enc("Công ty cổ phần xây dựng mẫu")],
    [enc(f.title ?? "Sổ tiền gửi Ngân hàng") + "         "],
    ["", "", "", "", "", "", "", "", "", enc("Số dư đầu ngày :"), opening],
    [],
    ...Array.from({ length: f.headerOffset ?? 0 }, () => []),
    HEADERS.map(enc),
    [BLANK_DATE, "", enc("Dư nợ đầu ngày"), "", 0, 0, 0, opening, 0, 0, 0],
    [BLANK_DATE, "", enc("Tổng ps"), "", 0, 0, 0, f.declaredThu ?? totalThu, f.declaredChi ?? totalChi, 0, 0],
    [BLANK_DATE, "", enc("Dư nợ cuối ngày"), "", 0, 0, 0, f.closing ?? (f.deleteEntryAfterBalances === undefined ? closing : opening + totalThu - totalChi), 0, 0, 0],
    [BLANK_DATE, "", "", "", 0, 0, 0, 0, 0, 0, 0],
    ...body,
    [],
    ["                              "],
    [enc("Người lập biểu")],
    [enc("(Ký, họ tên)")],
  ];
  if (f.dropColumn) {
    const idx = HEADERS.indexOf(f.dropColumn);
    const headerAt = 4 + (f.headerOffset ?? 0);
    rows[headerAt] = rows[headerAt].map((v, i) => (i === idx ? "" : v));
  }
  return rows;
}

export function ledgerWorkbook(f: LedgerFixture): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(ledgerRows(f));
  const last = ledgerRows(f).length - 1;
  ws["!merges"] = [XLSX.utils.decode_range("A2:K2"), XLSX.utils.decode_range(`A${last}:K${last}`), XLSX.utils.decode_range(`A${last + 1}:K${last + 1}`)];
  XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "Sheet2");
  return wb;
}

export function ledgerBuffer(f: LedgerFixture): Buffer {
  return XLSX.write(ledgerWorkbook(f), { type: "buffer", bookType: "xlsx" }) as Buffer;
}

/** Vài bút toán tiêu biểu: trả NCC qua UNC, phí ngân hàng, thuế, nộp tiền mặt vào tài khoản. */
export const SAMPLE_ENTRIES: LedgerEntry[] = [
  { date: " 03/01/2026", voucher: "UNC", desc: "Phí quản lý tài khoản tháng 01/2026", tk: 6428, chi: 22_000 },
  { date: " 05/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - DA Trại Chuối (GĐ 1)", tk: 33105, chi: 120_000_000 },
  { date: " 05/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - GT số 18 - đường nối đến Cầu Tiên Thanh", tk: "33105", chi: 45_678_900 },
  { date: " 06/01/2026", voucher: "PC07", desc: "Nộp tiền mặt vào TK tiền gửi ngân hàng", tk: "1111", thu: 300_000_000 },
  { date: " 07/01/2026", voucher: "UNC", desc: "Nộp tiền điện tháng 12 - dự án Trại Chuối", tk: 33105, chi: 3_456_000 },
];
