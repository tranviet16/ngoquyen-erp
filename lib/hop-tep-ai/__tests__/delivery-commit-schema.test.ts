/** Dữ liệu ghi phiếu giao hàng từ trang duyệt: ngày từng dòng bắt buộc, thuế GTGT kiểm số và số hóa đơn. */
import { describe, expect, it, vi } from "vitest";

// Chỉ kiểm schema: không mở kết nối DB.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { deliveryCommitSchema } from "../delivery-commit";

const payload = (over: Record<string, unknown> = {}) => ({
  date: "2026-11-23", slipNumber: null, receiverName: null,
  lines: [
    { date: "2026-11-15", itemId: 1, qty: 40, unitPrice: 320_000, totalAmount: 12_800_000, note: null },
    { date: "2026-11-23", itemId: 2, qty: 127, unitPrice: 65_000, totalAmount: 8_255_000, note: "Đá mạt" },
  ],
  vat: null, acks: [] as string[],
  ...over,
});
const firstIssue = (input: unknown) => {
  const r = deliveryCommitSchema.safeParse(input);
  return r.success ? null : { path: r.error.issues[0].path, message: r.error.issues[0].message };
};
const withLine = (over: Record<string, unknown>) => payload({ lines: [{ ...payload().lines[0], ...over }] });

describe("deliveryCommitSchema", () => {
  it("nhận ngày riêng của từng dòng; không ghi thuế thì vat = null", () => {
    const r = deliveryCommitSchema.parse(payload());
    expect(r.lines.map((l) => l.date)).toEqual(["2026-11-15", "2026-11-23"]);
    expect(r.vat).toBeNull();
  });

  it("ngày dòng bắt buộc, đúng dạng YYYY-MM-DD và có thật", () => {
    const undated: Record<string, unknown> = { ...payload().lines[0] };
    delete undated.date;
    expect(firstIssue(payload({ lines: [undated] }))).toEqual({ path: ["lines", 0, "date"], message: "Chọn ngày của dòng" });
    expect(firstIssue(withLine({ date: "" }))).toMatchObject({ message: "Chọn ngày của dòng" });
    expect(firstIssue(withLine({ date: "15/11/2026" }))).toMatchObject({ message: "Chọn ngày của dòng" });
    expect(firstIssue(withLine({ date: "2026-02-30" }))).toMatchObject({ message: "Chọn ngày của dòng" });
    expect(firstIssue(payload({ date: "2026-13-01" }))).toEqual({ path: ["date"], message: "Chọn ngày của phiếu" });
  });

  it("thuế GTGT: số thuế > 0, tối đa 2 chữ số thập phân; số hóa đơn bắt buộc, cắt khoảng trắng, tối đa 60 ký tự", () => {
    const ok = deliveryCommitSchema.parse(payload({ vat: { amount: 7_510_000, invoiceNo: "  BBĐC 23/11/2026 " } }));
    expect(ok.vat).toEqual({ amount: 7_510_000, invoiceNo: "BBĐC 23/11/2026" });
    const vat = (over: Record<string, unknown>) => payload({ vat: { amount: 7_510_000, invoiceNo: "HĐ1", ...over } });
    expect(firstIssue(vat({ amount: 0 }))).toEqual({ path: ["vat", "amount"], message: "Số thuế GTGT phải > 0" });
    expect(firstIssue(vat({ amount: -5 }))).toMatchObject({ message: "Số thuế GTGT phải > 0" });
    expect(firstIssue(vat({ amount: 1.234 }))).toMatchObject({ message: "Số thuế GTGT tối đa 2 chữ số thập phân" });
    expect(firstIssue(vat({ amount: 1e15 }))).toMatchObject({ message: "Số thuế GTGT quá lớn" });
    expect(firstIssue(vat({ invoiceNo: "   " }))).toEqual({ path: ["vat", "invoiceNo"], message: "Nhập số hóa đơn cho thuế GTGT" });
    expect(firstIssue(vat({ invoiceNo: "x".repeat(61) }))).toMatchObject({ message: "Số hóa đơn tối đa 60 ký tự" });
    expect(firstIssue(vat({ invoiceNo: null }))).toMatchObject({ path: ["vat", "invoiceNo"] });
    expect(firstIssue(vat({ rate: 0.08 }))).toMatchObject({ path: ["vat"] }); // không nhận trường lạ
  });

  it("thiếu khóa vat (trang cũ) bị từ chối thay vì ngầm không ghi thuế", () => {
    const withoutVat: Record<string, unknown> = payload();
    delete withoutVat.vat;
    expect(firstIssue(withoutVat)).toMatchObject({ path: ["vat"] });
  });
});
