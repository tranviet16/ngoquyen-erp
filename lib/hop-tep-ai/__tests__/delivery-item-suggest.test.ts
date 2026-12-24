/** Vật tư điền sẵn cho dòng phiếu giao hàng, xét theo báo giá của NCC (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import { itemNameKey, suggestItem, type CatalogItem, type DraftLine } from "../delivery-draft";
import { indexItems, prefillForSupplier, suggestForSupplier } from "../delivery-item-suggest";
import type { SlipQuote } from "../delivery-quote-prefill";

const item = (id: number, name: string, unit = "m3"): CatalogItem => ({ id, code: `VT-${id}`, name, unit });
const [PLAIN, GRADED, STONE, BASE, BASE_OTHER, CEMENT] = [
  item(1, "Cát xây"), item(2, "Cát xây loại 1"), item(3, "Đá 1x2"), item(4, "Base B"), item(5, "Đá 1/2"), item(6, "Xi măng PCB40", "tấn"),
];
const index = indexItems([PLAIN, GRADED, STONE, BASE, BASE_OTHER, CEMENT]);
const quotes = (...itemIds: number[]): SlipQuote[] => itemIds.map((itemId, i) => ({ id: i + 1, itemId, unitPrice: "250000", effectiveFrom: "2026-11-01" }));
const suggest = (name: string, ...quoted: number[]) => {
  const { itemId, choices } = suggestForSupplier(name, index, quotes(...quoted));
  return { itemId, choices: choices.map((c) => [c.item.id, c.quoted]) };
};

describe("so tên vật tư in", () => {
  it("dấu nhân viết kiểu nào cũng là một kích thước; dấu * và / thì không", () => {
    for (const name of ["Đá 1×2", "đá 1 x 2", "ĐÁ 1X2", "Đá  1 × 2"]) expect(itemNameKey(name)).toBe("da 1x2");
    expect(itemNameKey("Ống 2x3x4")).toBe(itemNameKey("Ống 2 × 3 × 4"));
    expect(suggestItem("Đá 1×2", [STONE, BASE_OTHER])).toBe(STONE.id);
    expect(suggestItem("Đá 1/2", [STONE, BASE_OTHER])).toBe(BASE_OTHER.id);
    expect(suggestItem("Đá 1*2", [STONE, BASE_OTHER])).toBeNull();
    expect(itemNameKey("Xe xúc x 2")).toBe("xe xuc x 2"); // chữ x không nằm giữa hai số
    expect(suggestItem("", [item(9, "")])).toBeNull();
  });
});

describe("gợi ý vật tư theo báo giá của NCC", () => {
  it("trùng tên và có báo giá: điền, dù NCC cũng báo giá vật tư tên gần giống", () => {
    expect(suggest("Cát xây", PLAIN.id).itemId).toBe(PLAIN.id);
    expect(suggest("Cát xây", PLAIN.id, GRADED.id).itemId).toBe(PLAIN.id);
  });

  it("trùng tên mà NCC chưa báo giá, trong khi có báo giá vật tư tên gần giống: để trống, đưa cả hai ra chọn", () => {
    expect(suggest("Cát xây", GRADED.id)).toEqual({ itemId: null, choices: [[GRADED.id, true], [PLAIN.id, false]] });
  });

  it("trùng tên, NCC không báo giá vật tư nào gần giống: điền như trước", () => {
    expect(suggest("Cát xây").itemId).toBe(PLAIN.id);
    expect(suggest("Cát xây", CEMENT.id).itemId).toBe(PLAIN.id);
  });

  it("không trùng tên hẳn: không điền, chỉ đưa vật tư NCC có báo giá mà tên này nằm trong tên kia", () => {
    expect(suggest("Base B mỏ đá", BASE.id)).toEqual({ itemId: null, choices: [[BASE.id, true]] });
    expect(suggest("Base B mỏ đá")).toEqual({ itemId: null, choices: [] });
    // Chung một từ mà mỗi bên còn từ khác thì không phải gần giống.
    expect(suggest("Cát vàng", GRADED.id, PLAIN.id)).toEqual({ itemId: null, choices: [] });
  });

  it("hai vật tư cùng tên: không đoán, đưa cả hai", () => {
    const twins = indexItems([PLAIN, item(7, "CÁT XÂY", "xe")]);
    expect(suggestForSupplier("Cát xây", twins, quotes(7))).toMatchObject({ itemId: null, choices: [{ item: { id: 7 }, quoted: true }, { item: { id: 1 }, quoted: false }] });
  });

  it("báo giá của vật tư đã bị xóa khỏi danh mục và tên in trống không làm hỏng gợi ý", () => {
    expect(suggest("Cát xây", 999).itemId).toBe(PLAIN.id);
    expect(suggest("  ", GRADED.id)).toEqual({ itemId: null, choices: [] });
  });
});

describe("điền sẵn một dòng theo NCC", () => {
  const line = (over: Partial<DraftLine> = {}): DraftLine => ({
    printedName: "Cát xây", printedUnit: "m3", itemId: PLAIN.id, qtyText: "4", unitPriceText: "", amountText: "", note: "",
    unitConfirmed: true, dateText: null, date: "2026-12-03", followsSlipDate: true, ...over,
  });

  it("vật tư điền sẵn không hợp với báo giá của NCC thì bỏ trống, không giữ dấu tick ĐVT", () => {
    expect(prefillForSupplier(line(), index, quotes(GRADED.id))).toMatchObject({ itemId: null, unitPriceText: "", unitConfirmed: false });
    expect(prefillForSupplier(line(), index, quotes(PLAIN.id))).toMatchObject({ itemId: PLAIN.id, unitPriceText: "250.000", unitConfirmed: true });
  });

  it("vật tư người duyệt tự chọn hoặc tự xóa trống giữ nguyên; vật tư nhận theo thì xét lại", () => {
    expect(prefillForSupplier(line({ itemId: STONE.id, itemFrom: "reviewer" }), index, quotes(GRADED.id))).toMatchObject({ itemId: STONE.id, itemFrom: "reviewer" });
    expect(prefillForSupplier(line({ itemId: null, itemFrom: "reviewer" }), index, quotes(PLAIN.id))).toMatchObject({ itemId: null });
    expect(prefillForSupplier(line({ itemId: GRADED.id, itemFrom: { no: 1, readNo: 1 } }), index, quotes(PLAIN.id))).toMatchObject({ itemId: PLAIN.id, itemFrom: null });
  });
});
