/**
 * Chi tiết công nợ (vật tư / nhân công): grouped sort chủ thể → NCC/đối tác.
 *   - money columns move both group levels by their total, and that total is exactly the subtotal
 *     row the table shows (same rows, same fields, summed the way the server sums them);
 *   - Chủ thể / NCC columns order their groups by name and keep the rows inside;
 *   - buildGroups keeps the sorted groups whole and in order.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  buildGroups,
  DETAIL_GROUP_ORDER,
  DetailReportTable,
  detailGroupPath,
  detailSortColumns,
} from "@/components/ledger/detail-report-table";
import type { DetailRow, SubtotalRow } from "@/lib/cong-no-vt/balance-report-service";
import { sortGroupedRows } from "@/lib/table/group-sort";
import type { SortMode } from "@/lib/table/sort-state";

const MONEY = ["openingTt", "phatSinhTt", "daTraTt", "cuoiKyTt", "openingHd", "phatSinhHd", "daTraHd", "cuoiKyHd"] as const;
type Money = (typeof MONEY)[number];

let nextProject = 1;
function detail(entityId: number, entityName: string, partyId: number, partyName: string, cuoiKyTt: number, phatSinhHd: number): DetailRow {
  const projectId = nextProject++;
  return {
    entityId,
    entityName,
    partyId,
    partyName,
    projectId,
    projectName: `Công trình ${projectId}`,
    openingTt: String(cuoiKyTt * 2),
    phatSinhTt: String(projectId * 1_000_000_007),
    daTraTt: String(-cuoiKyTt),
    cuoiKyTt: String(cuoiKyTt),
    openingHd: "0",
    phatSinhHd: String(phatSinhHd),
    daTraHd: String(projectId % 3),
    cuoiKyHd: String(phatSinhHd - (projectId % 3)),
  };
}

// Server order: by entity name, party name, project name. Each party has 1–2 rows (the reported case).
const rows: readonly DetailRow[] = Object.freeze([
  detail(1, "Công ty A", 11, "NCC Bình", 5_000_000, 90),
  detail(1, "Công ty A", 11, "NCC Bình", 1_000_000, 10),
  detail(1, "Công ty A", 12, "NCC Đông", 40_000_000, 5),
  detail(2, "Công ty B", 11, "NCC Bình", 2_000_000, 7),
  detail(2, "Công ty B", 13, "NCC An", 300_000_000_000, 1),
  detail(2, "Công ty B", 13, "NCC An", -250_000_000_000, 2),
  detail(3, "Công ty C", 12, "NCC Đông", 9_000_000, 500),
]);

/** Subtotals summed like `computeSubtotals` in the balance report service (exact decimal integers). */
function serverSubtotals(source: readonly DetailRow[]): SubtotalRow[] {
  const acc = new Map<string, SubtotalRow>();
  const add = (key: string, base: Omit<SubtotalRow, Money>, row: DetailRow) => {
    const current = acc.get(key) ?? { ...base, ...Object.fromEntries(MONEY.map((field) => [field, "0"])) } as SubtotalRow;
    for (const field of MONEY) current[field] = (BigInt(current[field]) + BigInt(row[field])).toString();
    acc.set(key, current);
  };
  for (const row of source) {
    add(`ep:${row.entityId}:${row.partyId}`, { kind: "entity-party", entityId: row.entityId, partyId: row.partyId }, row);
    add(`e:${row.entityId}`, { kind: "entity", entityId: row.entityId }, row);
  }
  return [...acc.values()];
}
const subtotals = serverSubtotals(rows);
const entitySubtotal = (entityId: number, field: Money) =>
  BigInt(subtotals.find((s) => s.kind === "entity" && s.entityId === entityId)![field]);
const partySubtotal = (entityId: number, partyId: number, field: Money) =>
  BigInt(subtotals.find((s) => s.kind === "entity-party" && s.entityId === entityId && s.partyId === partyId)![field]);

