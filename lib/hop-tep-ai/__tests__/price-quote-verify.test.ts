/**
 * Đối chiếu số in của một dòng báo giá bằng số nguyên lớn: SL × ĐG × (1 − CK) so với thành tiền in (sau CK, hoặc
 * thành tiền khi không in cột sau CK), dung sai max(1 đồng, SL × 0,5 đồng); giá trước VAT tính chính xác, kể cả theo
 * thành tiền in ÷ SL. Không hàm nào ném lỗi với bất kỳ số nào AI chép lại.
 */
import { describe, expect, it } from "vitest";
import {
  checkQuoteNumbers, preVatUnitPrice, quoteAmountMatches, usableCheckNumber, usableQuantity, type QuoteCheckNumbers,
} from "../price-quote-verify";
import type { QuoteVatChoice } from "../price-quote-draft";

const VAT8 = { included: true, rate: 8 } as const;
const NO_VAT = { included: false } as const;
const nums = (qty: number, price: number, discount: number, amountAfter: number | null, amount: number | null = null): QuoteCheckNumbers => ({
  qty, price, discount, amount, amountAfter,
});

describe("usableCheckNumber / usableQuantity", () => {
  it("hữu hạn, ≥ 0, < 1e15; SL > 0 và tối đa 6 chữ số thập phân", () => {
    expect([0, 1.5, 999_999_999_999_999].map(usableCheckNumber)).toEqual([true, true, true]);
    expect([null, Number.NaN, -1, 1e15, Number.POSITIVE_INFINITY].map(usableCheckNumber)).toEqual([false, false, false, false, false]);
    expect([1, 12.5, 0.001, 1.2345, 0.000001].map(usableQuantity)).toEqual([true, true, true, true, true]);
    expect([0, -5, 0.0000001, 1.0000005, null, Number.NaN].map(usableQuantity)).toEqual([false, false, false, false, false, false]);
  });
});

describe("quoteAmountMatches — dung sai max(1, SL × 0,5) tính bằng số nguyên lớn", () => {
  it("dòng thật 70 × 59.292, CK 18 %: lệch 0,2 khớp; tới đúng ngưỡng 35", () => {
    expect(quoteAmountMatches(70, 59_292, 18, 3_403_361)).toBe(true);
    expect(quoteAmountMatches(70, 59_292, 18, 3_403_395)).toBe(true); // 34,2
    expect(quoteAmountMatches(70, 59_292, 18, 3_403_396)).toBe(false); // 35,2
    expect(quoteAmountMatches(70, 59_293, 18, 3_403_361)).toBe(false); // ĐG đọc nhầm: 57,2
  });

  it("bẫy số thực: 2 × 1.025 × 0,82 = 1.681 (số thực ra 1681,0000000000002)", () => {
    expect([1_680, 1_682, 1_679].map((a) => quoteAmountMatches(2, 1_025, 18, a))).toEqual([true, true, false]);
  });

  it("ngưỡng sàn 1 đồng; SL lẻ; NCC làm tròn đơn giá trước khi nhân", () => {
    expect([901, 902].map((a) => quoteAmountMatches(1, 1_000, 10, a))).toEqual([true, false]);
    expect([12_500_006, 12_500_007].map((a) => quoteAmountMatches(12.5, 1_000_000, 0, a))).toEqual([true, false]);
    expect([279_333, 279_450, 270_000].map((a) => quoteAmountMatches(450, 757, 18, a))).toEqual([true, true, false]);
  });

  it("số ngoài miền → null, không ném lỗi", () => {
    expect(quoteAmountMatches(1e21, 1, 0, 1)).toBeNull();
    expect(quoteAmountMatches(1, -5, 0, 1)).toBeNull();
    expect(quoteAmountMatches(1, 5, 120, 1)).toBeNull();
    expect(quoteAmountMatches(1, 5, 0, Number.NaN)).toBeNull();
  });
});

