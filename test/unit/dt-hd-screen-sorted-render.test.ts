/**
 * Màn DT-HĐ khi bảng tóm tắt đang sort (render tĩnh, không DOM). Render tĩnh không bấm được đầu cột, nên
 * `useSortableRows` được thay bằng bản bắt đầu ở trạng thái sort đặt sẵn — cùng phép sort của hook thật
 * (`stableSemanticSort` với accessor + kind của cột). Kiểm:
 *   - cả khối đổi chỗ: bảng con của khối đang mở đi ngay sau dòng tóm tắt của nó;
 *   - khối mở gắn theo khóa (`mo`), không theo vị trí;
 *   - bảng con giữ thứ tự nguồn; sort chạy sau lọc và số "đang lọc: hiện n / m dòng" không đổi.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SortableColumn } from "@/components/sortable-table/use-sortable-rows";
import type { SortSelection } from "@/lib/table/sort-state";

const preset = vi.hoisted((): { sort: SortSelection } => ({ sort: { mode: "default" } }));

vi.mock("@/components/sortable-table/use-sortable-rows", async () => {
  const { stableSemanticSort } = await import("@/lib/table/semantic-compare");
  return {
    useSortableRows: <T,>(rows: readonly T[], columns: Readonly<Record<string, SortableColumn<T>>>) => {
      const sort = preset.sort;
      const column = sort.mode === "default" ? undefined : columns[sort.col];
      const sortedRows = column && sort.mode !== "default" ? stableSemanticSort(rows, column.accessor, sort.mode, column.kind) : [...rows];
      return { sort, sortedRows, toggleSort: () => {} };
    },
  };
});

import { DtHdScreen } from "@/components/du-an/dt-hd-tt/dt-hd-screen";
import { buildDtHdReport } from "@/lib/du-an/dt-hd-tt/dt-hd-report";
import type { DtHdParams } from "@/lib/du-an/dt-hd-tt/screen-links";
import { fixture } from "@/lib/du-an/dt-hd-tt/__tests__/report-fixture";

const render = (sort: SortSelection, initialParams: DtHdParams) => {
  preset.sort = sort;
  return renderToStaticMarkup(createElement(DtHdScreen, { projectId: 4, report: buildDtHdReport(fixture()), initialParams, partBKeys: {} }));
};
const summaryOrder = (html: string) => [...html.matchAll(/data-dt-hd-summary-row="([^"]+)"/g)].map((m) => m[1]);
const headerOf = (html: string, label: string) => {
  const at = html.indexOf(`aria-label="Sắp xếp theo ${label}.`);
  return html.slice(html.lastIndexOf("<th", at), at);
};

describe("DT-HĐ screen while the summary table is sorted", () => {
  // Dự toán: 11 = 22,5tr, 12 = 130tr, 13 = 0, none = 80tr.
  it("moves whole blocks and keeps the open block open, its detail right under its summary row", () => {
    const html = render({ mode: "desc", col: "valueDt" }, { mo: [11] });
    expect(summaryOrder(html)).toEqual(["12", "none", "11", "13"]);
    expect(headerOf(html, "Dự toán")).toContain('aria-sort="descending"');
    expect(headerOf(html, "Đầu mối")).toContain('aria-sort="none"');
    expect(html).toContain('data-dt-hd-open="11"');
    const summary11 = html.indexOf('data-dt-hd-summary-row="11"');
    expect(html.slice(summary11, html.indexOf("</tr>", summary11))).toContain('data-open="true"');
    const detail11 = html.indexOf('data-dt-hd-block-detail="11"');
    expect(detail11).toBeGreaterThan(summary11);
    expect(detail11).toBeLessThan(html.indexOf('data-dt-hd-summary-row="13"'));
    expect(html.match(/data-open="true"/g)).toHaveLength(1);
  });

  it("keeps the nested table in source order", () => {
    // Trong khối none: NC-XAY (DT 60tr) trước MAY (DT 20tr) theo thứ tự mã nhóm, dù bảng ngoài sort Dự toán tăng.
    const html = render({ mode: "asc", col: "valueDt" }, { mo: ["none"] });
    expect(summaryOrder(html)).toEqual(["13", "11", "none", "12"]);
    expect(html.indexOf("NC-XAY — Nhân công xây")).toBeLessThan(html.indexOf("MAY — Máy"));
  });

  it("sorts after the filter and keeps the n / m count", () => {
    const html = render({ mode: "desc", col: "valueDt" }, { loc: "con-thieu" });
    expect(summaryOrder(html)).toEqual(["none", "11"]);
    expect(html).toContain('data-active-filter="2/4"');
    expect(html).toContain('data-visible-lines="2"');
    expect(html.match(/data-open="true"/g)).toHaveLength(2);
  });
});
