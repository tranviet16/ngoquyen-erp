/**
 * Bản CSV của một workbook Excel để máy đọc (CLI không đọc được .xlsx) đọc; mỗi ô gộp xuống một dòng. Hàm thuần.
 *
 *   - Phân loại (`CSV_LIMITS`): tối đa 10 sheet × 60 dòng × 30 cột và 200 KB; workbook đầu vào đã được đọc với
 *     `sheetRows` giới hạn (excel-signature.ts) — chỉ để biết tài liệu là loại gì.
 *   - Đọc chi tiết (`DETAIL_CSV_LIMITS`, chỉ loại tài liệu cho phép đọc Excel, vd. báo giá NCC): đọc cả workbook sau
 *     khi qua `checkXlsxZip`, trần lớn hơn (10 sheet × 320 dòng × 40 cột, 400 KB); bị cắt thì `truncated`.
 *
 * Dòng CSV dựng từ các ô THẬT của sheet, không duyệt theo vùng `!ref` khai trong tệp: SheetJS tin `<dimension>`, nên
 * một tệp vài KB khai A1:XFD10000 với một ô làm `sheet_to_json` duyệt 160 triệu ô (hàng chục giây, chặn luồng). Bị cắt
 * chỉ khi có ô có chữ nằm ngoài trần — vùng khai rộng hay ô trống không tính.
 */

import * as XLSX from "xlsx";
import { checkXlsxZip } from "./zip-guard";

export interface CsvLimits {
  sheets: number;
  rows: number;
  cols: number;
  bytes: number;
}

export const CSV_LIMITS: Readonly<CsvLimits> = { sheets: 10, rows: 60, cols: 30, bytes: 200 * 1024 };
/**
 * Trần của bản CSV gửi cho bước đọc chi tiết. Dòng hơi trên trần 300 dòng của kết quả đọc (đầu trang, tiêu đề cột,
 * tổng) để bảng dài hơn thì có cảnh báo bị cắt.
 */
export const DETAIL_CSV_LIMITS: Readonly<CsvLimits> = { sheets: 10, rows: 320, cols: 40, bytes: 400 * 1024 };

function csvCell(value: unknown): string {
  const s = (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "")).replace(/[\r\n]+/g, " ").trim();
  return /[",]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export interface CsvSummary {
  text: string;
  /** Có sheet / dòng / cột / dung lượng bị cắt. */
  truncated: boolean;
}

/**
 * Các dòng có chữ của một sheet theo thứ tự (tối đa `limits.rows`), mỗi dòng là chữ của các ô (như Excel hiện,
 * `format_cell`) tính từ cột đầu của `!ref`, tối đa `limits.cols` cột. Chỉ xét ô nằm trong `!ref` (như
 * `sheet_to_json`); chi phí theo số ô thật, không theo độ rộng khai báo. `truncated` khi có dòng / ô có chữ bị bỏ.
 */
function sheetRows(ws: XLSX.WorkSheet, limits: Readonly<CsvLimits>): { rows: string[][]; truncated: boolean } {
  const ref = ws["!ref"];
  if (!ref) return { rows: [], truncated: false };
  const range = XLSX.utils.decode_range(ref);
  const byRow = new Map<number, Map<number, string>>();
  const visit = (r: number, c: number, cell: XLSX.CellObject | undefined) => {
    if (!cell || r < range.s.r || r > range.e.r || c < range.s.c || c > range.e.c) return;
    const text = XLSX.utils.format_cell(cell);
    if (text.trim() === "") return;
    const row = byRow.get(r) ?? new Map<number, string>();
    row.set(c - range.s.c, text);
    byRow.set(r, row);
  };
  // Sheet đọc ở chế độ "dense" giữ ô trong `!data`; mặc định (sparse) giữ ô ở khóa địa chỉ ("A1", "XFD2000").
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
  const rowNumbers = [...byRow.keys()].sort((a, b) => a - b);
  let truncated = rowNumbers.length > limits.rows;
  const rows = rowNumbers.slice(0, limits.rows).map((r) => {
    const cells = byRow.get(r)!;
    let width = 0;
    for (const c of cells.keys()) width = Math.max(width, c + 1);
    if (width > limits.cols) truncated = true;
    return Array.from({ length: Math.min(width, limits.cols) }, (_, c) => cells.get(c) ?? "");
  });
  return { rows, truncated };
}

export function workbookToCsv(wb: XLSX.WorkBook, limits: Readonly<CsvLimits> = CSV_LIMITS): CsvSummary {
  let truncated = wb.SheetNames.length > limits.sheets;
  const parts: string[] = [];
  let bytes = 0;
  for (const name of wb.SheetNames.slice(0, limits.sheets)) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const sheet = sheetRows(ws, limits);
    if (sheet.truncated) truncated = true;
    const lines = sheet.rows.map((row) => row.map(csvCell).join(",").replace(/,+$/, ""));
    const block = [`### Sheet: ${csvCell(name)}`, ...lines].join("\n") + "\n";
    const size = Buffer.byteLength(block, "utf8");
    if (bytes + size > limits.bytes) {
      truncated = true;
      const room = limits.bytes - bytes;
      if (room > 0) parts.push(Buffer.from(block, "utf8").subarray(0, room).toString("utf8").replace(/�$/, ""));
      break;
    }
    parts.push(block);
    bytes += size;
  }
  return { text: parts.join("\n"), truncated };
}

/**
 * Cả workbook (không giới hạn dòng khi đọc, để biết chắc phần nào bị cắt) → CSV theo `DETAIL_CSV_LIMITS`. Kiểm zip
 * trước khi SheetJS chạm vào tệp. Ném Error tiếng Việt khi tệp không an toàn, không đọc được hoặc trống.
 */
export function workbookBufferToDetailCsv(buf: Buffer): CsvSummary {
  const zip = checkXlsxZip(buf);
  if (!zip.ok) throw new Error(zip.reason);
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buf, { type: "buffer" });
  } catch {
    throw new Error("Không đọc được nội dung workbook Excel");
  }
  const csv = workbookToCsv(wb, DETAIL_CSV_LIMITS);
  // Chỉ có dòng tiêu đề sheet ("### Sheet: …") là workbook không có ô nào để đọc.
  if (!csv.text.split("\n").some((line) => line.trim() !== "" && !line.startsWith("### Sheet:"))) {
    throw new Error("Workbook trống — không có gì để AI đọc");
  }
  return csv;
}
