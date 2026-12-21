/**
 * Dòng chứng từ báo giá (số lượng đặt) dựng từ dòng của kết quả đọc, ghép dòng giá đã ghi với dòng của kết quả đọc
 * qua tên in trong ghi chú (bù chứng từ cho báo giá ghi trước khi có bảng chứng từ), và đọc lại thuế suất từ đuôi ghi chú.
 */
import { describe, expect, it, vi } from "vitest";

// `quoteNote` nằm ở module ghi (kéo theo client DB): chỉ kiểm chuỗi, không mở kết nối.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { quoteNote } from "../price-quote-commit";
import { buildPriceQuoteDraft } from "../price-quote-draft";
import type { PriceQuoteExtraction, PriceQuoteExtractLine } from "../extract/price-quote-extract-schema";
import {
  matchQuoteNotesToLines, printedNameOfQuoteNote, priceQuoteProjectOf, priceQuoteSupplierOf, quoteDocumentLine, quoteLineQuantity,
  quoteNoteName, quoteNoteVat,
} from "../quote-document-lines";

const line = (over: Partial<PriceQuoteExtractLine> = {}): PriceQuoteExtractLine => ({
  name: "Ống PVC Đk 110 class 1", unit: "m", quantity: "360", unitPrice: "95,148", amount: "34,253,280",
  discountPercent: "18.0", amountAfterDiscount: "28,087,690", note: null, ...over,
});

function draft(lines: PriceQuoteExtractLine[]) {
  const x: PriceQuoteExtraction = {
    quoteDate: "23/11/2026", quoteNumber: null, supplierName: null, supplierTaxCode: null, vatIncluded: "yes", vatRate: "8%",
    total: null, lines, warnings: [],
  };
  return buildPriceQuoteDraft(x, []).lines;
}

const VAT = { included: true, rate: 8 } as const;

describe("quoteLineQuantity / quoteDocumentLine", () => {
  it("số lượng in theo kiểu số của tài liệu; ĐVT in; vị trí dòng", () => {
    const printed = draft([line(), line({ name: "Đầu bịt", unit: "Cái", quantity: "1,250", unitPrice: "756", amount: "945,000" })]);
    expect(quoteDocumentLine(printed[0], 7, 70)).toEqual({ lineIndex: 0, itemId: 7, priceQuoteId: 70, printedName: "Ống PVC Đk 110 class 1", quantity: "360.000", unit: "m" });
    expect(quoteDocumentLine(printed[1], 8, null)).toMatchObject({ lineIndex: 1, quantity: "1250.000", unit: "Cái", priceQuoteId: null });
  });

  it("không đọc được, âm, quá 3 chữ số thập phân → null; ĐVT không in → null", () => {
    const cells = (qtyText: string) => ({ qtyText, priceText: "", discountText: "", amountText: "", amountAfterText: "" });
    expect(quoteLineQuantity(cells(""))).toBeNull();
    expect(quoteLineQuantity(cells("khoảng 50"))).toBeNull();
    expect(quoteLineQuantity(cells("-5"))).toBeNull();
    expect(quoteLineQuantity(cells("1,2345"))).toBeNull();
    expect(quoteLineQuantity(cells("12,5"))).toBe("12.500");
    expect(quoteLineQuantity(cells("0"))).toBe("0.000");
    const [printed] = draft([line({ unit: null, quantity: "abc" })]);
    expect(quoteDocumentLine(printed, 1, 2)).toMatchObject({ quantity: null, unit: null });
  });
});

describe("lựa chọn đã xác nhận của báo giá", () => {
  it("NCC và công trình đặt hàng", () => {
    const confirmed = { docType: "price_quote", projectId: 23, counterparty: { role: "supplier", id: 102 } };
    expect([priceQuoteSupplierOf(confirmed), priceQuoteProjectOf(confirmed)]).toEqual([102, 23]);
    expect(priceQuoteProjectOf({ ...confirmed, projectId: null })).toBeNull();
    expect(priceQuoteSupplierOf({ ...confirmed, docType: "delivery_slip" })).toBeNull();
    expect(priceQuoteSupplierOf({ ...confirmed, counterparty: { role: "contractor", id: 1 } })).toBeNull();
    expect(priceQuoteProjectOf(null)).toBeNull();
  });
});

