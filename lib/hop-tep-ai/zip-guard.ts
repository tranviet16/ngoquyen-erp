/**
 * Kiểm một tệp .xlsx (zip) TRƯỚC khi đưa cho SheetJS. SheetJS giải nén hết mọi mục bất kể kích thước khai báo, nên
 * kích thước trong central directory không đáng tin: guard GIẢI NÉN THẬT từng mục với trần cứng = kích thước khai báo
 * (`inflateRawSync({ maxOutputLength })`) và đối chiếu, nên tệp khai gian bị dừng ngay khi vượt.
 *
 *   - tổng dung lượng giải nén ≤ 50 MB, ≤ 500 mục, tỉ lệ nén từng mục và cả tệp ≤ 100;
 *   - local header khớp central directory (tên, vị trí), các mục nằm liền nhau từ đầu tệp tới central directory —
 *     không có dữ liệu ẩn ngoài danh mục;
 *   - chỉ nhận kiểu lưu (0) hoặc deflate (8); không ZIP64, không zip nhiều phần, không tên mục `..` / tuyệt đối;
 *   - phải có `xl/workbook.xml`.
 *
 * Chi phí bị chặn bởi 50 MB giải nén. Hàm thuần.
 */

import { inflateRawSync } from "node:zlib";

export const ZIP_LIMITS = {
  maxUncompressedBytes: 50 * 1024 * 1024,
  maxEntries: 500,
  maxRatio: 100,
} as const;

const EOCD_SIG = 0x06054b50;
const CDH_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const DD_SIG = 0x08074b50;
const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;

export type ZipGuardResult =
  | { ok: true; entries: number; uncompressedBytes: number }
  | { ok: false; reason: string };

const fail = (reason: string): ZipGuardResult => ({ ok: false, reason });
const BROKEN = "Không đọc được cấu trúc tệp Excel (zip hỏng)";
const BOMB = "Tệp Excel có tỉ lệ nén bất thường (nghi zip bomb) — không mở";
const LIED = "Tệp Excel khai sai kích thước bên trong (nghi zip bomb) — không mở";

interface CdEntry {
  name: string;
  flags: number;
  method: number;
  compressed: number;
  uncompressed: number;
  localOffset: number;
}

function findEocd(buf: Buffer): number {
  const stop = Math.max(0, buf.length - EOCD_MIN - MAX_COMMENT);
  for (let i = buf.length - EOCD_MIN; i >= stop; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

/** Đọc central directory; kiểm số mục, tên, tỉ lệ và tổng theo kích thước khai báo (loại nhanh trước khi giải nén). */
function readCentralDirectory(buf: Buffer, limits: typeof ZIP_LIMITS): { entries: CdEntry[]; cdOffset: number } | ZipGuardResult {
  if (buf.length < EOCD_MIN) return fail("Tệp quá nhỏ, không phải Excel");
  const eocd = findEocd(buf);
  if (eocd < 0) return fail(BROKEN);
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0 || buf.readUInt16LE(eocd + 8) !== count) return fail("Tệp zip nhiều phần — không hỗ trợ");
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return fail("Tệp Excel dạng ZIP64 — không hỗ trợ");
  if (count > limits.maxEntries) return fail(`Tệp Excel có ${count} mục — tối đa ${limits.maxEntries}`);
  if (cdOffset + cdSize > eocd) return fail(BROKEN);

  const entries: CdEntry[] = [];
  let pos = cdOffset;
  let total = 0;
  let compressedTotal = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > eocd || buf.readUInt32LE(pos) !== CDH_SIG) return fail(BROKEN);
    const e: CdEntry = {
      flags: buf.readUInt16LE(pos + 8),
      method: buf.readUInt16LE(pos + 10),
      compressed: buf.readUInt32LE(pos + 20),
      uncompressed: buf.readUInt32LE(pos + 24),
      localOffset: buf.readUInt32LE(pos + 42),
      name: "",
    };
    const nameLen = buf.readUInt16LE(pos + 28);
    const nameEnd = pos + 46 + nameLen;
    if (nameEnd > eocd) return fail(BROKEN);
    e.name = buf.toString("latin1", pos + 46, nameEnd);
    if (e.compressed === 0xffffffff || e.uncompressed === 0xffffffff || e.localOffset === 0xffffffff) return fail("Tệp Excel dạng ZIP64 — không hỗ trợ");
    if (e.name.startsWith("/") || e.name.startsWith("\\") || e.name.split(/[\\/]/).includes("..")) return fail("Tên mục trong tệp Excel không hợp lệ");
    if (e.uncompressed > 0 && (e.compressed === 0 || e.uncompressed / e.compressed > limits.maxRatio)) return fail(BOMB);
    total += e.uncompressed;
    compressedTotal += e.compressed;
    if (total > limits.maxUncompressedBytes) return fail("Tệp Excel giải nén lớn hơn 50 MB — không mở");
    entries.push(e);
    pos = nameEnd + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
  }
  if (compressedTotal > 0 && total / compressedTotal > limits.maxRatio) return fail(BOMB);
  if (!entries.some((e) => e.name === "xl/workbook.xml")) return fail("Tệp không phải workbook Excel (thiếu xl/workbook.xml)");
  return { entries, cdOffset };
}

