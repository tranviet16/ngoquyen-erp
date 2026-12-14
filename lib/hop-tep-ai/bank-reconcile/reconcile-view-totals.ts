/**
 * Bảng tổng hợp theo công trình của trang "Đối chiếu chi NCC" và sheet "Tổng hợp": các cột trạng thái (tách phần trước
 * mốc chuyển đổi khi có mốc), ô số UNC / tổng tiền, ngày thanh toán gần nhất trong ERP. Module thuần.
 */

import type { PayableResult, PayableStatus, ProjectTotal } from "./reconcile-types";
import { isBeforeCutover, type CountAmount } from "./reconcile-view";

const TOTAL_STATUSES: { label: string; statuses: readonly PayableStatus[] }[] = [
  { label: "Đã ghi sổ", statuses: ["recorded", "recorded_other_project", "recorded_grouped", "recorded_split"] },
  { label: "Chỉ ở Chi tiền Dự án", statuses: ["cash_page_only"] },
  { label: "Chưa ghi nhận", statuses: ["missing"] },
  { label: "Sau ngày dữ liệu ERP", statuses: ["after_cutoff"] },
];

export interface TotalColumn {
  label: string;
  cell: (total: ProjectTotal) => CountAmount;
}

const projectKeyOf = (r: PayableResult): string => (r.candidates.length > 0 ? r.candidates.join("|") : "unknown");

/**
 * Các cột trạng thái của bảng tổng hợp theo công trình (trang và Excel). Không có cột chênh lệch thô. Có mốc chuyển
 * đổi thì "Chưa ghi nhận" và "Sau ngày dữ liệu ERP" chỉ tính UNC sau mốc, phần trước mốc ở cột "Trước mốc" — mỗi
 * cột khớp đúng mục cùng tên trên trang.
 */
export function totalColumns(rows: readonly PayableResult[], cutover: string | null): TotalColumn[] {
  const before = new Map<string, Partial<Record<PayableStatus, CountAmount>>>();
  for (const r of rows) {
    if (!isBeforeCutover(r, cutover)) continue;
    const byStatus = before.get(projectKeyOf(r)) ?? {};
    const c = byStatus[r.status] ?? { count: 0, amount: 0 };
    byStatus[r.status] = { count: c.count + 1, amount: c.amount + r.payable.amount };
    before.set(projectKeyOf(r), byStatus);
  }
  const beforeOf = (t: ProjectTotal, statuses: readonly PayableStatus[]) => totalCell({ ...t, byStatus: before.get(t.key) ?? {} }, statuses);
  const cols: TotalColumn[] = TOTAL_STATUSES.map(({ label, statuses }) => ({
    label,
    cell: (t) => {
      const all = totalCell(t, statuses);
      const pre = beforeOf(t, statuses);
      return { count: all.count - pre.count, amount: all.amount - pre.amount };
    },
  }));
  if (cutover !== null) cols.push({ label: "Trước mốc", cell: (t) => beforeOf(t, ["missing", "after_cutoff"]) });
  return cols;
}

/** Số UNC và tổng tiền của một công trình ở các trạng thái cho trước; không truyền trạng thái thì lấy tất cả. */
export function totalCell(total: ProjectTotal, statuses?: readonly PayableStatus[]): CountAmount {
  const keys = statuses ?? (Object.keys(total.byStatus) as PayableStatus[]);
  return keys.reduce((acc, s) => {
    const c = total.byStatus[s];
    return c ? { count: acc.count + c.count, amount: acc.amount + c.amount } : acc;
  }, { count: 0, amount: 0 });
}

/** Ngày thanh toán vật tư mới nhất trong ERP của các công trình suy ra ("YYYY-MM-DD"), null khi chưa có. */
export function latestPaymentOf(total: ProjectTotal, latest: Readonly<Record<number, string>>): string | null {
  const dates = total.candidates.map((id) => latest[id]).filter((d): d is string => typeof d === "string").sort();
  return dates.length > 0 ? dates[dates.length - 1] : null;
}
