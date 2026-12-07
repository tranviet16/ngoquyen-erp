/**
 * Phạm vi của một dòng chi TK 331 theo CÁCH VIẾT diễn giải của kế toán (cố định trong code, đúng như lần đối chiếu
 * một lần ngày 07/12/2026):
 *
 *   - "nộp tiền điện / nước", "cọc tiền nước" → `utility` (ngoài phạm vi, nhãn "Điện nước");
 *   - "trả tiền vật tư / lđ / cước / thi công / lấy mẫu" → `supplier` (trả NCC công trình);
 *   - còn lại → `unclassified`: hiện ở nhóm "Chi TK 331 chưa xếp loại" cho tới khi chủ thêm quy tắc.
 *
 * Số hợp đồng cụ thể (vd. "tạm ứng tiền theo HĐ số …") là dữ liệu, nên đi qua bảng quy tắc, không nằm ở đây.
 * Hàm thuần.
 */

/** Chuẩn hóa diễn giải để so: NFC, chữ thường, gộp khoảng trắng — GIỮ DẤU. */
export function normalizeDesc(s: string): string {
  return s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

export type DescriptionScope = "utility" | "supplier" | "unclassified";

export const UTILITY_LABEL = "Điện nước";

const UTILITY = /nộp tiền (điện|nước)|cọc tiền nước/;
const SUPPLIER = /trả tiền (vật tư|lđ|cước|thi công|lấy mẫu)/;

export function classifyScope(desc: string): DescriptionScope {
  const d = normalizeDesc(desc);
  if (UTILITY.test(d)) return "utility";
  if (SUPPLIER.test(d)) return "supplier";
  return "unclassified";
}
