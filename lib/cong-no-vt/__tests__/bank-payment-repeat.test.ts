/** Unit: luật "khoản nhập tay lặp lại khoản đã ghi từ sổ ngân hàng" và câu hỏi cho người nhập. Số liệu giả. */
import { describe, expect, it } from "vitest";
import {
  describeBankRepeats, newBankRepeats, repeatsBankPayment, type BankPaymentRow, type PaymentFacts,
} from "@/lib/cong-no-vt/bank-payment-repeat";

const dayOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const AMOUNT = 7_770_000;
const bank = (over: Partial<BankPaymentRow> = {}): BankPaymentRow => ({
  ledgerId: 50, batchId: 3, projectCode: "CT-1", supplierId: 1, day: dayOf("2026-11-18"), tt: AMOUNT, hd: AMOUNT, ...over,
});
const manual = (over: Partial<PaymentFacts> = {}): PaymentFacts => ({ supplierId: 1, day: dayOf("2026-11-18"), tt: AMOUNT, hd: 0, ...over });

describe("repeatsBankPayment", () => {
  it("cùng NCC, cùng số tiền, lệch tới 10 ngày (hai phía) là lặp; 11 ngày thì không", () => {
    for (const iso of ["2026-11-18", "2026-11-08", "2026-11-28"]) expect(repeatsBankPayment(manual({ day: dayOf(iso) }), bank())).toBe(true);
    for (const iso of ["2026-11-07", "2026-11-29"]) expect(repeatsBankPayment(manual({ day: dayOf(iso) }), bank())).toBe(false);
  });

  it("so số tiền TT hoặc HĐ, kể cả khi ghi lệch phía", () => {
    expect(repeatsBankPayment(manual({ tt: 0, hd: AMOUNT }), bank({ hd: 0 }))).toBe(true);
    expect(repeatsBankPayment(manual({ tt: 1, hd: AMOUNT }), bank({ tt: 0 }))).toBe(true);
  });

  it("khác NCC hoặc khác số tiền thì không; phía bằng 0 không bao giờ làm hai khoản trùng nhau", () => {
    expect(repeatsBankPayment(manual({ supplierId: 2 }), bank())).toBe(false);
    expect(repeatsBankPayment(manual({ tt: AMOUNT + 1 }), bank())).toBe(false);
    expect(repeatsBankPayment(manual({ tt: 5, hd: 0 }), bank({ hd: 0 }))).toBe(false);
    expect(repeatsBankPayment(manual({ tt: 0, hd: 0 }), bank({ hd: 0 }))).toBe(false);
  });
});

describe("newBankRepeats", () => {
  it("dòng mới: mọi khoản ngân hàng bị lặp; không phải thanh toán thì không", () => {
    const rows = [bank(), bank({ ledgerId: 51, day: dayOf("2026-11-20") }), bank({ ledgerId: 52, supplierId: 2 })];
    expect(newBankRepeats({ id: null, before: null, after: manual() }, rows).map((r) => r.ledgerId)).toEqual([50, 51]);
    expect(newBankRepeats({ id: null, before: null, after: null }, rows)).toEqual([]);
  });

  it("sửa: hỏi khi lần sửa làm dòng thành trùng, không hỏi lại dòng đã trùng từ trước", () => {
    const write = (before: PaymentFacts | null) => newBankRepeats({ id: 9, before, after: manual() }, [bank()]);
    expect(write(null)).toHaveLength(1); // lấy hàng đổi thành thanh toán
    expect(write(manual({ tt: 1 }))).toHaveLength(1);
    expect(write(manual({ day: dayOf("2026-10-30") }))).toHaveLength(1);
    expect(write(manual())).toEqual([]);
  });

  it("đã trùng một khoản, sửa thành trùng thêm khoản khác thì chỉ hỏi khoản mới", () => {
    const other = bank({ ledgerId: 60, tt: 5_000_000, hd: 5_000_000 });
    expect(newBankRepeats({ id: 9, before: manual(), after: manual({ hd: 5_000_000 }) }, [bank(), other]).map((r) => r.ledgerId)).toEqual([60]);
  });
});

describe("describeBankRepeats", () => {
  it("ghi một dòng: nêu khoản đang nhập và khoản đã có (ngày, số tiền, công trình, lô, dòng sổ)", () => {
    const text = describeBankRepeats([{ bank: bank(), rowNos: [1] }], manual({ day: dayOf("2026-11-20") }), 0);
    expect(text).toContain("Khoản đang nhập (ngày 20/11/2026, 7.770.000 đ)");
    expect(text).toContain("• ngày 18/11/2026, 7.770.000 đ, công trình CT-1 (lô #3, dòng sổ #50)");
    expect(text).not.toContain("khoản nữa");
  });

  it("dán nhiều dòng: nêu mọi dòng trùng cùng một khoản, và còn bao nhiêu khoản sẽ hỏi tiếp", () => {
    const text = describeBankRepeats([{ bank: bank({ tt: 0, projectCode: null }), rowNos: [2, 5] }], null, 3);
    expect(text).toContain("• Dòng 2, 5 trùng: ngày 18/11/2026, 7.770.000 đ (lô #3");
    expect(text).toContain("Còn 3 khoản nữa, sẽ hỏi tiếp");
  });

  it("TT và HĐ của khoản đã có khác nhau thì nêu cả hai, để thấy phía nào trùng", () => {
    expect(describeBankRepeats([{ bank: bank({ hd: 8_000_000 }), rowNos: [1] }], manual({ tt: 8_000_000 }), 0))
      .toContain("• ngày 18/11/2026, TT 7.770.000 đ, HĐ 8.000.000 đ, công trình CT-1");
  });
});
