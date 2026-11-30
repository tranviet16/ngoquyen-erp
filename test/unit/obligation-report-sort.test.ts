/**
 * Báo cáo nghĩa vụ nhà nước: blocks Thuế / Bảo hiểm / Khác.
 *   - default order is Thuế, Bảo hiểm, Khác although the server orders rows by category code;
 *   - a money column moves whole blocks by the "Cộng nhóm" total the table shows, and sorts inside;
 *   - the name column keeps the blocks in place.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  categoryBlocks,
  OBLIGATION_GROUP_ORDER,
  obligationGroupKey,
  ObligationReportTable,
  obligationSortColumns,
  obligationTotals,
  orderByCategoryBlock,
} from "@/components/tai-chinh/obligation-report-table";
import type { ObligationReportRow } from "@/lib/tai-chinh/state-obligation-report";
import { sortGroupedRows } from "@/lib/table/group-sort";
import type { SortMode } from "@/lib/table/sort-state";

const row = (typeId: number, category: string, name: string, closing: string, increase = "0"): ObligationReportRow => ({
  typeId,
  name,
  code: null,
  category,
  sortOrder: typeId,
  opening: "0",
  increase,
  decrease: "0",
  closing,
});

// Server order: ORDER BY category, sortOrder → bao_hiem, khac, thue.
const rows: readonly ObligationReportRow[] = Object.freeze([
  row(1, "bao_hiem", "BHXH", "120000000.5", "10"),
  row(2, "bao_hiem", "BHYT", "30000000", "20"),
  row(3, "khac", "Phí môn bài", "3000000", "500"),
  row(4, "thue", "Thuế GTGT", "40000000", "1"),
  row(5, "thue", "Thuế TNDN", "15000000", "2"),
]);

const blocksFor = (column: keyof typeof obligationSortColumns, mode: SortMode) =>
  categoryBlocks(
    sortGroupedRows(orderByCategoryBlock(rows), {
      groupPath: (r) => [obligationGroupKey(r)],
      column: obligationSortColumns[column],
      mode,
      groupOrder: OBLIGATION_GROUP_ORDER,
    }),
  );

describe("obligation report sort", () => {
  it("shows Thuế, Bảo hiểm, Khác by default", () => {
    expect(blocksFor("closing", "default").map((block) => block.category)).toEqual(["thue", "bao_hiem", "khac"]);
    const html = renderToStaticMarkup(createElement(ObligationReportTable, { rows: [...rows] }));
    expect(html.indexOf("Nhóm Thuế")).toBeLessThan(html.indexOf("Nhóm Bảo hiểm"));
    expect(html.indexOf("Nhóm Bảo hiểm")).toBeLessThan(html.indexOf("Nhóm Khác"));
  });

  it("moves blocks by the Cộng nhóm total shown, and sorts the rows inside", () => {
    for (const column of ["opening", "increase", "decrease", "closing"] as const) {
      for (const mode of ["asc", "desc"] as const) {
        const blocks = blocksFor(column, mode);
        const totals = blocks.map((block) => obligationTotals(block.rows)[column]);
        const sorted = [...totals].sort((a, b) => (mode === "asc" ? a - b : b - a));
        expect(totals, `${column} ${mode}`).toEqual(sorted);
      }
    }
    const desc = blocksFor("closing", "desc");
    expect(desc.map((block) => block.category)).toEqual(["bao_hiem", "thue", "khac"]);
    expect(desc[1].rows.map((r) => r.name)).toEqual(["Thuế GTGT", "Thuế TNDN"]);
    expect(blocksFor("closing", "asc")[1].rows.map((r) => r.name)).toEqual(["Thuế TNDN", "Thuế GTGT"]);
  });

  it("keeps the blocks in place on the name column", () => {
    const desc = blocksFor("name", "desc");
    expect(desc.map((block) => block.category)).toEqual(["thue", "bao_hiem", "khac"]);
    expect(desc[0].rows.map((r) => r.name)).toEqual(["Thuế TNDN", "Thuế GTGT"]);
  });
});
