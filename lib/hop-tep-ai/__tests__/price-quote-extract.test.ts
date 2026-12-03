/** Kết quả đọc chi tiết báo giá NCC: schema chặt, trần 300 dòng; prompt v1 đọc cả Excel; phân loại v3 biết báo giá NCC. */
import { describe, expect, it } from "vitest";
import { buildClassifyPrompt, CLASSIFY_PROMPT_VERSION } from "../classify-prompt";
import { classifySchema } from "../classify-schema";
import {
  MAX_PRICE_QUOTE_LINES, PRICE_QUOTE_EXTRACT_JSON_SCHEMA, priceQuoteExtractSchema, type PriceQuoteExtraction,
} from "../extract/price-quote-extract-schema";
import {
  buildPriceQuotePrompt, PRICE_QUOTE_PROMPT_VERSION, PRICE_QUOTE_READER, TOO_MANY_LINES_WARNING,
} from "../extract/price-quote-extract-prompt";

const line = {
  name: "Ống PVC Đk 110 class 1", unit: "m", quantity: "360", unitPrice: "95,148", amount: "34,253,280",
  discountPercent: "18.0", amountAfterDiscount: "28,087,690", note: null,
};
const valid: PriceQuoteExtraction = {
  quoteDate: "Ngày 23 tháng 11 năm 2026 ( 11:07)", quoteNumber: null, supplierName: "Công ty Vật tư Ánh Dương", supplierTaxCode: null,
  vatIncluded: "yes", vatRate: null, total: "28,087,690", lines: [line], warnings: [],
};

describe("priceQuoteExtractSchema", () => {
  it("nhận kết quả hợp lệ (mọi số là chuỗi như in, ô không in là null)", () => {
    expect(priceQuoteExtractSchema.safeParse(valid).success).toBe(true);
    expect(priceQuoteExtractSchema.safeParse({ ...valid, lines: [{ ...line, discountPercent: null, amount: null, amountAfterDiscount: null }] }).success).toBe(true);
  });

  it.each([
    ["trường lạ ở phần đầu", { ...valid, url: "http://x" }],
    ["trường lạ trong dòng", { ...valid, lines: [{ ...line, total: "1" }] }],
    ["số không phải chuỗi", { ...valid, lines: [{ ...line, unitPrice: 95148 }] }],
    ["vatIncluded lạ", { ...valid, vatIncluded: "maybe" }],
    ["thiếu trường bắt buộc", { ...valid, total: undefined }],
    ["quá 5 cảnh báo", { ...valid, warnings: ["1", "2", "3", "4", "5", "6"] }],
  ])("từ chối: %s", (_name, input) => {
    expect(priceQuoteExtractSchema.safeParse(input).success).toBe(false);
  });

  it(`tối đa ${MAX_PRICE_QUOTE_LINES} dòng`, () => {
    expect(MAX_PRICE_QUOTE_LINES).toBe(300);
    expect(priceQuoteExtractSchema.safeParse({ ...valid, lines: Array(300).fill(line) }).success).toBe(true);
    expect(priceQuoteExtractSchema.safeParse({ ...valid, lines: Array(301).fill(line) }).success).toBe(false);
  });

  it("JSON Schema gửi cho CLI là object chặt, có trần số dòng", () => {
    expect(PRICE_QUOTE_EXTRACT_JSON_SCHEMA).toMatchObject({ type: "object", additionalProperties: false });
    expect(JSON.stringify(PRICE_QUOTE_EXTRACT_JSON_SCHEMA)).toContain('"maxItems":300');
  });
});

describe("prompt đọc chi tiết báo giá", () => {
  it("phiên bản v1; bộ đọc báo giá là bộ duy nhất nhận Excel", () => {
    expect(PRICE_QUOTE_PROMPT_VERSION).toBe("hop-tep-ai-price-quote-v1");
    expect(PRICE_QUOTE_READER).toMatchObject({ docType: "price_quote", promptVersion: PRICE_QUOTE_PROMPT_VERSION, readsExcel: true, maxPdfPages: 10 });
  });

  it("chép như in, không tự đặt chiết khấu, bỏ dòng tổng / thuế / chữ ký; nói rõ bản CSV của Excel và phần bị cắt", () => {
    const pdf = buildPriceQuotePrompt("tai-lieu.pdf", { excel: false, truncated: false });
    expect(pdf).toContain("tai-lieu.pdf");
    expect(pdf).toContain("không bao giờ tự đặt chiết khấu");
    expect(pdf).toContain("dòng cộng / tổng, dòng thuế");
    expect(pdf).not.toContain("### Sheet:");
    // Kết quả quá 300 dòng không qua được schema (mất một lượt đọc): dừng ở dòng 300 và báo.
    expect(pdf).toContain("Chép tối đa 300 dòng sản phẩm");
    expect(pdf).toContain(`thêm vào warnings câu "${TOO_MANY_LINES_WARNING}"`);
    expect(TOO_MANY_LINES_WARNING).toBe("Báo giá có nhiều hơn 300 dòng — chỉ chép 300 dòng đầu");
    const excel = buildPriceQuotePrompt("tai-lieu.csv", { excel: true, truncated: true });
    expect(excel).toContain("### Sheet:");
    expect(excel).toContain("chỉ gồm phần đầu của workbook");
  });
});

describe("phân loại v3", () => {
  it("báo giá của NCC là price_quote, kể cả bản tóm tắt Excel; báo giá của đội vẫn là văn bản khác", () => {
    expect(CLASSIFY_PROMPT_VERSION).toBe("hop-tep-ai-classify-v3");
    const prompt = buildClassifyPrompt({ documentFile: "tai-lieu.csv", trimmed: false, excelSummary: true, projects: [], entities: [], hintProject: null, note: null });
    expect(prompt).toContain("- price_quote: báo giá / bảng chào giá / phiếu báo giá của một nhà cung cấp vật tư");
    expect(prompt).toContain("docType chỉ được là price_quote, other hoặc unreadable");
    expect(prompt).toMatch(/- other: .*báo giá của đội thi công/);
    expect(classifySchema.shape.docType.safeParse("price_quote").success).toBe(true);
  });
});
