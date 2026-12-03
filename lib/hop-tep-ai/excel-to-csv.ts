/**
 * Bản CSV của một workbook Excel để máy đọc (CLI không đọc được .xlsx) đọc; mỗi ô gộp xuống một dòng. Hàm thuần.
 *
 *   - Phân loại (`CSV_LIMITS`): tối đa 10 sheet × 60 dòng × 30 cột và 200 KB; workbook đầu vào đã được đọc với
 *     `sheetRows` giới hạn (excel-signature.ts) — chỉ để biết tài liệu là loại gì.
 *   - Đọc chi tiết (`DETAIL_CSV_LIMITS`, chỉ loại tài liệu cho phép đọc Excel, vd. báo giá NCC): đọc cả workbook sau
 *     khi qua `checkXlsxZip`, trần lớn hơn (10 sheet × 400 dòng × 40 cột, 400 KB); bị cắt thì `truncated`.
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
/** Trần của bản CSV gửi cho bước đọc chi tiết (báo giá hàng trăm dòng vẫn vừa). */
export const DETAIL_CSV_LIMITS: Readonly<CsvLimits> = { sheets: 10, rows: 400, cols: 40, bytes: 400 * 1024 };

function csvCell(value: unknown): string {
  const s = (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "")).replace(/[\r\n]+/g, " ").trim();
  return /[",]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export interface CsvSummary {
  text: string;
  /** Có sheet / dòng / cột / dung lượng bị cắt. */
  truncated: boolean;
}

export function workbookToCsv(wb: XLSX.WorkBook, limits: Readonly<CsvLimits> = CSV_LIMITS): CsvSummary {
  let truncated = wb.SheetNames.length > limits.sheets;
  const parts: string[] = [];
  let bytes = 0;
  for (const name of wb.SheetNames.slice(0, limits.sheets)) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, defval: "", raw: false });
    if (rows.length > limits.rows) truncated = true;
    const lines = rows.slice(0, limits.rows).map((row) => {
      if (row.length > limits.cols) truncated = true;
      return row.slice(0, limits.cols).map(csvCell).join(",").replace(/,+$/, "");
    });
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
