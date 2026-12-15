/**
 * Khóa UNC độc lập tệp: giá trị cố định (đổi cách chuẩn hóa thì test đỏ — khi đó phải tăng phiên bản khóa và tính lại
 * khóa của liên kết đã lưu), cùng UNC ở hai tệp cùng khóa, người nhận / mã tách các dòng giống hệt diễn giải mà không
 * cần thứ tự. Dữ liệu giả.
 */
import { describe, expect, it } from "vitest";
import { bankKeysOf, codeNormOf, descNormOf, type KeyedPayable } from "../bank-reconcile/bank-payment-key";

const row = (over: Partial<KeyedPayable> & Pick<KeyedPayable, "row">): KeyedPayable => ({
  date: "2026-11-03", amount: 12_500_000, desc: "Trả tiền vật tư khu A", payee: "Công ty Mẫu Một", objectCode: "DT01", ...over,
});

describe("khóa UNC", () => {
  it("giá trị cố định", () => {
    const keys = bankKeysOf([
      row({ row: 7 }),
      row({ row: 8, date: "2026-11-04", amount: 3_210_000, desc: "Thanh toán đợt 2", payee: "Người nhận B", objectCode: null }),
      row({ row: 9, date: "2026-11-05", amount: 980_000, desc: "Chi trả NCC", payee: null, objectCode: null }),
    ]);
    expect([...keys]).toEqual([
      [7, "2026-11-03|12500000|00d966d1f8e3451c|1"],
      [8, "2026-11-04|3210000|81cfaee5f78cc6b9|1"],
      [9, "2026-11-05|980000|a265be3ea786bb01|1"],
    ]);
  });

  it("cùng UNC ở hai tệp (khác dòng Excel, khác dòng xung quanh) cùng khóa", () => {
    const a = bankKeysOf([row({ row: 7 }), row({ row: 8, date: "2026-11-01", amount: 1_000_000 })]);
    const b = bankKeysOf([row({ row: 40, date: "2026-10-30", amount: 5_000_000 }), row({ row: 52 })]);
    expect(b.get(52)).toBe(a.get(7));
  });

  it("khoảng trắng và hoa thường trong diễn giải, người nhận, mã không đổi khóa; dấu thì đổi", () => {
    const base = bankKeysOf([row({ row: 1 })]).get(1);
    const spaced = bankKeysOf([row({ row: 1, desc: "  TRẢ tiền   vật tư\tkhu a ", payee: "công ty  MẪU một", objectCode: " dt 01" })]).get(1);
    const accent = bankKeysOf([row({ row: 1, desc: "Tra tien vat tu khu A" })]).get(1);
    expect(spaced).toBe(base);
    expect(accent).not.toBe(base);
    expect(descNormOf("  Á  b ")).toBe("á b");
    expect(codeNormOf(" dt 01 ")).toBe("DT01");
  });

  it("hai dòng giống hệt diễn giải nhưng khác người nhận: khóa khác nhau, không phụ thuộc thứ tự", () => {
    const x = row({ row: 3, payee: "Người nhận B" });
    const y = row({ row: 4, payee: "Người nhận C" });
    const forward = bankKeysOf([x, y]);
    const swapped = bankKeysOf([{ ...y, row: 3 }, { ...x, row: 4 }]);
    expect(forward.get(3)).not.toBe(forward.get(4));
    expect(forward.get(3)!.endsWith("|1")).toBe(true);
    expect(forward.get(4)!.endsWith("|1")).toBe(true);
    expect(swapped.get(4)).toBe(forward.get(3));
    expect(swapped.get(3)).toBe(forward.get(4));
  });

  it("ba dòng giống hệt hoàn toàn: thứ tự 1, 2, 3 theo dòng Excel; thêm dòng khác ngày ở giữa không đổi khóa", () => {
    const same = [row({ row: 30 }), row({ row: 10 }), row({ row: 20 })];
    const keys = bankKeysOf(same);
    expect([keys.get(10), keys.get(20), keys.get(30)].map((k) => k!.split("|")[3])).toEqual(["1", "2", "3"]);
    const withOther = bankKeysOf([...same, row({ row: 15, date: "2026-11-09" })]);
    expect([withOther.get(10), withOther.get(20), withOther.get(30)]).toEqual([keys.get(10), keys.get(20), keys.get(30)]);
  });
});