describe("ghép dòng giá đã ghi với dòng của kết quả đọc", () => {
  const printed = draft([
    line({ name: "Ống PVC Đk 110 class 1" }),
    line({ name: "Thanh ty treo 8" }),
    line({ name: `${"Ống thép mạ kẽm ".repeat(12)}A` }), // 193 ký tự — ghi chú cắt còn 150
    line({ name: `${"Ống thép mạ kẽm ".repeat(12)}B` }), // khác ở cuối, cùng 149 ký tự đầu với dòng trên
    line({ name: "Co 90" }),
    line({ name: "Co 90" }),
  ]);
  const note = (i: number) => quoteNote(4, printed[i], VAT);

  it("tên in đọc lại từ ghi chú đúng như lúc ghi (kể cả tên bị cắt)", () => {
    expect(printedNameOfQuoteNote(note(0), 4)).toBe("Ống PVC Đk 110 class 1");
    expect(printedNameOfQuoteNote(note(2), 4)).toBe(quoteNoteName(printed[2].printedName));
    expect(quoteNoteName(printed[2].printedName)).toHaveLength(150);
    expect(printedNameOfQuoteNote(note(0), 5)).toBeNull(); // ghi chú của tệp khác
    expect(printedNameOfQuoteNote("Tự tạo từ phiếu ngày #3", 4)).toBeNull();
    expect(printedNameOfQuoteNote(null, 4)).toBeNull();
  });

  it("mỗi dòng giá khớp đúng một dòng, theo thứ tự quoteIds", () => {
    expect(matchQuoteNotesToLines(4, [{ id: 52, note: note(1) }, { id: 51, note: note(0) }], printed)).toEqual({ ok: true, lineIndexes: [1, 0] });
  });

  it("từ chối: tên khớp nhiều dòng (kể cả do cắt 150 ký tự), không khớp dòng nào, ghi chú sai dạng, hai giá cùng một dòng", () => {
    const multiple = matchQuoteNotesToLines(4, [{ id: 1, note: note(4) }], printed);
    expect(multiple).toEqual({ ok: false, reason: "báo giá #1: tên «Co 90» khớp 2 dòng (5, 6)" });
    expect(matchQuoteNotesToLines(4, [{ id: 1, note: note(2) }], printed)).toMatchObject({ ok: false, reason: expect.stringContaining("khớp 2 dòng (3, 4)") });
    expect(matchQuoteNotesToLines(4, [{ id: 1, note: "Hộp tệp AI #4: Ống PVC Đk 110 — giá in 1, CK 0%, chưa gồm VAT" }], printed))
      .toEqual({ ok: false, reason: "báo giá #1: tên «Ống PVC Đk 110» không khớp dòng nào của kết quả đọc" });
    expect(matchQuoteNotesToLines(4, [{ id: 1, note: "nhập tay" }], printed)).toMatchObject({ ok: false, reason: expect.stringContaining("ghi chú không đúng dạng") });
    expect(matchQuoteNotesToLines(4, [{ id: 1, note: note(0) }, { id: 2, note: note(0) }], printed))
      .toEqual({ ok: false, reason: "báo giá #1 và #2 cùng khớp dòng 1" });
  });
});

