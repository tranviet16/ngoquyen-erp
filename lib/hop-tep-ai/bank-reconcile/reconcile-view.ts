/**
 * Dựng các mục của trang "Đối chiếu chi NCC" (và bản Excel) từ báo cáo: chia dòng chi TK 331 vào đúng một mục, nhóm
 * theo công trình suy ra, nhãn công trình / NCC, câu gợi ý, câu cờ của dòng đã khớp, nhóm chiều ngược và thống kê
 * theo quy tắc. Module thuần.
 */

import { formatNumber } from "@/lib/utils/format";
import { explainMatch, explainOpen } from "./reconcile-explain";
import type { NameRef, ProjectRef } from "./reconcile-report-types";
import type { PayableResult, PayableStatus, ProjectTotal, ReconcileHint, ReverseItem } from "./reconcile-types";

/** Các mục chứa dòng chi TK 331, theo thứ tự trên trang. Mỗi dòng nằm trong đúng một mục. */
export const SECTION_KEYS = ["missing", "unclassified", "cash_page_only", "after_cutoff", "recorded", "out_of_scope"] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export function sectionOf(status: PayableStatus): SectionKey {
  switch (status) {
    case "recorded":
    case "recorded_other_project":
    case "recorded_grouped":
    case "recorded_split":
      return "recorded";
    default:
      return status;
  }
}

export function splitSections(rows: readonly PayableResult[]): Record<SectionKey, PayableResult[]> {
  const out = Object.fromEntries(SECTION_KEYS.map((k) => [k, [] as PayableResult[]])) as Record<SectionKey, PayableResult[]>;
  for (const r of rows) out[sectionOf(r.status)].push(r);
  return out;
}

export const sumAmount = (rows: readonly PayableResult[]): number => rows.reduce((s, r) => s + r.payable.amount, 0);

/** "10/03/2026" từ "2026-03-10". */
export const viDate = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export const money = (n: number): string => formatNumber(n);

export const projectCode = (id: number, projects: Readonly<Record<number, ProjectRef>>): string => {
  const p = projects[id];
  return p ? `${p.code}${p.deleted ? " (đã xóa)" : ""}` : `#${id}`;
};

export const projectName = (id: number, projects: Readonly<Record<number, ProjectRef>>): string => {
  const p = projects[id];
  return p ? `${p.code} — ${p.name}${p.deleted ? " (đã xóa)" : ""}` : `Dự án #${id}`;
};

/** Nhãn công trình suy ra: "TL-VU hoặc TL-SH", hoặc "Chưa rõ công trình". */
export function projectLabel(candidates: readonly number[], projects: Readonly<Record<number, ProjectRef>>): string {
  return candidates.length === 0 ? "Chưa rõ công trình" : candidates.map((id) => projectCode(id, projects)).join(" hoặc ");
}

export const nameOf = (id: number | null, refs: Readonly<Record<number, NameRef>>, fallback: string): string => {
  if (id === null) return "—";
  const r = refs[id];
  return r ? `${r.name}${r.deleted ? " (đã xóa)" : ""}` : `${fallback} #${id}`;
};

export interface ProjectGroup {
  key: string;
  label: string;
  candidates: number[];
  rows: PayableResult[];
  amount: number;
}

/** Nhóm dòng theo công trình suy ra; nhóm "Chưa rõ công trình" xếp cuối. */
export function groupByProject(rows: readonly PayableResult[], projects: Readonly<Record<number, ProjectRef>>): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>();
  for (const r of rows) {
    const key = r.candidates.length > 0 ? r.candidates.join("|") : "unknown";
    const g = groups.get(key) ?? { key, label: projectLabel(r.candidates, projects), candidates: r.candidates, rows: [], amount: 0 };
    g.rows.push(r);
    g.amount += r.payable.amount;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) =>
    a.key === "unknown" ? 1 : b.key === "unknown" ? -1 : a.label.localeCompare(b.label, "vi"));
}

export interface ViewRefs {
  projects: Readonly<Record<number, ProjectRef>>;
  suppliers: Readonly<Record<number, NameRef>>;
}

/** Câu của một gợi ý cho dòng chưa khớp. */
export function hintText(h: ReconcileHint, refs: ViewRefs): string {
  if (h.kind === "near_amount") {
    return `Gần bằng: ${nameOf(h.supplierId, refs.suppliers, "NCC")} · ${projectCode(h.projectId, refs.projects)} · ${viDate(h.date)} · ${money(h.amount)} (chênh ${money(h.diff)})`;
  }
  if (h.kind === "same_day_sum") return `Cùng ngày: tổng UNC ${money(h.bankTotal)}, tổng ERP chưa khớp ${money(h.erpTotal)}`;
  return `${nameOf(h.supplierId, refs.suppliers, "NCC")}: quá nhiều dòng để thử tổ hợp — xem tay`;
}

