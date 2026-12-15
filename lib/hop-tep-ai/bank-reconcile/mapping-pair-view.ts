/**
 * Bảng cặp (mã đối tượng × người nhận) của khu gán sổ ngân hàng: dựng dòng từ cặp + gán đã lưu + gợi ý điền sẵn (kèm
 * UNC và diễn giải của cặp để chủ đọc nội dung chuyển khoản khi gán), rồi lọc và sắp. Lọc / sắp theo gán đã lưu, chưa lưu thì theo gợi ý — KHÔNG theo lựa chọn đang sửa, để dòng không nhảy
 * chỗ hay biến mất khi chủ đang chọn. Module thuần, dùng ở trình duyệt.
 */

import { normalizeRecordName } from "@/lib/master-data/name-match";
import type { SortSelection } from "@/lib/table/sort-state";
import type { CodeClassKind } from "./object-code-classify";
import type { PairItem, PairSummary } from "./payee-normalize";

/** Đích công trình của một mã: một công trình, "theo diễn giải" (không mã, hay mã không mang công trình) hay chưa có. */
export type ProjectPick = number | "by_description" | null;
/** Đích NCC của một người nhận: một NCC, "không phải NCC" hay chưa có. */
export type SupplierPick = number | "not_supplier" | null;

export interface PairRow {
  key: string;
  code: string | null;
  payeeKey: string | null;
  payeeLabel: string | null;
  count: number;
  amount: number;
  /** Lớp của mã chưa lưu gán; null khi cặp không có mã hoặc mã đã lưu gán. */
  codeClass: CodeClassKind | null;
  /** Mã hoặc người nhận của cặp còn chưa lưu gán. */
  pending: boolean;
  project: ProjectPick;
  projectLabel: string;
  supplier: SupplierPick;
  supplierLabel: string;
  /** Các UNC của cặp (để mở xem diễn giải). */
  items: readonly PairItem[];
  /** Diễn giải gặp nhiều nhất của cặp; "" khi không UNC nào có diễn giải. */
  descTeaser: string;
  /** Số cách viết diễn giải khác ngoài `descTeaser`. */
  descOthers: number;
  /** Mã, người nhận và mọi diễn giải, đã chuẩn hóa (`normalizeRecordName`) để tìm chữ. */
  searchText: string;
}

/** Diễn giải của UNC có chứa chữ đang tìm không; `needle` đã chuẩn hóa bằng `normalizeRecordName`, rỗng thì không. */
export function itemMatches(item: PairItem, needle: string): boolean {
  return needle !== "" && normalizeRecordName(item.desc).includes(needle);
}

/** Diễn giải hiện ở ô của dòng: đang tìm chữ mà diễn giải tiêu biểu không chứa thì lấy UNC đầu tiên có chứa. */
export function shownTeaserOf(row: Pick<PairRow, "items" | "descTeaser">, needle: string): string {
  if (needle === "" || normalizeRecordName(row.descTeaser).includes(needle)) return row.descTeaser;
  return row.items.find((it) => itemMatches(it, needle))?.desc.replace(/\s+/g, " ").trim() ?? row.descTeaser;
}

