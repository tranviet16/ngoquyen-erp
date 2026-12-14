/**
 * Mẫu "Sổ chi tiết tài khoản" có người nhận ("Ông bà") và mã đối tượng sau TK đối ứng: nhận diện, đọc người nhận và
 * mã (giải mã TCVN3 trước khi tách), giữ từng dòng hoàn tiền / bút toán đảo, kiểm tổng khi không có cột số dư, và
 * mẫu cũ đọc ra như trước. Sổ tổng hợp (`bank-ledger-fixture.ts`), tên và số tiền giả.
 */
import { describe, expect, it } from "vitest";
import { readWorkbookHead } from "../excel-signature";
import { detectBankLedger, inspectBankLedgerHead } from "../bank-reconcile/bank-ledger-layout";
import { ledgerCheckFailures, readBankLedgerBuffer, splitCounterAccount } from "../bank-reconcile/bank-ledger-parse";
import { bankLedgerExtractionSchema } from "../bank-reconcile/bank-reconcile-types";
import { isStaleRead } from "../bank-reconcile/handoff-bank-ledger";
import { DETAIL_ENTRIES, ledgerBuffer, SAMPLE_ENTRIES, type LedgerFixture } from "./bank-ledger-fixture";

const detail = (over: Partial<LedgerFixture> = {}): LedgerFixture => ({ format: "account_detail", entries: DETAIL_ENTRIES, ...over });
const headOf = (f: LedgerFixture) => readWorkbookHead(ledgerBuffer(f));
const read = (f: LedgerFixture) => readBankLedgerBuffer(ledgerBuffer(f)).read;

describe("tách TK đối ứng", () => {
  it.each([
    ["33105:CT.A", "33105", "CT.A"],
    ["33105.NCC1", "33105", "NCC1"],
    ["33105 : CTY.DU.AN", "33105", "CTY.DU.AN"],
    ["33105:", "33105", null],
    ["  3311 ", "3311", null],
    ["1121A", "1121A", null],
    ["6428", "6428", null],
  ])("%s → %s / %s", (text, tk, objectCode) => {
    expect(splitCounterAccount(text)).toEqual({ tk, objectCode });
  });
});

describe("nhận diện mẫu «Sổ chi tiết tài khoản»", () => {
  it("TCVN3, account_detail, phủ mọi tài khoản ngân hàng, có cột người nhận, không có cột số dư", () => {
    const layout = detectBankLedger(headOf(detail()));
    expect(layout).toMatchObject({ encoding: "tcvn3", bookKind: "account_detail", wholeBook: true, title: "Sổ chi tiết tài khoản", headerRow: 4 });
    expect(layout?.columns).toEqual({ date: 0, voucher: 1, desc: 2, account: 3, thu: 4, chi: 5, balance: null, payee: 6 });
  });

  it("tiêu đề có số tài khoản → sổ một tài khoản", () => {
    expect(detectBankLedger(headOf(detail({ title: "Sổ chi tiết tài khoản 1121A" })))).toMatchObject({ bookKind: "account_detail", wholeBook: false });
    expect(detectBankLedger(headOf({ title: "Sổ chi tiết TK 1121", entries: SAMPLE_ENTRIES }))).toMatchObject({ bookKind: "account_detail", wholeBook: false });
  });

  it("thiếu cột «PS có» → nêu cả hai cách gọi", () => {
    expect(inspectBankLedgerHead(headOf(detail({ dropColumn: "PS có" })))).toEqual({
      kind: "missing_columns", title: "Sổ chi tiết tài khoản", missing: ["Chi / PS có"],
    });
  });
});

describe("đọc người nhận, mã đối tượng và dòng ngược", () => {
  const r = read(detail());

  it("đúng các dòng chi TK 331 với phần số của TK, mã và người nhận đã giải mã", () => {
    expect(bankLedgerExtractionSchema.safeParse(r).success).toBe(true);
    expect(r).toMatchObject({ bookKind: "account_detail", wholeBook: true, hasPayee: true, rowCount: 11, skippedCount: 0, residueRows: 0 });
    expect(r.payables.map((p) => [p.row, p.tk, p.objectCode, p.payee, p.amount])).toEqual([
      [11, "33105", "CT.A", "Người nhận A", 12_345_000],
      [12, "33105", "NCC1", "Người nhận B", 5_000_000],
      [13, "33105", "ĐT.B", "Người nhận C", 7_000_000],
      [14, "33105", "CTY.DU.AN", "Người nhận D", 3_000_000],
      [15, "3311", null, null, 2_000_000],
      [18, "33105", "CT.A", "Người nhận A", 4_000_000],
      [19, "33105", "CT.A", "Người nhận E", 4_000_000],
    ]);
    expect(r.payables[2].desc).toBe("Trả tiền vật tư - Đường mới");
    expect(r.accountSummary).toEqual([
      { tk: "33105", count: 6, chi: 35_345_000 },
      { tk: "3311", count: 1, chi: 2_000_000 },
      { tk: "6428", count: 1, chi: 22_000 },
    ]);
  });

  it("hoàn tiền và bút toán đảo giữ từng dòng, số tiền dương; số đếm cũ không đổi", () => {
    expect(r.counterEntries).toEqual([
      { row: 16, date: "2026-01-08", amount: 1_000_000, kind: "refund", payee: "Người nhận A", objectCode: "CT.A" },
      { row: 17, date: "2026-01-09", amount: 5_000_000, kind: "reversal", payee: "Người nhận B", objectCode: "NCC1" },
    ]);
    expect([r.refundCount, r.reversalCount]).toEqual([1, 1]);
  });

  it("kiểm tổng và số dư đầu / cuối; không có cột số dư thì không kiểm liền mạch", () => {
    expect(r.totals.balanceBreaks).toBe(0);
    expect(ledgerCheckFailures(r)).toEqual([]);
    expect(ledgerCheckFailures(read(detail({ declaredChi: 1 }))).join(" ")).toMatch(/Tổng phát sinh lệch/);
    expect(ledgerCheckFailures(read(detail({ closing: 1 }))).join(" ")).toMatch(/Số dư lệch/);
  });
});

describe("mẫu cũ và bản đọc cũ", () => {
  it("sổ tiền gửi gộp: không người nhận, không mã, phủ mọi tài khoản", () => {
    const r = read({ entries: SAMPLE_ENTRIES });
    expect(r).toMatchObject({ bookKind: "bank_all", wholeBook: true, hasPayee: false, counterEntries: [] });
    expect(r.payables.every((p) => p.payee === null && p.objectCode === null)).toBe(true);
    expect(r.payables.map((p) => p.tk)).toEqual(["33105", "33105", "33105"]);
  });

  it("bản đọc phiên bản 1 là bản đọc cũ", () => {
    expect(isStaleRead({ version: 1 } as never)).toBe(true);
    expect(isStaleRead(read({ entries: SAMPLE_ENTRIES }))).toBe(false);
  });
});
