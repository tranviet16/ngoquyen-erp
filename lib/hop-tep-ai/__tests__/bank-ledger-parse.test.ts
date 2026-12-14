/**
 * Đọc sổ kế toán xuất từ phần mềm kế toán: nhận diện mã hóa và loại sổ, tìm cột theo tên, đọc bút toán, kiểm tổng
 * phát sinh và số dư cuối ngày, trần trước khi duyệt ô. Sổ tổng hợp (`bank-ledger-fixture.ts`), số tiền giả.
 */
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readWorkbookHead } from "../excel-signature";
import { detectBankLedger, inspectBankLedgerHead } from "../bank-reconcile/bank-ledger-layout";
import { channelOf, LEDGER_TOO_LARGE, ledgerCheckFailures, parseBankLedger, readBankLedgerBuffer } from "../bank-reconcile/bank-ledger-parse";
import { bankLedgerExtractionSchema } from "../bank-reconcile/bank-reconcile-types";
import { ledgerBuffer, ledgerWorkbook, SAMPLE_ENTRIES, type LedgerFixture } from "./bank-ledger-fixture";

const headOf = (f: LedgerFixture) => readWorkbookHead(ledgerBuffer(f));
const read = (f: LedgerFixture) => readBankLedgerBuffer(ledgerBuffer(f)).read;

describe("nhận diện mã hóa và loại sổ", () => {
  it("sổ ngân hàng TCVN3 → tcvn3 / bank_all; cột tìm theo tên", () => {
    const layout = detectBankLedger(headOf({ entries: SAMPLE_ENTRIES }));
    expect(layout).toMatchObject({ encoding: "tcvn3", bookKind: "bank_all", title: "Sổ tiền gửi Ngân hàng", headerRow: 4 });
    expect(layout?.columns).toEqual({ date: 0, voucher: 1, desc: 2, account: 3, thu: 7, chi: 8, balance: 9, payee: null });
  });

  it("sổ ngân hàng Unicode → unicode", () => {
    expect(detectBankLedger(headOf({ encoding: "unicode", entries: SAMPLE_ENTRIES }))).toMatchObject({ encoding: "unicode", bookKind: "bank_all" });
  });

  it("'Sổ chi tiết TK' Unicode có diễn giải 'Thanh toán…' → unicode / account_detail, diễn giải không bị đổi", () => {
    const f: LedgerFixture = {
      encoding: "unicode", title: "Sổ chi tiết TK 1121A",
      entries: [{ date: " 05/01/2026", voucher: "UNC", desc: "Thanh toán tiền vật tư công trình", tk: "33105", chi: 1_000_000 }],
    };
    expect(detectBankLedger(headOf(f))).toMatchObject({ encoding: "unicode", bookKind: "account_detail" });
    expect(read(f).payables[0].desc).toBe("Thanh toán tiền vật tư công trình");
  });

  it("'Sổ chi tiết TK' TCVN3 → tcvn3 / account_detail", () => {
    expect(detectBankLedger(headOf({ title: "Sổ chi tiết TK", entries: SAMPLE_ENTRIES }))).toMatchObject({ encoding: "tcvn3", bookKind: "account_detail" });
  });

  it("workbook lạ → null; thiếu cột Chi → null, kèm tên cột thiếu", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Bảng chấm công"], ["Ngày", "Tên", "Giờ"]]), "Sheet1");
    expect(inspectBankLedgerHead(readWorkbookHead(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer))).toBeNull();
    const head = headOf({ entries: SAMPLE_ENTRIES, dropColumn: "Chi" });
    expect(detectBankLedger(head)).toBeNull();
    expect(inspectBankLedgerHead(head)).toEqual({ kind: "missing_columns", title: "Sổ tiền gửi Ngân hàng", missing: ["Chi / PS có"] });
  });

  it("dòng tiêu đề cột lệch xuống 1 dòng vẫn nhận", () => {
    const f: LedgerFixture = { entries: SAMPLE_ENTRIES, headerOffset: 1 };
    expect(detectBankLedger(headOf(f))?.headerRow).toBe(5);
    expect(read(f).payables).toHaveLength(3);
  });
});

