import { describe, expect, it } from "vitest";
import { buildCategoryTree, type CategoryLite } from "@/lib/du-an/category-tree";
import {
  CATEGORY_GROUP_ORDER,
  categoryTreeId,
  clusterMaterialBlocks,
  MATERIAL_BLOCK_GROUP_ORDER,
  materialBlockGroupPath,
  materialBlockSortColumn,
} from "@/lib/du-an/grouped-report-sort";
import { sortGroupedRows } from "@/lib/table/group-sort";
import type { SortMode } from "@/lib/table/sort-state";

describe("clusterMaterialBlocks", () => {
  it("pulls block members up to the first member and keeps every other row in place", () => {
    const rows = Object.freeze([
      { id: "u1", group: null },
      { id: "a1", group: 7 },
      { id: "u2", group: null },
      { id: "b1", group: 9 },
      { id: "a2", group: 7 },
      { id: "u3", group: null },
      { id: "b2", group: 9 },
    ]);
    const clustered = clusterMaterialBlocks(rows, (row) => row.group);
    expect(clustered.map((row) => row.id)).toEqual(["u1", "a1", "a2", "u2", "b1", "b2", "u3"]);
    expect(rows.map((row) => row.id)).toEqual(["u1", "a1", "u2", "b1", "a2", "u3", "b2"]);
  });
});

// ─── Dự toán / Dự toán điều chỉnh: category tree, hạng mục fixed ───────────────

describe("category tree sort (Dự toán, Dự toán điều chỉnh)", () => {
  interface EstimateRow {
    id: number;
    categoryId: number;
    itemName: string;
    totalVnd: string;
  }
  const categories = new Map<number, CategoryLite>(
    [
      [1, "HM1-VL"],
      [2, "HM1-NC"],
      [3, "HM2-VL"],
    ].map(([id, code]) => [id as number, { id: id as number, code: code as string, name: `Tên ${code}` }]),
  );
  // HM2 is far larger than HM1, and categories 98 / 99 were deleted (both land in "Không xác định").
  const rows: readonly EstimateRow[] = Object.freeze([
    { id: 1, categoryId: 1, itemName: "Cát", totalVnd: "300" },
    { id: 2, categoryId: 98, itemName: "Đá", totalVnd: "50" },
    { id: 3, categoryId: 3, itemName: "Thép", totalVnd: "9000" },
    { id: 4, categoryId: 1, itemName: "Xi măng", totalVnd: "100" },
    { id: 5, categoryId: 99, itemName: "Gạch", totalVnd: "10" },
    { id: 6, categoryId: 2, itemName: "Nhân công", totalVnd: "700" },
    { id: 7, categoryId: 98, itemName: "Sỏi", totalVnd: "5" },
    { id: 8, categoryId: 3, itemName: "Bê tông", totalVnd: "8000" },
    { id: 9, categoryId: 99, itemName: "Ống", totalVnd: "20" },
  ]);
  const sortTree = (column: { accessor: (row: EstimateRow) => unknown; kind: "text" | "currency" }, mode: SortMode) =>
    buildCategoryTree(
      sortGroupedRows(rows, {
        groupPath: (row) => [String(categoryTreeId(row.categoryId, categories))],
        column,
        mode,
        groupOrder: CATEGORY_GROUP_ORDER,
      }),
      (row) => categoryTreeId(row.categoryId, categories),
      categories,
    );
  const shape = (tree: ReturnType<typeof sortTree>) =>
    tree.map((hm) => ({
      hm: hm.hmCode,
      sections: hm.sections.map((section) => ({ code: section.categoryCode, ids: section.rows.map((row) => row.id) })),
      direct: hm.directRows.map((row) => row.id),
    }));
  const amount = { accessor: (row: EstimateRow) => row.totalVnd, kind: "currency" as const };

  it("keeps hạng mục in workbook order and sorts rows inside each section", () => {
    expect(shape(sortTree(amount, "desc"))).toEqual([
      { hm: "HM1", sections: [{ code: "HM1-NC", ids: [6] }, { code: "HM1-VL", ids: [1, 4] }], direct: [] },
      { hm: "HM2", sections: [{ code: "HM2-VL", ids: [3, 8] }], direct: [] },
      { hm: "Không xác định", sections: [], direct: [2, 9, 5, 7] },
    ]);
    expect(shape(sortTree(amount, "asc"))).toEqual([
      { hm: "HM1", sections: [{ code: "HM1-NC", ids: [6] }, { code: "HM1-VL", ids: [4, 1] }], direct: [] },
      { hm: "HM2", sections: [{ code: "HM2-VL", ids: [8, 3] }], direct: [] },
      { hm: "Không xác định", sections: [], direct: [7, 5, 9, 2] },
    ]);
  });

  it("sorts the rows of every deleted category as one block, not one run per category", () => {
    const name = { accessor: (row: EstimateRow) => row.itemName, kind: "text" as const };
    const unknown = sortTree(name, "asc").find((hm) => hm.hmCode === "Không xác định");
    expect(unknown?.directRows.map((row) => row.itemName)).toEqual(["Đá", "Gạch", "Ống", "Sỏi"]);
  });

  it("returns the source order in default mode", () => {
    const tree = sortTree(amount, "default");
    expect(tree.find((hm) => hm.hmCode === "HM1")?.sections[1].rows.map((row) => row.id)).toEqual([1, 4]);
    expect(tree.find((hm) => hm.hmCode === "Không xác định")?.directRows.map((row) => row.id)).toEqual([2, 5, 7, 9]);
  });
});

