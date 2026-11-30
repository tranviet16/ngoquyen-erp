import { describe, expect, it } from "vitest";
import { sortGroupedRows, type GroupSortColumn } from "../group-sort";

type Row = { id: number; entity: string; party: string; name: string; amount: number | null };

const row = (id: number, entity: string, party: string, name: string, amount: number | null): Row =>
  Object.freeze({ id, entity, party, name, amount });

const amount: GroupSortColumn<Row> = { accessor: (r) => r.amount, kind: "currency" };
const name: GroupSortColumn<Row> = { accessor: (r) => r.name, kind: "text" };
const ids = (rows: readonly Row[]) => rows.map((r) => r.id);

describe("sortGroupedRows", () => {
  it("compares rows of one group even when another group interrupts them", () => {
    const rows = [row(1, "A", "-", "x", 9), row(2, "B", "-", "y", 1), row(3, "A", "-", "z", 1)];
    const sorted = sortGroupedRows(rows, { groupPath: (r) => [r.entity], column: amount, mode: "asc", groupOrder: "fixed" });
    expect(ids(sorted)).toEqual([3, 1, 2]);
  });

  // Entity E1 total 30, E2 total 5. Inside E1: party P1 total 25, party P2 total 5.
  const twoLevels = Object.freeze([
    row(1, "E1", "P1", "b", 20),
    row(2, "E1", "P1", "a", 5),
    row(3, "E1", "P2", "c", 5),
    row(4, "E2", "P3", "d", 5),
  ]);
  const path = (r: Row) => [r.entity, r.party];

  it("moves groups by their total at every level for a money column", () => {
    const asc = sortGroupedRows(twoLevels, { groupPath: path, column: amount, mode: "asc" });
    expect(ids(asc)).toEqual([4, 3, 2, 1]);
    const desc = sortGroupedRows(twoLevels, { groupPath: path, column: amount, mode: "desc" });
    expect(ids(desc)).toEqual([1, 2, 3, 4]);
  });

  it("keeps group order for a text column and sorts leaf rows inside the nearest group", () => {
    const desc = sortGroupedRows(twoLevels, { groupPath: path, column: name, mode: "desc" });
    expect(ids(desc)).toEqual([1, 2, 3, 4]);
    const asc = sortGroupedRows(twoLevels, { groupPath: path, column: name, mode: "asc" });
    expect(ids(asc)).toEqual([2, 1, 3, 4]);
  });

  it("never moves groups when the order is fixed", () => {
    const asc = sortGroupedRows(twoLevels, { groupPath: path, column: amount, mode: "asc", groupOrder: "fixed" });
    expect(ids(asc)).toEqual([2, 1, 3, 4]);
  });

  it("applies the group order per level", () => {
    const asc = sortGroupedRows(twoLevels, {
      groupPath: path,
      column: amount,
      mode: "asc",
      groupOrder: ["fixed", "by-aggregate"],
    });
    expect(ids(asc)).toEqual([3, 2, 1, 4]);
  });

  it("orders groups by their label for a group-label column and keeps rows inside", () => {
    const entityLabel: GroupSortColumn<Row> = { accessor: (r) => r.entity, kind: "text", groupLevel: 1 };
    const desc = sortGroupedRows(twoLevels, { groupPath: path, column: entityLabel, mode: "desc" });
    expect(ids(desc)).toEqual([4, 1, 2, 3]);
    const partyLabel: GroupSortColumn<Row> = { accessor: (r) => r.party, kind: "text", groupLevel: 2 };
    const partyDesc = sortGroupedRows(twoLevels, { groupPath: path, column: partyLabel, mode: "desc" });
    expect(ids(partyDesc)).toEqual([3, 1, 2, 4]);
  });

  it("orders groups by their smallest member asc and largest member desc for non-additive columns", () => {
    const ratio: GroupSortColumn<Row> = { accessor: (r) => r.amount, kind: "number", groupAggregate: "extreme" };
    // Group E1 holds 0.9 and 0.1 (a sum of 1.0 would wrongly beat E2's 0.5 in both directions).
    const rows = [row(1, "E1", "-", "a", 0.9), row(2, "E1", "-", "b", 0.1), row(3, "E2", "-", "c", 0.5)];
    const groupPath = (r: Row) => [r.entity];
    expect(ids(sortGroupedRows(rows, { groupPath, column: ratio, mode: "asc" }))).toEqual([2, 1, 3]);
    expect(ids(sortGroupedRows(rows, { groupPath, column: ratio, mode: "desc" }))).toEqual([1, 2, 3]);
    const twoBelow = [row(1, "E1", "-", "a", 0.4), row(2, "E1", "-", "b", 0.3), row(3, "E2", "-", "c", 0.5)];
    expect(ids(sortGroupedRows(twoBelow, { groupPath, column: ratio, mode: "desc" }))).toEqual([3, 1, 2]);
  });

  it("puts groups whose total is empty last in both directions", () => {
    const rows = [row(1, "E1", "P1", "a", null), row(2, "E2", "P2", "b", 3), row(3, "E3", "P3", "c", 1)];
    const groupPath = (r: Row) => [r.entity];
    expect(ids(sortGroupedRows(rows, { groupPath, column: amount, mode: "asc" }))).toEqual([3, 2, 1]);
    expect(ids(sortGroupedRows(rows, { groupPath, column: amount, mode: "desc" }))).toEqual([2, 3, 1]);
  });

  it("returns the source order in default mode without mutating the input", () => {
    const sorted = sortGroupedRows(twoLevels, { groupPath: path, column: amount, mode: "default" });
    expect(sorted).toEqual(twoLevels);
    expect(sorted).not.toBe(twoLevels);
    sortGroupedRows(twoLevels, { groupPath: path, column: amount, mode: "desc" });
    expect(ids(twoLevels)).toEqual([1, 2, 3, 4]);
  });
});
