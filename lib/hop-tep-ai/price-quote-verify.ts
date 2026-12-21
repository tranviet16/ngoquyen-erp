/**
 * Đối chiếu số in của một dòng báo giá NCC, tính bằng số nguyên lớn (không qua số thực: 2 × 1.025 × 0,82 bằng số thực
 * ra 1681,0000000000002, nên phép so "lệch ≤ 1" bằng số thực báo lệch sai đúng ở ngưỡng):
 *   - SL × ĐG × (1 − CK) "khớp" thành tiền in khi lệch ≤ max(1 đồng, SL × 0,5 đồng) — phần SL × 0,5 cho NCC làm tròn
 *     đơn giá sau CK tới đồng rồi mới nhân SL;
 *   - bậc thang trạng thái (`checkQuoteNumbers`): có thành tiền sau CK thì so với nó; không có thì so thành tiền với
 *     SL × ĐG, rồi với SL × ĐG × (1 − CK) (phiếu chỉ in cột "Thành tiền" mà cột đó đã trừ CK);
 *   - giá trước VAT, sau CK (`preVatUnitPrice`), kể cả theo thành tiền in chia SL (`per`) — chia VAT trước rồi mới làm
 *     tròn (77.778 ÷ 1,08 = 72.017 là sai, đúng là 72.016).
 *
 * Số AI chép có thể là bất kỳ gì (SL tí hon, số 22 chữ số, số âm): mọi hàm ở đây tự kiểm miền số và trả `null` /
 * `unverifiable` thay vì ném lỗi — hàm ném lỗi lúc render làm sập cả trang duyệt, mà kết quả đọc đã lưu nên tệp không
 * bao giờ duyệt được.
 *
 * Module lá, thuần, dùng được ở client và server; chỉ `import type` từ bản nháp (không vòng import lúc chạy).
 */

import type { QuoteVatChoice } from "./price-quote-draft";

/** Số lớn nhất đưa vào phép tính (cột Decimal(18, x) < 1e16, chừa biên); từ đây trở lên coi như không đọc được. */
export const MAX_CHECK_NUMBER = 1e15;
/**
 * SL tối đa 6 chữ số thập phân — đúng độ chính xác của `scaled()` (10^6), nên phép so vẫn đúng tuyệt đối. Dòng chứng
 * từ báo giá chỉ lưu SL tới 3 chữ số (`quoteLineQuantity`), nhưng đó là chuyện lưu, không phải chuyện đối chiếu: SL
 * "1,2345" vẫn phải được so để dòng lệch không lặng lẽ tự điền giá.
 */
export const QUANTITY_DECIMALS = 6;

// Hằng số nguyên lớn dựng bằng BigInt() — tsconfig nhắm ES2017, không dùng được literal `1n`.
const SCALE = BigInt(1_000_000);
const HUNDRED = BigInt(100);
const TWO = BigInt(2);
const ZERO = BigInt(0);
const ONE_HUNDRED_SCALED = HUNDRED * SCALE;

/** Hữu hạn, ≥ 0, < `MAX_CHECK_NUMBER`: mọi số vào `scaled()` phải qua đây. */
export function usableCheckNumber(n: number | null): n is number {
  return n !== null && Number.isFinite(n) && n >= 0 && n < MAX_CHECK_NUMBER;
}

/** SL dùng được: `usableCheckNumber`, > 0 và tối đa `QUANTITY_DECIMALS` chữ số thập phân. */
export function usableQuantity(n: number | null): n is number {
  return usableCheckNumber(n) && n > 0 && Number(n.toFixed(QUANTITY_DECIMALS)) === n;
}

/** %CK / thuế suất dùng được: `usableCheckNumber` và ≤ 100. */
function usablePercent(n: number | null): n is number {
  return usableCheckNumber(n) && n <= 100;
}

/** Số đã qua `usableCheckNumber` (tối đa 6 chữ số thập phân) → số nguyên lớn nhân 10^6. */
function scaled(n: number): bigint {
  const [int, frac = ""] = n.toFixed(6).split(".");
  return BigInt(int) * SCALE + BigInt(frac.padEnd(6, "0"));
}

/** Làm tròn nửa lên `num ÷ den` (cả hai > 0 hoặc tử = 0). */
function roundHalfUp(num: bigint, den: bigint): bigint {
  return (TWO * num + den) / (TWO * den);
}

/** Số cần cho phép đối chiếu một dòng (đã đọc từ chữ in). */
export interface QuoteCheckNumbers {
  qty: number;
  price: number;
  /** %CK dùng để tính (không in = 0). */
  discount: number;
  /** Thành tiền in (trước CK theo quy định của prompt); null = không in. */
  amount: number | null;
  /** Thành tiền sau CK in; null = không in. */
  amountAfter: number | null;
}

/**
 * Trạng thái đối chiếu của một dòng:
 *   - `match`: thành tiền in khớp — `after` khi khớp SL × ĐG × (1 − CK) (cột sau CK, hoặc cột "Thành tiền" đã trừ
 *     CK), `gross` khi khớp SL × ĐG và CK = 0;
 *   - `listOnly`: thành tiền in khớp SL × ĐG nhưng %CK > 0 không có số nào để đối chiếu;
 *   - `mismatch`: lệch — `computed` là số tính (thành tiền sau CK hoặc SL × ĐG), `printed` số in, `amountDiscount` %CK
 *     phải trừ khỏi số in để ra giá sau CK (0 với thành tiền sau CK, CK in với thành tiền);
 *   - `unverifiable`: thiếu số để so, kèm lý do.
 */
