/** Dữ liệu ghi báo giá NCC từ trang duyệt: ngày hiệu lực, VAT, giá ghi dạng số thập phân, vật tư có sẵn / tạo mới. */
import { describe, expect, it, vi } from "vitest";

// Chỉ kiểm schema và ghi chú: không mở kết nối DB.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { priceQuoteCommitSchema, quoteNote } from "../price-quote-commit";
import { buildPriceQuoteDraft } from "../price-quote-draft";

const payload = (over: Record<string, unknown> = {}) => ({
  effectiveFrom: "2026-11-23",
  vat: { included: true, rate: 8 },
  lines: [
    { lineIndex: 0, unitPrice: "72242", item: { mode: "existing", itemId: 5, unitConfirmed: false } },
    { lineIndex: 21, unitPrice: "14178", item: { mode: "new", name: " Thanh ty treo 8 ", unit: "m" } },
  ],
  acks: [] as string[],
  ...over,
});
const firstIssue = (input: unknown) => {
  const r = priceQuoteCommitSchema.safeParse(input);
  return r.success ? null : { path: r.error.issues[0].path, message: r.error.issues[0].message };
};
const withLine = (over: Record<string, unknown>) => payload({ lines: [{ ...payload().lines[0], ...over }] });

describe("priceQuoteCommitSchema", () => {
  it("nhận vật tư có sẵn và vật tư mới (tên, ĐVT cắt khoảng trắng); VAT đã gồm kèm thuế suất, hoặc chưa gồm", () => {
    const r = priceQuoteCommitSchema.safeParse(payload());
    expect(r.success).toBe(true);
    expect(r.data?.lines[1].item).toEqual({ mode: "new", name: "Thanh ty treo 8", unit: "m" });
    expect(priceQuoteCommitSchema.safeParse(payload({ vat: { included: false } })).success).toBe(true);
    expect(priceQuoteCommitSchema.safeParse(withLine({ unitPrice: "72242.5" })).success).toBe(true);
  });

  it.each([
    ["thuế suất ngoài 0 / 5 / 8 / 10", { vat: { included: true, rate: 7 } }],
    ["đã gồm VAT mà thiếu thuế suất", { vat: { included: true } }],
    ["thiếu VAT", { vat: undefined }],
    ["ngày hiệu lực không có thật", { effectiveFrom: "2026-02-30" }],
    ["ngày hiệu lực sai dạng", { effectiveFrom: "23/11/2026" }],
    ["trường lạ", { projectId: 1 }],
  ])("từ chối: %s", (_name, over) => {
    expect(priceQuoteCommitSchema.safeParse(payload(over)).success).toBe(false);
  });

  it("giá ghi là chữ số thập phân ≥ 0, tối đa 2 chữ số thập phân", () => {
    expect(firstIssue(withLine({ unitPrice: "-1" }))?.message).toBe("Giá ghi phải là số ≥ 0, tối đa 2 chữ số thập phân");
    expect(firstIssue(withLine({ unitPrice: "72242.555" }))?.message).toBe("Giá ghi phải là số ≥ 0, tối đa 2 chữ số thập phân");
    expect(firstIssue(withLine({ unitPrice: "1e5" }))?.message).toBe("Giá ghi phải là số ≥ 0, tối đa 2 chữ số thập phân");
    expect(firstIssue(withLine({ unitPrice: 72242 }))?.message).toBe("Thiếu giá ghi");
    expect(firstIssue(withLine({ unitPrice: "1000000000000000" }))?.message).toBe("Giá ghi quá lớn");
  });

  it("cần ít nhất một dòng; vật tư mới phải có tên và ĐVT; vật tư có sẵn phải có id", () => {
    expect(firstIssue(payload({ lines: [] }))).toEqual({ path: ["lines"], message: "Chọn ít nhất một dòng để ghi" });
    expect(firstIssue(withLine({ item: { mode: "new", name: "  ", unit: "m" } }))?.message).toBe("Thiếu tên vật tư mới");
    expect(firstIssue(withLine({ item: { mode: "new", name: "Ống", unit: "" } }))?.message).toBe("Thiếu ĐVT vật tư mới");
    expect(firstIssue(withLine({ item: { mode: "existing", itemId: null, unitConfirmed: false } }))?.message).toBe("Chưa chọn vật tư");
    expect(priceQuoteCommitSchema.safeParse(withLine({ item: { mode: "new", name: "Ống", unit: "m", code: "X" } })).success).toBe(false);
    // Vật tư có sẵn luôn mang dấu đã đổi ĐVT (server so với ĐVT danh mục).
    expect(priceQuoteCommitSchema.safeParse(withLine({ item: { mode: "existing", itemId: 5 } })).success).toBe(false);
    expect(priceQuoteCommitSchema.safeParse(withLine({ item: { mode: "existing", itemId: 5, unitConfirmed: true } })).success).toBe(true);
  });

  it("dòng gửi hai lần, hai dòng tạo cùng vật tư mới, hai dòng gán cùng vật tư bị từ chối", () => {
    const line = payload().lines[0];
    expect(firstIssue(payload({ lines: [line, { ...line, item: { mode: "existing", itemId: 6, unitConfirmed: false } }] }))?.message)
      .toBe("Dòng 1 bị gửi hai lần — tải lại trang");
    const twoNew = payload({
      lines: [
        { lineIndex: 2, unitPrice: "1", item: { mode: "new", name: "Ống PPR ĐK 25", unit: "m" } },
        { lineIndex: 6, unitPrice: "2", item: { mode: "new", name: "ống ppr đk  25", unit: "M" } },
      ],
    });
    expect(firstIssue(twoNew)).toEqual({ path: ["lines"], message: "Dòng 3, 7 cùng tạo một vật tư mới (trùng tên và ĐVT) — mỗi vật tư một dòng" });
    const twoExisting = payload({ lines: [line, { ...line, lineIndex: 4 }] });
    expect(firstIssue(twoExisting)?.message).toBe("Dòng 1, 5 cùng gán một vật tư — mỗi vật tư một giá");
  });
});

describe("quoteNote", () => {
  const [line] = buildPriceQuoteDraft({
    quoteDate: null, quoteNumber: null, supplierName: null, supplierTaxCode: null, vatIncluded: "yes", vatRate: null, total: null,
    lines: [{ name: "Ống PVC Đk 110 class 1", unit: "m", quantity: "360", unitPrice: "95,148", amount: "34,253,280", discountPercent: "18.0", amountAfterDiscount: "28,087,690", note: null }],
    warnings: [],
  }, []).lines;

  it("ghi số tệp, tên in, giá in, %CK và cách tính VAT", () => {
    expect(quoteNote(3, line, { included: true, rate: 8 })).toBe("Hộp tệp AI #3: Ống PVC Đk 110 class 1 — giá in 95.148, CK 18%, đã gồm VAT 8%");
    expect(quoteNote(3, { ...line, discountText: "" }, { included: false })).toBe("Hộp tệp AI #3: Ống PVC Đk 110 class 1 — giá in 95.148, CK 0%, chưa gồm VAT");
  });

  it("tên in dài bị cắt để ghi chú gọn", () => {
    const note = quoteNote(3, { ...line, printedName: "x".repeat(400) }, { included: false });
    expect(note.length).toBeLessThan(250);
    expect(note).toContain("…");
  });
});
