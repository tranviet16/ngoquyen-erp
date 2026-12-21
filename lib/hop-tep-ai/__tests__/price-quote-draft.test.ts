/**
 * Bản nháp báo giá NCC: số kiểu Anh của báo giá Excel thật, giá ghi trước VAT sau chiết khấu (làm tròn nửa lên tới
 * đồng), đối chiếu từng dòng (khớp mới điền giá, dòng Lệch chọn giá theo ĐG × CK hoặc theo thành tiền in), tổng, gợi ý
 * vật tư, ngày hiệu lực. Số liệu bốn dòng lấy từ một báo giá thật (tên NCC là giả); 18 dòng của tệp #11 ở fixture.
 */
import { describe, expect, it } from "vitest";
import type { CatalogItem } from "../delivery-draft";
import type { PriceQuoteExtractLine, PriceQuoteExtraction } from "../extract/price-quote-extract-schema";
import {
  amountBasisPrice, buildPriceQuoteDraft, computedQuotePrice, parseQuoteDate, preVatUnitPrice, QUOTE_MISMATCH_PROBLEM, quoteItemCandidates,
  quoteLineCheck, quoteLinePrice, quoteLineProblems, quoteLineWarnings, quotePriceText, quotePriceValue, quoteTotalCheck, repeatedItemProblems,
  type QuoteDraftLine, type QuoteVatChoice,
} from "../price-quote-draft";
import { file11Extraction, FILE_11_PRE_VAT_8 } from "./quote-lines-file-11-fixture";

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

  it("số học khớp (trong dung sai làm tròn): cả bốn dòng Khớp, không cảnh báo; tổng sau CK khớp tổng in", () => {
    expect(draft.lines.flatMap(quoteLineWarnings)).toEqual([]);
    expect(draft.lines.map((l) => quoteLineCheck(l).status)).toEqual(["match", "match", "match", "match"]);
    expect(quoteTotalCheck(draft.lines, draft.printedTotal)).toEqual({ status: "match", sum: 38_151_339, printed: 38_151_339 });
    expect(quoteTotalCheck(draft.lines, 38_151_400)).toEqual({ status: "mismatch", sum: 38_151_339, printed: 38_151_400 });
  });

  it("chọn sẵn vật tư giống tên và cùng ĐVT; không có vật tư nào giống tên thì mặc định tạo vật tư mới với tên, ĐVT in", () => {
    expect(draft.lines[0]).toMatchObject({ item: { mode: "existing", itemId: 1 }, candidates: [1], unitConfirmed: false });
    expect(draft.lines[3]).toMatchObject({ item: { mode: "existing", itemId: 2 }, candidates: [2] });
    expect(draft.lines[1]).toMatchObject({ item: { mode: "new", name: "Thanh ty treo 8", unit: "m" }, candidates: [] });
    expect(draft.lines.every((l) => l.include && l.priceEdit === null)).toBe(true);
    expect(draft.lines.map((l) => l.index)).toEqual([0, 1, 2, 3]);
  });

  it("có vật tư giống tên mà khác ĐVT (hoặc nhiều vật tư cùng ĐVT): dòng để trống cho chủ chọn, không mặc định tạo mới", () => {
    const kg: CatalogItem[] = [{ id: 7, code: "VT-7", name: "Thanh ty treo 8", unit: "kg" }];
    const d = buildPriceQuoteDraft(extraction(), kg);
    expect(d.lines[1]).toMatchObject({ item: { mode: "existing", itemId: null }, candidates: [7] });
    expect(quoteLineProblems(d.lines[1], VAT8, new Map(kg.map((i) => [i.id, i])))).toEqual(["chưa chọn vật tư (hoặc tick Tạo vật tư mới)"]);
  });

  it(`kết quả đủ ${300} dòng: cảnh báo báo giá có thể dài hơn`, () => {
    const full = buildPriceQuoteDraft(extraction({ lines: Array.from({ length: 300 }, () => REAL_LINES[1]), total: null }), []);
    expect(full.warnings.at(-1)).toBe("AI chép tối đa 300 dòng — báo giá có thể dài hơn; nhập tay các dòng sau ở trang Báo giá của NCC.");
    expect(draft.warnings.some((w) => w.includes("tối đa 300 dòng"))).toBe(false);
  });
});