describe("checkQuoteNumbers — bậc thang đối chiếu", () => {
  it("có thành tiền sau CK: khớp → match/after; lệch → mismatch/after (CK của thành tiền = 0)", () => {
    expect(checkQuoteNumbers(nums(70, 59_292, 18, 3_403_361))).toEqual({ status: "match", against: "after" });
    expect(checkQuoteNumbers(nums(360, 95_148, 18, 28_000_000, 34_000_000))).toEqual({
      status: "mismatch", against: "after", computed: 28_087_689.6, printed: 28_000_000, amountDiscount: 0,
    });
  });

  it("chỉ có thành tiền: CK 0 khớp → match/gross; CK > 0 khớp SL × ĐG → listOnly", () => {
    expect(checkQuoteNumbers(nums(2, 1_080, 0, null, 2_160))).toEqual({ status: "match", against: "gross" });
    expect(checkQuoteNumbers(nums(1, 1_000, 10, null, 1_000))).toEqual({ status: "listOnly" });
  });

  it("cột «Thành tiền» thực ra đã trừ CK → match/after", () => {
    expect(checkQuoteNumbers(nums(10, 100_000, 10, null, 900_000))).toEqual({ status: "match", against: "after" });
  });

  it("thành tiền không khớp cả hai → mismatch/gross, CK của thành tiền = CK in", () => {
    expect(checkQuoteNumbers(nums(1, 1_000, 10, null, 1_200))).toEqual({
      status: "mismatch", against: "gross", computed: 1_000, printed: 1_200, amountDiscount: 10,
    });
  });

  it("không in thành tiền nào / thành tiền không dùng được → unverifiable", () => {
    expect(checkQuoteNumbers(nums(1, 1_000, 10, null, null))).toEqual({ status: "unverifiable", reason: "không in thành tiền" });
    expect(checkQuoteNumbers(nums(1, 1_000, 10, Number.NaN, -5))).toEqual({ status: "unverifiable", reason: "không in thành tiền" });
    expect(checkQuoteNumbers(nums(1, 1_000, 0, 1e21, 1_000))).toEqual({ status: "match", against: "gross" });
  });

  it("đầu vào ngoài miền → unverifiable, không ném lỗi", () => {
    for (const bad of [nums(0.0000001, 1_000, 0, 1_000), nums(1, 1e21, 0, 1_000), nums(1, 1_000, 120, 1_000), nums(-1, 1_000, 0, 1_000)]) {
      expect(checkQuoteNumbers(bad).status).toBe("unverifiable");
    }
  });
});

describe("preVatUnitPrice — thêm `per` (chia cho SL), kiểm miền số", () => {
  it("giá cũ giữ nguyên", () => {
    expect(preVatUnitPrice(95_148, 18, VAT8)).toBe(72_242);
    expect(preVatUnitPrice(59_292, 18, VAT8)).toBe(45_018);
    expect(preVatUnitPrice(59_292, 18, { included: true, rate: 10 })).toBe(44_199);
    expect(preVatUnitPrice(59_292, 18, NO_VAT)).toBe(48_619);
  });

  it("theo thành tiền in ÷ SL: chia VAT trước khi làm tròn (72.016, không phải 72.017)", () => {
    expect(preVatUnitPrice(28_000_000, 0, VAT8, 360)).toBe(72_016);
    expect(preVatUnitPrice(28_000_000, 0, NO_VAT, 360)).toBe(77_778);
    expect(preVatUnitPrice(28_000_000, 0, { included: true, rate: 5 }, 360)).toBe(74_074);
    expect(preVatUnitPrice(28_000_000, 0, { included: true, rate: 10 }, 360)).toBe(70_707);
    expect(preVatUnitPrice(1_200, 10, VAT8, 1)).toBe(1_000);
    expect(preVatUnitPrice(747_079, 0, NO_VAT, 70)).toBe(10_673);
  });

  it("số ngoài miền hoặc SL quá nhỏ → null, không ném lỗi", () => {
    expect(preVatUnitPrice(1_000, 0, VAT8, 0.0000001)).toBeNull();
    expect(preVatUnitPrice(1_000, 0, VAT8, 0)).toBeNull();
    expect(preVatUnitPrice(1e21, 0, VAT8)).toBeNull();
    expect(preVatUnitPrice(-0.5, 0, NO_VAT)).toBeNull();
    expect(preVatUnitPrice(1_000, 120, NO_VAT)).toBeNull();
    expect(preVatUnitPrice(Number.NaN, 0, NO_VAT)).toBeNull();
    for (const rate of [Number.NaN, Number.POSITIVE_INFINITY, -8, 120]) {
      expect(preVatUnitPrice(1_000, 0, { included: true, rate } as unknown as QuoteVatChoice)).toBeNull();
    }
  });
});
