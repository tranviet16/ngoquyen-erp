/**
 * Dựng mục của trang đối chiếu chi NCC: mỗi dòng chi TK 331 nằm trong đúng một mục, nhóm công trình, câu gợi ý và
 * lý do, nhóm chiều ngược, thống kê theo quy tắc. Dữ liệu tổng hợp, số tiền giả.
 */
import { describe, expect, it } from "vitest";
import { reconcile } from "../bank-reconcile/reconcile-match";
import type { ProjectRef } from "../bank-reconcile/reconcile-report-types";
import type { PayableResult, PayableStatus, ReverseItem } from "../bank-reconcile/reconcile-types";
import {
  flaggedFirst, groupByProject, groupReverse, hintText, outOfScopeByLabel, projectLabel, recordedReason, ruleCatches, SECTION_KEYS,
  sectionOf, splitSections, sumAmount,
} from "../bank-reconcile/reconcile-view";
import { EAST, erp, generated, run, SOUTH, unc, WEST } from "./bank-reconcile-fixture";

const PROJECTS: Record<number, ProjectRef> = {
  [EAST]: { id: EAST, code: "KD", name: "Khu Đông", status: "active", deleted: false },
  [WEST]: { id: WEST, code: "KT", name: "Khu Tây", status: "completed", deleted: false },
  [SOUTH]: { id: SOUTH, code: "KN", name: "Khu Nam", status: "active", deleted: true },
};
const REFS = { projects: PROJECTS, suppliers: { 7: { id: 7, name: "NCC #7", deleted: false }, 8: { id: 8, name: "NCC #8", deleted: true } } };

const ALL_STATUSES: PayableStatus[] = [
  "recorded", "recorded_other_project", "recorded_grouped", "recorded_split", "cash_page_only", "missing", "after_cutoff", "out_of_scope", "unclassified",
];

describe("chia mục", () => {
  it("mọi trạng thái thuộc đúng một mục; bốn kiểu đã ghi sổ chung một mục", () => {
    const sections = new Set(ALL_STATUSES.map(sectionOf));
    // "Trước mốc chuyển đổi" chia theo ngày và mốc, không theo trạng thái.
    expect([...sections].sort()).toEqual(SECTION_KEYS.filter((k) => k !== "before_cutover").sort());
    expect(ALL_STATUSES.filter((s) => sectionOf(s) === "recorded")).toHaveLength(4);
  });

  it.each([3, 5, 9])("tổng số dòng các mục bằng số dòng chi TK 331 (hạt giống %i)", (seed) => {
    const result = reconcile(generated(300, 400, seed));
    const s = splitSections(result.rows);
    const counted = SECTION_KEYS.reduce((n, k) => n + s[k].length, 0);
    expect(counted).toBe(result.rows.length);
    expect(SECTION_KEYS.reduce((n, k) => n + sumAmount(s[k]), 0)).toBe(sumAmount(result.rows));
    for (const k of SECTION_KEYS) for (const r of s[k]) expect(sectionOf(r.status)).toBe(k);
  });
});

describe("nhóm công trình", () => {
  it("nhãn ghép bằng «hoặc», dự án đã xóa có ghi chú, chưa rõ công trình", () => {
    expect(projectLabel([EAST, WEST], PROJECTS)).toBe("KD hoặc KT");
    expect(projectLabel([SOUTH], PROJECTS)).toBe("KN (đã xóa)");
    expect(projectLabel([99], PROJECTS)).toBe("#99");
    expect(projectLabel([], PROJECTS)).toBe("Chưa rõ công trình");
  });

  it("nhóm theo công trình suy ra, cộng tiền; nhóm chưa rõ công trình đứng cuối", () => {
    const res = run([unc("2026-02-01", 1_000_000, ""), unc("2026-02-02", 2_000_000, "khu nam"), unc("2026-02-03", 3_000_000), unc("2026-02-04", 4_000_000)], []);
    const groups = groupByProject(res.rows.filter((r) => r.status === "missing"), PROJECTS);
    expect(groups.map((g) => [g.label, g.rows.length, g.amount])).toEqual([
      ["KD", 2, 7_000_000],
      ["KN (đã xóa)", 1, 2_000_000],
      ["Chưa rõ công trình", 1, 1_000_000],
    ]);
  });
});

