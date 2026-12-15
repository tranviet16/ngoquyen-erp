import { describe, expect, it } from "vitest";
import { pickCandidatesOf } from "../bank-reconcile/bank-payment-view";
import type { PayableResult } from "../bank-reconcile/reconcile-types";

const CUTOVER = "2026-11-30";

/** Chỉ các trường `pickCandidatesOf` đọc; số liệu giả. */
function row(over: Partial<PayableResult> & { date?: string; amount?: number } = {}): PayableResult {
  const { date = "2026-12-05", amount = 1_100_000, ...rest } = over;
  return {
    payable: { date, amount },
    status: "missing",
    bankKey: `k-${date}-${amount}`,
    batchId: null,
    linkIssue: null,
    supplierId: 1,
    scopeConflict: false,
    projectConflict: false,
    projectSource: "code",
    candidates: [1],
    ...rest,
  } as unknown as PayableResult;
}

describe("pickCandidatesOf", () => {
  it("lists missing and after-cutoff UNC after the cutover with a supplier", () => {
    const rows = [row(), row({ status: "after_cutoff", amount: 2_200_000 })];
    expect(pickCandidatesOf(rows, CUTOVER).map((c) => c.amount)).toEqual([1_100_000, 2_200_000]);
  });

  it("skips rows that cannot be written", () => {
    const rows = [
      row({ status: "recorded" }),
      row({ status: "unclassified" }),
      row({ bankKey: null }),
      row({ batchId: 4 }),
      row({ linkIssue: "edited" }),
      row({ supplierId: null }),
      row({ scopeConflict: true }),
      row({ date: CUTOVER }),
    ];
    expect(pickCandidatesOf(rows, CUTOVER)).toEqual([]);
  });

  it("has no candidates without a cutover", () => {
    expect(pickCandidatesOf([row()], null)).toEqual([]);
  });

  it("asks for a project when unknown, conflicting or several rule projects", () => {
    const needs = (r: PayableResult) => pickCandidatesOf([r], CUTOVER)[0].needsProject;
    expect(needs(row())).toBe(false);
    expect(needs(row({ projectSource: "rule", candidates: [2] }))).toBe(false);
    expect(needs(row({ projectSource: "rule", candidates: [2, 3] }))).toBe(true);
    expect(needs(row({ projectSource: null, candidates: [] }))).toBe(true);
    expect(needs(row({ projectSource: "both", projectConflict: true }))).toBe(true);
  });
});
