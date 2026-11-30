/**
 * "Sang dòng dưới" đi theo thứ tự đang hiện trên màn khi có sort (không DOM: hàm thuần + markup render tĩnh):
 *   - HĐ-TT chế độ nhập: Enter tới ô cùng trường ở dòng nhập được ngay dưới trong bảng đã sort (`nextEditKey` trên
 *     nhóm đã sort — đúng mảng màn đưa cho bảng vẽ), bỏ qua dòng không có dòng NCC;
 *   - Ánh xạ "Lưu và sang dòng kế": khóa kế theo thứ tự sort của bảng (`sortAnhXaRows`), không theo thứ tự lọc;
 *   - cả hai: ô / khóa đích phải chốt theo thứ tự lúc bấm (trước khi lưu). Các ca "sau khi lưu" dưới đây cho thấy
 *     tính lại theo thứ tự mới sẽ ra đích khác, vì dòng vừa lưu đã đổi chỗ.
 * Màn chốt đích trước `await` lưu (hd-tt-screen.tsx `commit`) và qua closure của lần render lúc bấm (anh-xa-client.tsx
 * `advanceFrom`); thao tác bàn phím thật do phiên trình duyệt kiểm.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/du-an/dt-hd-tt/counterparty-service", () => ({ updateCounterpartySupplier: vi.fn() }));
vi.mock("@/lib/du-an/dt-hd-tt/alias-service", () => ({ createAlias: vi.fn(), updateAlias: vi.fn(), softDeleteAlias: vi.fn(), confirmAliases: vi.fn() }));

import { AnhXaKeyTable, anhXaSortColumns, sortAnhXaRows } from "@/app/(app)/du-an/[id]/dt-hd-tt/anh-xa/anh-xa-key-table";
import { nextEditKey, sortHdTtGroups } from "@/components/du-an/dt-hd-tt/hd-tt-screen-sort";
import { HdTtScreenTable, type HdTtEditController } from "@/components/du-an/dt-hd-tt/hd-tt-screen-table";
import type { AliasBoard, AliasKeyRow, AliasView } from "@/lib/du-an/dt-hd-tt/alias-board";
import { filterAnhXaRows } from "@/lib/du-an/dt-hd-tt/anh-xa-filter";
import { buildHdTtReport } from "@/lib/du-an/dt-hd-tt/hd-tt-report";
import { buildHdTtView, buildScreenRows, type HdTtScreenGroup, type HdTtScreenRow } from "@/lib/du-an/dt-hd-tt/hd-tt-screen-model";
import type { ReportInputs } from "@/lib/du-an/dt-hd-tt/report-inputs";
import { nextOpenKey } from "@/lib/du-an/dt-hd-tt/register-ui";
import type { SortSelection } from "@/lib/table/sort-state";
import { fixture } from "@/lib/du-an/dt-hd-tt/__tests__/report-fixture";

const asc = (col: string): SortSelection => ({ mode: "asc", col });
const desc = (col: string): SortSelection => ({ mode: "desc", col });

// ---------------------------------------------------------------------------
// HĐ-TT
// ---------------------------------------------------------------------------

// Fixture: đầu mối 11 (NCC 1, link 201), 12 (NCC 2, link 202), 13 (NCC 3 Sobek link 203, NCC 4 Chương Dương link 204),
// none (NCC 5, không có dòng NCC). I (đã trả): NCC1 10tr, NCC2 50tr, NCC3 5tr, NCC4 0. E: NCC1 15,66tr, NCC2 70,2tr,
// NCC3 2,16tr, NCC4 1,08tr, NCC5 4,32tr. Chỉ NCC 4 nhập được S.
const groupsOf = (inp: ReportInputs = fixture()) => buildHdTtView(buildScreenRows(buildHdTtReport(inp).rows), undefined).groups;
const rowOf = (groups: readonly HdTtScreenGroup[], supplierId: number): HdTtScreenRow => {
  const row = groups.flatMap((g) => g.rows).find((r) => r.supplierId === supplierId);
  if (!row) throw new Error(`no row for NCC ${supplierId}`);
  return row;
};
const NOOP_EDIT: HdTtEditController = { drafts: {}, saving: new Set(), change: () => {}, commit: () => {}, revert: () => {}, register: () => {} };

/** Link id các dòng nhập được theo thứ tự bảng vẽ ra (markup), với nhóm và sort màn đưa vào. */
function linkIdsOnScreen(groups: readonly HdTtScreenGroup[], sort: SortSelection): number[] {
  const html = renderToStaticMarkup(
    createElement(HdTtScreenTable, { projectId: 4, groups, sort, onToggleSort: () => {}, totals: buildHdTtReport(fixture()).totals, filtering: false, edit: NOOP_EDIT }),
  );
  return [...html.matchAll(/data-hd-tt-row="\d+" data-link-id="(\d*)"/g)].flatMap((m) => (m[1] ? [Number(m[1])] : []));
}