// ─── Cân đối vật tư: material-group blocks interleaved with ungrouped rows ─────

describe("material block sort (Cân đối vật tư)", () => {
  interface CanDoiRow {
    id: string;
    itemName: string;
    materialGroupId: number | null;
    amount: number | null;
  }
  interface Entry {
    categoryId: number;
    row: CanDoiRow;
  }
  const r = (id: string, itemName: string, materialGroupId: number | null, amount: number | null): CanDoiRow => ({
    id,
    itemName,
    materialGroupId,
    amount,
  });
  // Category 1 (small total) comes before category 2 (large total) in the workbook. In category 1
  // block 7 (members "a" + "b", total 80) sits between ungrouped rows u1 / u2 / u3.
  const groups = [
    { categoryId: 1, rows: [r("u1", "Đinh", null, 100), r("a", "Cát vàng", 7, 30), r("u2", "Bu lông", null, 10), r("b", "Cát mịn", 7, 50), r("u3", "Xi măng", null, 90)] },
    { categoryId: 2, rows: [r("u4", "Thép", null, 5000), r("u5", "Kẽm", null, null)] },
  ];
  // Same construction as the client: blocks clustered per category, then the grouped sort.
  const entries: Entry[] = groups.flatMap((group) =>
    clusterMaterialBlocks(group.rows, (row) => row.materialGroupId).map((row) => ({ categoryId: group.categoryId, row })),
  );
  const amount = materialBlockSortColumn<Entry>((entry) => entry.row.amount, "currency");
  const itemName = materialBlockSortColumn<Entry>((entry) => entry.row.itemName, "text");
  const sortIds = (column: typeof amount, mode: SortMode) =>
    sortGroupedRows(entries, {
      groupPath: (entry) => materialBlockGroupPath(entry.categoryId, entry.row.materialGroupId, entry.row.id),
      column,
      mode,
      groupOrder: MATERIAL_BLOCK_GROUP_ORDER,
    }).map((entry) => entry.row.id);

  it("sorts ungrouped rows on both sides of a block against each other and moves the block by its total", () => {
    expect(sortIds(amount, "asc")).toEqual(["u2", "a", "b", "u3", "u1", "u4", "u5"]);
    expect(sortIds(amount, "desc")).toEqual(["u1", "u3", "b", "a", "u2", "u4", "u5"]);
  });

  it("orders a block by the member that sorts first on a text column and sorts its members", () => {
    // Block 7 holds "Cát vàng" and "Cát mịn": it sorts as "Cát mịn" ascending, "Cát vàng" descending.
    expect(sortIds(itemName, "asc")).toEqual(["u2", "b", "a", "u1", "u3", "u5", "u4"]);
    expect(sortIds(itemName, "desc")).toEqual(["u3", "u1", "a", "b", "u2", "u4", "u5"]);
  });

  it("sorts every row on its own when the mode shows no block label row", () => {
    // Block {Cát vàng 50, Cát đen 40} beside an ungrouped Đá 1x2 at 60: with the label row the block
    // moves by its total (90); without it the rows must read 60, 50, 40.
    const rows: Entry[] = [
      { categoryId: 1, row: r("g1", "Cát vàng", 3, 50) },
      { categoryId: 1, row: r("g2", "Cát đen", 3, 40) },
      { categoryId: 1, row: r("d", "Đá 1x2", null, 60) },
    ];
    const sortWith = (withBlocks: boolean) =>
      sortGroupedRows(rows, {
        groupPath: (entry) => materialBlockGroupPath(entry.categoryId, withBlocks ? entry.row.materialGroupId : null, entry.row.id),
        column: amount,
        mode: "desc",
        groupOrder: MATERIAL_BLOCK_GROUP_ORDER,
      }).map((entry) => entry.row.id);
    expect(sortWith(true)).toEqual(["g1", "g2", "d"]);
    expect(sortWith(false)).toEqual(["d", "g1", "g2"]);
  });

  it("returns the clustered source order in default mode", () => {
    expect(sortIds(amount, "default")).toEqual(["u1", "a", "b", "u2", "u3", "u4", "u5"]);
  });

  it("never moves a hạng mục, whatever the column", () => {
    for (const column of [amount, itemName]) {
      for (const mode of ["asc", "desc"] as const) {
        const categoriesInOrder = [...new Set(sortIds(column, mode).map((id) => entries.find((e) => e.row.id === id)!.categoryId))];
        expect(categoriesInOrder).toEqual([1, 2]);
      }
    }
  });
});
