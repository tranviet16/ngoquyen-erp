/**
 * Bộ khớp chi ngân hàng khi có người nhận / mã đối tượng đã gán: không gán gì thì kết quả y hệt trước (đối chứng bằng
 * mã băm chụp trước khi thêm gán); UNC đã gán NCC khớp ưu tiên dòng của chính NCC đó, không có thì khớp như cũ và gắn
 * cờ; thứ tự phạm vi và nguồn công trình. Dữ liệu tổng hợp, NCC đánh số, số tiền giả.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { DescriptionRule } from "../bank-reconcile/description-rules";
import { NOT_SUPPLIER_LABEL } from "../bank-reconcile/payable-scope";
import { reconcile } from "../bank-reconcile/reconcile-match";
import type { PayableParty, ReconcileResult } from "../bank-reconcile/reconcile-types";
import { EAST, erp, generated, RULES, rowOf, run, SOUTH, unc, WEST } from "./bank-reconcile-fixture";

/** Mã băm của các trường có từ trước khi thêm gán (thứ tự khóa như lúc chụp mốc). */
const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const project = (res: ReconcileResult) => ({
  rows: res.rows.map((r) => ({
    payable: r.payable, status: r.status, candidates: r.candidates, related: r.related, ruleId: r.ruleId, note: r.note, outLabel: r.outLabel,
    reason: r.reason, gapDays: r.gapDays, erp: r.erp, flags: r.flags, hints: r.hints,
  })),
  reverse: res.reverse.map((x) => ({
    ids: x.ids, date: x.date, projectId: x.projectId, supplierId: x.supplierId, entityId: x.entityId, tt: x.tt, hd: x.hd, reason: x.reason,
  })),
  projectTotals: res.projectTotals, skippedRuleIds: res.skippedRuleIds, comboCapHits: res.comboCapHits,
});

/** Chụp từ bộ khớp trước khi thêm gán người nhận, trên cùng dữ liệu sinh ngẫu nhiên. */
const BASELINE: Record<string, string> = {
  "300-400-1": "d5e51f0153629989b248853ad7df60c446362d95ddd57cd5a853d76bebf994c5",
  "300-400-2": "1fa098c5ba9f504ed74c2fe351d9012f007adb0e2e17581b0722d50862a7e73d",
  "300-400-3": "d3e5a7646360b53b72609ad50962278571864650eea353e092af3f102ab8484b",
  "500-700-7": "ad444934df9a3fb6641abe4b7cbe17072eb484491eb94daaacd47b2524db3afd",
  "800-1200-11": "7a52b7ae4b2ec99ee46df94e1f0c1fcf6beb2935b0aa4e8b2204209e983833cc",
  "200-150-13": "7b6f7db2d2b4e79e8d1b711f8819cda66d54b439f0abccdad30bcde357aa2734",
};

const party = (over: Partial<PayableParty>): PayableParty => ({
  supplierId: null, payeeMappingId: null, notSupplier: false, codeProjectId: null, codeNoProject: false, codeMapped: false, ...over,
});
const ofSupplier = (id: number) => party({ supplierId: id, payeeMappingId: 100 + id });
const ofCode = (projectId: number) => party({ codeProjectId: projectId, codeMapped: true });

describe("không gán gì: kết quả y hệt trước", () => {
  it.each(Object.keys(BASELINE))("dữ liệu sinh %s khớp mã băm mốc", (key) => {
    const [n, m, seed] = key.split("-").map(Number);
    const res = reconcile({ ...generated(n, m, seed), parties: new Map() });
    expect(digest(project(res))).toBe(BASELINE[key]);
    expect(res.rows.every((r) => r.supplierId === null && !r.otherSupplier && !r.projectConflict && !r.scopeConflict)).toBe(true);
  });

  it("người nhận có mà chưa gán (bản đồ rỗng): như tệp không có người nhận", () => {
    const base = generated(300, 400, 5);
    const withPayee = { ...base, payables: base.payables.map((p, i) => ({ ...p, payee: `Người nhận ${i % 7}`, objectCode: `MA${i % 5}` })) };
    const strip = (res: ReconcileResult) => project(res).rows.map(({ payable, ...rest }) => ({ row: payable.row, ...rest }));
    expect(strip(reconcile(withPayee))).toEqual(strip(reconcile(base)));
  });
});

