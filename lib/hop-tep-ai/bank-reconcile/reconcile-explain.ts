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

/** Nhãn mục của UNC chưa khớp có ngày ≤ mốc chuyển đổi (không phải trạng thái của bộ khớp). */
export const BEFORE_CUTOVER_LABEL = "Trước mốc chuyển đổi";

/** Câu cờ của dòng đã khớp dòng sổ của NCC khác NCC đã gán. */
export const explainOtherSupplier = (supplier: string): string => `khớp dòng của ${supplier}, không phải NCC đã gán — kiểm`;

/** Câu cờ của dòng ngoài phạm vi mà người nhận đã gán NCC. */
export const SCOPE_CONFLICT_TEXT = "người nhận đã gán NCC nhưng quy tắc ngoài phạm vi loại dòng — kiểm quy tắc";

/** Nguồn công trình của dòng: theo mã đối tượng, hay mã và quy tắc mâu thuẫn. Theo quy tắc (như trước) thì null. */
export function explainProject(r: Pick<PayableResult, "projectSource" | "projectConflict">): string | null {
  if (r.projectConflict) return "mã đối tượng và quy tắc diễn giải chỉ hai công trình khác nhau — kiểm";
  if (r.projectSource === "code") return "công trình theo mã đối tượng";
  return null;
}

const gapText = (gap: number | null) => (gap === null || gap === 0 ? "cùng ngày" : `lệch ${gap} ngày`);
const byText = (r: MatchReason) =>
  r.matchedBy === "tt" ? "bằng TT" : r.matchedBy === "hd" ? "bằng HĐ" : r.matchedBy === "bank" ? "bằng cột chuyển khoản" : "bằng cột tiền mặt";

/** Nhãn của UNC đã ghi từ sổ ngân hàng (khớp qua liên kết). */
export const batchLabel = (batchId: number): string => `ghi từ sổ ngân hàng, lô #${batchId}`;

/** Câu cờ về liên kết ghi từ sổ ngân hàng của một UNC; null khi không có gì. */
export function explainLink(r: Pick<PayableResult, "linkIssue" | "matchedBatchId">): string | null {
  if (r.linkIssue === "edited") return "dòng ghi từ sổ ngân hàng đã bị sửa ở sổ công nợ — không dùng liên kết, kiểm";
  if (r.linkIssue === "mismatch") return "người nhận / mã đối tượng của UNC khác lúc ghi từ sổ ngân hàng — không dùng liên kết, kiểm";
  if (r.matchedBatchId !== null) return `khớp dòng ${batchLabel(r.matchedBatchId)} (diễn giải hoặc người nhận trong tệp đã đổi)`;
  return null;
}

/** Lý do khớp, vd. "bằng HĐ, lệch 2 ngày", "3 UNC gộp 1 dòng sổ, bằng TT, cùng ngày", "ghi từ sổ ngân hàng, lô #4". */
export function explainMatch(row: Pick<PayableResult, "reason" | "gapDays" | "batchId">): string | null {
  const r = row.reason;
  if (!r) return null;
  if (r.pass === "bank_link") return row.batchId === null ? "ghi từ sổ ngân hàng" : batchLabel(row.batchId);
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
  ["Công trình", "Theo thứ tự: mã đối tượng đã gán công trình, rồi diễn giải theo bảng quy tắc (quy tắc đầu tiên khớp thắng). Mã và quy tắc chỉ hai công trình khác nhau thì xét cả hai và gắn cờ. Không có gì thì là «Chưa rõ công trình»."],
  ["Gán người nhận", "Tệp có cột «Ông bà»: chủ gán mỗi người nhận vào một NCC (hoặc «Không phải NCC»), mỗi mã đối tượng vào một công trình (hoặc «Không mang công trình»). Chỉ gán đã lưu có hiệu lực; người nhận trùng tên NCC chỉ được chọn sẵn — kiểm rồi lưu."],
  ["Đã ghi sổ", "Sổ công nợ vật tư có dòng thanh toán cùng công trình, số tiền bằng TT hoặc HĐ, gần ngày. Người nhận đã gán NCC thì khớp ưu tiên dòng của NCC đó; không có thì khớp dòng NCC khác và gắn cờ. Chưa gán thì không khẳng định đúng NCC; dòng có cờ nên liếc lại."],
  ["Có ở Chi tiền Dự án", "Khoản có ở trang Chi tiền Dự án (UNC so cột chuyển khoản, PC so cột tiền mặt) nhưng chưa có ở sổ công nợ NCC."],
  ["Chưa ghi nhận", "Không thấy ở cả hai nơi — cần nhập vào sổ công nợ NCC. Cột «Gợi ý» chỉ dòng ERP gần bằng để kiểm tay."],
  ["Sau ngày dữ liệu ERP", "Ngày UNC sau khoản thanh toán vật tư mới nhất trong ERP: có thể chỉ là chưa kịp nhập."],
  ["Chưa xếp loại", "Dòng chi TK 331 không theo cách viết trả NCC và không quy tắc nào bắt. Thêm quy tắc để xếp vào công trình hoặc ngoài phạm vi."],
  ["Trước mốc chuyển đổi", "UNC chưa khớp có ngày ≤ mốc chuyển đổi công nợ vật tư: công nợ trước mốc đã chốt bằng số dư chuyển đổi, nên chỉ xem, đối chiếu tay — không nhập thêm vào sổ."],
  ["Ngoài phạm vi", "Điện, nước, người nhận đã gán «Không phải NCC» và các nhóm do quy tắc «ngoài phạm vi» bắt (vd. chi phí công ty): không đối chiếu."],
  ["ERP có, sổ không có", "Khoản thanh toán NCC trong ERP, ngày trong kỳ của tệp, không khớp UNC nào — thường là đội trả tiền mặt hoặc ghi khác ngày. Chỉ có với sổ phủ mọi tài khoản ngân hàng (sổ tiền gửi gộp, hoặc «Sổ chi tiết tài khoản» xuất cho toàn bộ TK 112); khoản trước mốc chuyển đổi tách riêng."],
  ["Tính lại", "Trang tính lại mỗi lần mở: nhập thêm khoản còn thiếu vào ERP hay sửa quy tắc thì lần mở sau thấy ngay. Mỗi lần tải sổ mới (từ đầu năm đến hiện tại) thì bỏ tệp cũ ở danh sách."],
];

/** Câu lý do của một dòng chiều ngược (ERP có, sổ ngân hàng không có), kèm nhãn lô / cờ nghi trùng nếu có. */
export function explainReverse(item: ReverseItem): string {
  const parts: string[] = [];
  if (item.suspectBatchId !== null) parts.push(`Nghi trùng với lô #${item.suspectBatchId} (cùng NCC, cùng số tiền, gần ngày) — kiểm, xóa dòng nhập tay nếu trùng`);
  if (item.bankBatch !== null) {
    const tail = item.bankBatch.uncInFile ? "UNC trong tệp không còn khớp dòng này" : "tệp này không có UNC đó";
    parts.push(`Ghi từ sổ ngân hàng, lô #${item.bankBatch.batchId} — ${tail}`);
  }
  if (item.reason?.kind === "cash_page_same_amount") parts.push(`Có khoản cùng số ở Chi tiền Dự án #${item.reason.cashPaymentId}`);
  else if (item.reason?.kind === "tt_hd_other_date") parts.push(`Dòng TT/HĐ lệch ngày với dòng kia (#${item.reason.otherIds.join(", #")})`);
  else if (item.bankBatch === null) parts.push("Thường là đội trả tiền mặt hoặc ghi khác ngày");
  return parts.join(" · ");
}