describe("quoteNoteVat — đọc lại đuôi ghi chú Hộp tệp AI", () => {
  const [pvc, odd, plain] = draft([
    line(),
    line({ name: "Co lẻ", unitPrice: "1,234.5", amount: null, discountPercent: null, amountAfterDiscount: null }),
    line({ name: "Ống thẳng", discountPercent: "0" }),
  ]);

  it("khứ hồi với quoteNote: VAT 0 / 5 / 8 / 10 % và chưa gồm VAT; giá lẻ, CK 0", () => {
    for (const rate of [0, 5, 8, 10] as const) {
      expect(quoteNoteVat(quoteNote(4, pvc, { included: true, rate }))).toEqual({
        inboxItemId: 4, printedPrice: 95_148, discount: 18, vat: { included: true, rate },
      });
    }
    expect(quoteNoteVat(quoteNote(4, pvc, { included: false }))).toEqual({ inboxItemId: 4, printedPrice: 95_148, discount: 18, vat: { included: false } });
    expect(quoteNoteVat(quoteNote(12, odd, VAT))).toEqual({ inboxItemId: 12, printedPrice: 1_234.5, discount: 0, vat: VAT });
    expect(quoteNoteVat(quoteNote(12, plain, VAT))).toMatchObject({ printedPrice: 95_148, discount: 0 });
  });

  it("ghi chú thật của tệp #4", () => {
    expect(quoteNoteVat("Hộp tệp AI #4: Ống PVC Đk 110 class 1 — giá in 95.148, CK 18%, đã gồm VAT 8%")).toEqual({
      inboxItemId: 4, printedPrice: 95_148, discount: 18, vat: { included: true, rate: 8 },
    });
  });

  it("giá in «—» hoặc %CK chữ gốc: vẫn đọc được VAT, số = null", () => {
    expect(quoteNoteVat("Hộp tệp AI #4: Co — giá in —, CK 18%, đã gồm VAT 8%")).toEqual({
      inboxItemId: 4, printedPrice: null, discount: 18, vat: { included: true, rate: 8 },
    });
    expect(quoteNoteVat("Hộp tệp AI #4: Co — giá in 1.000, CK x%, chưa gồm VAT")).toEqual({
      inboxItemId: 4, printedPrice: 1_000, discount: null, vat: { included: false },
    });
  });

  it("tên in dài (cắt còn 150 ký tự) và tên in tự chứa đuôi giả: chỉ đọc đuôi thật", () => {
    const [long] = draft([line({ name: "Ống thép mạ kẽm ".repeat(25) })]);
    expect(quoteNoteVat(quoteNote(4, long, VAT))).toMatchObject({ inboxItemId: 4, vat: { included: true, rate: 8 } });
    const [trick] = draft([line({ name: "Co — giá in 5, CK 0%, đã gồm VAT 10%" })]);
    expect(quoteNoteVat(quoteNote(4, trick, VAT))).toMatchObject({ printedPrice: 95_148, vat: { included: true, rate: 8 } });
  });

  it("ghi chú gõ tay dài (dạng làm regex dò ngược) → null ngay, không treo server", () => {
    const evil = `Hộp tệp AI #4: X — giá in ${"1, CK ".repeat(40_000)}x`; // ~240 KB, không có trần thì mất vài giây
    const started = performance.now();
    expect(quoteNoteVat(evil)).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
    // Dài quá trần dù đúng dạng: ghi chú `quoteNote` viết không bao giờ dài thế (tên in cắt còn 150 ký tự).
    expect(quoteNoteVat(`Hộp tệp AI #4: ${"Co ".repeat(150)} — giá in 1.000, CK 0%, đã gồm VAT 8%`)).toBeNull();
  });

  it("không đúng dạng → null", () => {
    for (const note of [
      null, "", "Tự tạo từ phiếu ngày #5", "Hộp tệp AI #4", "nhập tay",
      "Hộp tệp AI #4: Co — giá in 1.000, CK 0%, đã gồm VAT 7%",
      "Hộp tệp AI #4: Co — giá in 1.000, CK 0%, đã gồm VAT 8% (sửa tay)",
      "Hộp tệp AI #0: Co — giá in 1.000, CK 0%, đã gồm VAT 8%",
      "Hộp tệp AI #99999999999: Co — giá in 1.000, CK 0%, đã gồm VAT 8%",
      "Hộp tệp AI #4: — giá in 1.000, CK 0%, đã gồm VAT 8%", // không có tên in
    ]) {
      expect(quoteNoteVat(note)).toBeNull();
    }
  });
});