export type QuoteLineCheck =
  | { status: "match"; against: "after" | "gross" }
  | { status: "listOnly" }
  | { status: "mismatch"; against: "after" | "gross"; computed: number; printed: number; amountDiscount: number }
  | { status: "unverifiable"; reason: string };

/** `qty × price × (100 − discount)` nhân 10^18 (ba thừa số đều nhân 10^6). */
function scaledLineAmount(qty: number, price: number, discountPercent: number): bigint {
  return scaled(qty) * scaled(price) * (ONE_HUNDRED_SCALED - scaled(discountPercent));
}

/**
 * SL × ĐG × (1 − CK) khớp số in: 2·|qty·price·(100 − d) − 100·printed| ≤ max(200, 100·qty), tính bằng số nguyên lớn
 * đã nhân 10^6. Số ngoài miền → null (không ném lỗi).
 */
export function quoteAmountMatches(qty: number, price: number, discountPercent: number, printed: number): boolean | null {
  if (!usableCheckNumber(qty) || !usableCheckNumber(price) || !usablePercent(discountPercent) || !usableCheckNumber(printed)) return null;
  const s2 = SCALE * SCALE;
  const diff = scaledLineAmount(qty, price, discountPercent) - HUNDRED * scaled(printed) * s2;
  const lhs = TWO * (diff < ZERO ? -diff : diff);
  const floor = TWO * HUNDRED * s2 * SCALE;
  const perUnit = HUNDRED * scaled(qty) * s2;
  return lhs <= (floor > perUnit ? floor : perUnit);
}

/** SL × ĐG × (1 − CK) làm tròn tới 0,01 đồng (chỉ để hiện cho người duyệt). */
function lineAmount(qty: number, price: number, discountPercent: number): number {
  const cents = roundHalfUp(scaledLineAmount(qty, price, discountPercent), SCALE * SCALE * SCALE);
  return Number(cents) / 100;
}

/**
 * Trạng thái đối chiếu theo bậc thang: (1) có thành tiền sau CK → so với SL × ĐG × (1 − CK); (2) chỉ có thành tiền →
 * khớp SL × ĐG thì `match/gross` (CK 0) hoặc `listOnly`, không thì khớp SL × ĐG × (1 − CK) là cột đã trừ CK
 * (`match/after`), không khớp cả hai → `mismatch/gross`; (3) không in thành tiền → `unverifiable`. Thành tiền không
 * dùng được (NaN, âm, quá lớn) coi như không in. Tự kiểm SL, ĐG, %CK và trả `unverifiable` thay vì ném lỗi.
 */
export function checkQuoteNumbers(n: QuoteCheckNumbers): QuoteLineCheck {
  const { qty, price, discount } = n;
  if (!usableQuantity(qty) || !usableCheckNumber(price) || !usablePercent(discount)) {
    return { status: "unverifiable", reason: "số in không dùng được" };
  }
  if (usableCheckNumber(n.amountAfter)) {
    return quoteAmountMatches(qty, price, discount, n.amountAfter)
      ? { status: "match", against: "after" }
      : { status: "mismatch", against: "after", computed: lineAmount(qty, price, discount), printed: n.amountAfter, amountDiscount: 0 };
  }
  if (usableCheckNumber(n.amount)) {
    if (quoteAmountMatches(qty, price, 0, n.amount)) return discount === 0 ? { status: "match", against: "gross" } : { status: "listOnly" };
    // Phiếu PDF / ảnh in ĐG | %CK | Thành tiền mà "Thành tiền" đã trừ CK (prompt vẫn đặt cột đó vào thành tiền).
    if (discount > 0 && quoteAmountMatches(qty, price, discount, n.amount)) return { status: "match", against: "after" };
    return { status: "mismatch", against: "gross", computed: lineAmount(qty, price, 0), printed: n.amount, amountDiscount: discount };
  }
  return { status: "unverifiable", reason: "không in thành tiền" };
}

/**
 * Giá trước VAT, sau chiết khấu, làm tròn nửa lên tới đồng: `price × (100 − discount) ÷ (per × (100 + VAT))` (VAT = 0
 * khi giá in chưa gồm VAT; `per` = 1, hoặc SL khi `price` là thành tiền in). Số ngoài miền, %CK hoặc VAT > 100, hay
 * `per` quá nhỏ (0 sau khi nhân 10^6) → null.
 */
export function preVatUnitPrice(price: number, discountPercent: number, vat: QuoteVatChoice, per = 1): number | null {
  const rate = vat.included ? vat.rate : 0;
  if (!usableCheckNumber(price) || !usablePercent(discountPercent) || !usableCheckNumber(per) || !usablePercent(rate)) return null;
  const perScaled = scaled(per);
  if (perScaled === ZERO) return null;
  const num = scaled(price) * (ONE_HUNDRED_SCALED - scaled(discountPercent)) * SCALE;
  const den = SCALE * (ONE_HUNDRED_SCALED + scaled(rate)) * perScaled;
  return Number(roundHalfUp(num, den));
}
