/**
 * Các lượt khớp của bộ đối chiếu chi ngân hàng TK 331 ↔ thanh toán NCC: mỗi lượt có ca dương và ca âm. Dữ liệu
 * tổng hợp (`bank-reconcile-fixture.ts`), số tiền giả.
 */
import { describe, expect, it } from "vitest";
import { cashPage, EAST, erp, rowOf, run, SOUTH, unc, WEST } from "./bank-reconcile-fixture";

const ODD = 12_345_000;
const ROUND = 50_000_000;

describe("1:1 cùng công trình", () => {
  it("cùng ngày, bằng TT", () => {
    const p = unc("2026-03-10", ROUND);
    const r = rowOf(run([p], [erp(10, "2026-03-10", EAST, ROUND, 48_000_000)]), p);
    expect(r).toMatchObject({ status: "recorded", gapDays: 0, reason: { pass: "one_to_one", window: 0, matchedBy: "tt" } });
    expect(r.erp).toMatchObject({ source: "ledger", ids: [10], projectId: EAST, supplierId: 1 });
  });

  it("bằng HĐ khi TT khác", () => {
    const p = unc("2026-03-10", ROUND);
    expect(rowOf(run([p], [erp(10, "2026-03-10", EAST, 48_000_000, ROUND)]), p).reason?.matchedBy).toBe("hd");
  });

  it("cửa sổ 3 rồi 10 ngày; lệch hơn 3 ngày bật cờ", () => {
    const a = unc("2026-03-10", ROUND);
    const b = unc("2026-04-10", ROUND);
    const res = run([a, b], [erp(10, "2026-03-12", EAST, ROUND), erp(11, "2026-04-17", EAST, ROUND)]);
    expect(rowOf(res, a)).toMatchObject({ gapDays: 2, reason: { window: 3 }, flags: { lateGap: false } });
    expect(rowOf(res, b)).toMatchObject({ gapDays: 7, reason: { window: 10 }, flags: { lateGap: true } });
  });

  it("lệch quá 10 ngày thì không khớp", () => {
    const p = unc("2026-03-10", ROUND);
    expect(rowOf(run([p], [erp(10, "2026-03-21", EAST, ROUND)]), p).status).toBe("missing");
  });

  it("chọn dòng gần ngày nhất", () => {
    const p = unc("2026-03-10", ROUND);
    expect(rowOf(run([p], [erp(10, "2026-03-18", EAST, ROUND), erp(11, "2026-03-15", EAST, ROUND)]), p).erp?.ids).toEqual([11]);
  });

  it("cùng công trình lệch 8 ngày thắng khác công trình cùng ngày", () => {
    const p = unc("2026-03-10", ROUND);
    expect(rowOf(run([p], [erp(10, "2026-03-10", WEST, ROUND), erp(11, "2026-03-18", EAST, ROUND)]), p)).toMatchObject({
      status: "recorded", erp: { ids: [11] },
    });
  });

  it("hai UNC cùng số cùng ngày dùng mỗi dòng ERP một lần", () => {
    const a = unc("2026-03-10", ROUND);
    const b = unc("2026-03-10", ROUND);
    const one = run([a, b], [erp(10, "2026-03-10", EAST, ROUND)]);
    expect([rowOf(one, a).status, rowOf(one, b).status]).toEqual(["recorded", "missing"]);
    const two = run([a, b], [erp(10, "2026-03-10", EAST, ROUND), erp(11, "2026-03-10", EAST, ROUND)]);
    expect([rowOf(two, a).erp?.ids, rowOf(two, b).erp?.ids]).toEqual([[10], [11]]);
  });

  it("dòng chỉ-TT và chỉ-HĐ cùng NCC × dự án × ngày được gộp thành một khoản", () => {
    const p = unc("2026-03-10", 33_000_000);
    const r = rowOf(run([p], [erp(10, "2026-03-10", EAST, 30_000_000, 0), erp(11, "2026-03-10", EAST, 0, 33_000_000)]), p);
    expect(r).toMatchObject({ status: "recorded", reason: { pass: "one_to_one", matchedBy: "hd" }, erp: { ids: [10, 11], tt: 30_000_000, hd: 33_000_000 } });
  });

  it("nhánh nhóm: hai dòng đủ TT/HĐ cùng NCC × dự án × ngày cộng lại bằng UNC", () => {
    const p = unc("2026-03-10", ROUND);
    const r = rowOf(run([p], [erp(10, "2026-03-10", EAST, 20_000_000), erp(11, "2026-03-10", EAST, 30_000_000)]), p);
    expect(r).toMatchObject({ status: "recorded", reason: { pass: "one_to_one_group", count: 2 }, erp: { ids: [10, 11] } });
  });
});

