/**
 * Sort cột của bảng HĐ-TT trên màn hình (hd-tt-screen-table.tsx), không bao giờ tách một nhóm đầu mối:
 *   - 13 cột tiền: nhóm đầu mối đổi chỗ theo tổng cột của các NCC đang hiện, NCC xếp lại trong nhóm;
 *   - L (Đã trả / HĐ): tỷ lệ cộng lại không ra "tổng nhóm" có nghĩa → nhóm đứng yên, NCC xếp trong nhóm;
 *   - NCC và Z (chữ): nhóm đứng yên, NCC xếp trong nhóm.
 * Nhóm vào đây là nhóm đang hiện (đã lọc `loc`), nên tổng dùng để xếp là tổng của dòng đang hiện. Dòng tổng
 * (`tfoot`) không đi qua đây. Accessor trả giá trị gốc, so sánh do engine chung `sortGroupedRows` lo.
 * Cùng thứ tự đó quyết định "dòng dưới" của chế độ nhập (`nextEditKey`): Enter đi tới dòng ngay dưới trên màn.
 * Module thuần, an toàn cho bundle client.
 */

import {
  canTypeSplit, draftKey, HD_TT_COLUMN_GROUPS, type HdTtEditField, type HdTtScreenGroup, type HdTtScreenRow,
} from "@/lib/du-an/dt-hd-tt/hd-tt-screen-model";
import { sortGroupedRows, type GroupOrder, type GroupSortColumn } from "@/lib/table/group-sort";
import type { SemanticKind } from "@/lib/table/semantic-compare";
import type { SortSelection } from "@/lib/table/sort-state";

/** Cột sort của bảng HĐ-TT: accessor + kind, và cách nhóm đầu mối phản ứng khi sort cột này. */
export interface HdTtSortColumn extends GroupSortColumn<HdTtScreenRow> {
  groupOrder: GroupOrder;
}

const column = (accessor: (row: HdTtScreenRow) => unknown, kind: SemanticKind, groupOrder: GroupOrder): HdTtSortColumn => ({ accessor, kind, groupOrder });

/** Khóa cột sort → cột. Khóa của cột tiền là khóa tiền (`invoiceTotal`, …), như `data-money-col`. */
export const HD_TT_SORT_COLUMNS: Readonly<Record<string, HdTtSortColumn>> = Object.fromEntries([
  ["supplierName", column((r) => r.supplierName, "text", "fixed")],
  ...HD_TT_COLUMN_GROUPS.flatMap((g) => g.keys).map((k) => [k, column((r) => r[k], "currency", "by-aggregate")] as const),
  ["paidRatio", column((r) => r.paidRatio, "number", "fixed")],
  ["todo", column((r) => r.todo, "text", "fixed")],
]);

/**
 * Nhóm theo thứ tự hiện sau khi sort; mỗi nhóm giữ nguyên tên / khóa, chỉ thay mảng dòng. `default` (hoặc khóa
 * cột lạ) trả đúng mảng vào.
 */
export function sortHdTtGroups(groups: readonly HdTtScreenGroup[], sort: SortSelection): readonly HdTtScreenGroup[] {
  if (sort.mode === "default") return groups;
  const col = HD_TT_SORT_COLUMNS[sort.col];
  if (col === undefined) return groups;

  const groupOf = new Map<HdTtScreenRow, HdTtScreenGroup>();
  for (const g of groups) for (const r of g.rows) groupOf.set(r, g);
  const sorted = sortGroupedRows(
    groups.flatMap((g) => g.rows),
    { groupPath: (r) => [String(groupOf.get(r)?.key)], column: col, mode: sort.mode, groupOrder: col.groupOrder },
  );

  const regrouped = new Map<HdTtScreenGroup, HdTtScreenRow[]>();
  for (const r of sorted) {
    const g = groupOf.get(r);
    if (g === undefined) continue;
    const rows = regrouped.get(g);
    if (rows) rows.push(r);
    else regrouped.set(g, [r]);
  }
  return [...regrouped].map(([g, rows]) => ({ ...g, rows }));
}

/**
 * Khóa ô (`linkId:trường`) cùng trường ở dòng nhập được ngay dưới `row`, theo đúng thứ tự `groups` đưa vào —
 * màn truyền nhóm đang hiện (đã lọc và sort), nên đây là dòng ngay dưới trên màn chứ không phải dòng kế theo
 * nguồn. Bỏ qua dòng không có dòng NCC (`linkId`), và với S bỏ qua dòng không nhập được S (`canTypeSplit`).
 * Dòng cuối, hoặc dòng không có trong `groups`, → undefined (con trỏ ở yên).
 */
export function nextEditKey(groups: readonly HdTtScreenGroup[], row: HdTtScreenRow, field: HdTtEditField): string | undefined {
  if (row.linkId === null) return undefined;
  const order = groups.flatMap((g) => g.rows).filter((r) => r.linkId !== null && (field !== "S" || canTypeSplit(r)));
  const at = order.findIndex((r) => r.linkId === row.linkId);
  const next = at === -1 ? undefined : order[at + 1];
  return next?.linkId != null ? draftKey(next.linkId, field) : undefined;
}