/** Ghi chú của dòng chưa khớp: ghi chú của quy tắc đã bắt, rồi lý do chưa khớp. Chuỗi rỗng khi không có gì. */
export function openReason(r: PayableResult, cutoff: string | null): string {
  const open = cutoff !== null
    ? explainOpen(r.status, cutoff)
    : r.status === "after_cutoff" ? "ERP chưa có khoản thanh toán vật tư nào" : null;
  return [r.note, open].filter(Boolean).join(" · ");
}

/** Dòng đã khớp cần liếc lại: lệch nhiều ngày, khác công trình, hay số tròn dễ khớp nhầm. */
export const isFlagged = (r: PayableResult): boolean => r.flags.lateGap || r.flags.otherProject || r.flags.ambiguousRound;

/** Lý do khớp kèm câu cờ, vd. "bằng HĐ, lệch 5 ngày · lệch hơn 3 ngày". */
export function recordedReason(r: PayableResult): string {
  const parts = [explainMatch(r) ?? "—"];
  if (r.flags.lateGap) parts.push("lệch hơn 3 ngày");
  if (r.flags.ambiguousRound) parts.push("số tròn, có nhiều dòng ERP cùng số — dễ khớp nhầm");
  return parts.join(" · ");
}

/** Dòng đã khớp: dòng có cờ lên đầu, giữ thứ tự ngày trong mỗi phần. */
export const flaggedFirst = (rows: readonly PayableResult[]): PayableResult[] =>
  [...rows.filter(isFlagged), ...rows.filter((r) => !isFlagged(r))];

export interface ReverseEntityGroup {
  entityId: number;
  projects: { projectId: number; items: ReverseItem[]; tt: number; hd: number }[];
  tt: number;
  hd: number;
}

/** Chiều ngược nhóm theo Chủ thể rồi công trình (theo id, tất định). */
export function groupReverse(items: readonly ReverseItem[]): ReverseEntityGroup[] {
  const byEntity = new Map<number, Map<number, ReverseItem[]>>();
  for (const it of items) {
    const byProject = byEntity.get(it.entityId) ?? new Map<number, ReverseItem[]>();
    const list = byProject.get(it.projectId) ?? [];
    list.push(it);
    byProject.set(it.projectId, list);
    byEntity.set(it.entityId, byProject);
  }
  return [...byEntity.entries()].sort(([a], [b]) => a - b).map(([entityId, byProject]) => {
    const projects = [...byProject.entries()].sort(([a], [b]) => a - b).map(([projectId, list]) => ({
      projectId, items: list, tt: list.reduce((s, x) => s + x.tt, 0), hd: list.reduce((s, x) => s + x.hd, 0),
    }));
    return { entityId, projects, tt: projects.reduce((s, p) => s + p.tt, 0), hd: projects.reduce((s, p) => s + p.hd, 0) };
  });
}

export interface CountAmount {
  count: number;
  amount: number;
}

/** Các cột trạng thái của bảng tổng hợp theo công trình (trang và Excel). Không có cột chênh lệch thô. */
export const TOTAL_COLUMNS: { label: string; statuses: readonly PayableStatus[] }[] = [
  { label: "Đã ghi sổ", statuses: ["recorded", "recorded_other_project", "recorded_grouped", "recorded_split"] },
  { label: "Chỉ ở Chi tiền Dự án", statuses: ["cash_page_only"] },
  { label: "Chưa ghi nhận", statuses: ["missing"] },
  { label: "Sau ngày dữ liệu ERP", statuses: ["after_cutoff"] },
];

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

/** Số dòng và tổng tiền mỗi quy tắc bắt trong tệp này (mọi trạng thái). */
export function ruleCatches(rows: readonly PayableResult[]): Map<number, CountAmount> {
  const out = new Map<number, CountAmount>();
  for (const r of rows) {
    if (r.ruleId === null) continue;
    const c = out.get(r.ruleId) ?? { count: 0, amount: 0 };
    c.count++;
    c.amount += r.payable.amount;
    out.set(r.ruleId, c);
  }
  return out;
}

/** Tổng dòng ngoài phạm vi theo nhãn nhóm. */
export function outOfScopeByLabel(rows: readonly PayableResult[]): { label: string; count: number; amount: number }[] {
  const out = new Map<string, CountAmount>();
  for (const r of rows) {
    const label = r.outLabel ?? "Ngoài phạm vi";
    const c = out.get(label) ?? { count: 0, amount: 0 };
    c.count++;
    c.amount += r.payable.amount;
    out.set(label, c);
  }
  return [...out.entries()].map(([label, c]) => ({ label, ...c })).sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label, "vi"));
}
