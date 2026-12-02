/**
 * Bản tóm tắt CSV của một workbook Excel không khớp mẫu import nào, để máy đọc (CLI không đọc được .xlsx) phân
 * loại. Tối đa 10 sheet × 60 dòng × 30 cột và 200 KB; mỗi ô gộp xuống một dòng. Workbook đầu vào đã được đọc với
 * `sheetRows` giới hạn (excel-signature.ts). Hàm thuần.
 */

import * as XLSX from "xlsx";

export const CSV_LIMITS = { sheets: 10, rows: 60, cols: 30, bytes: 200 * 1024 } as const;

function csvCell(value: unknown): string {
  const s = (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "")).replace(/[\r\n]+/g, " ").trim();
  return /[",]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export interface CsvSummary {
  text: string;
  /** Có sheet / dòng / cột / dung lượng bị cắt. */
  truncated: boolean;
}

export function workbookToCsv(wb: XLSX.WorkBook, limits: typeof CSV_LIMITS = CSV_LIMITS): CsvSummary {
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