describe("1:1 khác công trình (±3 ngày)", () => {
  it("số tiền lẻ khớp sang công trình bất kỳ", () => {
    const p = unc("2026-03-10", ODD);
    expect(rowOf(run([p], [erp(10, "2026-03-12", SOUTH, ODD)]), p)).toMatchObject({
      status: "recorded_other_project", reason: { crossBy: "odd_amount", window: 3 }, flags: { otherProject: true },
    });
  });

  it("số tròn khớp sang dự án cùng họ", () => {
    const p = unc("2026-03-10", ROUND);
    expect(rowOf(run([p], [erp(10, "2026-03-11", WEST, ROUND)]), p)).toMatchObject({ status: "recorded_other_project", reason: { crossBy: "family" } });
  });

  it("số tròn không khớp sang công trình khác họ", () => {
    const p = unc("2026-03-10", ROUND);
    expect(rowOf(run([p], [erp(10, "2026-03-10", SOUTH, ROUND)]), p).status).toBe("missing");
  });

  it("khác công trình lệch hơn 3 ngày thì không khớp", () => {
    const p = unc("2026-03-10", ODD);
    expect(rowOf(run([p], [erp(10, "2026-03-15", SOUTH, ODD)]), p).status).toBe("missing");
  });
});

describe("chưa rõ công trình", () => {
  it("số tròn không tự khớp", () => {
    const p = unc("2026-03-10", ROUND, "");
    expect(rowOf(run([p], [erp(10, "2026-03-10", EAST, ROUND)]), p)).toMatchObject({ status: "missing", candidates: [] });
  });

  it("số lẻ lệch ≤ 3 ngày khớp với mọi công trình", () => {
    const p = unc("2026-03-10", ODD, "");
    expect(rowOf(run([p], [erp(10, "2026-03-12", SOUTH, ODD)]), p)).toMatchObject({ status: "recorded", reason: { crossBy: "unknown_project" } });
  });

  it("số lẻ lệch hơn 3 ngày không khớp", () => {
    const p = unc("2026-03-10", ODD, "");
    expect(rowOf(run([p], [erp(10, "2026-03-15", SOUTH, ODD)]), p).status).toBe("missing");
  });

  it("không vào lượt tổ hợp", () => {
    const a = unc("2026-03-10", 10_000_500, "");
    const b = unc("2026-03-10", 20_000_000, "");
    const res = run([a, b], [erp(10, "2026-03-10", EAST, 30_000_500)]);
    expect([rowOf(res, a).status, rowOf(res, b).status]).toEqual(["missing", "missing"]);
  });
});

describe("N:1 nhiều UNC gộp một dòng sổ", () => {
  it("hai UNC cùng ngày cộng bằng dòng sổ", () => {
    const a = unc("2026-03-10", 30_000_000);
    const b = unc("2026-03-11", 20_000_000);
    const res = run([a, b], [erp(10, "2026-03-10", EAST, ROUND)]);
    for (const p of [a, b]) expect(rowOf(res, p)).toMatchObject({ status: "recorded_grouped", reason: { pass: "many_to_one", window: 3, count: 2 }, erp: { ids: [10] } });
  });

  it("±35 ngày chỉ khi dòng sổ là số lẻ", () => {
    const round = run([unc("2026-03-01", 30_000_000), unc("2026-03-01", 20_000_000)], [erp(10, "2026-03-11", EAST, ROUND)]);
    expect(round.rows.map((r) => r.status)).toEqual(["missing", "missing"]);
    const odd = run([unc("2026-03-01", 30_000_500), unc("2026-03-01", 20_000_000)], [erp(10, "2026-03-21", EAST, 50_000_500)]);
    expect(odd.rows.map((r) => r.status)).toEqual(["recorded_grouped", "recorded_grouped"]);
    expect(odd.rows[0].reason).toMatchObject({ window: 35 });
  });

  it("quá 16 UNC ứng viên thì bỏ qua dòng sổ và đếm", () => {
    const payables = Array.from({ length: 17 }, (_, i) => unc("2026-03-10", (i + 1) * 1_000_000 + (i === 16 ? 1_000_000 : 0)));
    const res = run(payables, [erp(10, "2026-03-10", EAST, 17_000_000)]);
    expect(res.comboCapHits).toBe(1);
    expect(res.rows.every((r) => r.status === "missing")).toBe(true);
  });

  it("16 UNC ứng viên vẫn được xét", () => {
    const payables = Array.from({ length: 16 }, (_, i) => unc("2026-03-10", (i + 1) * 1_000_000));
    const res = run(payables, [erp(10, "2026-03-10", EAST, 17_000_000)]);
    expect(res.comboCapHits).toBe(0);
    expect(res.rows.filter((r) => r.status === "recorded_grouped")).toHaveLength(2);
  });
});