describe("HĐ-TT edit mode, Enter goes to the row below on screen", () => {
  it("without a sort, follows the source order and skips the row without a link", () => {
    const groups = groupsOf();
    expect(nextEditKey(groups, rowOf(groups, 1), "H")).toBe("202:H");
    expect(nextEditKey(groups, rowOf(groups, 3), "X")).toBe("204:X");
    // NCC 4 là dòng nhập được cuối cùng: NCC 5 (không có dòng NCC) không nhận con trỏ.
    expect(nextEditKey(groups, rowOf(groups, 4), "Z")).toBeUndefined();
  });

  it("with a money sort, follows the drawn order, which differs from the source order", () => {
    const sort = asc("invoiceTotal");
    const sorted = sortHdTtGroups(groupsOf(), sort);
    const onScreen = linkIdsOnScreen(sorted, sort);
    expect(onScreen).toEqual([204, 203, 201, 202]);
    // Mỗi dòng: Enter tới đúng dòng nhập được kế tiếp trong bảng đã vẽ.
    onScreen.forEach((linkId, i) => {
      const row = sorted.flatMap((g) => g.rows).find((r) => r.linkId === linkId)!;
      const below = onScreen[i + 1];
      expect(nextEditKey(sorted, row, "H"), `after ${linkId}`).toBe(below === undefined ? undefined : `${below}:H`);
    });
    // Theo thứ tự nguồn, dòng sau Sobek (203) là Chương Dương (204); trên màn đã sort là Đại Ngàn (201).
    expect(nextEditKey(groupsOf(), rowOf(groupsOf(), 3), "H")).toBe("204:H");
    expect(nextEditKey(sorted, rowOf(sorted, 3), "H")).toBe("201:H");
  });

  it("with a text sort inside a đầu mối, follows the order inside the group", () => {
    const sorted = sortHdTtGroups(groupsOf(), asc("supplierName"));
    expect(linkIdsOnScreen(sorted, asc("supplierName"))).toEqual([201, 202, 204, 203]);
    expect(nextEditKey(sorted, rowOf(sorted, 2), "Z")).toBe("204:Z");
    expect(nextEditKey(sorted, rowOf(sorted, 4), "Z")).toBe("203:Z");
    expect(nextEditKey(sorted, rowOf(sorted, 3), "Z")).toBeUndefined();
  });

  it("for S only stops on rows that accept S, and never jumps to the top from a row outside that order", () => {
    const sorted = sortHdTtGroups(groupsOf(), desc("invoiceTotal"));
    expect(nextEditKey(sorted, rowOf(sorted, 4), "S")).toBeUndefined();
    // NCC 3 không nhập được S: không có "dòng dưới" cho S, không quay về dòng đầu bảng.
    expect(nextEditKey(sorted, rowOf(sorted, 3), "S")).toBeUndefined();
    expect(nextEditKey(sorted, rowOf(sorted, 5), "H")).toBeUndefined();
  });

  it("the target must be taken from the order seen at Enter: after the save the edited row has moved", () => {
    const sort = desc("paid");
    const before = sortHdTtGroups(groupsOf(), sort);
    expect(linkIdsOnScreen(before, sort)).toEqual([202, 201, 203, 204]);
    // Người dùng nhập H = 80tr ở Đại Ngàn (201) rồi Enter: dòng ngay dưới trên màn là Sobek (203).
    const captured = nextEditKey(before, rowOf(before, 1), "H");
    expect(captured).toBe("203:H");

    const inp = fixture();
    inp.counterpartySuppliers = inp.counterpartySuppliers.map((l) => (l.id === 201 ? { ...l, paidOverrideVnd: 80_000_000 } : l));
    const after = sortHdTtGroups(groupsOf(inp), sort);
    expect(linkIdsOnScreen(after, sort)).toEqual([201, 202, 203, 204]);
    // Tính lại sau khi lưu sẽ đưa con trỏ tới Bê tông HP — không phải dòng người dùng đã thấy ngay dưới.
    expect(nextEditKey(after, rowOf(after, 1), "H")).toBe("202:H");
    expect(captured).not.toBe(nextEditKey(after, rowOf(after, 1), "H"));
  });
});

// ---------------------------------------------------------------------------
// Ánh xạ
// ---------------------------------------------------------------------------

const BOARD: Pick<AliasBoard, "groups" | "dtLines"> = { groups: [{ id: 7, code: "THEP", name: "Thép" }], dtLines: [] };
const LIVE = new Set<string>();
const alias = (id: number, status: AliasView["status"]): AliasView => ({ id, groupCodeId: 7, dtKey: null, factor: null, kind: null, status, note: null });
const keyRow = (itemKey: string, amount: number, a: AliasView | null = null): AliasKeyRow => ({
  source: "hd", itemKey, itemName: `Hàng ${itemKey}`, unit: "kg", lineCount: 1, amount, parties: "NCC", lineKind: null, alias: a,
});
const keysOf = (rows: readonly AliasKeyRow[]) => rows.map((r) => r.itemKey);
const all = () => true;

