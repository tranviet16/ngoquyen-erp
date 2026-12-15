/**
 * Khóa của một UNC chi TK 331, không phụ thuộc tệp: cùng một UNC ở hai lần xuất sổ (hay hai tệp) cho cùng khóa, nên
 * ghi lại hay mở tệp khác chứa UNC đó không tạo dòng sổ mới (unique một phần trên liên kết còn sống).
 *
 *   khóa = "<ngày>|<số tiền>|<16 hex đầu của sha256(diễn giải ␀ người nhận ␀ mã)>|<thứ tự>"
 *
 * Số CT chỉ là "UNC" ở mọi mẫu xuất nên không dùng được. Thứ tự = 1, 2, … trong các dòng giống hệt nhau về ngày, số
 * tiền, diễn giải, người nhận và mã, theo dòng Excel tăng dần: chỉ những dòng đó mới phân biệt bằng thứ tự (phần mềm
 * kế toán không giữ cố định thứ tự các dòng trong một ngày).
 *
 * Cách chuẩn hóa nằm riêng ở đây, không gọi chuẩn hóa của bảng gán hay của quy tắc diễn giải: sửa ở đó không được làm
 * trôi khóa của liên kết đã lưu. Đổi cách tính khóa thì tăng `BANK_KEY_VERSION` và viết migration dữ liệu tính lại
 * khóa của liên kết còn sống. Module thuần (server: dùng `node:crypto`).
 */

import { createHash } from "node:crypto";

export const BANK_KEY_VERSION = 1;

const collapse = (s: string): string => s.normalize("NFC").replace(/\s+/gu, " ").trim();

/** Diễn giải chuẩn hóa: NFC, gộp khoảng trắng, chữ thường, giữ dấu. */
export const descNormOf = (desc: string): string => collapse(desc).toLowerCase().normalize("NFC");

/** Người nhận chuẩn hóa như diễn giải; không có → chuỗi rỗng. */
export const payeeNormOf = (payee: string | null): string => (payee === null ? "" : descNormOf(payee));

/** Mã đối tượng chuẩn hóa: NFC, bỏ mọi khoảng trắng, chữ hoa; không có → chuỗi rỗng. */
export const codeNormOf = (code: string | null): string =>
  code === null ? "" : code.normalize("NFC").replace(/\s+/gu, "").toUpperCase().normalize("NFC");

export interface KeyedPayable {
  row: number;
  date: string;
  amount: number;
  desc: string;
  payee: string | null;
  objectCode: string | null;
}

/** Phần khóa trước thứ tự: các dòng có cùng phần này là "giống hệt nhau". */
function stemOf(p: KeyedPayable): string {
  const digest = createHash("sha256")
    .update(`${descNormOf(p.desc)}\u0000${payeeNormOf(p.payee)}\u0000${codeNormOf(p.objectCode)}`, "utf8")
    .digest("hex")
    .slice(0, 16);
  return `${p.date}|${p.amount}|${digest}`;
}

/** Khóa của từng UNC, theo dòng Excel. */
export function bankKeysOf(payables: readonly KeyedPayable[]): Map<number, string> {
  const byStem = new Map<string, number[]>();
  for (const p of payables) {
    const stem = stemOf(p);
    byStem.set(stem, [...(byStem.get(stem) ?? []), p.row]);
  }
  const keys = new Map<number, string>();
  for (const [stem, rows] of byStem) {
    [...rows].sort((a, b) => a - b).forEach((row, i) => keys.set(row, `${stem}|${i + 1}`));
  }
  return keys;
}