const sort = (column: string, mode: SortMode) =>
  sortGroupedRows(rows, { groupPath: detailGroupPath, column: detailSortColumns[column], mode, groupOrder: DETAIL_GROUP_ORDER });

function ordered(values: bigint[], mode: "asc" | "desc"): boolean {
  return values.every((value, index) => index === 0 || (mode === "asc" ? values[index - 1] <= value : values[index - 1] >= value));
}

describe("ledger detail report sort", () => {
  it("orders chủ thể and NCC by the subtotal rows the table shows, for every money column", () => {
    for (const field of MONEY) {
      for (const mode of ["asc", "desc"] as const) {
        const groups = buildGroups(sort(field, mode));
        const label = `${field} ${mode}`;
        expect(ordered(groups.map((group) => entitySubtotal(group.entityId, field)), mode), label).toBe(true);
        for (const group of groups) {
          const partyTotals = group.partyGroups.map((party) => partySubtotal(group.entityId, party.partyId, field));
          expect(ordered(partyTotals, mode), `${label} entity ${group.entityId}`).toBe(true);
          for (const party of group.partyGroups) {
            expect(ordered(party.detailRows.map((row) => BigInt(row[field])), mode), `${label} party ${party.partyId}`).toBe(true);
          }
        }
      }
    }
  });

  it("puts the largest closing debt first: biggest chủ thể, then biggest NCC inside it", () => {
    const groups = buildGroups(sort("cuoiKyTt", "desc"));
    expect(groups.map((group) => group.entityName)).toEqual(["Công ty B", "Công ty A", "Công ty C"]);
    expect(groups[0].partyGroups.map((party) => party.partyName)).toEqual(["NCC An", "NCC Bình"]);
    expect(groups[1].partyGroups.map((party) => party.partyName)).toEqual(["NCC Đông", "NCC Bình"]);
  });

  it("sorts groups by chủ thể name and keeps NCC groups and rows inside in source order", () => {
    const desc = sort("entityName", "desc");
    expect(buildGroups(desc).map((group) => group.entityName)).toEqual(["Công ty C", "Công ty B", "Công ty A"]);
    expect(desc.filter((row) => row.entityId === 2)).toEqual(rows.filter((row) => row.entityId === 2));
  });

  it("sorts NCC groups by name inside each chủ thể, which stays in place", () => {
    const groups = buildGroups(sort("partyName", "asc"));
    expect(groups.map((group) => group.entityId)).toEqual([1, 2, 3]);
    expect(groups[1].partyGroups.map((party) => party.partyName)).toEqual(["NCC An", "NCC Bình"]);
    expect(groups[1].partyGroups[0].detailRows).toEqual(rows.filter((row) => row.partyId === 13));
    expect(buildGroups(sort("partyName", "desc"))[0].partyGroups.map((party) => party.partyName)).toEqual(["NCC Đông", "NCC Bình"]);
  });

  it("builds groups that keep every sorted row in its sorted place", () => {
    for (const column of Object.keys(detailSortColumns)) {
      for (const mode of ["default", "asc", "desc"] as const) {
        const sorted = sort(column, mode);
        const flattened = buildGroups(sorted).flatMap((group) => group.partyGroups.flatMap((party) => party.detailRows));
        expect(flattened, `${column} ${mode}`).toEqual(sorted);
      }
    }
    expect(sort("cuoiKyTt", "default")).toEqual(rows);
  });

  it("renders Chủ thể and the party column as sortable headers", () => {
    const html = renderToStaticMarkup(createElement(DetailReportTable, { rows: [...rows], subtotals, partyLabel: "NCC" }));
    expect(html).toContain('aria-label="Sắp xếp theo Chủ thể. Thứ tự mặc định.');
    expect(html).toContain('aria-label="Sắp xếp theo NCC. Thứ tự mặc định.');
    expect(html).toContain("Tổng Công ty A");
  });
});