describe("ĐVT in khác ĐVT của vật tư có sẵn", () => {
  const ton: CatalogItem = { id: 9, code: "TH-1", name: "Thép D10", unit: "tấn" };
  const tonMap = new Map([[ton.id, ton]]);
  const perKg = lineOf({ printedUnit: "kg", item: { mode: "existing", itemId: ton.id } });

  it("chặn cho tới khi chủ đổi giá ghi về ĐVT danh mục và tick xác nhận", () => {
    expect(quoteLineProblems(perKg, VAT8, tonMap)).toEqual(["ĐVT in «kg» khác ĐVT danh mục «tấn» — đổi giá ghi về giá theo «tấn» rồi tick xác nhận"]);
    expect(quoteLineProblems({ ...perKg, unitConfirmed: true, priceEdit: "15.000.000" }, VAT8, tonMap)).toEqual([]);
  });

  it("cách viết khác của cùng ĐVT (m³ / m3 / khối, Cái / cái) không bị chặn", () => {
    const m3: CatalogItem = { id: 10, code: "C-1", name: "Cát vàng", unit: "m3" };
    expect(quoteLineProblems(lineOf({ printedUnit: "khối", item: { mode: "existing", itemId: 10 } }), VAT8, new Map([[10, m3]]))).toEqual([]);
    expect(quoteLineProblems(lineOf({ printedUnit: "m³", item: { mode: "existing", itemId: 10 } }), VAT8, new Map([[10, m3]]))).toEqual([]);
    expect(quoteLineProblems(lineOf({ printedUnit: "", item: { mode: "existing", itemId: 9 } }), VAT8, tonMap)).toEqual([]);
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
  it("sau chiết khấu lệch thành tiền SCK in: dòng Lệch, giá ghi trống, chặn ghi; SL × ĐG lệch thành tiền in chỉ cảnh báo", () => {
    const l = lineOf({ amountText: "34.000.000", amountAfterText: "28.000.000", item: { mode: "existing", itemId: 1 } });
    expect(quoteLineCheck(l)).toEqual({ status: "mismatch", against: "after", computed: 28_087_689.6, printed: 28_000_000, amountDiscount: 0 });
    expect(quoteLineWarnings(l)).toEqual(["SL × ĐG = 34.253.280, khác thành tiền in 34.000.000"]);
    expect(quoteLineProblems(l, VAT8, itemMap)).toEqual([QUOTE_MISMATCH_PROBLEM]);
    expect(quoteLineProblems(l, null, itemMap)).toEqual(["số in lệch — chọn giá"]); // cả khi chưa chọn VAT
    expect([quotePriceText(l, VAT8), quotePriceText(l, null)]).toEqual(["", ""]);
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

describe("quoteItemCandidates", () => {
  it("so tên bỏ dấu, dấu câu, hoa thường, khoảng trắng; ĐVT theo cách viết tương đương; chọn sẵn khi đúng một vật tư cùng ĐVT", () => {
    expect(quoteItemCandidates("ỐNG  pvc ĐK 110 CLASS 1", "M", items)).toEqual({ suggested: 1, candidates: [1] });
    expect(quoteItemCandidates("Ong PVC Dk-110, class 1", "mét", items)).toEqual({ suggested: 1, candidates: [1] });
    expect(quoteItemCandidates("Đầu bịt ren ĐK 21", "Cái", items)).toEqual({ suggested: 2, candidates: [2] });
  });

  it("khác ĐVT hoặc nhiều vật tư cùng ĐVT: chỉ gợi ý, không chọn sẵn; tên trống hay không giống: không gì cả", () => {
    expect(quoteItemCandidates("Ống PVC Đk 110 class 1", "cây", items)).toEqual({ suggested: null, candidates: [1] });
    const twin = [...items, { id: 3, code: "VT-3", name: "ống pvc đk 110 class 1", unit: "M" }];
    expect(quoteItemCandidates("Ống PVC Đk 110 class 1", "m", twin)).toEqual({ suggested: null, candidates: [1, 3] });
    expect(quoteItemCandidates("", "m", items)).toEqual({ suggested: null, candidates: [] });
    expect(quoteItemCandidates("Ống PVC Đk 90", "m", items)).toEqual({ suggested: null, candidates: [] });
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

const VAT5: QuoteVatChoice = { included: true, rate: 5 };
const VAT10: QuoteVatChoice = { included: true, rate: 10 };
/** Dòng với chữ in như trang duyệt (kiểu Việt Nam); tên, vật tư lấy từ dòng 1 của báo giá thật. */
const cellsOf = (qtyText: string, priceText: string, discountText: string, amountText: string, amountAfterText: string, over: Partial<QuoteDraftLine> = {}) =>
  lineOf({ qtyText, priceText, discountText, amountText, amountAfterText, item: { mode: "existing", itemId: 1 }, ...over });
const SERVER_PRICE = /^\d{1,16}(\.\d{1,2})?$/; // price-quote-commit.ts

describe("đối chiếu từng dòng — khớp mới điền giá", () => {
  it("70 × 59.292, CK 18 %, thành tiền sau CK 3.403.361: Khớp; giá ghi 45.018 (VAT 8 %), 44.199 (VAT 10 %); giá sau CK 48.619", () => {
    const l = cellsOf("70", "59.292", "18", "4.150.440", "3.403.361");
    expect(quoteLineCheck(l)).toEqual({ status: "match", against: "after" });
    expect([quotePriceText(l, VAT8), quotePriceText(l, VAT10), quotePriceText(l, NO_VAT)]).toEqual(["45.018", "44.199", "48.619"]);
    expect(computedQuotePrice(l, NO_VAT)).toBe(48_619);
    expect(quoteLineCheck({ ...l, amountAfterText: "3.403.395" }).status).toBe("match");
    expect(quoteLineCheck({ ...l, amountAfterText: "3.403.396" }).status).toBe("mismatch");
    expect(quoteLineCheck({ ...l, priceText: "59.293" }).status).toBe("mismatch");
  });

  it("dòng Lệch chọn theo ĐG × CK: giá như dòng khớp, đổi theo VAT", () => {
    const l = lineOf({ amountText: "34.000.000", amountAfterText: "28.000.000", priceBasis: "list" });
    expect([quotePriceText(l, VAT8), quotePriceText(l, VAT10), quotePriceText(l, NO_VAT)]).toEqual(["72.242", "70.929", "78.021"]);
    expect(quoteLineProblems({ ...l, item: { mode: "existing", itemId: 1 } }, VAT8, itemMap)).toEqual([]);
  });

  it("dòng Lệch chọn theo thành tiền in ÷ SL: chia VAT trước khi làm tròn (72.016, không phải 72.017), đổi theo VAT", () => {
    const l = lineOf({ amountText: "34.000.000", amountAfterText: "28.000.000", priceBasis: "amount", item: { mode: "existing", itemId: 1 } });
    expect([VAT8, VAT5, VAT10, NO_VAT].map((v) => quotePriceText(l, v))).toEqual(["72.016", "74.074", "70.707", "77.778"]);
    expect(amountBasisPrice(l, VAT8)).toBe(72_016);
    expect(quoteLinePrice(l, null)).toBeNull();
    expect(quoteLineProblems(l, VAT8, itemMap)).toEqual([]);
    // Giá gõ tay thắng; bỏ số gõ thì quay lại giá theo cơ sở đã chọn.
    expect(quotePriceText({ ...l, priceEdit: "70.000" }, VAT8)).toBe("70.000");
    expect(quoteLineProblems({ ...l, priceBasis: null, priceEdit: "70.000" }, VAT8, itemMap)).toEqual([]);
    expect(quotePriceText({ ...l, priceEdit: null }, VAT8)).toBe("72.016");
  });

  it("chỉ có thành tiền: CK 0 khớp SL × ĐG → Khớp; CK > 0 → Khớp ĐG, giá vẫn điền", () => {
    const gross = cellsOf("2", "1.080", "", "2.160", "");
    expect(quoteLineCheck(gross)).toEqual({ status: "match", against: "gross" });
    const listOnly = cellsOf("1", "1.000", "10", "1.000", "");
    expect(quoteLineCheck(listOnly)).toEqual({ status: "listOnly" });
    expect(quotePriceText(listOnly, VAT8)).toBe("833");
  });

  it("thành tiền không khớp SL × ĐG lẫn sau CK: Lệch theo thành tiền; giá theo thành tiền trừ CK in", () => {
    const l = cellsOf("1", "1.000", "10", "1.200", "", { priceBasis: "amount" });
    expect(quoteLineCheck(l)).toEqual({ status: "mismatch", against: "gross", computed: 1_000, printed: 1_200, amountDiscount: 10 });
    expect(quotePriceText(l, VAT8)).toBe("1.000");
    expect(amountBasisPrice(l, NO_VAT)).toBe(1_080); // số như in trên nút: 1.200 × 0,9 ÷ 1
  });

  it("phiếu chỉ in cột «Thành tiền» đã trừ CK: Khớp, giá ghi 83.333 (không trừ CK hai lần thành 75.000)", () => {
    const l = cellsOf("10", "100.000", "10", "900.000", "");
    expect(quoteLineCheck(l)).toEqual({ status: "match", against: "after" });
    expect(quotePriceText(l, VAT8)).toBe("83.333");
  });

  it("thiếu số để so: Không đối chiếu được kèm lý do, giá vẫn điền", () => {
    const reasons = ["", "0", "-5", "x"].map((qty) => quoteLineCheck(lineOf({ qtyText: qty })));
    expect(reasons).toEqual([
      { status: "unverifiable", reason: "không in SL" },
      { status: "unverifiable", reason: "SL phải > 0" },
      { status: "unverifiable", reason: "SL phải > 0" },
      { status: "unverifiable", reason: "không đọc được SL" },
    ]);
    for (const qty of ["", "0", "-5", "x"]) expect(quotePriceText(lineOf({ qtyText: qty }), VAT8)).toBe("72.242");
    const noAmount = lineOf({ amountText: "", amountAfterText: "" });
    expect(quoteLineCheck(noAmount)).toEqual({ status: "unverifiable", reason: "không in thành tiền" });
    expect(quotePriceText(noAmount, VAT8)).toBe("72.242");
  });

  it("%CK ngoài 0–100 hoặc không đọc được: Không đối chiếu được, giá trống như trước, cảnh báo giữ", () => {
    for (const d of ["120", "x"]) {
      expect(quoteLineCheck(lineOf({ discountText: d }))).toEqual({ status: "unverifiable", reason: "%CK không dùng được" });
      expect(quotePriceText(lineOf({ discountText: d }), VAT8)).toBe("");
    }
  });

  it("thành tiền sau CK không đọc được: coi như không in, cảnh báo giữ", () => {
    const l = cellsOf("210", "15.312", "0", "3.215.520", "abc");
    expect(quoteLineCheck(l)).toEqual({ status: "match", against: "gross" });
    expect(quoteLineWarnings(l)).toContain("không đọc được thành tiền sau CK in «abc»");
  });

  it("số lạ do AI chép (22 chữ số, số âm, SL tí hon) không làm hàm nào ném lỗi", () => {
    const huge = "1.000.000.000.000.000.000.000";
    const run = (l: QuoteDraftLine) => ({
      check: quoteLineCheck(l), warnings: quoteLineWarnings(l), text: quotePriceText(l, VAT8), amount: amountBasisPrice(l, VAT8),
    });
    const a = run(lineOf({ amountAfterText: huge }));
    expect(a.check).toEqual({ status: "listOnly" }); // A coi như không in; thành tiền khớp SL × ĐG
    const b = run(lineOf({ priceText: huge }));
    expect(b.check).toEqual({ status: "unverifiable", reason: "không đọc được giá in" });
    expect(b.warnings.some((w) => w.startsWith("SL × ĐG"))).toBe(false);
    expect(run(lineOf({ amountText: huge })).warnings.some((w) => w.startsWith("SL × ĐG"))).toBe(false);
    expect(run(lineOf({ amountText: "(1.000)" })).warnings.some((w) => w.startsWith("SL × ĐG"))).toBe(false);
    const tiny = run(lineOf({ qtyText: "0,0000001" }));
    expect(tiny.check).toEqual({ status: "unverifiable", reason: "SL quá 6 chữ số thập phân" });
    expect(tiny.amount).toBeNull();
  });

  it("SL 4 chữ số thập phân vẫn được đối chiếu: lệch thì chặn chờ chọn giá, khớp thì điền giá", () => {
    const off = cellsOf("1,2345", "1.000.000", "0", "", "5.000.000");
    expect(quoteLineCheck(off)).toMatchObject({ status: "mismatch", against: "after", printed: 5_000_000 });
    expect(quoteLinePrice(off, VAT8)).toBeNull();
    expect(quoteLineProblems(off, VAT8, new Map(items.map((i) => [i.id, i])))).toContain(QUOTE_MISMATCH_PROBLEM);
    const good = cellsOf("1,2345", "1.000.000", "0", "", "1.234.500");
    expect(quoteLineCheck(good)).toEqual({ status: "match", against: "after" });
    expect(quoteLinePrice(good, VAT8)).toBe(925_926);
  });

  it("AI chép nhầm cột Tiền CK vào thành tiền sau CK: Lệch, giá theo thành tiền ra số vô lý để người duyệt thấy", () => {
    const l = cellsOf("70", "59.292", "18", "4.150.440", "747.079");
    expect(quoteLineCheck(l).status).toBe("mismatch");
    expect(amountBasisPrice(l, NO_VAT)).toBe(10_673);
  });

  it("mọi giá ghi tính sẵn qua được kiểm tra số của server", () => {
    const lines = [
      ...buildPriceQuoteDraft(extraction(), items).lines,
      lineOf({ amountText: "34.000.000", amountAfterText: "28.000.000", priceBasis: "amount" }),
      lineOf({ amountText: "34.000.000", amountAfterText: "28.000.000", priceBasis: "list" }),
      cellsOf("10", "100.000", "10", "900.000", ""),
    ];
    for (const l of lines) {
      for (const v of [VAT8, VAT5, VAT10, NO_VAT]) expect(String(quotePriceValue(l, v))).toMatch(SERVER_PRICE);
    }
  });
});

describe("quoteTotalCheck", () => {
  const draft = buildPriceQuoteDraft(extraction(), items);

  it("dòng không tính được → chưa so được (số dòng từ 1); không in tổng → null", () => {
    const lines = draft.lines.map((l, i) => (i === 2 ? { ...l, qtyText: "", amountAfterText: "" } : l));
    expect(quoteTotalCheck(lines, draft.printedTotal)).toEqual({ status: "unknown", missingLines: [3] });
    expect(quoteTotalCheck(draft.lines, null)).toBeNull();
  });

  it("dòng chỉ in cột «Thành tiền» đã trừ CK (NCC làm tròn đơn giá trước): cộng số in, như dòng hiện Khớp", () => {
    const l = cellsOf("450", "757", "18", "279.450", ""); // 450 × 757 × 0,82 = 279.333,9; lệch 116 ≤ 225
    expect(quoteLineCheck(l)).toEqual({ status: "match", against: "after" });
    expect(quoteTotalCheck([l], 279_450)).toEqual({ status: "match", sum: 279_450, printed: 279_450 });
  });

  it("dòng không in thành tiền sau CK: cộng SL × ĐG × (1 − CK), tổng làm tròn tới đồng", () => {
    const lines = draft.lines.map((l, i) => (i === 0 ? { ...l, amountAfterText: "" } : l)); // 28.087.689,6
    const check = quoteTotalCheck(lines, draft.printedTotal);
    expect(check).toEqual({ status: "match", sum: 38_151_339, printed: 38_151_339 });
  });
});

describe("tệp #11: 18 dòng thật, không in thuế suất", () => {
  const draft = buildPriceQuoteDraft(file11Extraction(), []);

  it("18/18 dòng Khớp; giá ghi VAT 8 % đúng bằng giá tính tay; tổng khớp TỔNG CỘNG", () => {
    expect(draft.lines).toHaveLength(18);
    expect(draft.lines.map((l) => quoteLineCheck(l).status)).toEqual(Array(18).fill("match"));
    expect(draft.lines.map((l) => computedQuotePrice(l, VAT8))).toEqual(FILE_11_PRE_VAT_8);
    expect(draft.lines.map((l) => quotePriceText(l, VAT8))[2]).toBe("45.018");
    expect(draft.lines.flatMap(quoteLineWarnings)).toEqual([]);
    expect(quoteTotalCheck(draft.lines, draft.printedTotal)).toEqual({ status: "match", sum: 27_278_818, printed: 27_278_818 });
  });

  it("chưa chọn VAT thì chưa có giá; dòng 15/16 «Đai ốc 48» vẫn bị chặn trùng", () => {
    expect(draft.lines.every((l) => quotePriceText(l, null) === "")).toBe(true);
    expect(repeatedItemProblems(draft.lines)).toEqual(["dòng 15, 16 cùng tạo một vật tư mới (trùng tên và ĐVT) — mỗi vật tư một dòng"]);
  });
});