describe("câu gợi ý và lý do", () => {
  it("gợi ý gần bằng ghi NCC, công trình, ngày và chênh lệch; NCC đã xóa có ghi chú", () => {
    expect(hintText({ kind: "near_amount", ledgerIds: [1], supplierId: 7, projectId: EAST, date: "2026-03-05", amount: 10_000_000, diff: 50_000 }, REFS))
      .toBe("Gần bằng: NCC #7 · KD · 05/03/2026 · 10.000.000 (chênh 50.000)");
    expect(hintText({ kind: "combo_cap", supplierId: 8 }, REFS)).toBe("NCC #8 (đã xóa): quá nhiều dòng để thử tổ hợp — xem tay");
    expect(hintText({ kind: "same_day_sum", bankTotal: 3_000_000, erpTotal: 2_500_000, ledgerIds: [1, 2] }, REFS))
      .toBe("Cùng ngày: tổng UNC 3.000.000, tổng ERP chưa khớp 2.500.000");
  });

  it("dòng có cờ lên đầu, kèm câu cờ", () => {
    const late = unc("2026-03-01", 5_100_000);
    const same = unc("2026-03-02", 6_200_000);
    const res = run([late, same], [erp(1, "2026-03-08", EAST, 5_100_000), erp(2, "2026-03-02", EAST, 6_200_000)]);
    const recorded = res.rows.filter((r) => r.status.startsWith("recorded"));
    const ordered = flaggedFirst(recorded);
    expect(ordered.map((r) => r.payable.row)).toEqual([late.row, same.row]);
    expect(recordedReason(ordered[0])).toBe("bằng TT, lệch 7 ngày · lệch hơn 3 ngày");
    expect(recordedReason(ordered[1])).toBe("bằng TT, cùng ngày");
  });
});

describe("chiều ngược và quy tắc", () => {
  const item = (projectId: number, entityId: number, tt: number, id: number): ReverseItem =>
    ({ ids: [id], date: "2026-04-01", projectId, supplierId: 7, entityId, tt, hd: tt, reason: null, bankBatch: null, suspectBatchId: null });

  it("nhóm theo Chủ thể rồi công trình, cộng TT/HĐ", () => {
    const groups = groupReverse([item(WEST, 2, 5, 1), item(EAST, 1, 1, 2), item(EAST, 1, 2, 3), item(WEST, 1, 4, 4)]);
    expect(groups.map((g) => [g.entityId, g.tt, g.projects.map((p) => [p.projectId, p.items.length, p.tt])])).toEqual([
      [1, 7, [[EAST, 2, 3], [WEST, 1, 4]]],
      [2, 5, [[WEST, 1, 5]]],
    ]);
  });

  it("đếm dòng và tiền mỗi quy tắc bắt; tổng ngoài phạm vi theo nhãn", () => {
    const res = run([unc("2026-02-01", 1_000_000), unc("2026-02-02", 2_000_000, "khu nam"), unc("2026-02-03", 3_000_000, "")], []);
    expect([...ruleCatches(res.rows).entries()].sort()).toEqual([[1, { count: 1, amount: 1_000_000 }], [3, { count: 1, amount: 2_000_000 }]]);
    const out = [{ outLabel: "Điện nước", payable: { amount: 5 } }, { outLabel: null, payable: { amount: 9 } }, { outLabel: "Điện nước", payable: { amount: 6 } }];
    expect(outOfScopeByLabel(out as unknown as PayableResult[])).toEqual([
      { label: "Điện nước", count: 2, amount: 11 },
      { label: "Ngoài phạm vi", count: 1, amount: 9 },
    ]);
  });
});
