/**
 * Sort cột trên các màn báo cáo Đối chiếu DT-HĐ-TT (không DOM: hàm thuần + markup render tĩnh lần đầu):
 *   - HĐ-TT: cột tiền xếp nhóm đầu mối theo tổng nhóm và NCC trong nhóm; NCC, L, Z chỉ xếp trong nhóm; sort chạy
 *     trên nhóm đã lọc; chỉ hàng đầu cột lá sort, đầu nhóm cột, cột ô nhập H / S và dòng tổng không sort;
 *   - DT-HĐ: khối là đơn vị sort của bảng tóm tắt, thực tế chưa chốt (trống) xếp cuối cả hai chiều, cột tình trạng
 *     không sort;
 *   - Phần B và Tổng quan: sort phẳng theo giá trị gốc.
 * Bấm đầu cột (đổi trạng thái) do phiên trình duyệt kiểm; render đã sort của DT-HĐ ở dt-hd-screen-sorted-render.test.ts.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SUMMARY_SORT_COLUMNS } from "@/components/du-an/dt-hd-tt/dt-hd-screen-block";
import { DtHdScreenPartB, PART_B_SORT_COLUMNS } from "@/components/du-an/dt-hd-tt/dt-hd-screen-part-b";
import { HD_TT_SORT_COLUMNS, sortHdTtGroups } from "@/components/du-an/dt-hd-tt/hd-tt-screen-sort";
import { HdTtScreenTable, type HdTtEditController } from "@/components/du-an/dt-hd-tt/hd-tt-screen-table";
import { OVER_BUDGET_SORT_COLUMNS, OverBudgetSortableTable, type OverBudgetTableRow } from "@/components/du-an/dt-hd-tt/tong-quan-over-budget-table";
import { TongQuanView } from "@/components/du-an/dt-hd-tt/tong-quan-view";
import { buildDtHdReport, type DtHdInvoiceRow } from "@/lib/du-an/dt-hd-tt/dt-hd-report";
import { buildScreenView } from "@/lib/du-an/dt-hd-tt/dt-hd-screen-model";
import { buildHdTtReport } from "@/lib/du-an/dt-hd-tt/hd-tt-report";
import { buildHdTtView, buildScreenRows, HD_TT_COLUMN_GROUPS, type HdTtScreenGroup } from "@/lib/du-an/dt-hd-tt/hd-tt-screen-model";
import { buildOverview, OVER_BUDGET_SHOWN } from "@/lib/du-an/dt-hd-tt/overview";
import { buildReports } from "@/lib/du-an/dt-hd-tt/reports";
import { stableSemanticSort } from "@/lib/table/semantic-compare";
import type { SortSelection } from "@/lib/table/sort-state";
import { boardOf, linksOf, overBudgetInputs } from "@/lib/du-an/dt-hd-tt/__tests__/overview-fixture";
import { fixture } from "@/lib/du-an/dt-hd-tt/__tests__/report-fixture";

const count = (html: string, needle: string) => html.split(needle).length - 1;
const asc = (col: string): SortSelection => ({ mode: "asc", col });
const desc = (col: string): SortSelection => ({ mode: "desc", col });
/** Thứ tự hiện: khóa nhóm, và id NCC theo từng nhóm. */
const shape = (groups: readonly HdTtScreenGroup[]) => ({
  groups: groups.map((g) => String(g.key)),
  rows: Object.fromEntries(groups.map((g) => [String(g.key), g.rows.map((r) => r.supplierId)])),
});

// Fixture: đầu mối 11 (NCC 1), 12 (NCC 2), 13 (NCC 3 Sobek, NCC 4 Chương Dương), none (NCC 5).
// E gồm VAT: NCC1 15,66tr; NCC2 70,2tr; NCC3 2,16tr; NCC4 1,08tr; NCC5 4,32tr → tổng nhóm 13 = 3,24tr.
const hdTtGroups = (loc?: "con-phai-lay-hd") => buildHdTtView(buildScreenRows(buildHdTtReport(fixture()).rows), loc).groups;

