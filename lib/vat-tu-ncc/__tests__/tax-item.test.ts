/** Unit: nhận mặt hàng thuế theo tên còn dấu. */
import { describe, expect, it } from "vitest";
import { isTaxItemName } from "../tax-item";

describe("isTaxItemName", () => {
  it.each(["Thuế GTGT", "THUẾ GTGT", "thuế hóa đơn", "Thuế", "VAT 8%", "Tiền VAT", "Tiền thuế GTGT tháng 12", " Thuế GTGT "])("«%s» là thuế", (name) => {
    expect(isTaxItemName(name)).toBe(true);
    expect(isTaxItemName(name.normalize("NFD"))).toBe(true);
  });

  it.each(["Thuê máy xúc", "Thuê nhà", "Vật tư phụ", "Cát vàng", "Vati", "Ống VATO", "", null, undefined])("«%s» không phải thuế", (name) => {
    expect(isTaxItemName(name)).toBe(false);
    expect(isTaxItemName(name?.normalize("NFD"))).toBe(false);
  });
});
