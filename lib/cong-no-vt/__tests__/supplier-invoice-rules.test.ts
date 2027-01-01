/** Unit: quy tắc của hóa đơn NCC — VAT làm tròn đồng, tháng tìm thuế, số hóa đơn trùng, nội dung tự sinh. */
import { describe, expect, it } from "vitest";
import { computeInvoiceAmounts, invoiceContent, isGeneratedContent, isTaxOnlyRow, sameInvoiceNo, taxWindow } from "../supplier-invoice-rules";

const window = (invoice: string, posting: string) =>
  taxWindow(invoice, posting).map((r) => [r.from.toISOString().slice(0, 10), r.to.toISOString().slice(0, 10)]);

describe("computeInvoiceAmounts", () => {
  it("VAT làm tròn đồng, nửa đồng làm tròn lên", () => {
    expect(computeInvoiceAmounts({ net: 33_333_333, rate: 0.08 })).toEqual({ net: 33_333_333, vat: 2_666_667, total: 36_000_000 });
    expect(computeInvoiceAmounts({ net: 25, rate: 0.1 }).vat).toBe(3);
    expect(computeInvoiceAmounts({ net: 100_000_000, rate: 0 })).toEqual({ net: 100_000_000, vat: 0, total: 100_000_000 });
  });

  it("VAT gõ tay được giữ nguyên, kể cả 0", () => {
    expect(computeInvoiceAmounts({ net: 1_000_000, rate: 0.08, vat: 79_999 })).toEqual({ net: 1_000_000, vat: 79_999, total: 1_079_999 });
    expect(computeInvoiceAmounts({ net: 1_000_000, rate: 0.08, vat: 0 }).total).toBe(1_000_000);
  });
});

describe("isTaxOnlyRow", () => {
  it("thuế tạm: HĐ trống hoặc điền thuế vào cả hai cột; hóa đơn thì không", () => {
    expect(isTaxOnlyRow({ totalTt: 8, totalHd: 0 })).toBe(true);
    expect(isTaxOnlyRow({ totalTt: 8, totalHd: 8 })).toBe(true);
    expect(isTaxOnlyRow({ totalTt: 8, totalHd: 108 })).toBe(false);
    expect(isTaxOnlyRow({ totalTt: 0, totalHd: 108 })).toBe(false);
  });
});

describe("taxWindow", () => {
  it("tháng dương lịch của ngày hóa đơn và kỳ 27→26 của ngày ghi sổ", () => {
    expect(window("2026-11-26", "2026-11-26")).toEqual([["2026-11-01", "2026-11-30"], ["2026-10-27", "2026-11-26"]]);
    expect(window("2026-11-27", "2026-11-27")).toEqual([["2026-11-01", "2026-11-30"], ["2026-11-27", "2026-12-26"]]);
    expect(window("2026-11-30", "2026-12-28")).toEqual([["2026-11-01", "2026-11-30"], ["2026-12-27", "2027-01-26"]]);
    expect(window("2026-12-31", "2027-01-02")).toEqual([["2026-12-01", "2026-12-31"], ["2026-12-27", "2027-01-26"]]);
  });
});

describe("sameInvoiceNo", () => {
  it.each([
    ["HĐ 232", "00000232"], ["HĐ232", "232"], ["Hóa đơn GTGT số 232", "232"], ["1C26TAA-232", "232"], ["1C26TAA-232", "C26TAA 00000232"],
    ["Ký hiệu 1C26TAA số 0000232", "1c26taa-232"],
  ])("«%s» và «%s» là một", (a, b) => {
    expect(sameInvoiceNo(a, b)).toBe(true);
    expect(sameInvoiceNo(b, a)).toBe(true);
  });

  it.each([
    ["26", "1C26TAA-232"], ["1", "1C26TAA-232"], ["1C26TAA-232", "1C26TBB-232"], ["1C26TAA-232", "2C26TAA-232"], ["232", "2320"],
    ["BBĐC tháng 12/2026", "BBĐC tháng 12/2026"], ["", ""], ["HĐ", "HĐ"],
  ])("«%s» và «%s» không trùng", (a, b) => {
    expect(sameInvoiceNo(a, b)).toBe(false);
    expect(sameInvoiceNo(b, a)).toBe(false);
  });

  it("thiếu số thì không trùng", () => {
    expect(sameInvoiceNo(null, "232")).toBe(false);
  });
});

describe("nội dung tự sinh", () => {
  const row = { invoiceNo: "232", invoiceDate: "2026-12-05" };
  it("nhận lại cả hai kiểu, không nhận nội dung người dùng gõ", () => {
    expect(invoiceContent({ ...row, taxOnly: false })).toBe("Hóa đơn 232 ngày 05/12/2026");
    expect(isGeneratedContent("Hóa đơn 232 ngày 05/12/2026", row)).toBe(true);
    expect(isGeneratedContent("Thuế HĐ: 232 ngày 05/12/2026", row)).toBe(true);
    expect(isGeneratedContent(null, row)).toBe(true);
    expect(isGeneratedContent("Thuế GTGT theo chứng từ ngày 05/12/2026 — Hộp tệp AI #7", row)).toBe(false);
    expect(isGeneratedContent("Hóa đơn 232 ngày 05/12/2026", { invoiceNo: null, invoiceDate: null })).toBe(false);
  });
});