describe("1:N một UNC bằng tổng nhiều dòng sổ cùng NCC", () => {
  it("hai dòng khác ngày cùng NCC", () => {
    const p = unc("2026-03-10", 15_000_000);
    expect(rowOf(run([p], [erp(10, "2026-03-10", EAST, 10_000_000), erp(11, "2026-03-11", EAST, 5_000_000)]), p)).toMatchObject({
      status: "recorded_split", gapDays: 1, reason: { pass: "one_to_many", count: 2 }, erp: { ids: [10, 11] }, flags: { split: true },
    });
  });

  it("khác NCC thì không cộng", () => {
    const p = unc("2026-03-10", 15_000_000);
    expect(rowOf(run([p], [erp(10, "2026-03-10", EAST, 10_000_000, 10_000_000, 1), erp(11, "2026-03-11", EAST, 5_000_000, 5_000_000, 2)]), p).status).toBe("missing");
  });

  const rows = (n: number) => Array.from({ length: n }, (_, i) => erp(10 + i, "2026-03-11", EAST, (i + 1) * 1_000_000 + 100_000));

  it("12 dòng một NCC vẫn tổ hợp", () => {
    const p = unc("2026-03-10", 3_200_000);
    expect(rowOf(run([p], rows(12)), p).status).toBe("recorded_split");
  });

  it("quá 12 dòng một NCC thì bỏ tổ hợp, gợi ý xem tay và đếm", () => {
    const p = unc("2026-03-10", 3_200_000);
    const res = run([p], rows(13));
    expect(res.comboCapHits).toBe(1);
    expect(rowOf(res, p).status).toBe("missing");
    expect(rowOf(res, p).hints).toContainEqual({ kind: "combo_cap", supplierId: 1 });
  });
});

describe("trang Chi tiền Dự án", () => {
  it("UNC so với cột chuyển khoản", () => {
    const p = unc("2026-03-10", ROUND);
    expect(rowOf(run([p], [], [cashPage(70, "2026-03-12", EAST, ROUND)]), p)).toMatchObject({
      status: "cash_page_only", reason: { pass: "cash_page", window: 3, matchedBy: "bank" }, erp: { source: "cash_page", ids: [70], amount: ROUND },
    });
  });

  it("UNC không so với cột tiền mặt", () => {
    const p = unc("2026-03-10", ROUND);
    expect(rowOf(run([p], [], [cashPage(70, "2026-03-10", EAST, 0, ROUND)]), p).status).toBe("missing");
  });

  it("phiếu chi so với cột tiền mặt, không so cột chuyển khoản", () => {
    const pc = unc("2026-03-10", ROUND, "khu đông", { channel: "cash", voucher: "PC01" });
    expect(rowOf(run([pc], [], [cashPage(70, "2026-03-10", EAST, 0, ROUND)]), pc).reason?.matchedBy).toBe("cash");
    expect(rowOf(run([pc], [], [cashPage(70, "2026-03-10", EAST, ROUND, 0)]), pc).status).toBe("missing");
  });

  it("chỉ cùng công trình", () => {
    const p = unc("2026-03-10", ODD);
    expect(rowOf(run([p], [], [cashPage(70, "2026-03-10", SOUTH, ODD)]), p).status).toBe("missing");
  });

  it("sổ công nợ được ưu tiên trước trang Chi tiền Dự án", () => {
    const p = unc("2026-03-10", ROUND);
    expect(rowOf(run([p], [erp(10, "2026-03-15", EAST, ROUND)], [cashPage(70, "2026-03-10", EAST, ROUND)]), p).status).toBe("recorded");
  });
});

describe("còn treo, ngoài phạm vi, chưa xếp loại", () => {
  it("chưa khớp: ≤ ngày cắt là chưa ghi nhận, sau ngày cắt là sau ngày dữ liệu ERP", () => {
    const a = unc("2026-06-30", ROUND);
    const b = unc("2026-07-01", ROUND);
    const res = run([a, b], []);
    expect([rowOf(res, a).status, rowOf(res, b).status]).toEqual(["missing", "after_cutoff"]);
  });

  it("điện nước ngoài phạm vi, không dùng dòng ERP", () => {
    const p = unc("2026-03-10", ROUND, "", { desc: "Nộp tiền điện khu đông" });
    const res = run([p], [erp(10, "2026-03-10", EAST, ROUND)]);
    expect(rowOf(res, p)).toMatchObject({ status: "out_of_scope", outLabel: "Điện nước", erp: null });
    expect(res.reverse.map((x) => x.ids)).toEqual([[10]]);
  });

  it("cách viết lạ không quy tắc → chưa xếp loại", () => {
    const p = unc("2026-03-10", ROUND, "", { desc: "Thanh toán phí dịch vụ" });
    expect(rowOf(run([p], [erp(10, "2026-03-10", EAST, ROUND)]), p).status).toBe("unclassified");
  });
});
