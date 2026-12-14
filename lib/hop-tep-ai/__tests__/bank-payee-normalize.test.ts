/**
 * Chuẩn hóa người nhận / mã đối tượng và áp gán đã lưu lên từng dòng chi: cách viết khác khoảng trắng / hoa thường ra
 * cùng khóa, khác dấu ra khác khóa; trùng tên NCC chỉ để chọn sẵn, không tự thành NCC của dòng. Tên giả.
 */
import { describe, expect, it } from "vitest";
import { codesOf, exactSupplierOf, objectCodeOf, payeeKeyOf, payeesOf, resolveParties } from "../bank-reconcile/payee-normalize";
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
      codes: [{ id: 8, code: "DT01", outcome: "project", projectId: 4 }, { id: 9, code: "DT02", outcome: "no_project", projectId: null }],
    });
    expect(parties.has(none.row)).toBe(false);
    expect(parties.get(a.row)).toEqual({ supplierId: 1, payeeMappingId: 5, notSupplier: false, codeProjectId: 4, codeNoProject: false, codeMapped: true });
    expect(parties.get(b.row)).toEqual({ supplierId: null, payeeMappingId: 6, notSupplier: true, codeProjectId: null, codeNoProject: false, codeMapped: false });
    expect(parties.get(c.row)).toMatchObject({ supplierId: 1, codeProjectId: null, codeNoProject: true, codeMapped: true });
    const unsaved = resolveParties([a], { payees: [], codes: [] });
    expect(unsaved.get(a.row)).toMatchObject({ supplierId: null, payeeMappingId: null, codeMapped: false });
  });

  it("tổng theo người nhận / mã: gộp cách viết, sắp tổng tiền giảm dần", () => {
    expect(payeesOf([a, b, c, none]).map((p) => [p.key, p.label, p.count, p.amount])).toEqual([
      ["cong ty a", "Cong ty A", 2, 4_000_000],
      ["nguyen van b", "Nguyen Van B", 1, 2_000_000],
    ]);
    expect(codesOf([a, b, c]).map((x) => [x.code, x.count])).toEqual([["DT02", 1], ["DT01", 1]]);
  });
});