describe("UNC đã gán NCC", () => {
  it("cùng ngày, cùng số, hai NCC cùng công trình: mỗi UNC lấy đúng dòng của NCC mình", () => {
    const a = unc("2026-03-02", 10_350_000);
    const b = unc("2026-03-02", 10_350_000);
    const ledger = [erp(1, "2026-03-02", EAST, 10_350_000, 10_350_000, 2), erp(2, "2026-03-02", EAST, 10_350_000, 10_350_000, 1)];
    // Không gán: UNC đầu lấy dòng đầu (của NCC #2) — gán mới đổi được kết quả.
    expect(rowOf(run([a, b], ledger), a).erp?.ids).toEqual([1]);
    const res = run([a, b], ledger, [], { parties: new Map([[a.row, ofSupplier(1)], [b.row, ofSupplier(2)]]) });
    expect([rowOf(res, a).erp?.ids, rowOf(res, a).erp?.supplierId, rowOf(res, a).otherSupplier]).toEqual([[2], 1, false]);
    expect([rowOf(res, b).erp?.ids, rowOf(res, b).erp?.supplierId, rowOf(res, b).otherSupplier]).toEqual([[1], 2, false]);
    expect(rowOf(res, a).supplierId).toBe(1);
    expect(rowOf(res, a).payeeMappingId).toBe(101);
  });

  it("ERP chỉ có dòng của NCC khác: vẫn đã ghi sổ, gắn cờ khớp NCC khác (không thành chưa ghi nhận)", () => {
    const a = unc("2026-03-05", 7_410_000);
    const res = run([a], [erp(1, "2026-03-06", EAST, 7_410_000, 7_410_000, 2)], [], { parties: new Map([[a.row, ofSupplier(1)]]) });
    expect(rowOf(res, a).status).toBe("recorded");
    expect(rowOf(res, a).otherSupplier).toBe(true);
    expect(rowOf(res, a).erp?.supplierId).toBe(2);
  });

  it("chưa rõ công trình: số tròn không tự khớp, số lẻ lệch ≤ 3 ngày thì khớp (giới hạn cũ giữ nguyên)", () => {
    const round = unc("2026-03-10", 20_000_000, "");
    const odd = unc("2026-03-10", 20_130_000, "");
    const ledger = [erp(1, "2026-03-10", WEST, 20_000_000), erp(2, "2026-03-11", WEST, 20_130_000)];
    const res = run([round, odd], ledger, [], { parties: new Map([[round.row, ofSupplier(1)], [odd.row, ofSupplier(1)]]) });
    expect(rowOf(res, round).status).toBe("missing");
    expect(rowOf(res, odd).status).not.toBe("missing");
    expect(rowOf(res, odd).reason?.crossBy).toBe("unknown_project");
  });

  it("đổi thứ tự đầu vào không đổi kết quả từng dòng", () => {
    const us = [unc("2026-03-02", 5_150_000), unc("2026-03-02", 5_150_000), unc("2026-03-04", 8_220_000, "khu tây"), unc("2026-03-09", 3_330_000, "")];
    const ledger = [
      erp(1, "2026-03-02", EAST, 5_150_000, 5_150_000, 2), erp(2, "2026-03-03", EAST, 5_150_000, 5_150_000, 1),
      erp(3, "2026-03-05", WEST, 8_220_000, 8_220_000, 3), erp(4, "2026-03-09", SOUTH, 3_330_000, 3_330_000, 1),
    ];
    const parties = new Map([[us[0].row, ofSupplier(1)], [us[1].row, ofSupplier(2)], [us[3].row, ofSupplier(1)]]);
    const view = (res: ReconcileResult) => res.rows.map((r) => [r.payable.row, r.status, r.erp?.ids ?? null, r.otherSupplier] as const)
      .sort((x, y) => x[0] - y[0]);
    expect(view(run([...us].reverse(), [...ledger].reverse(), [], { parties }))).toEqual(view(run(us, ledger, [], { parties })));
  });
});