describe("HĐ-TT sort, groups by đầu mối", () => {
  it("default returns the groups untouched", () => {
    const groups = hdTtGroups();
    expect(sortHdTtGroups(groups, { mode: "default" })).toBe(groups);
    expect(sortHdTtGroups(groups, asc("khong-co-cot"))).toBe(groups);
  });

  it("a money column moves đầu mối groups by their total and sorts suppliers inside", () => {
    const groups = hdTtGroups();
    expect(shape(sortHdTtGroups(groups, asc("invoiceTotal")))).toEqual({
      groups: ["13", "none", "11", "12"],
      rows: { 13: [4, 3], none: [5], 11: [1], 12: [2] },
    });
    expect(shape(sortHdTtGroups(groups, desc("invoiceTotal")))).toEqual({
      groups: ["12", "11", "none", "13"],
      rows: { 12: [2], 11: [1], none: [5], 13: [3, 4] },
    });
  });

  it("the supplier name, L and Z columns keep the groups in place and sort only inside them", () => {
    const groups = hdTtGroups();
    const source = shape(groups).groups;
    for (const col of ["supplierName", "paidRatio", "todo"]) {
      expect(shape(sortHdTtGroups(groups, asc(col))).groups, col).toEqual(source);
      expect(shape(sortHdTtGroups(groups, desc(col))).groups, col).toEqual(source);
    }
    // Chương Dương < Sobek; L: Chương Dương 0, Sobek 5tr / 2,16tr.
    expect(shape(sortHdTtGroups(groups, asc("supplierName"))).rows[13]).toEqual([4, 3]);
    expect(shape(sortHdTtGroups(groups, desc("supplierName"))).rows[13]).toEqual([3, 4]);
    expect(shape(sortHdTtGroups(groups, asc("paidRatio"))).rows[13]).toEqual([4, 3]);
    expect(shape(sortHdTtGroups(groups, desc("paidRatio"))).rows[13]).toEqual([3, 4]);
  });

  it("keeps each group's name and key, and never splits or drops a row", () => {
    const groups = hdTtGroups();
    const sorted = sortHdTtGroups(groups, desc("actual"));
    expect(sorted.map((g) => g.name).sort()).toEqual(groups.map((g) => g.name).sort());
    expect(sorted.flatMap((g) => g.rows.map((r) => r.supplierId)).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(sorted.map((g) => g.key)).size).toBe(sorted.length);
  });

  it("sorts only the rows the loc filter shows", () => {
    const filtered = hdTtGroups("con-phai-lay-hd");
    const shown = filtered.flatMap((g) => g.rows.map((r) => r.supplierId)).sort();
    for (const sort of [asc("invoiceTotal"), desc("debt"), asc("supplierName")]) {
      expect(sortHdTtGroups(filtered, sort).flatMap((g) => g.rows.map((r) => r.supplierId)).sort()).toEqual(shown);
    }
  });

  it("declares a sort column for every leaf header and none for the H / S input columns", () => {
    const moneyKeys = HD_TT_COLUMN_GROUPS.flatMap((g) => g.keys);
    expect(Object.keys(HD_TT_SORT_COLUMNS).sort()).toEqual([...moneyKeys, "supplierName", "paidRatio", "todo"].sort());
    for (const k of moneyKeys) expect(HD_TT_SORT_COLUMNS[k], k).toMatchObject({ kind: "currency", groupOrder: "by-aggregate" });
    expect(HD_TT_SORT_COLUMNS.paidRatio).toMatchObject({ kind: "number", groupOrder: "fixed" });
  });
});

