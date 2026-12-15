/**
 * Phần sau các lượt khớp của bộ đối chiếu chi ngân hàng: chiều ngược, gợi ý, cờ cần xem lại, tổng theo công trình,
 * câu giải thích, tính tất định và hiệu năng. Dữ liệu tổng hợp, số tiền giả.
 */
import { describe, expect, it } from "vitest";
import { explainMatch, explainOpen, explainReverse } from "../bank-reconcile/reconcile-explain";
import { reconcile } from "../bank-reconcile/reconcile-match";
import { cashPage, EAST, erp, generated, rowOf, run, seeded, shuffle, SOUTH, unc } from "./bank-reconcile-fixture";

const ROUND = 50_000_000;

describe("chiều ngược: ERP có, sổ ngân hàng không có", () => {
  it("khoản ERP chưa dùng trong kỳ được liệt kê; ngoài kỳ thì không", () => {
    const res = run([], [erp(10, "2026-03-10", EAST, ROUND), erp(11, "2026-07-05", EAST, ROUND)]);
    expect(res.reverse).toEqual([{ ids: [10], date: "2026-03-10", projectId: EAST, supplierId: 1, entityId: 1, tt: ROUND, hd: ROUND, reason: null, bankBatch: null, suspectBatchId: null }]);
  });

  it("tắt khi không bật hoặc không có kỳ", () => {
    expect(run([], [erp(10, "2026-03-10", EAST, ROUND)], [], { reverseEnabled: false }).reverse).toEqual([]);
    expect(run([], [erp(10, "2026-03-10", EAST, ROUND)], [], { period: null }).reverse).toEqual([]);
  });

  it("khoản đã khớp không vào chiều ngược", () => {
    expect(run([unc("2026-03-10", ROUND)], [erp(10, "2026-03-10", EAST, ROUND)]).reverse).toEqual([]);
  });

  it("lý do: có khoản cùng số ở Chi tiền Dự án", () => {
    const res = run([], [erp(10, "2026-03-10", EAST, ROUND)], [cashPage(70, "2026-03-12", EAST, 0, ROUND)]);
    expect(res.reverse[0].reason).toEqual({ kind: "cash_page_same_amount", cashPaymentId: 70 });
    expect(explainReverse(res.reverse[0])).toBe("Có khoản cùng số ở Chi tiền Dự án #70");
  });

  it("lý do: dòng TT và dòng HĐ lệch ngày", () => {
    const res = run([], [erp(10, "2026-03-10", EAST, 30_000_000, 0), erp(11, "2026-03-20", EAST, 0, 33_000_000)]);
    expect(res.reverse.map((x) => x.reason)).toEqual([{ kind: "tt_hd_other_date", otherIds: [11] }, { kind: "tt_hd_other_date", otherIds: [10] }]);
  });
});

describe("gợi ý cho dòng còn treo", () => {
  it("dòng sổ chưa dùng gần bằng (±2%, ±10 ngày)", () => {
    const p = unc("2026-03-10", ROUND);
    const r = rowOf(run([p], [erp(10, "2026-03-14", EAST, 50_500_000), erp(11, "2026-03-14", SOUTH, 50_500_000)]), p);
    expect(r.status).toBe("missing");
    expect(r.hints).toEqual([{ kind: "near_amount", ledgerIds: [10], supplierId: 1, projectId: EAST, date: "2026-03-14", amount: 50_500_000, diff: 500_000 }]);
  });

  it("chưa rõ công trình, số tiền lẻ: tìm ở mọi công trình", () => {
    const p = unc("2026-03-10", 12_345_000, "");
    expect(rowOf(run([p], [erp(10, "2026-03-18", SOUTH, 12_300_000)]), p).hints).toMatchObject([{ kind: "near_amount", projectId: SOUTH }]);
  });

  it("tổng UNC cùng ngày xấp xỉ tổng dòng sổ ±3 ngày", () => {
    const a = unc("2026-03-10", 30_000_000);
    const b = unc("2026-03-10", 25_000_000);
    const r = rowOf(run([a, b], [erp(10, "2026-03-11", EAST, 40_000_000), erp(11, "2026-03-12", EAST, 15_200_000)]), a);
    expect(r.hints).toContainEqual({ kind: "same_day_sum", bankTotal: 55_000_000, erpTotal: 55_200_000, ledgerIds: [10, 11] });
  });
});

