import { describe, expect, it } from "vitest";
import { buildDinhMucSortColumns } from "@/lib/du-an/dinh-muc-sort-columns";
import { clusterMaterialBlocks, MATERIAL_BLOCK_GROUP_ORDER, materialBlockGroupPath } from "@/lib/du-an/grouped-report-sort";
import { rollupNormByGroup, type GroupNormRow, type MaterialGroupLite } from "@/lib/du-an/material-group-rollup";
import type { NormRow } from "@/lib/du-an/norm-service";
import { sortGroupedRows } from "@/lib/table/group-sort";

const FLAG_LABELS: Record<string, string> = { green: "OK", yellow: "Cảnh báo", red: "Vượt mức" };
const flagLabel = (flag: string) => FLAG_LABELS[flag] ?? flag;

function norm(
  id: number,
  categoryId: number,
  itemName: string,
  unit: string,
  qty: number,
  total: number,
  actualQty: number,
  actualTt: number,
  materialGroupId: number | null = null,
): NormRow {
  const usedPct = qty === 0 ? 0 : actualQty / qty;
  return {
    estimate_id: id,
    projectId: 1,
    categoryId,
    itemCode: `VT${String(id).padStart(2, "0")}`,
    itemName,
    unit,
    estimate_qty: qty,
    unitPrice: qty === 0 ? 0 : total / qty,
    estimate_total_vnd: total,
    actual_qty: actualQty,
    actual_amount_tt: actualTt,
    actual_amount_hd: 0,
    used_pct: usedPct,
    remaining_qty: qty - actualQty,
    remaining_amount_vnd: total - actualTt,
    flag: usedPct >= 0.95 ? "red" : usedPct >= 0.8 ? "yellow" : "green",
    materialGroupId,
  };
}

// Source order of vw_project_norm: by hạng mục, then item code.
const rows: NormRow[] = [
  norm(1, 10, "Đinh", "kg", 100, 1000, 90, 950),
  norm(2, 10, "Cát vàng", "m3", 10, 300, 9, 280, 7),
  norm(3, 10, "Bu lông", "cái", 50, 200, 10, 40),
  norm(4, 10, "Cát mịn", "m3", 30, 500, 3, 50, 7),
  norm(5, 10, "Xi măng", "bao", 200, 600, 0, 0),
  norm(6, 20, "Thép D10", "kg", 1000, 20000, 500, 9000, 9),
  norm(7, 20, "Thép D12", "tấn", 2, 30000, 1, 16000, 9),
  norm(8, 20, "Kẽm", "kg", 5, 100, 6, 120),
  norm(9, 20, "Ê cu", "cái", 40, 80, 4, 8, 42), // group 42 no longer exists
];
const groups: MaterialGroupLite[] = [
  { id: 7, name: "Cát xây", note: null },
  { id: 9, name: "Thép", note: null },
];
const { groupRows, groupedEstimateIds } = rollupNormByGroup(rows, groups, { yellow: 0.8, red: 0.95 });
const columns = buildDinhMucSortColumns(groupRows, flagLabel);
const presentationRows = clusterMaterialBlocks(rows, (row) => row.materialGroupId);
// Same group path as the Định mức client.
const groupPath = (row: NormRow) =>
  materialBlockGroupPath(row.categoryId, groupedEstimateIds.has(row.estimate_id) ? row.materialGroupId : null, row.estimate_id);
const groupOf = new Map<number, GroupNormRow>(groupRows.flatMap((group) => group.memberEstimateIds.map((id) => [id, group] as const)));

const sortIds = (column: string, mode: "asc" | "desc" | "default") =>
  sortGroupedRows(presentationRows, {
    groupPath,
    column: columns[column],
    mode,
    groupOrder: MATERIAL_BLOCK_GROUP_ORDER,
  }).map((row) => row.estimate_id);

// What the table shows for each numeric column: the NHÓM row of a block (renderGroupRow), else the row.
const SHOWN: Record<string, { row: (row: NormRow) => number; group: (group: GroupNormRow) => number | null }> = {
  estimateQty: { row: (row) => row.estimate_qty, group: (group) => group.est_qty_sum },
  estimateTotal: { row: (row) => row.estimate_total_vnd, group: (group) => group.est_total_vnd_sum },
  actualQty: { row: (row) => row.actual_qty, group: (group) => group.actual_qty_sum },
  actualAmount: { row: (row) => row.actual_amount_tt, group: (group) => group.actual_amount_tt_sum },
  usedPct: { row: (row) => row.used_pct, group: (group) => group.used_pct },
  remainingQty: {
    row: (row) => row.remaining_qty,
    group: (group) =>
      group.est_qty_sum != null && group.actual_qty_sum != null ? group.est_qty_sum - group.actual_qty_sum : null,
  },
  remainingAmount: {
    row: (row) => row.remaining_amount_vnd,
    group: (group) => group.est_total_vnd_sum - group.actual_amount_tt_sum,
  },
};