describe("HĐ-TT table, sortable headers", () => {
  const report = buildHdTtReport(fixture());
  const NOOP_EDIT: HdTtEditController = { drafts: {}, saving: new Set(), change: () => {}, commit: () => {}, revert: () => {}, register: () => {} };
  const table = (edit: HdTtEditController | null, sort: SortSelection = { mode: "default" }) =>
    renderToStaticMarkup(
      createElement(HdTtScreenTable, {
        projectId: 4, groups: sortHdTtGroups(hdTtGroups(), sort), sort, onToggleSort: () => {}, totals: report.totals, filtering: false, edit,
      }),
    );

  it("makes only the leaf headers sortable: NCC, 13 money columns, L and Z", () => {
    for (const html of [table(null), table(NOOP_EDIT)]) {
      expect(count(html, "aria-sort=")).toBe(16);
      // Công thức của cột nằm trên nút sort (nút phủ cả ô), kèm trạng thái sort.
      expect(html).toMatch(/<th [^>]*aria-sort="none"[^>]*data-money-col="toPay"><button [^>]*title="J = max\(0, E − I\)\nThứ tự mặc định"/);
      expect(html).toMatch(/<th [^>]*aria-sort="none"[^>]*><button [^>]*title="L = I \/ E\nThứ tự mặc định"/);
      expect(html).toMatch(/<th [^>]*aria-sort="none"[^>]*><button [^>]*title="Z nhập tay\nThứ tự mặc định"/);
      for (const m of html.matchAll(/<th [^>]*data-col-group="[^"]+"[^>]*>/g)) expect(m[0]).not.toContain("aria-sort");
    }
  });

  it("leaves the H / S input headers and the sticky total row without a sort control", () => {
    const html = table(NOOP_EDIT);
    for (const m of html.matchAll(/<th [^>]*data-edit-col="[HS]"[^>]*>/g)) expect(m[0]).not.toContain("aria-sort");
    expect(count(html, "data-edit-col=")).toBe(2);
    const total = html.slice(html.indexOf("<tfoot"));
    expect(total).toMatch(/^<tfoot class="sticky bottom-0 z-20 bg-muted font-semibold" data-hd-tt-total="">/);
    expect(total).not.toContain("<button");
  });

  it("draws the groups in the order the screen sorted them and marks only that header", () => {
    const sorted = table(null, asc("invoiceTotal"));
    expect([...sorted.matchAll(/data-hd-tt-group="([^"]+)"/g)].map((m) => m[1])).toEqual(["13", "none", "11", "12"]);
    expect([...sorted.matchAll(/data-hd-tt-row="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([4, 3, 5, 1, 2]);
    expect(count(sorted, 'aria-sort="ascending"')).toBe(1);
    expect(sorted).toMatch(/<th [^>]*aria-sort="ascending"[^>]*data-money-col="invoiceTotal"/);
    // Dòng tổng là tổng cả bảng, không đổi theo sort.
    expect(sorted.slice(sorted.indexOf("<tfoot"))).toBe(table(null).slice(table(null).indexOf("<tfoot")));
  });
});

describe("DT-HĐ summary sort", () => {
  // Khối: 11 Đại Ngàn (DT 22,5tr), 12 Bê tông HP (130tr), 13 Sobek (0), none (80tr, chưa có thực tế).
  const blocks = buildScreenView(buildDtHdReport(fixture()), {}).blocks;
  const order = (col: string, mode: "asc" | "desc") => {
    const c = SUMMARY_SORT_COLUMNS[col];
    return stableSemanticSort(blocks, c.accessor, mode, c.kind).map((b) => String(b.key));
  };

  it("sorts whole blocks by a summary money column", () => {
    expect(order("valueDt", "asc")).toEqual(["13", "11", "none", "12"]);
    expect(order("valueDt", "desc")).toEqual(["12", "none", "11", "13"]);
  });

  it("puts the block without a settled thực tế last in both directions", () => {
    expect(order("actualExVat", "asc").at(-1)).toBe("none");
    expect(order("actualExVat", "desc").at(-1)).toBe("none");
    expect(order("actualExVat", "desc").slice(0, 3)).toEqual(["12", "11", "13"]);
  });

  it("sorts by đầu mối name with Vietnamese collation", () => {
    expect(order("name", "asc")).toEqual(["12", "none", "11", "13"]);
  });

  it("reads the same fields as the summary cells", () => {
    for (const b of blocks) {
      for (const [id, value] of Object.entries(b.summary.values)) expect(SUMMARY_SORT_COLUMNS[id].accessor(b), id).toBe(value);
    }
  });
});

describe("DT-HĐ Phần B and Tổng quan, flat sort", () => {
  const line = (id: number, supplierName: string, invoiceNo: string, qty: number | null, amount: number): DtHdInvoiceRow => ({
    invoiceLineId: id, supplierName, invoiceNo, itemName: `Hàng ${id}`, unit: "cái", qty, factor: 1, qtyConverted: qty, amount, outsideReason: "chua_gan",
  });
  const lines = [line(1, "Sobek", "10", 2, 500_000), line(2, "Ánh Dương", "", null, 2_000_000), line(3, "Bê tông", "2", 10, 1_000_000)];
  const ids = (col: string, mode: "asc" | "desc") => {
    const c = PART_B_SORT_COLUMNS[col];
    return stableSemanticSort(lines, c.accessor, mode, c.kind).map((l) => l.invoiceLineId);
  };

  it("Phần B sorts by raw numbers, natural invoice numbers, and keeps blanks last", () => {
    expect(ids("amount", "desc")).toEqual([2, 3, 1]);
    expect(ids("qty", "asc")).toEqual([1, 3, 2]);
    expect(ids("qty", "desc")).toEqual([3, 1, 2]);
    expect(ids("invoiceNo", "asc")).toEqual([3, 1, 2]);
    expect(ids("supplierName", "asc")).toEqual([2, 3, 1]);
  });

  it("Phần B renders six sortable headers per list and an unsortable link column", () => {
    const html = renderToStaticMarkup(createElement(DtHdScreenPartB, { projectId: 4, report: buildDtHdReport(fixture()), partBKeys: {} }));
    expect(count(html, "<table")).toBe(2);
    expect(count(html, "aria-sort=")).toBe(12);
  });

  it("Tổng quan over-budget rows sort flat by every column", () => {
    const row = (counterpartyId: number, name: string, kindLabel: string, dtInclVat: number, actual: number): OverBudgetTableRow => ({
      counterpartyId, name, kindLabel, dtInclVat, actual, diff: dtInclVat - actual, href: `/x/${counterpartyId}`,
    });
    const rows = [row(1, "Sobek", "NCC", 10, 30), row(2, "Đại Ngàn", "Tổ nhân công", 50, 55), row(3, "Bê tông", "Khác", 5, 40)];
    const sorted = (col: string, mode: "asc" | "desc") => {
      const c = OVER_BUDGET_SORT_COLUMNS[col];
      return stableSemanticSort(rows, c.accessor, mode, c.kind).map((r) => r.counterpartyId);
    };
    expect(sorted("diff", "asc")).toEqual([3, 1, 2]);
    expect(sorted("dtInclVat", "desc")).toEqual([2, 1, 3]);
    expect(sorted("actual", "asc")).toEqual([1, 3, 2]);
    expect(sorted("name", "asc")).toEqual([3, 2, 1]);
    expect(sorted("kind", "asc")).toEqual([3, 1, 2]);
    const html = renderToStaticMarkup(createElement(OverBudgetSortableTable, { rows, shown: 5 }));
    expect(count(html, "aria-sort=")).toBe(5);
    expect(count(html, "data-over-budget=")).toBe(3);
  });

  it("Tổng quan shows the five most over-budget rows first by default and sorts the whole list before cutting it", () => {
    const inp = overBudgetInputs();
    const o = buildOverview(buildReports(inp), boardOf(inp), linksOf(inp));
    const html = renderToStaticMarkup(createElement(TongQuanView, { projectId: 4, projectLabel: "CT01", overview: o }));
    const details = html.indexOf(`Xem thêm ${o.overBudget.rows.length - OVER_BUDGET_SHOWN} đầu mối`);
    expect(details).toBeGreaterThan(-1);
    expect(count(html.slice(0, details), "aria-sort=")).toBe(5);
    expect(count(html.slice(details), "aria-sort=")).toBe(5);
    const firstIds = [...html.slice(0, details).matchAll(/data-over-budget="(\d+)"/g)].map((m) => Number(m[1]));
    expect(firstIds).toEqual(o.overBudget.rows.slice(0, OVER_BUDGET_SHOWN).map((r) => r.counterpartyId));
  });
});
