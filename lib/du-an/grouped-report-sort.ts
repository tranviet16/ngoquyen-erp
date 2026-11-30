/**
 * Group keys for column sorts on the Dự án estimate screens (Dự toán, Dự toán điều chỉnh,
 * Cân đối vật tư, Định mức). Hạng mục keep the team workbook order (owner decision 30/11/2026);
 * only the rows (and material-group blocks) inside a hạng mục are sorted.
 */

import type { GroupOrder, GroupSortColumn } from "@/lib/table/group-sort";
import type { SemanticKind } from "@/lib/table/semantic-compare";

/** Hạng mục (category) groups never move: they follow the workbook order. */
export const CATEGORY_GROUP_ORDER: GroupOrder = "fixed";

/** Tree id shared by every category missing from the category list (deleted hạng mục). */
const UNKNOWN_CATEGORY_TREE_ID = -1;

/**
 * Category id of a row for both the sort and `buildCategoryTree`. A known category is its own tree
 * section; every category missing from the list is shown in the single "Không xác định" block, so it
 * maps to one id: its rows are then sorted together, and the tree does not split them again into one
 * run per deleted category. Sources are ordered by category, so the default view is unchanged.
 */
export function categoryTreeId(categoryId: number, knownCategories: ReadonlyMap<number, unknown>): number {
  return knownCategories.has(categoryId) ? categoryId : UNKNOWN_CATEGORY_TREE_ID;
}

/**
 * Hạng mục stay in workbook order; inside one, material-group blocks and ungrouped rows are sorted
 * together as units (a block moves by its total on numeric columns).
 */
export const MATERIAL_BLOCK_GROUP_ORDER: readonly GroupOrder[] = ["fixed", "by-aggregate"];

/**
 * Group path of a row on a screen with material-group blocks: its hạng mục, then its block, or a
 * one-row group of its own when it is not in a block. Rows of one block are never split, and an
 * ungrouped row on either side of a block sorts against the others.
 */
export function materialBlockGroupPath(
  categoryId: number,
  materialGroupId: number | null | undefined,
  rowId: string | number,
): readonly string[] {
  return [`category:${categoryId}`, materialGroupId != null ? `material:${materialGroupId}` : `row:${rowId}`];
}

/**
 * Level of the units inside a hạng mục (a material-group block or an ungrouped row) in
 * `materialBlockGroupPath`. Định mức orders its units at this level by what each block's NHÓM row
 * shows, because that row is always visible.
 */
export const MATERIAL_BLOCK_UNIT_LEVEL = 2;

/**
 * Sort column for a screen with material-group blocks. Additive money columns move a block by its
 * total; every other column (ratios, unit prices, quantities, text) moves it by the member that
 * sorts first. Rows inside a block are always sorted too, so an item column never looks unsorted.
 */
export function materialBlockSortColumn<T>(
  accessor: (row: T) => unknown,
  kind: SemanticKind,
  additive = true,
): GroupSortColumn<T> {
  const numeric = kind === "number" || kind === "currency";
  return numeric && additive ? { accessor, kind } : { accessor, kind, groupAggregate: "extreme" };
}

/**
 * Source order with the members of each material group pulled up to its first member, so a block
 * is contiguous before any sort (the default view) and its label row sits right above it.
 */
export function clusterMaterialBlocks<T>(rows: readonly T[], materialGroupOf: (row: T) => number | null | undefined): T[] {
  const membersByGroup = new Map<number, T[]>();
  for (const row of rows) {
    const groupId = materialGroupOf(row);
    if (groupId == null) continue;
    const members = membersByGroup.get(groupId);
    if (members) members.push(row);
    else membersByGroup.set(groupId, [row]);
  }

  const ordered: T[] = [];
  const placedGroups = new Set<number>();
  for (const row of rows) {
    const groupId = materialGroupOf(row);
    if (groupId == null) {
      ordered.push(row);
    } else if (!placedGroups.has(groupId)) {
      placedGroups.add(groupId);
      ordered.push(...(membersByGroup.get(groupId) ?? []));
    }
  }
  return ordered;
}