/** Per hạng mục, the value shown for each unit (a NHÓM row or an ungrouped row) in table order. */
function shownUnitValues(ids: number[], column: string): Map<number, (number | null)[]> {
  const byCategory = new Map<number, (number | null)[]>();
  const seenGroups = new Set<number>();
  for (const id of ids) {
    const row = rows.find((candidate) => candidate.estimate_id === id)!;
    const group = groupOf.get(id);
    if (group && seenGroups.has(group.groupId)) continue;
    if (group) seenGroups.add(group.groupId);
    const values = byCategory.get(row.categoryId) ?? [];
    values.push(group ? SHOWN[column].group(group) : SHOWN[column].row(row));
    byCategory.set(row.categoryId, values);
  }
  return byCategory;
}

function isOrdered(values: (number | null)[], mode: "asc" | "desc"): boolean {
  const present = values.filter((value): value is number => value != null);
  const emptiesLast = values.slice(present.length).every((value) => value == null);
  const monotone = present.every((value, index) => index === 0 || (mode === "asc" ? present[index - 1] <= value : present[index - 1] >= value));
  return emptiesLast && monotone;
}

describe("Định mức sort columns", () => {
  it("places every block at the value its NHÓM row shows, for every numeric column and direction", () => {
    for (const column of Object.keys(SHOWN)) {
      for (const mode of ["asc", "desc"] as const) {
        const ids = sortIds(column, mode);
        for (const [category, values] of shownUnitValues(ids, column)) {
          expect(isOrdered(values, mode), `${column} ${mode} hạng mục ${category}: ${values.join(", ")}`).toBe(true);
        }
      }
    }
  });

  it("sums the same accessor over the members to exactly the NHÓM row value on money and same-unit quantity columns", () => {
    const sameUnit = groupRows.find((group) => group.groupId === 7)!;
    const members = rows.filter((row) => sameUnit.memberEstimateIds.includes(row.estimate_id));
    for (const column of ["estimateQty", "estimateTotal", "actualQty", "actualAmount", "remainingQty", "remainingAmount"]) {
      const total = members.reduce((sum, row) => sum + Number(columns[column].accessor(row)), 0);
      expect(total, column).toBe(SHOWN[column].group(sameUnit));
    }
  });

  it("moves a money block by its total and sorts its members inside", () => {
    // Hạng mục 10: Bu lông 200, Xi măng 600, block Cát xây 800 (300 + 500), Đinh 1000.
    expect(sortIds("estimateTotal", "asc")).toEqual([3, 5, 2, 4, 1, 9, 8, 6, 7]);
    expect(sortIds("estimateTotal", "desc")).toEqual([1, 4, 2, 5, 3, 7, 6, 8, 9]);
  });

  it("places a block by its group % đã dùng, not by the sum of its members' %", () => {
    // Cát xây shows 12 / 40 = 30 % although its members show 90 % and 10 %.
    expect(sortIds("usedPct", "asc")).toEqual([5, 3, 2, 4, 1, 9, 6, 7, 8]);
  });

  it("sorts a mixed-unit block last on quantity columns, like the empty cell its NHÓM row shows", () => {
    for (const column of ["estimateQty", "actualQty", "remainingQty"]) {
      expect(sortIds(column, "asc").slice(-2), column).toEqual([6, 7]);
      expect(sortIds(column, "desc").slice(-2), column).toEqual([6, 7]);
    }
  });

  it("orders blocks by the NHÓM row label on text columns and keeps the rows of a stale group apart", () => {
    // Hạng mục 10: Bu lông, Cát xây (block), Đinh, Xi măng. Hạng mục 20: Ê cu, Kẽm, Thép (block).
    expect(sortIds("itemName", "asc")).toEqual([3, 2, 4, 1, 5, 9, 8, 6, 7]);
    expect(sortIds("itemName", "desc")).toEqual([5, 1, 2, 4, 3, 6, 7, 8, 9]);
  });

  it("keeps the source order (blocks clustered) in default mode", () => {
    expect(sortIds("estimateTotal", "default")).toEqual([1, 2, 4, 3, 5, 6, 7, 8, 9]);
  });
});