/** Thứ tự "sang dòng kế" như màn tính: danh sách đã lọc (bỏ `key`), sort như bảng. */
const listKeys = (rows: readonly AliasKeyRow[], sort: SortSelection) =>
  keysOf(sortAnhXaRows(filterAnhXaRows(rows, {}, LIVE), anhXaSortColumns("hd", BOARD, LIVE), sort));

describe("Ánh xạ, Lưu và sang dòng kế follows the table's sort", () => {
  // Thứ tự lọc (nguồn): A 300, B 100, C 200.
  const rows = [keyRow("A", 300), keyRow("B", 100), keyRow("C", 200)];

  it("default keeps the filter order", () => {
    const columns = anhXaSortColumns("hd", BOARD, LIVE);
    expect(sortAnhXaRows(rows, columns, { mode: "default" })).toBe(rows);
    expect(nextOpenKey(listKeys(rows, { mode: "default" }), "A", all)).toBe("B");
  });

  it("with a sort, the next key is the one below on the sorted table, not in filter order", () => {
    const sort = asc("amount");
    expect(listKeys(rows, sort)).toEqual(["B", "C", "A"]);
    expect(nextOpenKey(listKeys(rows, sort), "C", all)).toBe("A");
    expect(nextOpenKey(keysOf(rows), "C", all)).toBeNull();
    // A ở cuối bảng đã sort: hết danh sách (màn đóng và báo), dù theo thứ tự lọc sau A còn B.
    expect(nextOpenKey(listKeys(rows, sort), "A", all)).toBeNull();
    expect(nextOpenKey(listKeys(rows, desc("amount")), "A", all)).toBe("C");
  });

  it("matches the order the table draws: next key = next open button down", () => {
    const sort = desc("amount");
    const shown = sortAnhXaRows(rows, anhXaSortColumns("hd", BOARD, LIVE), sort);
    const html = renderToStaticMarkup(
      createElement(AnhXaKeyTable, {
        projectId: 4, tab: "hd", rows: shown, sort, onToggleSort: () => {}, board: BOARD, liveDtKeys: LIVE, openKey: null,
        canOpenRow: all, canEdit: true, opening: false, sourceLines: null, onOpen: () => {}, onClose: () => {}, onDone: () => {}, onAdvance: () => {},
      }),
    );
    const buttons = [...html.matchAll(/data-open-key-button="([^"]+)"/g)].map((m) => m[1]);
    expect(buttons).toEqual(["A", "C", "B"]);
    expect(buttons).toEqual(listKeys(rows, sort));
    expect(html).toMatch(/<th [^>]*aria-sort="descending"[^>]*><button [^>]*aria-label="Sắp xếp theo Σ chưa VAT\./);
    expect(nextOpenKey(buttons, "C", all)).toBe("B");
  });

  it("skips keys the user cannot open, in sorted order", () => {
    const sort = asc("amount");
    expect(nextOpenKey(listKeys(rows, sort), "B", (k) => k !== "C")).toBe("A");
  });

  it("a sort on a column the tab does not show has no effect", () => {
    const dtColumns = anhXaSortColumns("dt", BOARD, LIVE);
    expect(dtColumns.factor).toBeUndefined();
    expect(sortAnhXaRows(rows, dtColumns, asc("factor"))).toBe(rows);
    expect(anhXaSortColumns("hd", BOARD, LIVE).kind).toBeUndefined();
  });

  it("the next key must be taken from the order before the save: the saved key changes status and moves", () => {
    // Sort theo Trạng thái: "chưa gán" < "Đã xác nhận" < "Đề xuất".
    const before = [keyRow("A", 1), keyRow("B", 1), keyRow("C", 1, alias(3, "de_xuat")), keyRow("D", 1, alias(4, "xac_nhan"))];
    const sort = asc("status");
    expect(listKeys(before, sort)).toEqual(["A", "B", "D", "C"]);
    const captured = nextOpenKey(listKeys(before, sort), "A", all);
    expect(captured).toBe("B");

    // Lưu A (xác nhận): A rời nhóm "chưa gán". Tính lại theo thứ tự mới sẽ bỏ qua B — khóa người dùng thấy ngay dưới.
    const after = before.map((r) => (r.itemKey === "A" ? { ...r, alias: alias(1, "xac_nhan") } : r));
    expect(listKeys(after, sort)).toEqual(["B", "A", "D", "C"]);
    expect(nextOpenKey(listKeys(after, sort), "A", all)).toBe("D");
  });
});
