/**
 * Bản nháp báo giá NCC: số kiểu Anh của báo giá Excel thật, giá ghi trước VAT sau chiết khấu (làm tròn nửa lên tới
 * đồng), kiểm số học, gợi ý vật tư, ngày hiệu lực. Số liệu bốn dòng lấy từ một báo giá thật (tên NCC là giả).
 */
import { describe, expect, it } from "vitest";
import type { CatalogItem } from "../delivery-draft";
import type { PriceQuoteExtractLine, PriceQuoteExtraction } from "../extract/price-quote-extract-schema";
import {
  buildPriceQuoteDraft, computedQuotePrice, parseQuoteDate, preVatUnitPrice, quoteLineProblems, quoteLineWarnings, quotePriceText,
  quotePriceValue, quoteTotalWarning, repeatedItemProblems, suggestQuoteItem, type QuoteDraftLine, type QuoteVatChoice,
} from "../price-quote-draft";

const row = (
  name: string, unit: string, quantity: string, unitPrice: string, amount: string, discountPercent: string | null, amountAfterDiscount: string,
): PriceQuoteExtractLine => ({ name, unit, quantity, unitPrice, amount, discountPercent, amountAfterDiscount, note: null });

/** Dòng 1, 22, 32, 50 của báo giá thật: số kiểu Anh, %CK dạng "18.0". */
const REAL_LINES = [
  row("Ống PVC Đk 110 class 1", "m", "360", "95,148", "34,253,280", "18.0", "28,087,690"),
  row("Thanh ty treo 8", "m", "210", "15,312", "3,215,520", "0.0", "3,215,520"),
  row("Ống PPR ĐK 25 PN20", "m", "240", "38,016", "9,123,840", "28.0", "6,569,165"),
  row("Đầu bịt ren ĐK 21", "Cái", "450", "756", "340,200", "18.0", "278,964"),
];
const REAL_TOTAL = "38,151,339"; // tổng T.Tiền SCK của bốn dòng

function extraction(over: Partial<PriceQuoteExtraction> = {}): PriceQuoteExtraction {
  return {
    quoteDate: "Ngày 23 tháng 11 năm 2026 ( 11:07)", quoteNumber: null, supplierName: "Công ty Vật tư Ánh Dương", supplierTaxCode: null,
    vatIncluded: "yes", vatRate: null, total: REAL_TOTAL, lines: REAL_LINES, warnings: [],
    ...over,
  };
}

const VAT8: QuoteVatChoice = { included: true, rate: 8 };
const NO_VAT: QuoteVatChoice = { included: false };
const items: CatalogItem[] = [
  { id: 1, code: "VT-1", name: "Ống PVC Đk 110 class 1", unit: "m" },
  { id: 2, code: "VT-2", name: "đầu bịt ren đk 21", unit: "cái" },
];
const itemMap = new Map(items.map((i) => [i.id, i]));
const lineOf = (over: Partial<QuoteDraftLine> = {}): QuoteDraftLine => ({ ...buildPriceQuoteDraft(extraction(), []).lines[0], ...over });

describe("buildPriceQuoteDraft — báo giá Excel viết số kiểu Anh", () => {
  const draft = buildPriceQuoteDraft(extraction(), items);

  it("chọn kiểu Anh cho cả tài liệu, đổi ô sang kiểu Việt Nam và báo", () => {
    expect(draft.lines[0]).toMatchObject({
      qtyText: "360", priceText: "95.148", amountText: "34.253.280", discountText: "18", amountAfterText: "28.087.690",
    });
    expect(draft.lines[1].discountText).toBe("0");
    expect(draft.lines[3].priceText).toBe("756");
    expect(draft.printedTotal).toBe(38_151_339);
    expect(draft.warnings).toContain("Số trên báo giá viết kiểu 1,234.5 — đã đổi sang kiểu Việt Nam; kiểm lại với báo giá");
  });

  it("ngày hiệu lực mặc định là ngày báo giá; VAT theo chữ in, thuế suất chỉ khi in", () => {
    expect(draft).toMatchObject({ effectiveDate: "2026-11-23", vatIncluded: "yes", vatRate: null });
    expect(buildPriceQuoteDraft(extraction({ vatRate: "8%" }), []).vatRate).toBe(8);
    const odd = buildPriceQuoteDraft(extraction({ vatRate: "7%" }), []);
    expect(odd.vatRate).toBeNull();
    expect(odd.warnings.at(-1)).toContain("không thuộc 0 / 5 / 8 / 10 %");
  });

  it("giá ghi ở VAT 8 %: giá in × (1 − CK) ÷ 1,08, làm tròn tới đồng", () => {
    expect(draft.lines.map((l) => computedQuotePrice(l, VAT8))).toEqual([72_242, 14_178, 25_344, 574]);
    expect(quotePriceText(draft.lines[0], VAT8)).toBe("72.242");
  });

  it("giá in chưa gồm VAT: chỉ trừ chiết khấu; chưa chọn VAT thì chưa có giá", () => {
    expect(draft.lines.map((l) => computedQuotePrice(l, NO_VAT))).toEqual([78_021, 15_312, 27_372, 620]);
    expect(computedQuotePrice(draft.lines[0], null)).toBeNull();
    expect(quotePriceText(draft.lines[0], null)).toBe("");
  });

  it("số học khớp (trong dung sai làm tròn) thì không cảnh báo; tổng sau CK khớp tổng in", () => {
    expect(draft.lines.flatMap(quoteLineWarnings)).toEqual([]);
    expect(quoteTotalWarning(draft.lines, draft.printedTotal)).toBeNull();
    expect(quoteTotalWarning(draft.lines, 38_151_400)).toBe("Tổng sau chiết khấu các dòng 38.151.339 khác tổng in 38.151.400");
  });

  it("gợi ý vật tư khi trùng tên và ĐVT; không thì mặc định tạo vật tư mới với tên, ĐVT in", () => {
    expect(draft.lines[0].item).toEqual({ mode: "existing", itemId: 1 });
    expect(draft.lines[3].item).toEqual({ mode: "existing", itemId: 2 });
    expect(draft.lines[1].item).toEqual({ mode: "new", name: "Thanh ty treo 8", unit: "m" });
    expect(draft.lines.every((l) => l.include && l.priceEdit === null)).toBe(true);
    expect(draft.lines.map((l) => l.index)).toEqual([0, 1, 2, 3]);
  });
});

