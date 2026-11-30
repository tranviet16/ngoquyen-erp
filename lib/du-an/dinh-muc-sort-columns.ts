/**
 * Sort columns of the Định mức table. A material-group block is shown as a NHÓM row (the authoritative
 * group values) followed by its muted member rows, so a block sorts by what its NHÓM row shows:
 * - money columns: the NHÓM row shows the sum of the members, so the block moves by that sum and its
 *   members are sorted inside it;
 * - quantity columns: the same, except for a group with mixed units, whose NHÓM row shows "—": its
 *   members count as empty, so the block sorts last like any empty cell;
 * - % đã dùng and text columns: the NHÓM row shows a group value that is not a sum (a ratio, the
 *   group name, the group flag), so the block is placed by that value and its members keep their
 *   order.
 */

import type { GroupNormRow } from "@/lib/du-an/material-group-rollup";
import type { NormRow } from "@/lib/du-an/norm-service";
import type { GroupSortColumn } from "@/lib/table/group-sort";
import { MATERIAL_BLOCK_UNIT_LEVEL } from "./grouped-report-sort";

export function buildDinhMucSortColumns(
  groupRows: readonly GroupNormRow[],
  flagLabel: (flag: string) => string,
): Record<string, GroupSortColumn<NormRow>> {
  const groupByMember = new Map<number, GroupNormRow>();
  for (const group of groupRows) {
    for (const estimateId of group.memberEstimateIds) groupByMember.set(estimateId, group);
  }

  /** Value on the row's NHÓM row when it is a block member, else the row's own value. */
  const shown =
    (rowValue: (row: NormRow) => unknown, groupValue: (group: GroupNormRow) => unknown) =>
    (row: NormRow): unknown => {
      const group = groupByMember.get(row.estimate_id);
      return group ? groupValue(group) : rowValue(row);
    };
  /** Quantities of a mixed-unit group are not comparable: the NHÓM row shows "—". */
  const quantity =
    (rowValue: (row: NormRow) => number) =>
    (row: NormRow): number | null => {
      const group = groupByMember.get(row.estimate_id);
      return group && !group.unitConsistent ? null : rowValue(row);
    };
  const byGroupRow = (
    rowValue: (row: NormRow) => unknown,
    groupValue: (group: GroupNormRow) => unknown,
    kind: GroupSortColumn<NormRow>["kind"],
  ): GroupSortColumn<NormRow> => ({ accessor: shown(rowValue, groupValue), kind, groupLevel: MATERIAL_BLOCK_UNIT_LEVEL });

  return {
    itemCode: byGroupRow((row) => row.itemCode, () => "NHÓM", "text"),
    itemName: byGroupRow((row) => row.itemName, (group) => group.groupName, "text"),
    unit: byGroupRow((row) => row.unit, (group) => group.unitLabel ?? "hỗn hợp", "text"),
    estimateQty: { accessor: quantity((row) => row.estimate_qty), kind: "number" },
    estimateTotal: { accessor: (row) => row.estimate_total_vnd, kind: "currency" },
    actualQty: { accessor: quantity((row) => row.actual_qty), kind: "number" },
    actualAmount: { accessor: (row) => row.actual_amount_tt, kind: "currency" },
    usedPct: byGroupRow((row) => row.used_pct, (group) => group.used_pct, "number"),
    remainingQty: { accessor: quantity((row) => row.remaining_qty), kind: "number" },
    remainingAmount: { accessor: (row) => row.remaining_amount_vnd, kind: "currency" },
    flag: byGroupRow((row) => flagLabel(row.flag ?? ""), (group) => flagLabel(group.flag), "text"),
  };
}
