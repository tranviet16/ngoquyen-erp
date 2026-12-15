/**
 * Cách trang đối chiếu chia mục theo mốc chuyển đổi (UNC chưa khớp ngày ≤ mốc sang mục chỉ xem, chiều ngược tách hai
 * nhóm, bảng tổng hợp có cột "Trước mốc") và các cột người nhận / NCC theo gán / mã. Trạng thái của bộ khớp không
 * đổi. Dữ liệu tổng hợp, NCC đánh số, số tiền giả.
 */
import { describe, expect, it } from "vitest";
import type { NameRef } from "../bank-reconcile/reconcile-report-types";
import type { PayableParty, ReverseItem } from "../bank-reconcile/reconcile-types";
import { recordedReason, SECTION_KEYS, splitReverse, splitSections, sumAmount } from "../bank-reconcile/reconcile-view";
import { codeText, groupBySupplier, partyCounts, supplierText } from "../bank-reconcile/reconcile-view-party";
import { totalCell, totalColumns } from "../bank-reconcile/reconcile-view-totals";
import { EAST, erp, generated, rowOf, run, unc } from "./bank-reconcile-fixture";
import { reconcile } from "../bank-reconcile/reconcile-match";

const CUTOVER = "2026-03-10";
const SUPPLIERS: Record<number, NameRef> = { 1: { id: 1, name: "NCC #1", deleted: false }, 2: { id: 2, name: "NCC #2", deleted: false } };
const party = (over: Partial<PayableParty>): PayableParty => ({
  supplierId: null, payeeMappingId: null, notSupplier: false, codeProjectId: null, codeNoProject: false, codeMapped: false, ...over,
});

describe("mốc chuyển đổi", () => {
  const onCutover = unc(CUTOVER, 1_110_000);
  const dayAfter = unc("2026-03-11", 2_220_000);
  const recordedBefore = unc("2026-03-01", 5_130_000);
  const res = run([onCutover, dayAfter, recordedBefore], [erp(1, "2026-03-01", EAST, 5_130_000)]);

  it("UNC chưa ghi nhận ngày = mốc vào mục trước mốc; ngày mốc + 1 ở lại; dòng đã ghi sổ không đổi mục", () => {
    const s = splitSections(res.rows, CUTOVER);
    expect(s.before_cutover.map((r) => r.payable.row)).toEqual([onCutover.row]);
    expect(s.missing.map((r) => r.payable.row)).toEqual([dayAfter.row]);
    expect(s.recorded.map((r) => r.payable.row)).toEqual([recordedBefore.row]);
    expect(rowOf(res, onCutover).status).toBe("missing");
  });

  it("không có mốc: không tách", () => {
    const s = splitSections(res.rows, null);
    expect(s.before_cutover).toEqual([]);
    expect(s.missing).toHaveLength(2);
  });

  it("«Sau ngày dữ liệu ERP» có ngày ≤ mốc cũng vào mục trước mốc", () => {
    const late = unc("2026-03-05", 3_330_000);
    const r = run([late], [], [], { cutoff: "2026-02-28" });
    expect(rowOf(r, late).status).toBe("after_cutoff");
    expect(splitSections(r.rows, CUTOVER).before_cutover).toHaveLength(1);
  });

  it.each([3, 8])("mọi dòng vẫn ở đúng một mục khi có mốc (hạt giống %i)", (seed) => {
    const result = reconcile(generated(300, 400, seed));
    const s = splitSections(result.rows, "2026-06-15");
    expect(SECTION_KEYS.reduce((n, k) => n + s[k].length, 0)).toBe(result.rows.length);
    expect(SECTION_KEYS.reduce((n, k) => n + sumAmount(s[k]), 0)).toBe(sumAmount(result.rows));
    expect(s.before_cutover.length).toBeGreaterThan(0);
  });

  it("chiều ngược chia hai nhóm: ngày = mốc là trước mốc; không có mốc thì tất cả là sau", () => {
    const item = (date: string): ReverseItem => ({ ids: [date.length], date, projectId: EAST, supplierId: 1, entityId: 1, tt: 1, hd: 1, reason: null, bankBatch: null, suspectBatchId: null });
    const items = [item("2026-03-09"), item(CUTOVER), item("2026-03-11")];
    const split = splitReverse(items, CUTOVER);
    expect(split.before.map((x) => x.date)).toEqual(["2026-03-09", CUTOVER]);
    expect(split.after.map((x) => x.date)).toEqual(["2026-03-11"]);
    expect(splitReverse(items, null)).toEqual({ before: [], after: items });
  });

  it("bảng tổng hợp: có mốc thì thêm cột «Trước mốc», cột chưa ghi nhận chỉ tính phần sau mốc, cộng lại đủ", () => {
    const result = reconcile(generated(300, 400, 4));
    const cols = totalColumns(result.rows, "2026-06-15");
    expect(cols.map((c) => c.label)).toEqual(["Đã ghi sổ", "Chỉ ở Chi tiền Dự án", "Chưa ghi nhận", "Sau ngày dữ liệu ERP", "Trước mốc"]);
    const s = splitSections(result.rows, "2026-06-15");
    const sum = (label: string) => result.projectTotals.reduce((n, t) => n + cols.find((c) => c.label === label)!.cell(t).amount, 0);
    expect(sum("Chưa ghi nhận")).toBe(sumAmount(s.missing));
    expect(sum("Trước mốc")).toBe(sumAmount(s.before_cutover));
    for (const t of result.projectTotals) expect(cols.reduce((n, c) => n + c.cell(t).count, 0)).toBe(totalCell(t).count);
    expect(totalColumns(result.rows, null).map((c) => c.label)).toEqual(["Đã ghi sổ", "Chỉ ở Chi tiền Dự án", "Chưa ghi nhận", "Sau ngày dữ liệu ERP"]);
  });
});

