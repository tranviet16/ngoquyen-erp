/**
 * Đếm trang và cắt N trang đầu của PDF bằng `pdf-lib` (thuần JS). Máy đọc không cài poppler, nên Claude Code
 * chỉ đọc được PDF ≤ 10 trang nguyên tệp: app chặn tệp dài hơn trước khi xếp việc, và cắt còn vài trang đầu
 * khi chỉ cần phân loại. Không ném lỗi thô: PDF hỏng hoặc có mật khẩu → câu báo cố định.
 */

import { PDFDocument } from "pdf-lib";

export const PDF_UNREADABLE = "Không đọc được cấu trúc PDF (hỏng hoặc có mật khẩu) — nhập tay";

/** Nạp PDF và đếm trang; `pdf-lib` nạp được cả tệp hỏng rồi mới lỗi khi duyệt cây trang, nên đếm ngay tại đây. */
async function load(buf: Buffer, ignoreEncryption: boolean): Promise<{ doc: PDFDocument; count: number }> {
  try {
    const doc = await PDFDocument.load(buf, { ignoreEncryption, updateMetadata: false });
    const count = doc.getPageCount();
    if (count < 1) throw new Error("no pages");
    return { doc, count };
  } catch {
    throw new Error(PDF_UNREADABLE);
  }
}

export async function countPdfPages(buf: Buffer): Promise<number> {
  return (await load(buf, true)).count;
}

/** `n` trang đầu thành một PDF mới; tệp đã ≤ `n` trang thì trả nguyên bản. */
export async function firstPdfPages(buf: Buffer, n: number): Promise<Buffer> {
  const { doc: src, count } = await load(buf, false);
  if (count <= n) return buf;
  try {
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, Array.from({ length: n }, (_, i) => i));
    for (const p of pages) out.addPage(p);
    return Buffer.from(await out.save());
  } catch {
    throw new Error(PDF_UNREADABLE);
  }
}
