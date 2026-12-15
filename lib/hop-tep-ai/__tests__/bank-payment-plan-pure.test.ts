/**
 * Phần thuần của kế hoạch ghi từ sổ ngân hàng: công trình theo thứ tự ưu tiên, phía TT/HĐ, các phép so trùng, so danh
 * sách xác nhận / ghi đè và mã băm. Dữ liệu giả.
 */
import { describe, expect, it } from "vitest";
import {
  acknowledgementsMatch, amountConflicts, amountsOfSide, counterConflicts, isDigest, overridesMatch, planDigest, projectOfLine,
  requiredAcknowledgements, roundRowsNear, type PaymentRow, type PlanLine,
} from "../bank-reconcile/bank-payment-plan-pure";
import type { PayableParty } from "../bank-reconcile/reconcile-types";

const party = (p: Partial<PayableParty> = {}): PayableParty => ({
  supplierId: 1, payeeMappingId: 9, notSupplier: false, codeProjectId: null, codeNoProject: false, codeMapped: false, ...p,
});

describe("công trình ghi", () => {
  it("chủ chọn → mã đối tượng → quy tắc cho đúng một công trình", () => {
    expect(projectOfLine(7, { candidates: [3], projectConflict: true }, party({ codeProjectId: 4 }))).toEqual({ projectId: 7, from: "chosen" });
    expect(projectOfLine(null, { candidates: [3, 4], projectConflict: false }, party({ codeProjectId: 4 }))).toEqual({ projectId: 4, from: "code" });
    expect(projectOfLine(null, { candidates: [3], projectConflict: false }, party())).toEqual({ projectId: 3, from: "rule" });
  });
  it("mâu thuẫn hay chưa rõ → phải chọn", () => {
    expect(projectOfLine(null, { candidates: [3, 4], projectConflict: true }, party({ codeProjectId: 4 }))).toBeNull();
    expect(projectOfLine(null, { candidates: [3, 4], projectConflict: false }, party())).toBeNull();
    expect(projectOfLine(null, { candidates: [], projectConflict: false }, undefined)).toBeNull();
  });
});

describe("phía TT / HĐ", () => {
  it("cả hai, chỉ TT, chỉ HĐ", () => {
    expect(amountsOfSide("both", 500)).toEqual({ tt: 500, hd: 500 });
    expect(amountsOfSide("tt", 500)).toEqual({ tt: 500, hd: 0 });
    expect(amountsOfSide("hd", 500)).toEqual({ tt: 0, hd: 500 });
  });
});

const pay = (id: number, date: string, supplierId: number, projectId: number, tt: number, hd = tt, fromRound = false): PaymentRow =>
  ({ id, date, supplierId, projectId, tt, hd, fromRound });

describe("chặn trùng số tiền", () => {
  const line = { date: "2026-12-10", amount: 1_000_000, supplierId: 1, projectId: 5 };
  it("cùng NCC cùng số tiền ±10 ngày ở mọi công trình, kể cả chỉ khớp HĐ", () => {
    const rows = [pay(1, "2026-12-03", 1, 8, 1_000_000), pay(2, "2026-12-20", 1, 5, 0, 1_000_000), pay(3, "2026-12-21", 1, 5, 1_000_000)];
    expect(amountConflicts(line, rows, new Set()).sameSupplier.map((x) => x.id)).toEqual([1, 2]);
  });
  it("dòng đã có UNC khác của tệp dùng thì không chặn", () => {
    expect(amountConflicts(line, [pay(1, "2026-12-05", 1, 5, 1_000_000)], new Set([1])).sameSupplier).toEqual([]);
  });
  it("NCC khác cùng công trình ±3 ngày; khác công trình thì không", () => {
    const rows = [pay(1, "2026-12-08", 2, 5, 1_000_000), pay(2, "2026-12-14", 2, 5, 1_000_000), pay(3, "2026-12-10", 2, 6, 1_000_000)];
    expect(amountConflicts(line, rows, new Set()).otherSupplier.map((x) => x.id)).toEqual([1]);
  });
  it("dòng sinh từ đợt đã đóng cùng cặp ±35 ngày", () => {
    const rows = [pay(1, "2026-11-20", 1, 5, 7, 0, true), pay(2, "2026-11-01", 1, 5, 7, 0, true), pay(3, "2026-12-10", 1, 6, 7, 0, true), pay(4, "2026-12-10", 1, 5, 7)];
    expect(roundRowsNear(line, rows).map((x) => x.id)).toEqual([1]);
  });
});