describe("người nhận, NCC theo gán, mã", () => {
  const mapped = unc("2026-03-02", 1_150_000, "khu đông", { payee: "Cong ty A", objectCode: "DT01" });
  const notSupplier = unc("2026-03-03", 2_150_000, "khu đông", { payee: "Nguyen Van B" });
  const unmapped = unc("2026-03-04", 3_150_000, "", { payee: "Cong ty C", objectCode: "DT02" });
  const otherNcc = unc("2026-03-05", 4_150_000, "khu đông", { payee: "Cong ty A" });
  const res = run([mapped, notSupplier, unmapped, otherNcc], [erp(1, "2026-03-05", EAST, 4_150_000, 4_150_000, 2)], [], {
    parties: new Map([
      [mapped.row, party({ supplierId: 1, payeeMappingId: 5, codeProjectId: EAST, codeMapped: true })],
      [notSupplier.row, party({ notSupplier: true, payeeMappingId: 6 })],
      [unmapped.row, party({})],
      [otherNcc.row, party({ supplierId: 1, payeeMappingId: 5 })],
    ]),
  });

  it("cột NCC và mã", () => {
    const codes = new Set(["DT01"]);
    expect(supplierText(rowOf(res, mapped), SUPPLIERS)).toBe("NCC #1");
    expect(supplierText(rowOf(res, notSupplier), SUPPLIERS)).toBe("Không phải NCC");
    expect(supplierText(rowOf(res, unmapped), SUPPLIERS)).toBe("Chưa gán NCC");
    expect(supplierText(rowOf(res, otherNcc), SUPPLIERS)).toBe("NCC #1");
    expect(codeText(rowOf(res, mapped), codes)).toBe("DT01");
    expect(codeText(rowOf(res, unmapped), codes)).toBe("DT02 (mã chưa gán)");
    expect(codeText(rowOf(res, otherNcc), codes)).toBe("—");
  });

  it("khớp dòng của NCC khác: lý do mang tên NCC của dòng sổ", () => {
    expect(recordedReason(rowOf(res, otherNcc), SUPPLIERS)).toBe("bằng TT, cùng ngày · khớp dòng của NCC #2, không phải NCC đã gán — kiểm");
  });

  it("nhóm theo NCC (chưa gán xếp cuối) và đếm UNC chưa có NCC / chưa rõ công trình", () => {
    const open = res.rows.filter((r) => r.status === "missing");
    expect(groupBySupplier(open, SUPPLIERS).map((g) => [g.label, g.rows.length])).toEqual([["NCC #1", 1], ["Chưa gán NCC", 1]]);
    const counts = partyCounts(res.rows);
    expect(counts.noSupplier).toEqual({ count: 1, amount: 3_150_000 });
    expect(counts.unknownProject).toEqual({ count: 1, amount: 3_150_000 });
  });
});