/** Diễn giải gặp nhiều nhất (hòa thì cái gặp trước) và số cách viết khác; bỏ diễn giải rỗng, so sau khi gộp khoảng trắng. */
export function descTeaserOf(items: readonly PairItem[]): { teaser: string; others: number } {
  const counts = new Map<string, number>();
  for (const it of items) {
    const d = it.desc.replace(/\s+/g, " ").trim();
    if (d !== "") counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let teaser = "";
  for (const [d, n] of counts) if (teaser === "" || n > (counts.get(teaser) ?? 0)) teaser = d;
  return { teaser, others: Math.max(0, counts.size - 1) };
}

export interface PairRowContext {
  savedCodes: ReadonlyMap<string, ProjectPick>;
  savedPayees: ReadonlyMap<string, SupplierPick>;
  codeClasses: ReadonlyMap<string, CodeClassKind>;
  /** Đích điền sẵn (theo gợi ý) của mã / người nhận chưa lưu. */
  codePick: (code: string) => ProjectPick;
  payeePick: (payeeKey: string) => SupplierPick;
  projectName: (id: number) => string;
  supplierName: (id: number) => string;
}

/** Neo (id) của khu "Quy tắc diễn giải" trên trang đối chiếu; bảng cặp trỏ tới khi diễn giải nêu nhiều công trình. */
export const BANK_RULES_ANCHOR = "bank-rules";

export const BY_DESCRIPTION_LABEL = "Theo diễn giải";
export const NO_PROJECT_LABEL = "Chưa có";
export const NOT_SUPPLIER_LABEL = "Không phải NCC";
export const NO_SUPPLIER_LABEL = "Chưa gán";

export function projectLabelOf(pick: ProjectPick, name: (id: number) => string): string {
  if (pick === null) return NO_PROJECT_LABEL;
  return pick === "by_description" ? BY_DESCRIPTION_LABEL : name(pick);
}

export function supplierLabelOf(pick: SupplierPick, name: (id: number) => string): string {
  if (pick === null) return NO_SUPPLIER_LABEL;
  return pick === "not_supplier" ? NOT_SUPPLIER_LABEL : name(pick);
}

/** Dòng của các cặp: đích lấy theo gán đã lưu, chưa lưu thì theo gợi ý điền sẵn. */
export function pairRowsOf(pairs: readonly PairSummary[], ctx: PairRowContext): PairRow[] {
  return pairs.map((p) => {
    const codeSaved = p.code !== null && ctx.savedCodes.has(p.code);
    const payeeSaved = p.payeeKey !== null && ctx.savedPayees.has(p.payeeKey);
    const project: ProjectPick = p.code === null ? "by_description" : codeSaved ? ctx.savedCodes.get(p.code) ?? null : ctx.codePick(p.code);
    const supplier: SupplierPick = p.payeeKey === null ? null : payeeSaved ? ctx.savedPayees.get(p.payeeKey) ?? null : ctx.payeePick(p.payeeKey);
    const { teaser, others } = descTeaserOf(p.items);
    return {
      items: p.items, descTeaser: teaser, descOthers: others,
      searchText: normalizeRecordName([p.code ?? "", p.payeeLabel ?? "", ...p.items.map((it) => it.desc)].join(" ")),
      key: `${p.code ?? ""}\u0000${p.payeeKey ?? ""}`,
      code: p.code, payeeKey: p.payeeKey, payeeLabel: p.payeeLabel, count: p.count, amount: p.amount,
      codeClass: p.code === null || codeSaved ? null : ctx.codeClasses.get(p.code) ?? null,
      pending: (p.code !== null && !codeSaved) || (p.payeeKey !== null && !payeeSaved),
      project, projectLabel: projectLabelOf(project, ctx.projectName),
      supplier, supplierLabel: supplierLabelOf(supplier, ctx.supplierName),
    };
  });
}

export interface PairFilter {
  /** "all", một công trình, "by_description" (Theo diễn giải) hay null (Chưa có). */
  project: ProjectPick | "all";
  /** "all", một NCC, "not_supplier" (Không phải NCC) hay null (Chưa gán: cặp có người nhận mà chưa có NCC). */
  supplier: SupplierPick | "all";
  /** Tìm trong mã, người nhận hoặc diễn giải của các UNC, không phân biệt dấu / hoa thường. */
  text: string;
  /** Chỉ cặp có mã hoặc người nhận chưa lưu gán. */
  pendingOnly: boolean;
}

export const DEFAULT_PAIR_FILTER: PairFilter = { project: "all", supplier: "all", text: "", pendingOnly: true };

export function filterPairs(rows: readonly PairRow[], f: PairFilter): PairRow[] {
  const needle = normalizeRecordName(f.text);
  return rows.filter((r) =>
    (!f.pendingOnly || r.pending)
    && (f.project === "all" || r.project === f.project)
    && (f.supplier === "all" || (r.supplier === f.supplier && (f.supplier !== null || r.payeeKey !== null)))
    && (needle === "" || r.searchText.includes(needle)));
}

/** Công trình và NCC có mặt trong các dòng, để làm lựa chọn của ô lọc. */
export function filterOptionsOf(rows: readonly PairRow[]): { projects: { id: number; label: string }[]; suppliers: { id: number; label: string }[] } {
  const projects = new Map<number, string>();
  const suppliers = new Map<number, string>();
  for (const r of rows) {
    if (typeof r.project === "number") projects.set(r.project, r.projectLabel);
    if (typeof r.supplier === "number") suppliers.set(r.supplier, r.supplierLabel);
  }
  const sorted = (m: Map<number, string>) => [...m].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, "vi"));
  return { projects: sorted(projects), suppliers: sorted(suppliers) };
}

export type PairSortKey = "code" | "payee" | "count" | "amount";

const CLASS_RANK: Record<CodeClassKind, number> = { supplier: 0, project: 1, unclear: 2 };
const classRank = (r: PairRow) => (r.codeClass === null ? 3 : CLASS_RANK[r.codeClass]);
const projectRank = (r: PairRow) => (typeof r.project === "number" ? 0 : r.project === "by_description" ? 1 : 2);
const supplierRank = (r: PairRow) => (typeof r.supplier === "number" ? 0 : r.supplier === "not_supplier" ? 1 : 2);
const text = (a: string, b: string) => a.localeCompare(b, "vi");

/** Thứ tự mặc định: lớp mã → công trình → NCC → tổng tiền giảm dần. */
function byDefault(a: PairRow, b: PairRow): number {
  return classRank(a) - classRank(b)
    || projectRank(a) - projectRank(b) || text(a.projectLabel, b.projectLabel)
    || supplierRank(a) - supplierRank(b) || text(a.supplierLabel, b.supplierLabel)
    || b.amount - a.amount || text(a.key, b.key);
}

const BY_KEY: Record<PairSortKey, (a: PairRow, b: PairRow) => number> = {
  code: (a, b) => text(a.code ?? "", b.code ?? ""),
  payee: (a, b) => text(a.payeeLabel ?? "", b.payeeLabel ?? ""),
  count: (a, b) => a.count - b.count,
  amount: (a, b) => a.amount - b.amount,
};

const isSortKey = (col: string): col is PairSortKey => Object.hasOwn(BY_KEY, col);

/** Sắp theo cột đang chọn (bấm tiêu đề: tăng → giảm → mặc định); hòa thì theo thứ tự mặc định. */
export function sortPairs(rows: readonly PairRow[], sort: SortSelection): PairRow[] {
  if (sort.mode === "default" || !isSortKey(sort.col)) return [...rows].sort(byDefault);
  const cmp = BY_KEY[sort.col];
  const sign = sort.mode === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => sign * cmp(a, b) || byDefault(a, b));
}
