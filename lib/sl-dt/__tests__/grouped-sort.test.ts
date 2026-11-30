import { describe, expect, it } from "vitest";
import { rollupDoanhThu, type DoanhThuRow } from "@/lib/sl-dt/rollup";
import { placeSortedLots, SL_DT_GROUP_ORDER, slDtGroupPath } from "@/lib/sl-dt/grouped-sort";
import { sortGroupedRows, type GroupSortColumn } from "@/lib/table/group-sort";
import type { SortMode } from "@/lib/table/sort-state";

const lot = (code: string, phaseCode: string, groupCode: string, sortOrder: number, dtThoKy: number, pctLuyKe: number): DoanhThuRow => ({
  kind: "lot",
  lotId: Number(code.slice(1)),
  code,
  lotName: `Lô ${code}`,
  phaseCode,
  groupCode,
  sortOrder,
  contractValue: 0,
  dtKeHoachKy: 0,
  dtThoKy,
  dtThoLuyKe: 0,
  qtTratChua: 0,
  dtTratKy: 0,
  dtTratLuyKe: 0,
  cnTho: 0,
  cnTrat: 0,
  dtKy: 0,
  dtLuyKe: 0,
  cnTong: 0,
  pctKeHoach: 0,
  pctLuyKe,
});

// Paper form: P1 (G1 small, G2 large), then P2 (much larger) — a by-total order would swap them all.
const report = rollupDoanhThu([
  lot("L1", "P1", "G1", 1, 30, 0.5),
  lot("L2", "P1", "G1", 2, 10, 0.9),
  lot("L3", "P1", "G2", 1, 500, 0.1),
  lot("L4", "P1", "G2", 2, 700, 0.2),
  lot("L5", "P2", "G1", 1, 9000, 0.3),
  lot("L6", "P2", "G1", 2, 8000, 0.7),
]);
const lots = report.filter((row) => row.kind === "lot");

const COLUMNS: Record<string, GroupSortColumn<DoanhThuRow>> = {
  dtThoKy: { accessor: (row) => row.dtThoKy, kind: "currency" },
  pctLuyKe: { accessor: (row) => row.pctLuyKe, kind: "number" },
  lotName: { accessor: (row) => row.lotName, kind: "text" },
};

// Same path as the SL-DT report clients: sorted lots placed back into the report's lot slots.
const display = (column: string, mode: SortMode) =>
  placeSortedLots(
    report,
    sortGroupedRows(lots, { groupPath: slDtGroupPath, column: COLUMNS[column], mode, groupOrder: SL_DT_GROUP_ORDER }),
  );
const groupOf = (row: DoanhThuRow) => slDtGroupPath(row).join("/");

describe("SL-DT grouped sort", () => {
  it("keeps every phase, group and subtotal row in place in all three states", () => {
    for (const column of Object.keys(COLUMNS)) {
      for (const mode of ["default", "asc", "desc"] as const) {
        const rows = display(column, mode);
        expect(rows).toHaveLength(report.length);
        rows.forEach((row, index) => {
          if (report[index].kind !== "lot") expect(row, `${column} ${mode} #${index}`).toBe(report[index]);
          else expect(groupOf(row), `${column} ${mode} #${index}`).toBe(groupOf(report[index]));
        });
      }
    }
  });

  it("sorts lots inside their own group only, even on money columns", () => {
    const codes = (column: string, mode: SortMode) => display(column, mode).filter((row) => row.kind === "lot").map((row) => row.code);
    expect(codes("dtThoKy", "desc")).toEqual(["L1", "L2", "L4", "L3", "L5", "L6"]);
    expect(codes("dtThoKy", "asc")).toEqual(["L2", "L1", "L3", "L4", "L6", "L5"]);
    expect(codes("pctLuyKe", "asc")).toEqual(["L1", "L2", "L3", "L4", "L5", "L6"]);
    expect(codes("pctLuyKe", "desc")).toEqual(["L2", "L1", "L4", "L3", "L6", "L5"]);
    expect(codes("lotName", "desc")).toEqual(["L2", "L1", "L4", "L3", "L6", "L5"]);
    expect(codes("dtThoKy", "default")).toEqual(["L1", "L2", "L3", "L4", "L5", "L6"]);
  });

  it("keeps a group contiguous for screens that draw a header when the group changes", () => {
    // Tiến độ XD / Tiến độ nộp tiền sort the lot list directly and add a header on each change.
    for (const mode of ["asc", "desc"] as const) {
      const sorted = sortGroupedRows(lots, { groupPath: slDtGroupPath, column: COLUMNS.dtThoKy, mode, groupOrder: SL_DT_GROUP_ORDER });
      const headers = sorted.map(groupOf).filter((key, index, keys) => index === 0 || keys[index - 1] !== key);
      expect(headers).toEqual(["P1/G1", "P1/G2", "P2/G1"]);
    }
  });
});
