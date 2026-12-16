/**
 * Chuẩn hóa người nhận / mã đối tượng và áp gán đã lưu lên từng dòng chi: cách viết khác khoảng trắng / hoa thường ra
 * cùng khóa, khác dấu ra khác khóa; trùng tên NCC chỉ để chọn sẵn, không tự thành NCC của dòng. Tên giả.
 */
import { describe, expect, it } from "vitest";
import { exactSupplierOf, objectCodeOf, pairsOf, payeeKeyOf, payeesOf, resolveParties } from "../bank-reconcile/payee-normalize";
import { unc } from "./bank-reconcile-fixture";

describe("chuẩn hóa", () => {
  it("người nhận: gộp khoảng trắng, bỏ dấu câu hai đầu, chữ thường, giữ dấu tiếng Việt", () => {
    expect(payeeKeyOf("  Công  ty A. ")).toBe("công ty a");
    expect(payeeKeyOf("CÔNG TY A")).toBe(payeeKeyOf("công   ty a"));
    expect(payeeKeyOf("Công ty Á")).not.toBe(payeeKeyOf("Công ty A"));
    // "o" + dấu sắc rời (NFD) và "ó" dựng sẵn (NFC) ra cùng khóa.
    expect(payeeKeyOf(`Co${String.fromCharCode(0x301)}ng ty`)).toBe(payeeKeyOf("Cóng ty"));
    expect(payeeKeyOf(" ... ")).toBe("");
  });

  it("mã đối tượng: bỏ mọi khoảng trắng, chữ hoa", () => {
    expect(objectCodeOf(" dt.b 01 ")).toBe("DT.B01");
  });

  it("trùng tên NCC: đúng một NCC thì trả id, hai NCC trùng tên hay không trùng thì null", () => {
    const suppliers = [{ id: 1, name: "Cong ty A" }, { id: 2, name: "Cong ty B" }, { id: 3, name: "cong  ty b" }];
    expect(exactSupplierOf(payeeKeyOf("CONG TY A"), suppliers)).toBe(1);
    expect(exactSupplierOf(payeeKeyOf("Cong ty B"), suppliers)).toBeNull();
    expect(exactSupplierOf(payeeKeyOf("Cong ty C"), suppliers)).toBeNull();
    expect(exactSupplierOf("", suppliers)).toBeNull();
  });
});

describe("áp gán đã lưu", () => {
  const a = unc("2026-03-02", 1_000_000, "", { payee: "Cong ty A", objectCode: "dt01" });
  const b = unc("2026-03-03", 2_000_000, "", { payee: "Nguyen Van B", objectCode: null });
  const c = unc("2026-03-04", 3_000_000, "", { payee: "cong ty a ", objectCode: "DT02" });
  const none = unc("2026-03-05", 4_000_000);

  it("chỉ gán đã lưu có hiệu lực; người nhận trùng tên NCC mà chưa lưu gán thì chưa có NCC", () => {
    const parties = resolveParties([a, b, c, none], {
      payees: [{ id: 5, payeeKey: "cong ty a", outcome: "supplier", supplierId: 1 }, { id: 6, payeeKey: "nguyen van b", outcome: "not_supplier", supplierId: null }],
    });
    expect(parties.has(none.row)).toBe(false);
    expect(parties.get(a.row)).toEqual({ supplierId: 1, payeeMappingId: 5, notSupplier: false });
    expect(parties.get(b.row)).toEqual({ supplierId: null, payeeMappingId: 6, notSupplier: true });
    expect(parties.get(c.row)).toMatchObject({ supplierId: 1, payeeMappingId: 5 });
    const unsaved = resolveParties([a], { payees: [] });
    expect(unsaved.get(a.row)).toMatchObject({ supplierId: null, payeeMappingId: null });
  });

  it("gán theo người nhận, không theo mã: người nhận mới dưới mã đã có người được gán vẫn chưa có NCC", () => {
    const newcomer = unc("2026-03-06", 5_000_000, "", { payee: "Cong ty Z", objectCode: "DT01" });
    const codeOnly = unc("2026-03-07", 6_000_000, "", { payee: null, objectCode: "DT01" });
    const parties = resolveParties([a, newcomer, codeOnly], { payees: [{ id: 5, payeeKey: "cong ty a", outcome: "supplier", supplierId: 1 }] });
    expect(parties.get(newcomer.row)).toEqual({ supplierId: null, payeeMappingId: null, notSupplier: false });
    expect(parties.has(codeOnly.row)).toBe(false);
  });

  it("tổng theo người nhận: gộp cách viết, sắp tổng tiền giảm dần", () => {
    expect(payeesOf([a, b, c, none]).map((p) => [p.key, p.label, p.count, p.amount])).toEqual([
      ["cong ty a", "Cong ty A", 2, 4_000_000],
      ["nguyen van b", "Nguyen Van B", 1, 2_000_000],
    ]);
  });

  it("cặp mã × người nhận: gộp cách viết, giữ nhãn đầu tiên, mang đủ UNC theo ngày; bỏ dòng không mã lẫn không người nhận", () => {
    const pairs = pairsOf([
      a, unc("2026-03-01", 500_000, "kho Bãi Sậy", { payee: "cong ty a ", objectCode: "DT01" }), c, none,
      unc("2026-03-06", 7_000_000, "", { payee: null, objectCode: "DT02" }),
    ]);
    expect(pairs.map((p) => [p.code, p.payeeKey, p.payeeLabel, p.count, p.amount])).toEqual([
      ["DT02", null, null, 1, 7_000_000], ["DT02", "cong ty a", "Cong ty A", 1, 3_000_000], ["DT01", "cong ty a", "Cong ty A", 2, 1_500_000],
    ]);
    expect(pairs[2].items.map((it) => [it.date, it.amount, it.desc])).toEqual([
      ["2026-03-01", 500_000, "Trả tiền vật tư NCC #1 kho Bãi Sậy"], ["2026-03-02", 1_000_000, "Trả tiền vật tư NCC #1"],
    ]);
  });
});
