import { describe, expect, it } from "vitest";
import { canonicalInvoiceKey, canonicalInvoiceNo, canonicalSymbol, canonicalTaxCode, symbolYear } from "../invoice-key";
import { isChoiceAllowed, matchSupplierByMst, type SupplierLite } from "../supplier-match";

describe("khóa hóa đơn dạng chuẩn", () => {
  it("cùng hóa đơn có và không có chữ số mẫu số → cùng khóa", () => {
    const a = canonicalInvoiceKey({ sellerTaxCode: "0100000001", symbol: "1C26TAA", invoiceNo: "00000123" });
    const b = canonicalInvoiceKey({ sellerTaxCode: "0100000001", symbol: "C26TAA", invoiceNo: "123" });
    expect(a).toEqual({ sellerTaxCode: "0100000001", invoiceSymbol: "C26TAA", invoiceNoKey: "123" });
    expect(b).toEqual(a);
  });

  it("MST có dấu gạch / khoảng trắng → cùng khóa", () => {
    expect(canonicalTaxCode("0100000001-001")).toBe("0100000001001");
    expect(canonicalTaxCode("0100 000 001 001")).toBe("0100000001001");
    expect(canonicalInvoiceKey({ sellerTaxCode: "0100000001-001", symbol: "c26taa", invoiceNo: "123" })?.sellerTaxCode).toBe("0100000001001");
  });

  it.each([
    ["0100000001", "0100000001"],
    ["012345678901", "0012345678901"], // 12 chữ số (CCCD) → đệm thành 13
    ["0100000001001", "0100000001001"],
    ["123456789", null],
    ["01000000010011", null],
    ["", null],
  ])("MST %s → %s", (raw, expected) => {
    expect(canonicalTaxCode(raw)).toBe(expected);
  });

  it.each([
    ["1C26TAA", "C26TAA"],
    ["C26TAA", "C26TAA"],
    ["1K26TYY", "K26TYY"],
    [" 1c26 taa ", "C26TAA"],
    ["AB12345", null],
    ["1C2TAA", null],
    ["", null],
  ])("ký hiệu %j → %s", (raw, expected) => {
    expect(canonicalSymbol(raw)).toBe(expected);
  });

  it.each([
    ["00000123", "123"],
    ["123", "123"],
    ["No. 0045", "45"],
    ["00000000", null],
    ["123456789", null],
  ])("số %s → %s", (raw, expected) => {
    expect(canonicalInvoiceNo(raw)).toBe(expected);
  });

  it("năm trong ký hiệu", () => {
    expect(symbolYear("C26TAA")).toBe(26);
  });
});

describe("khớp NCC theo MST", () => {
  const suppliers: SupplierLite[] = [
    { id: 1, name: "A", taxCode: "0100000001" },
    { id: 2, name: "B", taxCode: "0200000002" },
    { id: 3, name: "B trùng", taxCode: "0200-000-002" },
    { id: 4, name: "C chi nhánh", taxCode: "0300000003001" },
    { id: 5, name: "D chưa MST", taxCode: null },
    { id: 6, name: "E cá nhân", taxCode: "012345678901" },
  ];

  it("một NCC khớp chính xác → tự chọn và khóa (chỉ admin đổi)", () => {
    const m = matchSupplierByMst("0100000001", suppliers);
    expect(m).toEqual({ kind: "exact", supplierId: 1 });
    expect(isChoiceAllowed(m, 1, false)).toBe(true);
    expect(isChoiceAllowed(m, 2, false)).toBe(false);
    expect(isChoiceAllowed(m, 2, true)).toBe(true);
  });

  it("MST 12 chữ số (CCCD) khớp sau chuẩn hóa", () => {
    expect(matchSupplierByMst("012345678901", suppliers)).toEqual({ kind: "exact", supplierId: 6 });
  });

  it("nhiều NCC khớp → chọn trong số đó", () => {
    const m = matchSupplierByMst("0200000002", suppliers);
    expect(m).toEqual({ kind: "multiple", candidateIds: [2, 3] });
    expect(isChoiceAllowed(m, 3, false)).toBe(true);
    expect(isChoiceAllowed(m, 1, false)).toBe(false);
  });

  it("MST chi nhánh: 13 chữ số trên hóa đơn, NCC giữ MST 10 chữ số (và ngược lại)", () => {
    expect(matchSupplierByMst("0100000001002", suppliers)).toEqual({ kind: "branch", candidateIds: [1] });
    expect(matchSupplierByMst("0300000003", suppliers)).toEqual({ kind: "branch", candidateIds: [4] });
  });

  it("không khớp → chọn tự do; chưa chọn thì không hợp lệ", () => {
    const m = matchSupplierByMst("0900000009", suppliers);
    expect(m).toEqual({ kind: "none" });
    expect(isChoiceAllowed(m, 5, false)).toBe(true);
    expect(isChoiceAllowed(m, null, true)).toBe(false);
    expect(matchSupplierByMst(null, suppliers)).toEqual({ kind: "none" });
  });
});
