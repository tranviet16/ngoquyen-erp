import { afterEach, describe, expect, it, vi } from "vitest";
import { applySort } from "@/components/data-grid/apply-filter-sort";
import type { DataGridColumn } from "@/components/data-grid/types";

type Row = { id: number; date: string; dateIso: string | null; month: string };

const row = (id: number, date: string, month = "", dateIso: string | null = null): Row => ({ id, date, dateIso, month });

const columns: DataGridColumn<Row>[] = [
  { id: "date", title: "Ngày", kind: "text", sortKind: "date" },
  { id: "month", title: "Tháng", kind: "text", sortKind: "date" },
];

const ids = (rows: Row[]) => rows.map((r) => r.id);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DataGrid sortKind", () => {
  it("sorts dd/MM/yyyy text cells by time in both directions", () => {
    const rows = [row(1, "01/12/2026"), row(2, "05/03/2026"), row(3, "15/01/2026")];
    expect(ids(applySort(rows, { mode: "asc", col: "date" }, columns))).toEqual([3, 2, 1]);
    expect(ids(applySort(rows, { mode: "desc", col: "date" }, columns))).toEqual([1, 2, 3]);
  });

  it("sorts MM/yyyy labels by time, not by month number", () => {
    const rows = [row(1, "", "11/2026"), row(2, "", "12/2025"), row(3, "", "01/2026")];
    expect(ids(applySort(rows, { mode: "asc", col: "month" }, columns))).toEqual([2, 3, 1]);
    expect(ids(applySort(rows, { mode: "desc", col: "month" }, columns))).toEqual([1, 3, 2]);
  });

  it("keeps empty date cells last in both directions", () => {
    const rows = [row(1, ""), row(2, "05/03/2026"), row(3, "15/01/2026")];
    expect(ids(applySort(rows, { mode: "asc", col: "date" }, columns))).toEqual([3, 2, 1]);
    expect(ids(applySort(rows, { mode: "desc", col: "date" }, columns))).toEqual([2, 3, 1]);
  });

  it("falls back to the kind implied by `kind` when sortKind is absent", () => {
    const textOnly: DataGridColumn<Row>[] = [{ id: "date", title: "Ngày", kind: "text" }];
    const rows = [row(1, "15/01/2026"), row(2, "01/12/2026"), row(3, "05/03/2026")];
    // Text order (day of month first) is exactly the defect sortKind "date" exists to fix.
    expect(ids(applySort(rows, { mode: "asc", col: "date" }, textOnly))).toEqual([2, 3, 1]);
  });

  it("sorts free-text dates like empties through a sortAccessor on the original ISO date, without warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const withAccessor: DataGridColumn<Row>[] = [
      { id: "date", title: "Ngày", kind: "text", sortKind: "date", sortAccessor: (r) => r.dateIso },
    ];
    const rows = [
      row(1, "Tháng 3/2026"),
      row(2, "01/12/2026", "", "2026-12-01"),
      row(3, "15/01/2026", "", "2026-01-15"),
    ];
    expect(ids(applySort(rows, { mode: "asc", col: "date" }, withAccessor))).toEqual([3, 2, 1]);
    expect(ids(applySort(rows, { mode: "desc", col: "date" }, withAccessor))).toEqual([2, 3, 1]);
    expect(warn).not.toHaveBeenCalled();
  });
});
