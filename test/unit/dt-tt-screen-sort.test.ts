/**
 * Sort ba bảng của màn DT-TT (không DOM: hàm thuần + markup render tĩnh lần đầu):
 *   - Phần I: cột tiền xếp nhóm vật tư theo tổng nhóm và dòng trong nhóm; cột chữ, KL, đơn giá giữ nhóm đứng yên;
 *     không mất / tách dòng, nhóm giữ tổng và trạng thái mở theo mã nhóm;
 *   - Phần II: đầu mối xếp trong khối A / B / C, khối và các tổng không đổi, thực tế chưa chốt xếp cuối cả hai chiều;
 *   - Phần III: dòng cộng (T, GT, G, Gxd) và dòng đơn (TN, VAT) đứng yên ở mọi cột, chỉ dòng chi tiết đổi chỗ;
 *   - màn hình: mỗi đầu cột của ba bảng là nút sort, bắt đầu ở thứ tự mặc định; bản in (snapshot ở
 *     dt-hd-tt-print-views.test.ts) không có nút sort.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DtTtScreen } from "@/components/du-an/dt-hd-tt/dt-tt-screen";
import {
  PHAN_I_COLUMNS, PHAN_I_SORT_COLUMNS, PHAN_II_COLUMNS, PHAN_III_COLUMNS, sortPhanII, sortPhanIGroups, sortPhanIIIRows,
} from "@/components/du-an/dt-hd-tt/dt-tt-screen-sort";
import { DtTtView } from "@/components/du-an/dt-hd-tt/dt-tt-view";
import type { PhanIGroup } from "@/lib/du-an/dt-hd-tt/dt-tt-report";
import type { PhanIIIRow } from "@/lib/du-an/dt-hd-tt/phan-iii";
import type { ReportInputs } from "@/lib/du-an/dt-hd-tt/report-inputs";
import { buildReports } from "@/lib/du-an/dt-hd-tt/reports";
import type { SortSelection } from "@/lib/table/sort-state";
import { fixture } from "@/lib/du-an/dt-hd-tt/__tests__/report-fixture";

const count = (html: string, needle: string) => html.split(needle).length - 1;
const asc = (col: string): SortSelection => ({ mode: "asc", col });
const desc = (col: string): SortSelection => ({ mode: "desc", col });
const reports = (inp: ReportInputs = fixture()) => buildReports(inp);

// Phần I của fixture: THEP (101: "Thép tròn D10" kg giá trị DT 22,5tr; "↳ Thực nhận chỉ gán tới nhóm" giá trị DT 0)
// và BT (102: "Bê tông M300" m3, giá trị DT 130tr). KL DT: D10 1500, M300 100. Đơn giá DT: D10 15.000, M300 1,3tr.
const phanIShape = (groups: readonly PhanIGroup[]) => groups.map((g) => [g.code, g.rows.map((r) => r.label)] as const);
const D10 = "Thép tròn D10";
const ONLY = "↳ Thực nhận chỉ gán tới nhóm";
const M300 = "Bê tông M300";

describe("DT-TT Phần I sort", () => {
  const groups = reports().dtTt.phanI;

  it("default, or an unknown column, returns the groups untouched", () => {
    expect(sortPhanIGroups(groups, { mode: "default" })).toBe(groups);
    expect(sortPhanIGroups(groups, asc("khong-co-cot"))).toBe(groups);
  });

  it("a money column moves material groups by their total and sorts the rows inside", () => {
    expect(phanIShape(sortPhanIGroups(groups, desc("valueDt")))).toEqual([["BT", [M300]], ["THEP", [D10, ONLY]]]);
    expect(phanIShape(sortPhanIGroups(groups, asc("valueDt")))).toEqual([["THEP", [ONLY, D10]], ["BT", [M300]]]);
    // Chênh: THEP 7,25tr < BT 65tr; trong THEP dòng chỉ gán tới nhóm (−1tr) trước D10 (+8,25tr).
    expect(phanIShape(sortPhanIGroups(groups, desc("diff")))).toEqual([["BT", [M300]], ["THEP", [D10, ONLY]]]);
    expect(phanIShape(sortPhanIGroups(groups, asc("diff")))).toEqual([["THEP", [ONLY, D10]], ["BT", [M300]]]);
  });

  it("quantity and unit price columns keep the groups in place (their sum means nothing) and sort only inside", () => {
    // Theo tổng, BT (KL 100) sẽ lên trước THEP (KL 1500) khi tăng dần, và BT (1,3tr) trước THEP khi giảm dần đơn giá.
    expect(phanIShape(sortPhanIGroups(groups, asc("qtyDt"))).map(([code]) => code)).toEqual(["THEP", "BT"]);
    expect(phanIShape(sortPhanIGroups(groups, desc("priceDt"))).map(([code]) => code)).toEqual(["THEP", "BT"]);
    for (const id of ["label", "unit", "qtyDt", "qtyTt", "priceDt", "priceTt"]) expect(PHAN_I_SORT_COLUMNS[id]?.groupOrder, id).toBe("fixed");
    for (const id of ["valueDt", "valueTtExVat", "diff", "diffByQty", "diffByPrice"]) {
      expect(PHAN_I_SORT_COLUMNS[id], id).toMatchObject({ kind: "currency", groupOrder: "by-aggregate" });
    }
  });

  it("puts empty cells last in both directions inside the group (ĐVT of the group-only row)", () => {
    expect(phanIShape(sortPhanIGroups(groups, asc("unit")))[0]).toEqual(["THEP", [D10, ONLY]]);
    expect(phanIShape(sortPhanIGroups(groups, desc("unit")))[0]).toEqual(["THEP", [D10, ONLY]]);
  });

  it("keeps each group's code, totals and rows, and never drops an empty group", () => {
    const sorted = sortPhanIGroups(groups, desc("valueTtExVat"));
    expect(sorted.map((g) => g.code)).toEqual(["BT", "THEP"]);
    for (const g of groups) {
      const s = sorted.find((x) => x.groupCodeId === g.groupCodeId)!;
      expect({ ...s, rows: [] }).toEqual({ ...g, rows: [] });
      expect(new Set(s.rows)).toEqual(new Set(g.rows));
      expect(s.rows).toHaveLength(g.rows.length);
    }
    const empty: PhanIGroup = { groupCodeId: 999, code: "RONG", name: "Rỗng", rows: [], valueDt: 0, valueTtExVat: 0, diff: 0 };
    expect(sortPhanIGroups([...groups, empty], asc("valueDt")).map((g) => g.code)).toEqual(["THEP", "BT", "RONG"]);
  });

  it("declares one sort column per header, with the same labels as the print view", () => {
    expect(PHAN_I_COLUMNS.map((c) => c.label)).toEqual([
      "Vật tư", "ĐVT", "KL dự toán", "KL thực nhận", "Đơn giá DT", "Đơn giá TT (chưa VAT)", "Giá trị DT", "Giá trị TT (chưa VAT)", "Chênh DT − TT", "Do KL", "Do đơn giá",
    ]);
    expect(new Set(PHAN_I_COLUMNS.map((c) => c.id)).size).toBe(PHAN_I_COLUMNS.length);
  });
});

// Phần II của fixture: A = 11 Đại Ngàn (thực tế 16,47tr), 12 Bê tông HP (70,2tr), 13 Sobek (9tr), 17 Vật tư phụ (4.000);
// B = 14 Tổ xây; C = 15 Ông Sơn (3tr), 16 Chi khác (2tr).
const ids = (rows: readonly { counterpartyId: number }[]) => rows.map((r) => r.counterpartyId);

describe("DT-TT Phần II sort", () => {
  const p = reports().dtTt.phanII;

  it("default, or an unknown column, returns the part untouched", () => {
    expect(sortPhanII(p, { mode: "default" })).toBe(p);
    expect(sortPhanII(p, desc("khong-co-cot"))).toBe(p);
  });

  it("sorts đầu mối inside each block; blocks and every total stay put", () => {
    const sorted = sortPhanII(p, asc("actual"));
    expect([ids(sorted.a), ids(sorted.b), ids(sorted.c)]).toEqual([[17, 13, 11, 12], [14], [16, 15]]);
    expect(ids(sortPhanII(p, desc("diff")).a)).toEqual([12, 11, 17, 13]);
    expect(ids(sortPhanII(p, asc("name")).a)).toEqual([12, 11, 13, 17]);
    // Ngoài dòng đầu mối, mọi số của Phần II (Cộng A / B / C, TỔNG A + B) giữ nguyên.
    expect({ ...sorted, a: [], b: [], c: [] }).toEqual({ ...p, a: [], b: [], c: [] });
  });

  it("puts an unsettled đầu mối (no thực tế, no chênh) last in both directions", () => {
    const inp = fixture();
    inp.counterparties = inp.counterparties.map((c) => (c.id === 13 ? { ...c, actualManualVnd: null } : c));
    const unsettled = reports(inp).dtTt.phanII;
    expect(unsettled.a.find((r) => r.counterpartyId === 13)?.actual).toBeNull();
    for (const col of ["actual", "diff"]) {
      expect(ids(sortPhanII(unsettled, asc(col)).a).at(-1), col).toBe(13);
      expect(ids(sortPhanII(unsettled, desc(col)).a).at(-1), col).toBe(13);
    }
  });
});

describe("DT-TT Phần III sort", () => {
  const rows = reports().phanIII.rows;
  const keys = (r: readonly PhanIIIRow[]) => r.map((x) => x.key);
  const FIXED: PhanIIIRow["key"][] = ["direct", "indirect", "income", "beforeTax", "vat", "total"];

  it("default, or an unknown column, returns the rows untouched", () => {
    expect(sortPhanIIIRows(rows, { mode: "default" })).toBe(rows);
    expect(sortPhanIIIRows(rows, asc("khong-co-cot"))).toBe(rows);
  });

  it("only reorders the detail rows inside the subtotal they add up to", () => {
    expect(keys(sortPhanIIIRows(rows, asc("estimate")))).toEqual([
      "mtc", "nc", "vl", "direct", "tempHousing", "unmeasured", "general", "indirect", "income", "beforeTax", "vat", "total",
    ]);
    // Thực tế: MTC trống xếp cuối khối của nó ở cả hai chiều.
    expect(keys(sortPhanIIIRows(rows, asc("actual"))).slice(0, 3)).toEqual(["nc", "vl", "mtc"]);
    expect(keys(sortPhanIIIRows(rows, desc("actual"))).slice(0, 3)).toEqual(["vl", "nc", "mtc"]);
    expect(keys(sortPhanIIIRows(rows, desc("actual"))).slice(4, 7)).toEqual(["unmeasured", "general", "tempHousing"]);
  });

  it("never moves a subtotal or single row, whatever the column and direction", () => {
    const at = (r: readonly PhanIIIRow[]) => FIXED.map((k) => r.findIndex((x) => x.key === k));
    for (const c of PHAN_III_COLUMNS) {
      for (const sort of [asc(c.id), desc(c.id)]) {
        const sorted = sortPhanIIIRows(rows, sort);
        expect(at(sorted), `${c.id} ${sort.mode}`).toEqual(at(rows));
        expect([...keys(sorted)].sort(), `${c.id} ${sort.mode}`).toEqual([...keys(rows)].sort());
      }
    }
  });
});

describe("DT-TT screen, sortable headers", () => {
  const r = reports();
  const html = renderToStaticMarkup(createElement(DtTtScreen, { projectId: 4, report: r.dtTt, phanIII: r.phanIII }));

  it("makes every header of the three tables a sort button, in default order on first render", () => {
    const total = PHAN_I_COLUMNS.length + PHAN_II_COLUMNS.length + PHAN_III_COLUMNS.length;
    expect(total).toBe(21);
    expect(count(html, "aria-sort=")).toBe(total);
    expect(count(html, 'aria-sort="none"')).toBe(total);
    for (const c of [...PHAN_I_COLUMNS, ...PHAN_II_COLUMNS, ...PHAN_III_COLUMNS]) {
      expect(html).toContain(`aria-label="Sắp xếp theo ${c.label}. Thứ tự mặc định.`);
    }
  });

  it("keeps the group rows, block total rows and anchors in report order", () => {
    expect([...html.matchAll(/data-dt-tt-group="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([101, 102]);
    expect([...html.matchAll(/data-dt-tt-counterparty="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([11, 12, 13, 17, 14, 15, 16]);
    expect(html.replace(/<[^>]+>/g, "")).toContain("TỔNG A + B");
  });

  it("leaves the print view without sort controls", () => {
    const print = renderToStaticMarkup(createElement(DtTtView, { report: r.dtTt, phanIII: r.phanIII }));
    expect(print).not.toContain("aria-sort");
    expect(print).not.toContain("<button");
  });
});
