/** Dữ liệu ghi phiếu giao hàng từ trang duyệt: nhiều phiếu, ngày từng dòng bắt buộc, thuế GTGT kiểm số và số hóa đơn. */
import { describe, expect, it } from "vitest";
import { DELIVERY_PAYLOAD_INVALID, deliveryCommitSchema, deliveryPayloadErrorMessage } from "../delivery-commit-schema";

const line = (over: Record<string, unknown> = {}) => ({ date: "2026-11-15", itemId: 1, qty: 40, unitPrice: 320_000, totalAmount: 12_800_000, note: null, ...over });
const slip = (over: Record<string, unknown> = {}) => ({
  no: 1, supplierId: 5, projectId: 6, date: "2026-11-23", slipNumber: null, receiverName: null, taxCodeConfirmed: false,
  lines: [line(), line({ date: "2026-11-23", itemId: 2, qty: 127, unitPrice: 65_000, totalAmount: 8_255_000, note: "Đá mạt" })],
  vat: null,
  ...over,
});
const file = (slips: unknown[], over: Record<string, unknown> = {}) => ({
  readToken: "read-1", slips, skipped: [] as number[], countConfirmed: false, targetsConfirmed: false, acks: [] as string[], ...over,
});
/** Câu báo người duyệt thấy; null khi payload hợp lệ. */
const messageOf = (input: unknown) => {
  const r = deliveryCommitSchema.safeParse(input);
  return r.success ? null : deliveryPayloadErrorMessage(r.error, input);
};
const oneSlip = (over: Record<string, unknown>) => file([slip(over)]);
const oneLine = (over: Record<string, unknown>) => oneSlip({ lines: [line(over)] });

describe("deliveryCommitSchema", () => {
  it("nhận ngày riêng của từng dòng; không ghi thuế thì vat = null", () => {
    const r = deliveryCommitSchema.parse(file([slip()]));
    expect(r.slips[0].lines.map((l) => l.date)).toEqual(["2026-11-15", "2026-11-23"]);
    expect(r.slips[0].vat).toBeNull();
  });

  it("ngày dòng bắt buộc, đúng dạng YYYY-MM-DD và có thật", () => {
    const undated: Record<string, unknown> = line();
    delete undated.date;
    expect(messageOf(oneSlip({ lines: [undated] }))).toBe("Dòng 1: Chọn ngày của dòng");
    for (const date of ["", "15/11/2026", "2026-02-30"]) expect(messageOf(oneLine({ date }))).toBe("Dòng 1: Chọn ngày của dòng");
    expect(messageOf(oneSlip({ date: "2026-13-01" }))).toBe("Chọn ngày của phiếu");
  });

  it("thuế GTGT: số thuế > 0, tối đa 2 chữ số thập phân; số hóa đơn bắt buộc, cắt khoảng trắng, tối đa 60 ký tự", () => {
    const ok = deliveryCommitSchema.parse(oneSlip({ vat: { amount: 7_510_000, invoiceNo: "  BBĐC 23/11/2026 " } }));
    expect(ok.slips[0].vat).toEqual({ amount: 7_510_000, invoiceNo: "BBĐC 23/11/2026" });
    const vat = (over: Record<string, unknown>) => messageOf(oneSlip({ vat: { amount: 7_510_000, invoiceNo: "HĐ1", ...over } }));
    expect(vat({ amount: 0 })).toBe("Số thuế GTGT phải > 0");
    expect(vat({ amount: -5 })).toBe("Số thuế GTGT phải > 0");
    expect(vat({ amount: 1.234 })).toBe("Số thuế GTGT tối đa 2 chữ số thập phân");
    expect(vat({ amount: 1e15 })).toBe("Số thuế GTGT quá lớn");
    expect(vat({ invoiceNo: "   " })).toBe("Nhập số hóa đơn cho thuế GTGT");
    expect(vat({ invoiceNo: "x".repeat(61) })).toBe("Số hóa đơn tối đa 60 ký tự");
    expect(vat({ invoiceNo: null })).toBe("Nhập số hóa đơn cho thuế GTGT");
    expect(vat({ rate: 0.08 })).toBe(DELIVERY_PAYLOAD_INVALID); // không nhận trường lạ
  });

  it("thiếu khóa vat bị từ chối thay vì ngầm không ghi thuế; payload của trang mở từ bản cũ nhận câu tải lại trang", () => {
    const withoutVat: Record<string, unknown> = slip();
    delete withoutVat.vat;
    expect(messageOf(file([withoutVat]))).not.toBeNull();
    const oneSlipPage = { date: "2026-11-23", slipNumber: null, receiverName: null, lines: [line()], vat: null, acks: [] };
    expect(messageOf(oneSlipPage)).toBe(DELIVERY_PAYLOAD_INVALID);
    expect(messageOf(null)).toBe(DELIVERY_PAYLOAD_INVALID);
  });

  it("thiếu dấu của lần đọc thì bị từ chối: không ghi khi chưa biết số liệu thuộc lần đọc nào", () => {
    const untagged: Record<string, unknown> = file([slip()]);
    delete untagged.readToken;
    expect(messageOf(untagged)).toBe(DELIVERY_PAYLOAD_INVALID);
  });

  it("mỗi phiếu nêu đúng một lần; bỏ qua hết thì phần ghi mới xét, vì có thể mọi phiếu đều là bản thừa đã xác nhận", () => {
    expect(messageOf(file([slip(), slip({ no: 3 })], { skipped: [2] }))).toBeNull();
    expect(messageOf(file([slip(), slip()]))).toBe("Phiếu 1 được nêu hai lần — tải lại trang");
    expect(messageOf(file([slip()], { skipped: [1] }))).toBe("Phiếu 1 được nêu hai lần — tải lại trang");
    expect(messageOf(file([], { skipped: [1, 2] }))).toBeNull();
  });

  it("tổng số dòng của cả tệp tối đa 100", () => {
    const many = (n: number) => Array.from({ length: n }, () => line());
    expect(messageOf(file([slip({ lines: many(60) }), slip({ no: 2, lines: many(40) })]))).toBeNull();
    expect(messageOf(file([slip({ lines: many(60) }), slip({ no: 2, lines: many(41) })]))).toMatch(/^Cả tệp có 101 dòng, tối đa 100/);
  });
});

describe("deliveryPayloadErrorMessage", () => {
  it("tệp nhiều phiếu nêu phiếu theo số thứ tự, không theo vị trí trong payload", () => {
    const bad = slip({ no: 3, lines: [line(), line({ qty: null })] });
    expect(messageOf(file([slip(), bad], { skipped: [2] }))).toBe("Phiếu 3, dòng 2: Thiếu số lượng");
    expect(messageOf(file([slip({ no: 3, supplierId: null })], { skipped: [1, 2] }))).toBe("Phiếu 3: Chọn NCC");
    expect(messageOf(file([slip(), slip({ no: 2, vat: { amount: 0, invoiceNo: "HĐ1" } })]))).toBe("Phiếu 2: Số thuế GTGT phải > 0");
  });

  it("tệp một phiếu chỉ nêu dòng", () => {
    expect(messageOf(oneLine({ itemId: null }))).toBe("Dòng 1: Chưa gán vật tư");
    expect(messageOf(oneSlip({ lines: [] }))).toBe("Phiếu cần ít nhất một dòng");
  });
});