describe("phạm vi và công trình theo gán", () => {
  const companyCost: DescriptionRule = {
    id: 9, position: 0, anyPhrases: ["phí quản lý"], allPhrases: [], excludePhrases: [], outcome: "out_of_scope", label: "Chi phí công ty", note: null, projects: [],
  };

  it("người nhận «không phải NCC» → ngoài phạm vi với nhãn riêng", () => {
    const a = unc("2026-03-02", 4_440_000);
    const res = run([a], [], [], { parties: new Map([[a.row, party({ notSupplier: true, payeeMappingId: 7 })]]) });
    expect([rowOf(res, a).status, rowOf(res, a).outLabel]).toEqual(["out_of_scope", NOT_SUPPLIER_LABEL]);
  });

  it("quy tắc ngoài phạm vi của chủ vẫn thắng người nhận đã gán NCC, kèm cờ", () => {
    const a = unc("2026-03-02", 4_440_000, "", { desc: "Trả phí quản lý khu đông" });
    const res = run([a], [], [], { rules: [companyCost, ...RULES], parties: new Map([[a.row, ofSupplier(1)]]) });
    expect([rowOf(res, a).status, rowOf(res, a).outLabel, rowOf(res, a).scopeConflict, rowOf(res, a).supplierId]).toEqual(["out_of_scope", "Chi phí công ty", true, 1]);
  });

  it("diễn giải điện nước nhưng người nhận đã gán NCC → trong phạm vi", () => {
    const a = unc("2026-03-02", 4_440_000, "", { desc: "Nộp tiền điện tháng 2" });
    const res = run([a], [], [], { parties: new Map([[a.row, ofSupplier(1)]]) });
    expect(rowOf(res, a).status).toBe("missing");
    expect(rowOf(res, a).candidates).toEqual([]);
  });

  it("mã đối tượng đứng trước quy tắc; mã và quy tắc khác nhau → hợp hai bên, cờ mâu thuẫn", () => {
    const codeOnly = unc("2026-03-02", 1_110_000, "");
    const agree = unc("2026-03-02", 2_220_000, "khu đông");
    const clash = unc("2026-03-02", 3_330_000, "khu nam");
    const noProject = unc("2026-03-02", 4_440_000, "khu tây");
    const res = run([codeOnly, agree, clash, noProject], [], [], {
      parties: new Map([[codeOnly.row, ofCode(WEST)], [agree.row, ofCode(EAST)], [clash.row, ofCode(EAST)], [noProject.row, party({ codeNoProject: true, codeMapped: true })]]),
    });
    const pick = (p: typeof codeOnly) => { const r = rowOf(res, p); return [r.candidates, r.projectSource, r.projectConflict]; };
    expect(pick(codeOnly)).toEqual([[WEST], "code", false]);
    expect(pick(agree)).toEqual([[EAST], "both", false]);
    expect(rowOf(res, agree).related).toEqual([WEST]);
    expect(pick(clash)).toEqual([[EAST, SOUTH], "both", true]);
    expect(pick(noProject)).toEqual([[WEST], "rule", false]);
  });

  it("quy tắc nhiều công trình chính, mã chỉ một trong số đó: vẫn khớp mọi công trình của quy tắc, không rời «Đã ghi sổ»", () => {
    const twoSites: DescriptionRule = {
      id: 8, position: 0, anyPhrases: ["khu đôi"], allPhrases: [], excludePhrases: [], outcome: "project", label: null, note: null,
      projects: [{ projectId: EAST, related: false }, { projectId: SOUTH, related: false }],
    };
    const a = unc("2026-03-02", 6_000_000, "khu đôi");
    const ledger = [erp(1, "2026-03-08", SOUTH, 6_000_000)];
    const rules = [twoSites, ...RULES];
    const before = rowOf(run([a], ledger, [], { rules }), a);
    const after = rowOf(run([a], ledger, [], { rules, parties: new Map([[a.row, ofCode(EAST)]]) }), a);
    expect(before.status).toMatch(/^recorded/);
    expect([after.status, after.erp?.ids]).toEqual([before.status, [1]]);
    expect([after.candidates, after.projectSource, after.projectConflict]).toEqual([[EAST, SOUTH], "both", false]);
  });
});
