/** Giá theo báo giá điền sẵn cho dòng phiếu giao hàng không in đơn giá (trang duyệt Hộp tệp AI). */
import { describe, expect, it } from "vitest";
import type { DraftLine } from "../delivery-draft";
import { applyQuotePrice, decimalToVnText, quoteForLine, type SlipQuote } from "../delivery-quote-prefill";

const line = (over: Partial<DraftLine> = {}): DraftLine => ({
  printedName: "Ống PVC", printedUnit: "m", itemId: 7, qtyText: "360", unitPriceText: "", amountText: "", note: "",
  unitConfirmed: false, dateText: null, date: "2026-11-21", followsSlipDate: true, ...over,
});

const QUOTES: SlipQuote[] = [
  { id: 1, itemId: 7, unitPrice: "70000", effectiveFrom: "2026-11-01" },
  { id: 2, itemId: 7, unitPrice: "72242", effectiveFrom: "2026-11-20" },
  { id: 3, itemId: 7, unitPrice: "75000.5", effectiveFrom: "2026-11-25" },
  { id: 4, itemId: 8, unitPrice: "1200", effectiveFrom: "2026-11-01" },
];

describe("decimalToVnText", () => {
  it("chữ số thập phân → kiểu Việt Nam, giữ đúng từng chữ số", () => {
    expect(decimalToVnText("72242")).toBe("72.242");
    expect(decimalToVnText("72242.50")).toBe("72.242,5");
    expect(decimalToVnText("1234567890123.45")).toBe("1.234.567.890.123,45");
    expect(decimalToVnText("0.5")).toBe("0,5");
    expect(decimalToVnText("950")).toBe("950");
  });
});

describe("giá theo báo giá của dòng", () => {
  it("báo giá hiệu lực tại ngày của dòng (mới nhất ≤ ngày dòng)", () => {
    expect(quoteForLine(line(), QUOTES)?.id).toBe(2);
    expect(quoteForLine(line({ date: "2026-11-25" }), QUOTES)?.id).toBe(3);
    expect(quoteForLine(line({ date: "2026-10-31" }), QUOTES)).toBeNull();
    expect(quoteForLine(line({ itemId: null }), QUOTES)).toBeNull();
    expect(quoteForLine(line({ date: "" }), QUOTES)).toBeNull();
  });

  it("ô đơn giá trống → điền giá báo giá kèm dấu; ô có số in hoặc số người duyệt gõ giữ nguyên", () => {
    expect(applyQuotePrice(line(), QUOTES)).toMatchObject({ unitPriceText: "72.242", quotePrice: { quoteId: 2, effectiveFrom: "2026-11-20" } });
    const printed = line({ unitPriceText: "80.000" });
    expect(applyQuotePrice(printed, QUOTES)).toBe(printed);
    const typed = line({ unitPriceText: "71.000", quotePrice: null });
    expect(applyQuotePrice(typed, QUOTES)).toBe(typed);
  });

  it("dòng có thành tiền (in hoặc gõ) không được điền; giá hệ thống đã điền được gỡ khi có thành tiền", () => {
    const withAmount = line({ amountText: "26.007.120" });
    expect(applyQuotePrice(withAmount, QUOTES)).toBe(withAmount);
    const filled = applyQuotePrice(line(), QUOTES);
    expect(applyQuotePrice({ ...filled, amountText: "26.000.000" }, QUOTES)).toMatchObject({ unitPriceText: "", quotePrice: null });
    expect(applyQuotePrice({ ...filled, amountText: "" }, QUOTES)).toMatchObject({ unitPriceText: "72.242", quotePrice: { quoteId: 2 } });
  });

  it("đổi vật tư / ngày: giá đã điền tra lại; không còn báo giá thì ô về trống", () => {
    const filled = applyQuotePrice(line(), QUOTES);
    expect(applyQuotePrice({ ...filled, date: "2026-11-26" }, QUOTES)).toMatchObject({ unitPriceText: "75.000,5", quotePrice: { quoteId: 3 } });
    expect(applyQuotePrice({ ...filled, itemId: 8 }, QUOTES)).toMatchObject({ unitPriceText: "1.200", quotePrice: { quoteId: 4 } });
    expect(applyQuotePrice({ ...filled, itemId: 9 }, QUOTES)).toMatchObject({ unitPriceText: "", quotePrice: null });
    expect(applyQuotePrice(line({ itemId: 9 }), QUOTES)).toEqual(line({ itemId: 9 }));
  });
});
