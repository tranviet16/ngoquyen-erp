/**
 * Phần giao diện của ghi từ sổ ngân hàng: UNC nào có ô tick trên báo cáo, và có phải chọn công trình không. Chỉ để hiện
 * — máy chủ kiểm lại đủ mọi điều kiện lúc xem trước và lúc ghi. Module thuần, dùng được ở client.
 */

import type { PayableResult } from "./reconcile-types";

export interface PickCandidate {
  bankKey: string;
  amount: number;
  /** Mã và quy tắc mâu thuẫn, hay chưa rõ công trình: phải chọn công trình ở dòng. */
  needsProject: boolean;
}

/**
 * UNC có ô tick: "Chưa ghi nhận" hoặc "Sau ngày dữ liệu ERP", ngày sau mốc chuyển đổi, người nhận đã gán NCC, chưa
 * có liên kết ghi từ sổ ngân hàng, không bị quy tắc ngoài phạm vi loại.
 */
export function pickCandidatesOf(rows: readonly PayableResult[], cutover: string | null): PickCandidate[] {
  if (cutover === null) return [];
  return rows.flatMap((r) => {
    if (r.bankKey === null || (r.status !== "missing" && r.status !== "after_cutoff")) return [];
    if (r.batchId !== null || r.linkIssue !== null || r.supplierId === null || r.scopeConflict || r.payable.date <= cutover) return [];
    const known = !r.projectConflict && (r.projectSource === "code" || r.projectSource === "both" || r.candidates.length === 1);
    return [{ bankKey: r.bankKey, amount: r.payable.amount, needsProject: !known }];
  });
}
