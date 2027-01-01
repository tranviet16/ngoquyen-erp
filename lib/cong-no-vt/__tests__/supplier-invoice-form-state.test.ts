/** Unit: hộp thoại hóa đơn NCC — tính lại VAT, ô cộng VAT tắt sẵn, kiểm trước khi gửi, sửa chỉ gửi ô đã đổi. */
import { describe, expect, it } from "vitest";
import {
  checkInvoiceForm, emptyInvoiceForm, invoiceCreateFields, invoiceFormOf, invoicePatch, rateChoiceOf, readMoney, taxHint, taxOnlyLabel, tidyMoney, withAmounts,
  type InvoiceFormState,
} from "../supplier-invoice-form-state";

const blank = emptyInvoiceForm("2026-12-31");
const filled = (over: Partial<InvoiceFormState> = {}): InvoiceFormState => ({ ...withAmounts({ ...blank, invoiceNo: "232" }, { net: "100.000.000", rate: "0.08" }), ...over });

describe("tiền", () => {
  it("đổi tiền hàng hoặc thuế suất thì VAT tính lại, đè số đã gõ; nhiều mức thì giữ số gõ", () => {
    expect(filled().vat).toBe("8.000.000");
    expect(withAmounts(filled({ vat: "7.999.999" }), { net: "50000000" }).vat).toBe("4.000.000");
    expect(withAmounts(filled(), { rate: "0.1" }).vat).toBe("10.000.000");
    expect(withAmounts(filled({ vat: "9.000.000" }), { rate: "multi" }).vat).toBe("9.000.000");
    expect(withAmounts(filled(), { net: "abc" }).vat).toBe("8.000.000");
  });

  it("đọc số kiểu Việt; kiểu Anh thì báo lỗi chứ không đoán", () => {
    expect([readMoney("1.250.000"), readMoney("1250000"), readMoney(""), readMoney("1,250,000")]).toEqual([1_250_000, 1_250_000, 0, NaN]);
    expect([tidyMoney("1250000"), tidyMoney("1,250,000"), tidyMoney("")]).toEqual(["1.250.000", "1,250,000", ""]);
  });
});

describe("thêm", () => {
  it("ô cộng VAT tắt sẵn; tick thì TT bằng VAT", () => {
    expect(blank.addVat).toBe(false);
    expect(invoiceCreateFields(filled(), "create")).toEqual({ invoiceNo: "232", invoiceDate: "2026-12-31", net: 100_000_000, rate: 0.08, vat: 8_000_000, amountTt: 0 });
    expect(invoiceCreateFields(filled({ addVat: true, postingDate: "2026-12-30" }), "create")).toMatchObject({ amountTt: 8_000_000, postingDate: "2026-12-30" });
    expect(invoiceCreateFields(filled({ rate: "multi", vat: "9.000.000" }), "create")).toMatchObject({ rate: 0, vat: 9_000_000 });
  });

  it("thuế tạm chỉ có tiền ở nợ thực tế", () => {
    expect(invoiceCreateFields({ ...blank, invoiceNo: "BBĐC", amountTt: "500.000" }, "tax")).toMatchObject({ net: 0, vat: 0, rate: 0, amountTt: 500_000 });
    expect(checkInvoiceForm(blank, "tax")).toMatchObject({ invoiceNo: expect.any(String), amountTt: "Nhập tiền thuế" });
  });

  it("thiếu ô thì báo đúng ô", () => {
    expect(Object.keys(checkInvoiceForm(blank, "create"))).toEqual(["invoiceNo", "net"]);
    expect(checkInvoiceForm(filled({ rate: "" }), "create")).toEqual({ rate: "Chọn thuế suất" });
    expect(Object.keys(checkInvoiceForm(filled({ rate: "multi", vat: "" }), "create"))).toEqual(["vat"]);
    expect(checkInvoiceForm(filled(), "create")).toEqual({});
  });
});

describe("sửa", () => {
  const row = { invoiceNo: "232", invoiceDate: "2026-12-05", postingDate: "2026-12-05", net: 1_000_000.5, rate: 0.08, vat: 80_000.04, amountTt: 80_000.04 };

  it("chỉ gửi ô đã đổi, nên số lẻ của dòng cũ không bị làm tròn", () => {
    const initial = invoiceFormOf(row);
    expect(invoicePatch(initial, { ...initial })).toEqual({});
    expect(invoicePatch(initial, { ...initial, invoiceNo: " 233 ", amountTt: "" })).toEqual({ invoiceNo: "233", amountTt: 0 });
    expect(checkInvoiceForm(initial, "edit")).toEqual({});
  });

  it("thuế suất: khớp mức có sẵn, còn lại là nhiều mức; dòng thuế tạm chưa có", () => {
    expect([rateChoiceOf(0.1), rateChoiceOf(0), rateChoiceOf(0.07), rateChoiceOf("multi"), rateChoiceOf(null)]).toEqual(["0.1", "0", "multi", "multi", ""]);
    expect(invoiceFormOf({ ...row, rate: 0 }).rate).toBe("multi");
    const temp = invoiceFormOf({ ...row, net: 0, vat: 0, rate: 0, amountTt: 500_000 });
    expect([temp.rate, temp.net, checkInvoiceForm(temp, "edit")]).toEqual(["", "", {}]);
  });

  it("VAT cộng vào nợ thực tế không vượt VAT của hóa đơn", () => {
    expect(checkInvoiceForm({ ...invoiceFormOf(row), amountTt: "90.000" }, "edit", invoiceFormOf(row))).toHaveProperty("amountTt");
    // Dòng cũ ghi thuế vào cả hai cột: chỉ sửa số hóa đơn thì không bị chặn.
    const both = invoiceFormOf({ ...row, net: 8_000_000, rate: 0, vat: 0, amountTt: 8_000_000 });
    expect(checkInvoiceForm({ ...both, invoiceNo: "9" }, "edit", both)).toEqual({});
  });
});

describe("câu chữ", () => {
  it("hai câu dưới ô cộng VAT", () => {
    expect(taxHint([])).toContain("chưa có thuế trong nợ thực tế");
    expect(taxHint([{ text: "8.000.000 đ ngày 24/12/2026 (phiếu Thuế GTGT)" }]))
      .toBe("Tháng này đã ghi thuế 8.000.000 đ ngày 24/12/2026 (phiếu Thuế GTGT). Tick ô này sẽ cộng thuế thêm lần nữa.");
  });

  it("nhãn dòng chỉ có thuế", () => {
    expect([taxOnlyLabel("BBĐC tháng 12"), taxOnlyLabel("232"), taxOnlyLabel(null)])
      .toEqual(["Thuế tạm, chưa có hóa đơn", "Mới ghi thuế, chưa ghi tổng hóa đơn", "Mới ghi thuế, chưa ghi tổng hóa đơn"]);
  });
});