describe("cờ và tổng", () => {
  it("số tròn có ≥ 2 dòng ERP cùng số trong ±10 ngày bị đánh cờ; số lẻ thì không", () => {
    const p = unc("2026-03-10", ROUND);
    const res = run([p], [erp(10, "2026-03-10", EAST, ROUND), erp(11, "2026-03-15", EAST, ROUND, ROUND, 2)]);
    expect(rowOf(res, p).flags.ambiguousRound).toBe(true);
    const q = unc("2026-03-10", 12_345_000);
    expect(rowOf(run([q], [erp(10, "2026-03-10", EAST, 12_345_000), erp(11, "2026-03-15", EAST, 12_345_000)]), q).flags.ambiguousRound).toBe(false);
  });

  it("tổng theo công trình suy ra, nhóm chưa rõ đứng cuối; không gồm dòng ngoài phạm vi", () => {
    const res = run(
      [unc("2026-03-10", ROUND), unc("2026-03-11", 7_000_000), unc("2026-03-10", 9_000_000, ""), unc("2026-03-10", 1_000_000, "", { desc: "Nộp tiền nước" })],
      [erp(10, "2026-03-10", EAST, ROUND)],
    );
    expect(res.projectTotals).toEqual([
      { key: String(EAST), candidates: [EAST], byStatus: { recorded: { count: 1, amount: ROUND }, missing: { count: 1, amount: 7_000_000 } } },
      { key: "unknown", candidates: [], byStatus: { missing: { count: 1, amount: 9_000_000 } } },
    ]);
  });
});

describe("câu giải thích", () => {
  it("lý do khớp", () => {
    expect(explainMatch({ reason: { pass: "one_to_one", window: 3, matchedBy: "hd" }, gapDays: 2, batchId: null })).toBe("bằng HĐ, lệch 2 ngày");
    expect(explainMatch({ reason: { pass: "many_to_one", window: 3, matchedBy: "tt", count: 3 }, gapDays: 0, batchId: null })).toBe("3 UNC gộp 1 dòng sổ, bằng TT, cùng ngày");
    expect(explainMatch({ reason: { pass: "one_to_one", window: 3, matchedBy: "tt", crossBy: "family" }, gapDays: 1, batchId: null })).toBe("bằng TT, lệch 1 ngày, khác công trình cùng họ");
    expect(explainMatch({ reason: null, gapDays: null, batchId: null })).toBeNull();
    expect(explainMatch({ reason: { pass: "bank_link", window: 0, matchedBy: "tt" }, gapDays: 0, batchId: 4 })).toBe("ghi từ sổ ngân hàng, lô #4");
  });

  it("dòng còn treo", () => {
    expect(explainOpen("after_cutoff", "2026-11-26")).toContain("26/11/2026");
    expect(explainOpen("recorded", "2026-11-26")).toBeNull();
  });
});

describe("tất định", () => {
  it("xáo thứ tự đầu vào (UNC, sổ, Chi tiền Dự án, quy tắc) cho kết quả giống hệt; chạy hai lần giống hệt", () => {
    const input = generated(300, 400, 7);
    const base = JSON.stringify(reconcile(input));
    expect(JSON.stringify(reconcile(input))).toBe(base);
    for (const seed of [1, 2, 3]) {
      const rand = seeded(seed);
      const shuffled = {
        ...input, payables: shuffle(input.payables, rand), erpPayments: shuffle(input.erpPayments, rand),
        cashPayments: shuffle(input.cashPayments, rand), rules: shuffle(input.rules, rand),
      };
      expect(JSON.stringify(reconcile(shuffled))).toBe(base);
    }
  });

  it("dữ liệu sinh đi qua mọi trạng thái chính (để test trên có nghĩa)", () => {
    const statuses = new Set(reconcile(generated(300, 400, 7)).rows.map((r) => r.status));
    for (const s of ["recorded", "missing", "out_of_scope", "after_cutoff"] as const) expect(statuses).toContain(s);
  });

  it("mỗi dòng ERP chỉ được dùng một lần", () => {
    const res = reconcile(generated(500, 600, 11));
    const used = res.rows.flatMap((r) => (r.erp?.source === "ledger" ? r.erp.ids : []));
    const grouped = new Set(res.rows.filter((r) => r.status === "recorded_grouped").flatMap((r) => r.erp!.ids));
    const nonGrouped = res.rows.filter((r) => r.status !== "recorded_grouped").flatMap((r) => (r.erp?.source === "ledger" ? r.erp.ids : []));
    expect(new Set(nonGrouped).size).toBe(nonGrouped.length);
    expect(nonGrouped.filter((id) => grouped.has(id))).toEqual([]);
    const reverse = res.reverse.flatMap((x) => x.ids);
    expect(reverse.filter((id) => used.includes(id))).toEqual([]);
  });
});

describe("hiệu năng", () => {
  it("200 UNC × 300 dòng sổ dưới 1 giây", () => {
    const input = generated(200, 300, 3);
    const t0 = performance.now();
    reconcile(input);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it("2.000 UNC × 2.000 dòng sổ dưới 3 giây", () => {
    const input = generated(2000, 2000, 5);
    const t0 = performance.now();
    reconcile(input);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});