describe("preVatUnitPrice", () => {
  it("chiết khấu 0: chỉ chia VAT", () => {
    expect(preVatUnitPrice(15_312, 0, VAT8)).toBe(14_178);
    expect(preVatUnitPrice(15_312, 0, NO_VAT)).toBe(15_312);
    expect(preVatUnitPrice(110_000, 0, { included: true, rate: 10 })).toBe(100_000);
    expect(preVatUnitPrice(105_000, 0, { included: true, rate: 0 })).toBe(105_000);
  });

  it("làm tròn nửa lên tới đồng, không lệch vì số thực", () => {
    expect(preVatUnitPrice(1001, 50, NO_VAT)).toBe(501); // 500,5
    expect(preVatUnitPrice(999, 50, NO_VAT)).toBe(500); // 499,5
    expect(preVatUnitPrice(1002, 50, NO_VAT)).toBe(501);
    expect(preVatUnitPrice(95_148, 18, VAT8)).toBe(72_242); // đúng 72.242 — không thành 72.241,999…
    expect(preVatUnitPrice(1.5, 0, NO_VAT)).toBe(2);
    expect(preVatUnitPrice(0, 18, VAT8)).toBe(0);
  });
});

describe("kiểu số của tài liệu", () => {
  it("báo giá viết kiểu Việt Nam giữ nguyên", () => {
    const vn = buildPriceQuoteDraft(extraction({
      total: "28.087.690",
      lines: [row("Ống PVC", "m", "360", "95.148", "34.253.280", "18", "28.087.690")],
    }), []);
    expect(vn.lines[0]).toMatchObject({ priceText: "95.148", discountText: "18" });
    expect(vn.warnings.some((w) => w.includes("kiểu 1,234.5"))).toBe(false);
    expect(computedQuotePrice(vn.lines[0], VAT8)).toBe(72_242);
  });

  it("không có cột chiết khấu: %CK = 0; %CK in kèm dấu % vẫn đọc được", () => {
    const d = buildPriceQuoteDraft(extraction({
      total: null,
      lines: [row("A", "m", "2", "1,080", "2,160", null, "2,160"), row("B", "m", "1", "1,000", "1,000", "10%", "900")],
    }), []);
    expect(d.lines.map((l) => l.discountText)).toEqual(["", "10"]);
    expect(d.lines.map((l) => computedQuotePrice(l, VAT8))).toEqual([1000, 833]);
  });
});

