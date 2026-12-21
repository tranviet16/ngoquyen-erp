/**
 * Gợi ý thuế suất trên trang duyệt báo giá: lấy từ báo giá Hộp tệp AI gần nhất của NCC; dòng nguồn đã sửa sau khi ghi,
 * giá dòng nguồn khác giá tính từ ghi chú hoặc mức 8 % đã hết hạn thì chỉ hiện chữ (không nút); "chưa gồm VAT" hoặc
 * không có nguồn thì không hiện gì.
 */
import { describe, expect, it } from "vitest";
import { notedPriceChanged, vatSuggestion, type LastQuoteVat } from "../price-quote-vat-suggestion";
import type { QuoteNoteVat } from "../quote-document-lines";

const FILE_4: QuoteNoteVat = { inboxItemId: 4, printedPrice: 95_148, discount: 18, vat: { included: true, rate: 8 } };
const last = (over: Partial<LastQuoteVat> = {}): LastQuoteVat => ({ ...FILE_4, effectiveFrom: "2026-11-23", edited: false, priceChanged: false, ...over });
const TODAY = "2026-12-21";

describe("notedPriceChanged", () => {
  it("giá lưu bằng giá tính lại từ ghi chú → chưa sửa; khác, hoặc ghi chú thiếu số → đã sửa", () => {
    expect(notedPriceChanged(FILE_4, 72_242)).toBe(false);
    expect(notedPriceChanged(FILE_4, 70_929)).toBe(true); // sửa sang VAT 10 % mà ghi chú giữ "8%"
    expect(notedPriceChanged({ ...FILE_4, printedPrice: null }, 72_242)).toBe(true);
    expect(notedPriceChanged({ ...FILE_4, discount: null }, 72_242)).toBe(true);
    expect(notedPriceChanged({ ...FILE_4, discount: 120 }, 72_242)).toBe(true);
  });
});

describe("vatSuggestion", () => {
  it("nguồn tin được, trong hạn: nút một chạm kèm tệp nguồn và ngày", () => {
    expect(vatSuggestion(last(), "2026-12-17", TODAY)).toEqual({
      kind: "offer", rate: 8, label: "Lần trước với NCC này: 8% (tệp #4, báo giá 23/11/2026)",
    });
    expect(vatSuggestion(last(), "", TODAY)).toMatchObject({ kind: "offer", rate: 8 }); // chưa chọn ngày: lấy hôm nay
    expect(vatSuggestion(last({ vat: { included: true, rate: 10 } }), "2027-01-02", TODAY)).toMatchObject({ kind: "offer", rate: 10 });
  });

  it("8 % mà ngày hiệu lực sau 31/12/2026: chỉ hiện chữ nhắc hỏi lại NCC", () => {
    expect(vatSuggestion(last(), "2027-01-02", TODAY)).toEqual({
      kind: "info", text: "Lần trước 8% (tệp #4, báo giá 23/11/2026) — mức 8% chỉ áp dụng đến 31/12/2026; hỏi lại NCC thuế suất.",
    });
    expect(vatSuggestion(last(), "", "2027-01-01")).toMatchObject({ kind: "info" });
    expect(vatSuggestion(last(), "2026-12-31", TODAY)).toMatchObject({ kind: "offer" });
  });

  it("giá dòng nguồn khác giá tính từ ghi chú: chỉ hiện chữ kiểm lại", () => {
    expect(vatSuggestion(last({ priceChanged: true }), "2026-12-17", TODAY)).toEqual({
      kind: "info",
      text: "Lần trước với NCC này: 8% (tệp #4, báo giá 23/11/2026) — giá dòng đó khác giá tính từ ghi chú (gõ tay hoặc theo thành tiền lúc duyệt); kiểm lại thuế suất.",
    });
  });

  it("dòng nguồn đã sửa sau khi ghi (kể cả chỉ sửa ghi chú cho khớp giá): chỉ hiện chữ, không nút", () => {
    const edited = { kind: "info", text: "Lần trước với NCC này: 8% (tệp #4, báo giá 23/11/2026) — dòng giá đó đã sửa sau khi ghi; kiểm lại thuế suất." };
    expect(vatSuggestion(last({ edited: true }), "2026-12-17", TODAY)).toEqual(edited);
    expect(vatSuggestion(last({ edited: true, priceChanged: true }), "2026-12-17", TODAY)).toEqual(edited);
    expect(vatSuggestion(last({ edited: true, vat: { included: true, rate: 0 } }), "2026-12-17", TODAY)).toMatchObject({ kind: "info" });
  });

  it("lần trước «chưa gồm VAT» hoặc không có nguồn: không hiện gì", () => {
    expect(vatSuggestion(last({ vat: { included: false } }), "2026-12-17", TODAY)).toBeNull();
    expect(vatSuggestion(null, "2026-12-17", TODAY)).toBeNull();
  });
});