describe("hoàn tiền / bút toán đảo", () => {
  const entry = (p: Partial<Parameters<typeof counterConflicts>[1][number]>) =>
    ({ row: 40, date: "2026-12-20", amount: 2_000_000, kind: "refund" as const, payee: null, objectCode: null, ...p });
  const unc = { date: "2026-12-10", amount: 2_000_000, payee: "Công ty  Mẫu A", objectCode: "dt 01" };
  it("cùng số tiền, cùng người nhận (chuẩn hóa) hoặc cùng mã, trong ±35 ngày", () => {
    expect(counterConflicts(unc, [entry({ payee: "công ty mẫu a" })])).toHaveLength(1);
    expect(counterConflicts(unc, [entry({ objectCode: "DT01" })])).toHaveLength(1);
  });
  it("khác số tiền, quá 35 ngày, hay không chung người nhận / mã thì không", () => {
    expect(counterConflicts(unc, [entry({ payee: "Công ty Mẫu A", amount: 2_000_001 })])).toEqual([]);
    expect(counterConflicts(unc, [entry({ payee: "Công ty Mẫu A", date: "2027-01-20" })])).toEqual([]);
    expect(counterConflicts(unc, [entry({ payee: "Công ty Mẫu B" })])).toEqual([]);
    expect(counterConflicts({ ...unc, payee: null, objectCode: null }, [entry({})])).toEqual([]);
  });
});

const planLine = (p: Partial<PlanLine> = {}): PlanLine => ({
  bankKey: "2026-12-10|1000000|aaaaaaaaaaaaaaaa|1", excelRow: 7, date: "2026-12-10", amount: 1_000_000, desc: "Chuyển tiền", payee: "Công ty Mẫu A",
  payeeKey: "công ty mẫu a", objectCode: null, payeeMappingId: 9, supplierId: 1, projectId: 5, entityId: 2, side: "both", projectFrom: "rule",
  status: "missing", warnings: [], signed: false, ...p,
});

describe("xác nhận và ghi đè", () => {
  const lines = [
    planLine({ warnings: [{ code: "new_pair", detail: "x" }, { code: "after_cutoff", detail: "y" }] }),
    planLine({ bankKey: "k2", warnings: [] }),
  ];
  const required = requiredAcknowledgements(lines);
  it("danh sách đòi = mọi cảnh báo của mọi dòng sẽ ghi", () => {
    expect(required).toEqual([
      { bankKey: lines[0].bankKey, warningCode: "new_pair" }, { bankKey: lines[0].bankKey, warningCode: "after_cutoff" },
    ]);
  });
  it("phải bằng đúng: không thiếu, không thừa, không lặp; thứ tự không quan trọng", () => {
    expect(acknowledgementsMatch([...required].reverse(), required)).toBe(true);
    expect(acknowledgementsMatch(required.slice(1), required)).toBe(false);
    expect(acknowledgementsMatch([...required, { bankKey: "k2", warningCode: "new_pair" }], required)).toBe(false);
    expect(acknowledgementsMatch([...required, required[0]], required)).toBe(false);
    expect(acknowledgementsMatch([], [])).toBe(true);
  });
  it("kỳ ghi đè phải bằng đúng danh sách máy chủ", () => {
    const list = [{ supplierId: 1, projectId: 5, periodId: 11, periodFrom: "2026-10-27", periodTo: "2026-11-26" }, { supplierId: 1, projectId: 5, periodId: 12, periodFrom: "2026-11-27", periodTo: "2026-12-26" }];
    expect(overridesMatch([{ supplierId: 1, projectId: 5, periodId: 12 }, { supplierId: 1, projectId: 5, periodId: 11 }], list)).toBe(true);
    expect(overridesMatch([{ supplierId: 1, projectId: 5, periodId: 11 }], list)).toBe(false);
    expect(overridesMatch([{ supplierId: 1, projectId: 6, periodId: 11 }, { supplierId: 1, projectId: 5, periodId: 12 }], list)).toBe(false);
  });
});

describe("mã băm kế hoạch", () => {
  const a = planLine();
  const b = planLine({ bankKey: "k2", excelRow: 9, side: "tt" });
  const base = planDigest({ lines: [a, b], blocked: [], overrides: [] });
  it("không phụ thuộc thứ tự dòng, là sha256 hex", () => {
    expect(planDigest({ lines: [b, a], blocked: [], overrides: [] })).toBe(base);
    expect(isDigest(base)).toBe(true);
    expect(isDigest("abc")).toBe(false);
  });
  it("đổi phía, công trình, cảnh báo, kỳ đã ký hay dòng bị chặn thì mã đổi", () => {
    expect(planDigest({ lines: [a, { ...b, side: "both" }], blocked: [], overrides: [] })).not.toBe(base);
    expect(planDigest({ lines: [a, { ...b, projectId: 6 }], blocked: [], overrides: [] })).not.toBe(base);
    expect(planDigest({ lines: [a, { ...b, warnings: [{ code: "new_pair", detail: "x" }] }], blocked: [], overrides: [] })).not.toBe(base);
    expect(planDigest({ lines: [a, { ...b, signed: true }], blocked: [], overrides: [] })).not.toBe(base);
    expect(planDigest({ lines: [a, b], blocked: [{ bankKey: "k3", excelRow: 3, date: null, amount: null, reasons: [{ code: "status", detail: "" }] }], overrides: [] })).not.toBe(base);
  });
});