describe("đọc bút toán", () => {
  it("đọc đủ dòng, chỉ giữ chi TK 331, kênh theo Số CT, kỳ từ–đến, qua zod", () => {
    const r = read({ entries: SAMPLE_ENTRIES });
    expect(bankLedgerExtractionSchema.safeParse(r).success).toBe(true);
    expect(r).toMatchObject({ rowCount: 5, periodFrom: "2026-01-03", periodTo: "2026-01-07", residueRows: 0, skippedCount: 0, refundCount: 0, reversalCount: 0 });
    expect(r.payables.map((p) => [p.row, p.date, p.tk, p.channel, p.amount])).toEqual([
      [11, "2026-01-05", "33105", "bank", 120_000_000],
      [12, "2026-01-05", "33105", "bank", 45_678_900],
      [14, "2026-01-07", "33105", "bank", 3_456_000],
    ]);
    expect(r.payables[0].desc).toBe("Trả tiền vật tư - DA Trại Chuối (GĐ 1)");
    expect(r.accountSummary[0]).toEqual({ tk: "33105", count: 3, chi: 169_134_900 });
    expect(ledgerCheckFailures(r)).toEqual([]);
  });

  it("ngày có khoảng trắng đầu, ô ngày thật, '   /  /  ', dòng ký tên; 31/02 vào skipped", () => {
    const wb = ledgerWorkbook({
      entries: [
        { date: " 05/01/2026", desc: "Trả tiền vật tư - KTX", tk: "33105", chi: 10_000_000 },
        { date: "31/02/2026", desc: "Trả tiền vật tư - ngày sai", tk: "33105", chi: 2_000_000 },
        { date: "   /  /  ", desc: "dòng trống", tk: "", chi: 0 },
      ],
    });
    const ws = wb.Sheets.Sheet1;
    // Ô ngày thật (số sê-ri Excel có định dạng ngày) ở một dòng bút toán thêm; đọc qua đúng đường ghi ra .xlsx rồi đọc lại.
    XLSX.utils.sheet_add_aoa(ws, [[{ t: "n", v: 46030, z: "dd/mm/yyyy" }, "UNC", "Trả tiền vật tư - ô ngày", 33105, 0, 0, 0, 0, 500_000, 0, 0]], { origin: "A13" });
    const r = readBankLedgerBuffer(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer).read;
    expect(r.payables.map((p) => p.date)).toEqual(["2026-01-05", "2026-01-08"]);
    expect(r.skipped).toEqual([{ row: 11, reason: "Ngày không hợp lệ: 31/02/2026" }]);
    expect(r.skippedCount).toBe(1);
  });

  it("Chi dạng chuỗi, Chi âm TK 331 vào reversalCount, TK dạng số, loại 3331x, Thu TK 331 vào refundCount", () => {
    const r = read({
      entries: [
        { date: " 05/01/2026", voucher: "UNC", desc: "Trả tiền vật tư A", tk: 33105, chi: "1.500.000" },
        { date: " 05/01/2026", voucher: "UNC", desc: "Ghi âm khoản trả", tk: "33105", chi: -200_000 },
        { date: " 06/01/2026", voucher: "UNC", desc: "Nộp thuế GTGT", tk: "33311", chi: 9_000_000 },
        { date: " 06/01/2026", voucher: "BN12", desc: "NCC hoàn tiền", tk: "33105", thu: 700_000 },
        { date: " 07/01/2026", voucher: "PC03", desc: "Trả tiền vật tư bằng tiền mặt", tk: "3311", chi: 800_000 },
      ],
    });
    expect(r.payables.map((p) => [p.tk, p.amount, p.channel])).toEqual([["33105", 1_500_000, "bank"], ["3311", 800_000, "cash"]]);
    expect(r.refundCount).toBe(1);
    expect(r.reversalCount).toBe(1);
    expect(r.totals.parsedChi).toBe(1_500_000 - 200_000 + 9_000_000 + 800_000);
    expect(channelOf("BN 01")).toBe("bank");
    expect(channelOf("PT01")).toBe("other");
  });

  it("chữ 'ư' (U+00AD trong TCVN3) còn nguyên sau khi ghi / đọc tệp xlsx", () => {
    const r = read({ entries: [{ date: " 05/01/2026", desc: "Trả tiền vật tư đường nối", tk: "33105", chi: 1_000_000 }] });
    expect(r.payables[0].desc).toBe("Trả tiền vật tư đường nối");
  });
});

