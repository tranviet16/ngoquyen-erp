import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  formatSourceCell,
  SourceListTable,
  sourceSortColumns,
  type SourceColumn,
  type SourceRow,
} from "@/app/(app)/du-an/[id]/hop-dong/[contractId]/contract-source-list-table";
import { MISSING_INVOICE_NO_LABEL } from "@/lib/du-an/contract-detail/invoice-grouping";
import { stableSemanticSort } from "@/lib/table/semantic-compare";
import type { SortMode } from "@/lib/table/sort-state";
import { formatDate } from "@/lib/utils/format";

const columns: SourceColumn[] = [
  { head: "Ngày", kind: "date" },
  { head: "Số HĐ", kind: "text", empty: MISSING_INVOICE_NO_LABEL },
  { head: "Số dòng", kind: "number" },
  { head: "Giá trị HĐ", kind: "currency" },
];

const rows: SourceRow[] = [
  { key: "a", cells: ["2026-02-10", "HD-10", 3, "999"] },
  { key: "b", cells: ["2025-12-31", null, 1, "1000000"] },
  { key: "c", cells: [null, "HD-2", 12, "-5.5"] },
  { key: "d", cells: ["2026-11-01", "HD-1", 1200, null] },
];

/** Sort như `useSortableRows` làm với bộ cột của bảng: theo vị trí cột, đúng kiểu cột. */
function sortBy(columnIndex: number, mode: SortMode): string[] {
  const column = sourceSortColumns(columns)[String(columnIndex)];
  return stableSemanticSort(rows, column.accessor, mode, column.kind).map((row) => String(row.key));
}

describe("contract source list sorting", () => {
  it("keys sort columns by position, carries the column kind and reads the raw cell", () => {
    const sortColumns = sourceSortColumns(columns);
    expect(Object.keys(sortColumns)).toEqual(["0", "1", "2", "3"]);
    expect(sortColumns["3"].kind).toBe("currency");
    expect(sortColumns["3"].accessor(rows[1])).toBe("1000000");
    expect(sortColumns["1"].accessor(rows[1])).toBeNull();
  });

  it("sorts money by numeric value, not by the formatted text", () => {
    expect(sortBy(3, "asc")).toEqual(["c", "a", "b", "d"]);
    expect(sortBy(3, "desc")).toEqual(["b", "a", "c", "d"]);

    // Why raw values: the formatted strings order the other way as text ("1.000.000" before "999").
    const formatted = ["999", "1000000"].map((value) => formatSourceCell(value, columns[3]));
    expect(stableSemanticSort(formatted, (text) => text, "asc", "text")).toEqual(["1.000.000", "999"]);
  });

  it("sorts ISO dates chronologically across years and keeps missing dates last", () => {
    expect(sortBy(0, "asc")).toEqual(["b", "a", "d", "c"]);
    expect(sortBy(0, "desc")).toEqual(["d", "a", "b", "c"]);
  });

  it("sorts counts as numbers", () => {
    expect(sortBy(2, "asc")).toEqual(["b", "a", "c", "d"]);
    expect(sortBy(2, "desc")).toEqual(["d", "c", "a", "b"]);
  });

  it("keeps a missing invoice number last in both directions although it shows a label", () => {
    expect(sortBy(1, "asc")).toEqual(["d", "c", "a", "b"]);
    expect(sortBy(1, "desc")).toEqual(["a", "c", "d", "b"]);
    expect(formatSourceCell(null, columns[1])).toBe(MISSING_INVOICE_NO_LABEL);
  });

  it("returns the source order in default mode", () => {
    expect(sortBy(3, "default")).toEqual(["a", "b", "c", "d"]);
  });
});

describe("contract source list cell formatting", () => {
  it("formats dates exactly like the shared date formatter", () => {
    expect(formatSourceCell("2026-02-10", columns[0])).toBe(formatDate("2026-02-10"));
    expect(formatSourceCell("2026-02-10", columns[0])).toMatch(/^\d{2}\/\d{2}\/2026$/);
  });

  it.each([
    [{ head: "Ngày", kind: "date" }, null, "—"],
    [{ head: "Tiền", kind: "currency" }, "1234567.5", "1.234.567,5"],
    [{ head: "Tiền", kind: "currency" }, null, "—"],
    [{ head: "Số dòng", kind: "number" }, 1200, "1.200"],
    [{ head: "Nội dung", kind: "text" }, "Xi măng", "Xi măng"],
    [{ head: "Nội dung", kind: "text" }, null, ""],
    [{ head: "Nội dung", kind: "text" }, "   ", ""],
  ] as const)("formats %o / %o as %o", (column, value, expected) => {
    expect(formatSourceCell(value, column)).toBe(expected);
  });
});

describe("SourceListTable default render", () => {
  it("renders rows in source order with formatted cells, sortable headers and the fixed total row", () => {
    const markup = renderToStaticMarkup(createElement(SourceListTable, {
      columns,
      rows,
      total: ["Tổng", "", "", "1.000.993,5"],
      emptyText: "Chưa có hóa đơn.",
    }));

    expect(markup.match(/aria-sort="none"/g)).toHaveLength(columns.length);
    const order = ["HD-10", MISSING_INVOICE_NO_LABEL, "HD-2", "HD-1"].map((text) => markup.indexOf(`>${text}<`));
    expect(order.every((position, index) => position > 0 && (index === 0 || position > order[index - 1]))).toBe(true);
    expect(markup).toContain(">1.000.000<");
    expect(markup).toContain(`>${formatDate("2025-12-31")}<`);
    expect(markup.indexOf("1.000.993,5")).toBeGreaterThan(markup.indexOf("<tfoot"));
  });

  it("shows the empty text when the list has no rows", () => {
    const markup = renderToStaticMarkup(createElement(SourceListTable, {
      columns,
      rows: [],
      total: ["Tổng", "", "", "0"],
      emptyText: "Chưa có hóa đơn.",
    }));
    expect(markup).toContain("Chưa có hóa đơn.");
  });
});