/** Giải nén thật một mục với trần = kích thước khai báo; `null` khi khai gian / hỏng. */
function inflatedSize(e: CdEntry, data: Buffer): number | null {
  if (e.method === 0) return e.compressed === e.uncompressed ? e.uncompressed : null;
  try {
    return inflateRawSync(data, { maxOutputLength: e.uncompressed + 1 }).length;
  } catch {
    return null;
  }
}

export function checkXlsxZip(buf: Buffer, limits = ZIP_LIMITS): ZipGuardResult {
  const cd = readCentralDirectory(buf, limits);
  if ("ok" in cd) return cd;
  const { entries, cdOffset } = cd;

  // Các mục phải nằm liền nhau từ đầu tệp tới central directory: không có mục ẩn mà trình đọc khác có thể thấy.
  let expected = 0;
  let real = 0;
  for (const e of [...entries].sort((a, b) => a.localOffset - b.localOffset)) {
    if (e.localOffset !== expected) return fail("Tệp Excel có dữ liệu nằm ngoài danh mục — không mở");
    if (e.localOffset + 30 > cdOffset || buf.readUInt32LE(e.localOffset) !== LFH_SIG) return fail(BROKEN);
    const nameLen = buf.readUInt16LE(e.localOffset + 26);
    const extraLen = buf.readUInt16LE(e.localOffset + 28);
    if (buf.toString("latin1", e.localOffset + 30, e.localOffset + 30 + nameLen) !== e.name) return fail(BROKEN);
    const dataStart = e.localOffset + 30 + nameLen + extraLen;
    const dataEnd = dataStart + e.compressed;
    if (dataEnd > cdOffset) return fail(BROKEN);
    if (e.method !== 0 && e.method !== 8) return fail("Tệp Excel dùng kiểu nén không hỗ trợ");
    const size = inflatedSize(e, buf.subarray(dataStart, dataEnd));
    if (size !== e.uncompressed) return fail(LIED);
    real += size;
    if (real > limits.maxUncompressedBytes) return fail("Tệp Excel giải nén lớn hơn 50 MB — không mở");
    expected = dataEnd;
    if (e.flags & 0x08) {
      // Data descriptor sau dữ liệu: crc + 2 kích thước (12 byte), có thể kèm chữ ký (16 byte).
      const signed = dataEnd + 4 <= cdOffset && buf.readUInt32LE(dataEnd) === DD_SIG;
      expected += signed ? 16 : 12;
    }
  }
  if (expected !== cdOffset) return fail("Tệp Excel có dữ liệu nằm ngoài danh mục — không mở");
  return { ok: true, entries: entries.length, uncompressedBytes: real };
}