describe("kiểm tổng phát sinh và số dư", () => {
  it("tổng phát sinh khai báo lệch → câu báo có số liệu", () => {
    const r = read({ entries: SAMPLE_ENTRIES, declaredChi: 1 });
    expect(ledgerCheckFailures(r).join(" ")).toMatch(/Tổng phát sinh lệch: sổ ghi Thu .* \/ Chi 1, đọc được/);
  });

  it("số dư cuối kỳ lệch", () => {
    expect(ledgerCheckFailures(read({ entries: SAMPLE_ENTRIES, closing: 1 })).join(" ")).toMatch(/Số dư lệch/);
  });

  it("một dòng bị xóa giữa sổ (tổng và số dư cuối đã sửa theo) vẫn bị bắt qua số dư cuối ngày", () => {
    const r = read({ entries: SAMPLE_ENTRIES, deleteEntryAfterBalances: 1 });
    expect(r.totals.declaredChi).toBe(r.totals.parsedChi);
    expect(r.totals.balanceBreaks).toBeGreaterThan(0);
    expect(ledgerCheckFailures(r).join(" ")).toMatch(/Số dư cuối ngày không khớp/);
  });

  it("các dòng trong một ngày hiện khác thứ tự tính số dư: không phải lệch", () => {
    const wb = ledgerWorkbook({ entries: SAMPLE_ENTRIES });
    const ws = wb.Sheets.Sheet1;
    // Đảo hai dòng cùng ngày 05/01 (dòng 11, 12) nhưng giữ cột Số dư như phần mềm kế toán đã tính.
    for (const col of ["A", "B", "C", "D", "I"]) {
      const a = ws[`${col}11`];
      ws[`${col}11`] = ws[`${col}12`];
      ws[`${col}12`] = a;
    }
    const layout = detectBankLedger(readWorkbookHead(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer))!;
    expect(parseBankLedger(wb, layout).totals.balanceBreaks).toBe(0);
  });
});

describe("trần", () => {
  it("vùng khai báo A1:XFD20000 bị từ chối trước khi duyệt ô, dưới 100 ms", () => {
    const wb = ledgerWorkbook({ entries: SAMPLE_ENTRIES });
    const layout = detectBankLedger(readWorkbookHead(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer))!;
    wb.Sheets.Sheet1["!ref"] = "A1:XFD20000";
    const started = performance.now();
    expect(() => parseBankLedger(wb, layout)).toThrow(LEDGER_TOO_LARGE);
    expect(performance.now() - started).toBeLessThan(100);
  });

  it("diễn giải 32 KB bị cắt còn 300 ký tự", () => {
    const r = read({ encoding: "unicode", entries: [{ date: " 05/01/2026", desc: "Trả tiền vật tư " + "x".repeat(32_000), tk: "33105", chi: 1_000 }] });
    expect(r.payables[0].desc).toHaveLength(300);
  });

  it("quá 2.000 khoản chi TK 331 bị từ chối", () => {
    const entries = Array.from({ length: 2_001 }, (_, i) => ({ date: " 05/01/2026", desc: `Trả tiền vật tư ${i}`, tk: "33105", chi: 1_000 + i }));
    expect(() => read({ encoding: "unicode", entries })).toThrow(LEDGER_TOO_LARGE);
  });
});
