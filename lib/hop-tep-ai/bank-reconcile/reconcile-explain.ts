/**
 * Câu tiếng Việt cho từng kết quả của bộ khớp: nhãn trạng thái và lý do một dòng được coi là đã ghi sổ (dùng ở
 * trang báo cáo và bản Excel). Module thuần.
 */

import type { MatchReason, PayableResult, PayableStatus, ReverseItem } from "./reconcile-types";

export const STATUS_LABELS: Record<PayableStatus, string> = {
  recorded: "Đã ghi sổ",
  recorded_other_project: "Đã ghi sổ — khác công trình",
  recorded_grouped: "Đã ghi sổ — nhiều UNC gộp 1 dòng",
  recorded_split: "Đã ghi sổ — tách nhiều dòng",
  cash_page_only: "Có ở Chi tiền Dự án, chưa có ở sổ công nợ NCC",
  missing: "Chưa ghi nhận",
  after_cutoff: "Sau ngày dữ liệu ERP",
  out_of_scope: "Ngoài phạm vi",
  unclassified: "Chi TK 331 chưa xếp loại",
};

export const isRecorded = (s: PayableStatus): boolean => s.startsWith("recorded");

const gapText = (gap: number | null) => (gap === null || gap === 0 ? "cùng ngày" : `lệch ${gap} ngày`);
const byText = (r: MatchReason) =>
  r.matchedBy === "tt" ? "bằng TT" : r.matchedBy === "hd" ? "bằng HĐ" : r.matchedBy === "bank" ? "bằng cột chuyển khoản" : "bằng cột tiền mặt";

/** Lý do khớp, vd. "bằng HĐ, lệch 2 ngày", "3 UNC gộp 1 dòng sổ, bằng TT, cùng ngày". */
export function explainMatch(row: Pick<PayableResult, "reason" | "gapDays">): string | null {
  const r = row.reason;
  if (!r) return null;
  const parts: string[] = [];
  if (r.pass === "many_to_one") parts.push(`${r.count ?? 2} UNC gộp 1 dòng sổ`);
  if (r.pass === "one_to_many") parts.push(`bằng tổng ${r.count ?? 2} dòng sổ cùng NCC`);
  if (r.pass === "one_to_one_group") parts.push(`bằng ${r.count ?? 2} dòng TT-riêng/HĐ-riêng cùng NCC, cùng ngày`);
  parts.push(byText(r));
  parts.push(gapText(row.gapDays));
  if (r.crossBy === "family") parts.push("khác công trình cùng họ");
  if (r.crossBy === "odd_amount") parts.push("khác công trình, số tiền lẻ");
  if (r.crossBy === "unknown_project") parts.push("chưa rõ công trình — khớp theo số tiền lẻ");
  return parts.join(", ");
}

/** Câu cho dòng không khớp được. */
export function explainOpen(status: PayableStatus, cutoff: string): string | null {
  if (status === "missing") return "Không thấy trong sổ công nợ NCC lẫn trang Chi tiền Dự án";
  if (status === "after_cutoff") return `Sau khoản thanh toán mới nhất trong ERP (${cutoff.split("-").reverse().join("/")}) — có thể chưa kịp nhập`;
  return null;
}

/** Mục "Cách đọc" của trang và sheet cùng tên của bản Excel: [mục, nghĩa]. */
export const HOW_TO_READ: readonly (readonly [string, string])[] = [
  ["Phạm vi", "Chỉ các dòng Chi có TK đối ứng 331 (trả NCC) của tệp. Mỗi dòng nằm ở đúng một mục."],
  ["Công trình", "Suy ra từ diễn giải theo bảng quy tắc (quy tắc đầu tiên khớp thắng). Không quy tắc nào bắt thì là «Chưa rõ công trình»."],
  ["Đã ghi sổ", "Sổ công nợ vật tư có dòng thanh toán cùng công trình, số tiền bằng TT hoặc HĐ, gần ngày. Sổ ngân hàng không ghi NCC nên không khẳng định đúng NCC; dòng có cờ nên liếc lại."],
  ["Có ở Chi tiền Dự án", "Khoản có ở trang Chi tiền Dự án (UNC so cột chuyển khoản, PC so cột tiền mặt) nhưng chưa có ở sổ công nợ NCC."],
  ["Chưa ghi nhận", "Không thấy ở cả hai nơi — cần nhập vào sổ công nợ NCC. Cột «Gợi ý» chỉ dòng ERP gần bằng để kiểm tay."],
  ["Sau ngày dữ liệu ERP", "Ngày UNC sau khoản thanh toán vật tư mới nhất trong ERP: có thể chỉ là chưa kịp nhập."],
  ["Chưa xếp loại", "Dòng chi TK 331 không theo cách viết trả NCC và không quy tắc nào bắt. Thêm quy tắc để xếp vào công trình hoặc ngoài phạm vi."],
  ["Ngoài phạm vi", "Điện, nước và các nhóm do quy tắc «ngoài phạm vi» bắt (vd. chi phí công ty): không đối chiếu."],
  ["ERP có, sổ không có", "Khoản thanh toán NCC trong ERP, ngày trong kỳ của tệp, không khớp UNC nào — thường là đội trả tiền mặt hoặc ghi khác ngày. Chỉ có với sổ tiền gửi gộp mọi tài khoản."],
  ["Tính lại", "Trang tính lại mỗi lần mở: nhập thêm khoản còn thiếu vào ERP hay sửa quy tắc thì lần mở sau thấy ngay. Mỗi lần tải sổ mới (từ đầu năm đến hiện tại) thì bỏ tệp cũ ở danh sách."],
];

/** Câu lý do của một dòng chiều ngược (ERP có, sổ ngân hàng không có). */
export function explainReverse(item: ReverseItem): string {
  if (item.reason?.kind === "cash_page_same_amount") return `Có khoản cùng số ở Chi tiền Dự án #${item.reason.cashPaymentId}`;
  if (item.reason?.kind === "tt_hd_other_date") return `Dòng TT/HĐ lệch ngày với dòng kia (#${item.reason.otherIds.join(", #")})`;
  return "Thường là đội trả tiền mặt hoặc ghi khác ngày";
}