describe("cảnh báo và lỗi của dòng", () => {
  it("SL × ĐG lệch thành tiền in, sau chiết khấu lệch thành tiền SCK in: chỉ cảnh báo", () => {
    const l = lineOf({ amountText: "34.000.000", amountAfterText: "28.000.000" });
    expect(quoteLineWarnings(l)).toEqual([
      "SL × ĐG = 34.253.280, khác thành tiền in 34.000.000",
      "SL × ĐG × (1 − CK) = 28.087.689,6, khác thành tiền sau CK in 28.000.000",
    ]);
    expect(quoteLineProblems({ ...l, item: { mode: "existing", itemId: 1 } }, VAT8, itemMap)).toEqual([]);
  });

  it("%CK không đọc được hoặc ngoài 0–100: không tính được giá, cảnh báo", () => {
    expect(computedQuotePrice(lineOf({ discountText: "120" }), VAT8)).toBeNull();
    expect(quoteLineWarnings(lineOf({ discountText: "120" }))).toContain("%CK «120» ngoài 0–100");
    expect(quoteLineWarnings(lineOf({ discountText: "x" }))).toContain("không đọc được %CK «x»");
  });

  it("giá ghi gõ đè: đồng nguyên, ≥ 0; vật tư phải chọn hoặc tạo mới có tên và ĐVT", () => {
    const base = lineOf({ item: { mode: "existing", itemId: 1 } });
    expect(quotePriceValue({ ...base, priceEdit: "70.000" }, VAT8)).toBe(70_000);
    expect(quoteLineProblems({ ...base, priceEdit: "70.000,5" }, VAT8, itemMap)).toEqual(["giá ghi làm tròn tới đồng"]);
    expect(quoteLineProblems({ ...base, priceEdit: "abc" }, VAT8, itemMap)).toEqual(["không đọc được giá ghi «abc»"]);
    expect(quoteLineProblems({ ...base, priceEdit: "" }, VAT8, itemMap)).toEqual(["chưa có giá ghi"]);
    expect(quoteLineProblems(base, null, itemMap)).toEqual([]); // chưa chọn VAT: trang báo một lần
    expect(quoteLineProblems({ ...base, item: { mode: "existing", itemId: null } }, VAT8, itemMap)).toEqual(["chưa chọn vật tư (hoặc tick Tạo vật tư mới)"]);
    expect(quoteLineProblems({ ...base, item: { mode: "existing", itemId: 99 } }, VAT8, itemMap)).toEqual(["vật tư không còn trong danh mục"]);
    expect(quoteLineProblems({ ...base, item: { mode: "new", name: " ", unit: "" } }, VAT8, itemMap)).toEqual(["thiếu tên vật tư mới", "thiếu ĐVT vật tư mới"]);
  });

  it("hai dòng tạo cùng một vật tư mới (tên chuẩn hóa + ĐVT) hoặc gán cùng một vật tư bị chặn", () => {
    const a = lineOf({ index: 2, item: { mode: "new", name: "Ống PPR ĐK 25", unit: "m" } });
    const b = lineOf({ index: 6, item: { mode: "new", name: "ống  ppr dk 25", unit: "M" } });
    const c = lineOf({ index: 7, item: { mode: "new", name: "Ống PPR ĐK 25", unit: "cây" } });
    expect(repeatedItemProblems([a, b, c])).toEqual(["dòng 3, 7 cùng tạo một vật tư mới (trùng tên và ĐVT) — mỗi vật tư một dòng"]);
    const x = lineOf({ index: 0, item: { mode: "existing", itemId: 1 } });
    const y = lineOf({ index: 4, item: { mode: "existing", itemId: 1 } });
    expect(repeatedItemProblems([x, y])).toEqual(["dòng 1, 5 cùng gán một vật tư — mỗi vật tư một giá"]);
  });
});

describe("suggestQuoteItem", () => {
  it("so tên bỏ dấu, không phân biệt hoa thường, gộp khoảng trắng; ĐVT không phân biệt hoa thường", () => {
    expect(suggestQuoteItem("ỐNG  pvc ĐK 110 CLASS 1", "M", items)).toBe(1);
    expect(suggestQuoteItem("Ong PVC Dk 110 class 1", "m", items)).toBe(1);
    expect(suggestQuoteItem("Đầu bịt ren ĐK 21", "Cái", items)).toBe(2);
  });

  it("khác ĐVT, khớp nhiều vật tư hoặc tên trống thì không gợi ý", () => {
    expect(suggestQuoteItem("Ống PVC Đk 110 class 1", "cây", items)).toBeNull();
    expect(suggestQuoteItem("Ống PVC Đk 110 class 1", "m", [...items, { id: 3, code: "VT-3", name: "ống pvc đk 110 class 1", unit: "M" }])).toBeNull();
    expect(suggestQuoteItem("", "m", items)).toBeNull();
  });
});

describe("parseQuoteDate", () => {
  it.each([
    ["Ngày 23 tháng 11 năm 2026 ( 11:07)", "2026-11-23"],
    ["Ngày 23 tháng 11 năm 2026 11:07", "2026-11-23"],
    ["Hà Nội, ngày 3 tháng 1 năm 2027", "2027-01-03"],
    ["23/11/2026", "2026-11-23"],
    ["Báo giá ngày 23.11.2026", "2026-11-23"],
    ["2026-11-23", "2026-11-23"],
    [null, null],
    ["", null],
    ["31/02/2026", "invalid"],
    ["tháng này", "invalid"],
  ])("%s → %s", (raw, expected) => {
    expect(parseQuoteDate(raw)).toBe(expected);
  });

  it("ngày không hiểu: không có ngày hiệu lực mặc định, có cảnh báo", () => {
    const d = buildPriceQuoteDraft(extraction({ quoteDate: "tháng này" }), []);
    expect(d.effectiveDate).toBeNull();
    expect(d.warnings).toContain("Không hiểu ngày in «tháng này» — chọn ngày hiệu lực.");
  });
});
