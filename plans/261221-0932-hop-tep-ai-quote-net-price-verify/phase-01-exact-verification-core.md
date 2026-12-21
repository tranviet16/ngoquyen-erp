---
phase: 1
title: "Lõi đối chiếu chính xác (thuần, test trước)"
status: completed
priority: P1
effort: "3h"
dependencies: []
---

# Phase 1: Lõi đối chiếu chính xác

## Goal

Mỗi dòng báo giá có một trạng thái đối chiếu tính bằng số nguyên lớn (không qua số thực), giá ghi chỉ tự điền khi trạng thái cho phép, dòng Lệch được giải bằng `priceBasis`; giao diện chưa đổi.

## Context

- Contract: `plans/reports/brainstorm-261221-1625-hop-tep-ai-quote-net-price-verify.md`.
- Bằng chứng và tổng hợp debate: `reports/debate-evidence-packet.md`, `reports/planner-debate-candidate-{1,2,3}.md`.
- Vị trí hiện tại trong `lib/hop-tep-ai/price-quote-draft.ts` (354 dòng): `QuoteDraftLine` 45-66, `discountOf` 112-115, `arithmetic` 118-127 và `scoreLines` 140-150 (KHÔNG đổi — chọn kiểu số dựa vào đây), BigInt `SCALE`/`scaled`/`preVatUnitPrice` 182-200, `computedQuotePrice` 203-209, `quotePriceText` 212-216, `quotePriceValue` 219-222, `quoteLineProblems` 233-255, `quoteLineWarnings` 258-271 (cảnh báo net ở 269), `quoteTotalWarning` 274-286, dựng dòng 347-350.
- Bẫy số thực đã kiểm bằng node: `2 × 1025 × (1 − 18/100)` = 1681,0000000000002, nên phép so "lệch ≤ 1" bằng số thực báo Lệch sai ở đúng ngưỡng.
- Ba bẫy của `scaled()` (`price-quote-draft.ts:187-190`, đã kiểm bằng node): `scaled(0,0000001)` = 0 nên chia cho 0 ném `RangeError`; số ≥ 1e21 cho `toFixed(6)` = "1e+21" và `BigInt` ném `SyntaxError`; `scaled(-0,5)` = +500000 (mất dấu). Bộ đọc số không chặn cỡ (`lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number.ts:18`, `:55`). Hàm ném lỗi lúc render làm `app/global-error.tsx` thay cả ứng dụng (không có `error.tsx` theo route), và tệp không bao giờ duyệt được vì kết quả đọc đã lưu. <!-- Red Team: BigInt guards outside quoteLineCheck — 2026-12-21 -->
- Prompt đặt mọi cột có tiêu đề "Thành tiền" vào `amount` (trước CK) (`lib/hop-tep-ai/extract/price-quote-extract-prompt.ts:37`), kể cả khi cột đó thực ra đã trừ CK. <!-- Red Team: gross-only after-discount column — 2026-12-21 -->
- Fixture tệp #11 (18 dòng thật, giá 8% đã tính bằng số nguyên): `reports/fixture-inbox-file-11-quote-lines.json`. Không cần đụng DB production để lấy lại.

## Files

- Create `lib/hop-tep-ai/price-quote-verify.ts` — module lá, thuần, chỉ `import type` từ `./price-quote-draft` (không vòng import lúc chạy).
- Create `lib/hop-tep-ai/__tests__/price-quote-verify.test.ts`.
- Modify `lib/hop-tep-ai/price-quote-draft.ts`.
- Modify `lib/hop-tep-ai/__tests__/price-quote-draft.test.ts`.
- Create `lib/hop-tep-ai/__tests__/fixtures/quote-lines-file-11.ts` — 18 dòng của tệp #11 chép từ `reports/fixture-inbox-file-11-quote-lines.json` (bỏ tên NCC), kèm mảng giá 8% kỳ vọng.

## Design

```ts
// price-quote-verify.ts
export const MAX_CHECK_NUMBER = 1e15;
/** Hữu hạn, ≥ 0, < MAX_CHECK_NUMBER: mọi số vào `scaled()` phải qua đây. */
export function usableCheckNumber(n: number | null): n is number;
/** SL dùng được: `usableCheckNumber`, > 0 và tối đa 3 chữ số thập phân (như `QUANTITY_DECIMALS`, cột Decimal(18,3)). */
export function usableQuantity(n: number | null): n is number;
export interface QuoteCheckNumbers { qty: number; price: number; discount: number; amount: number | null; amountAfter: number | null }
export type QuoteLineCheck =
  | { status: "match"; against: "after" | "gross" }          // "after" gồm cả G khớp SL × ĐG × (1 − CK)
  | { status: "listOnly" }                                   // khớp ĐG, %CK chưa đối chiếu
  | { status: "mismatch"; against: "after" | "gross"; computed: number; printed: number; amountDiscount: number }
  | { status: "unverifiable"; reason: string };
/** 2·|qty·price·(100 − d) − 100·printed| ≤ max(200, 100·qty), tính bằng BigInt đã nhân 10^6. Số ngoài miền → null (không ném lỗi). */
export function quoteAmountMatches(qty: number, price: number, discountPercent: number, printed: number): boolean | null;
export function checkQuoteNumbers(n: QuoteCheckNumbers): QuoteLineCheck;
/** Chuyển nguyên từ draft, thêm `per`: round½↑(price × (100 − d) ÷ (per × (100 + VAT))). Số ngoài miền hoặc `scaled(per)` = 0 → null. */
export function preVatUnitPrice(price: number, discountPercent: number, vat: QuoteVatChoice, per?: number): number | null;

// price-quote-draft.ts
export type QuotePriceBasis = "list" | "amount";
QuoteDraftLine.priceBasis: QuotePriceBasis | null;   // chỉ ở trình duyệt, không gửi lên; server dựng = null
export const QUOTE_MISMATCH_PROBLEM = "số in lệch — chọn giá";
export function quoteLineCheck(l: LineCells): QuoteLineCheck;
export function amountBasisPrice(l: LineCells, vat: QuoteVatChoice): number | null;
export function quoteLinePrice(l: QuoteDraftLine, vat: QuoteVatChoice | null): number | null;
export type QuoteTotalCheck = { status: "match" | "mismatch"; sum: number; printed: number } | { status: "unknown"; missingLines: number[] }; // sum đã làm tròn tới đồng
export function quoteTotalCheck(lines: readonly QuoteDraftLine[], printedTotal: number | null): QuoteTotalCheck | null; // thay quoteTotalWarning
```

Bậc thang của `checkQuoteNumbers` (điều kiện vào: `usableQuantity(qty)`, `usableCheckNumber(price)`, 0 ≤ discount ≤ 100; A / G không qua `usableCheckNumber` coi như không in). Hàm tự kiểm lại điều kiện vào và trả `unverifiable` thay vì ném lỗi:
1. Có thành tiền sau CK (A): so SL × ĐG × (1 − CK) với A. Khớp → `match/after`; không → `mismatch/after`, `amountDiscount = 0`.
2. Không có A, có thành tiền (G):
   - G khớp SL × ĐG: CK = 0 → `match/gross`; CK > 0 → `listOnly`.
   - Không khớp, CK > 0 và G khớp SL × ĐG × (1 − CK) → `match/after`: cột "Thành tiền" của phiếu này thực ra đã trừ CK (biến thể PDF / ảnh in ĐG | %CK | Thành tiền). Không có bước này thì mọi dòng có CK bị Lệch và nút theo thành tiền trừ CK hai lần (10 × 100.000, CK 10, G 900.000 → 75.000 thay vì 83.333), trong khi hôm nay dòng đó vẫn điền đúng. <!-- Red Team: gross-only after-discount column — 2026-12-21 -->
   - Không khớp cả hai → `mismatch/gross`, `amountDiscount = CK` (coi G là trước CK đúng như prompt quy định).
3. Không có cả hai → `unverifiable`, lý do "không in thành tiền".

## Tasks & Steps

1. [ ] Viết test trước (đỏ) cho bảng test dưới đây. Ca số học thuần vào `price-quote-verify.test.ts`, ca chữ / lỗi / cảnh báo / tổng vào test draft.
2. [ ] Chuyển `SCALE`/`HUNDRED`/`TWO`/`scaled`/`preVatUnitPrice` (draft 182-200) sang module lá, giữ chú thích "tsconfig ES2017, không dùng literal `1n`". Thêm tham số `per` (mặc định 1): `den = SCALE·(100·SCALE + scaled(VAT))·scaled(per)`, tử số nhân thêm `SCALE` cho cân. Kiểm miền ngay trong hàm: `price`, `discountPercent`, `per` không qua `usableCheckNumber` hoặc `scaled(per)` = 0 → `null` (giá trị cũ của `computedQuotePrice` khi đầu vào hỏng vẫn là `null`). Draft: `import { checkQuoteNumbers, preVatUnitPrice, quoteAmountMatches, MAX_CHECK_NUMBER, type QuoteLineCheck } from "./price-quote-verify"` và `export { preVatUnitPrice }` để chỗ đang import (test draft dòng 9) không vỡ.
3. [ ] Viết `usableCheckNumber`, `usableQuantity`, `quoteAmountMatches` (đầu vào ngoài miền → `null`) và `checkQuoteNumbers` theo bậc thang trên, chú thích tiếng Việt. Không hàm xuất ra nào của module lá được ném lỗi với bất kỳ `number` nào.
4. [ ] Trong draft:
   - Thêm `priceBasis` vào `QuoteDraftLine` (có doc comment), `priceBasis: null` ở chỗ dựng dòng (347-350).
   - `quoteLineCheck`: dùng `usableCheckNumber` / `usableQuantity` của module lá. Trả `unverifiable` kèm lý do trước khi gọi `checkQuoteNumbers`: "không đọc được giá in" (gồm giá âm hoặc quá lớn), "%CK không dùng được" (`discountOf` null), "không in SL", "SL phải > 0", "SL quá 3 chữ số thập phân". A / G không dùng được (NaN, âm, quá lớn) coi như không in; cảnh báo "không đọc được …" hiện có vẫn giữ.
   - `amountBasisPrice(l, vat)`: chỉ khi `mismatch` → `preVatUnitPrice(printed, amountDiscount, vat, qty)`; `null` hoặc ≥ `MAX_QUOTE_PRICE` → null. Không bao giờ làm tròn trước rồi mới chia VAT (77.778 ÷ 1,08 = 72.017 là sai; đúng là 72.016).
   - `quoteLinePrice(l, vat)`: `vat` null → null. `mismatch`: basis null → null, `"list"` → `computedQuotePrice`, `"amount"` → `amountBasisPrice`. Trạng thái khác → `computedQuotePrice`, bỏ qua `priceBasis`.
   - `quotePriceText`: `priceEdit` thắng; không thì `quoteLinePrice` → `formatPlain`, null → "". `quotePriceValue` giữ nguyên thân hàm.
   - `quoteLineProblems`: khi `priceEdit === null && priceBasis === null` và dòng `mismatch` → đẩy `QUOTE_MISMATCH_PROBLEM` (kể cả khi `vat` null) và bỏ qua nhánh "chưa có giá ghi". Các nhánh khác giữ nguyên.
   - `quoteLineWarnings`: xóa cảnh báo net (269). Cảnh báo gross chỉ hiện khi A, SL, ĐG và G đều dùng được và `quoteAmountMatches(qty, price, 0, amount) === false` (`null` → không cảnh báo). Cùng ngưỡng với trạng thái, tránh dòng vừa "Khớp" vừa bị cảnh báo vàng; khi không có A thì phép so gross chính là trạng thái nên không cảnh báo lặp. Hàm này chạy mỗi lần render dòng (`price-quote-line-row.tsx:33`), nên không được ném lỗi với bất kỳ số nào. `arithmetic` và `scoreLines` giữ nguyên từng byte. <!-- Red Team: BigInt guards outside quoteLineCheck — 2026-12-21 -->
   - Đổi `quoteTotalWarning` thành `quoteTotalCheck`: giữ cách cộng và dung sai `ROUNDING_TOLERANCE × số dòng`; làm tròn `sum` tới đồng ngay trong hàm (thay `Math.round(sum)` cũ ở dòng 285); dòng không có A cũng không tính được SL × ĐG × (1 − CK) → `unknown` kèm số dòng (từ 1). Câu chữ hiển thị chuyển sang trang (Phase 3), hàm chỉ trả dữ liệu. Tổng không bao giờ nâng trạng thái từng dòng. <!-- Red Team: T23 rounding — 2026-12-21 -->
   - Sửa chú thích đầu file (dòng 6-7 "kiểm số học, chỉ cảnh báo").
5. [ ] Cập nhật test draft: import (9-10), test 77-78 sang `quoteTotalCheck`, test 160-168 (xem bảng), giữ nguyên các test 64-73, 121-137, 139-157.

## Test matrix (số đã kiểm bằng BigInt / node)

| # | Đầu vào (SL, ĐG, CK, thành tiền) | Kỳ vọng |
|---|---|---|
| T1 | 70, 59.292, 18, A 3.403.361 | `match/after` (lệch đúng 0,2 ≤ 35); giá ghi VAT 8% = **45.018**, VAT 10% = 44.199; cột Giá sau CK = 48.619 |
| T2 | `REAL_LINES` (4 dòng thật, kiểu số Anh) | cả 4 `match`; `computedQuotePrice` VAT 8% vẫn `[72_242, 14_178, 25_344, 574]` |
| T3 | `preVatUnitPrice(95_148, 18, VAT8)` | **72.242** (test hiện có giữ nguyên) |
| T4 | Như T1, A 3.403.395 / 3.403.396 | `match` (34,2) / `mismatch` (35,2) |
| T5 | Như T1, ĐG đọc nhầm 59.293 | `mismatch` (57,2 > 35) |
| T6 | 2, 1.025, 18, A 1.680 / 1.682 / 1.679 | `match` / `match` / `mismatch` — ca bẫy số thực ở ngưỡng |
| T7 | 1, 1.000, 10, A 901 / 902 | `match` / `mismatch` (ngưỡng sàn 1) |
| T8 | 12,5, 1.000.000, 0, A 12.500.006 / 12.500.007 | `match` (6 ≤ 6,25) / `mismatch` |
| T9 | 450, 757, 18; A 279.333 (Excel) / 279.450 (NCC làm tròn đơn giá trước) / 270.000 (làm tròn trăm) | `match` / `match` / `mismatch` |
| T10 | Test cũ 160-168: 360 × 95.148, CK 18, G 34.000.000, A 28.000.000 | `mismatch/after`; cảnh báo chỉ còn "SL × ĐG = 34.253.280, khác thành tiền in 34.000.000"; lỗi `["số in lệch — chọn giá"]`; giá ghi "" ở VAT 8% và khi chưa chọn VAT |
| T11 | T10 + basis `list` | VAT 8% → 72.242; VAT 10% → 70.929; chưa gồm VAT → 78.021 |
| T12 | T10 + basis `amount` | VAT 8% → **72.016** (không phải 72.017); VAT 5% → 74.074; VAT 10% → 70.707; chưa gồm VAT → 77.778; đổi VAT thì giá đổi theo |
| T13 | T12 + `priceEdit: "70.000"` | chữ "70.000", lỗi `[]`; `priceEdit` về null thì quay lại giá theo basis |
| T14 | CK trống, không A, G 2.160 = 2 × 1.080 | `match/gross` |
| T15 | CK 10, không A, G 1.000 = 1 × 1.000 | `listOnly`; giá ghi VAT 8% = 833 |
| T16 | CK 10, không A, G 1.200 (≠ 1 × 1.000, ≠ 1 × 1.000 × 0,9) | `mismatch/gross`, `amountDiscount` 10; basis `amount` VAT 8% → 1.000; số như in trên nút = G × (1 − CK) ÷ SL = 1.080 (nhãn ghi đúng công thức này) |
| T16b | 10, 100.000, CK 10, không A, G 900.000 (cột "Thành tiền" đã trừ CK) | `match/after`; giá ghi VAT 8% = **83.333** (không phải 75.000) |
| T17 | Dòng ĐG 95.148, CK 18 với SL "" / "0" / "-5" / "x" | `unverifiable` kèm lý do; giá ghi vẫn điền 72.242 ở VAT 8% |
| T18 | Không in thành tiền nào | `unverifiable` "không in thành tiền"; giá ghi vẫn điền |
| T19 | CK "120" / "x" | `unverifiable`; giá ghi "" như hiện nay; cảnh báo cũ giữ |
| T20 | A "abc", CK 0, G khớp | `match/gross`; cảnh báo "không đọc được thành tiền sau CK in «abc»" giữ |
| T21 | (a) A "1.000.000.000.000.000.000.000"; (b) ĐG như vậy, A dùng được; (c) G như vậy, A dùng được; (d) G "(1.000)" (âm), A dùng được | không hàm nào ném lỗi (`quoteLineCheck`, `quoteLineWarnings`, `quotePriceText`, `amountBasisPrice`). (a) A coi như không in; (b) `unverifiable` "không đọc được giá in", không cảnh báo gross; (c)(d) không cảnh báo gross |
| T22 | AI chép nhầm cột Tiền CK vào A: 70 × 59.292, CK 18, A 747.079 | `mismatch`; Y = 10.673 (số vô lý hiện rõ cho người duyệt) |
| T23 | `quoteTotalCheck` trên `REAL_LINES` với tổng 38.151.339 / 38.151.400 / một dòng không SL và không A; tổng null; bỏ A của một dòng có SL × ĐG × (1 − CK) lẻ (vd. 28.087.689,6) | `{status: "match", sum: 38_151_339}` / `{status: "mismatch", sum: 38_151_339, printed: 38_151_400}` / `unknown [n]` / `null` / `sum` là số nguyên đã làm tròn tới đồng |
| T24 | Mọi ca có giá: `String(quotePriceValue(l, vat))` | khớp regex server `/^\d{1,16}(\.\d{1,2})?$/` (`price-quote-commit.ts:73`) |
| T25 | SL "0,0000001", A in; gọi thẳng `preVatUnitPrice(1_000, 0, VAT8, 0.0000001)` và `quoteAmountMatches(1e21, 1, 0, 1)` | `unverifiable` "SL quá 3 chữ số thập phân", không ném lỗi; `amountBasisPrice` null; hai lời gọi thẳng trả `null` |
| T26 | Fixture tệp #11 (18 dòng thật), tổng in 27.278.818 | 18/18 `match`; `computedQuotePrice` VAT 8% đúng bằng mảng giá kỳ vọng trong fixture (dòng 70 × 59.292 = 45.018); `quoteTotalCheck` → `match`; dòng 15/16 "Đai ốc 48" vẫn bị chặn trùng như cũ |

## Verification

- `npm ci` (checkout này chưa có thư mục package). CI (`.github/workflows/test.yml:28,68`) và cả hai Dockerfile dùng `npm ci` với `package-lock.json`; `pnpm-lock.yaml` đã cũ (dừng ở 2026-05-16, next 16.2.4). Không chạy `pnpm install`, không commit thay đổi lockfile. <!-- Red Team: npm vs pnpm — 2026-12-21 -->
- `npx vitest run --project unit lib/hop-tep-ai/__tests__/price-quote-verify.test.ts lib/hop-tep-ai/__tests__/price-quote-draft.test.ts lib/hop-tep-ai/__tests__/price-quote-commit-schema.test.ts lib/hop-tep-ai/__tests__/quote-document-lines.test.ts`
- `git diff lib/hop-tep-ai/price-quote-draft.ts` không đụng thân `arithmetic` / `scoreLines`.
- Chưa chạy typecheck toàn repo ở phase này: `price-quote-review.tsx` còn import `quoteTotalWarning` tới Phase 3.

## Risks

- Công thức BigInt sai làm hỏng giá rồi lan sang tự điền phiếu ngày: chặn bằng T1-T3, T11-T12, T26 (số thật và số lịch sử), test `preVatUnitPrice` cũ giữ nguyên.
- Số lạ do AI chép làm sập trang duyệt: mọi hàm của module lá tự kiểm miền và trả `null` / `unverifiable`, không ném lỗi; chặn bằng T21, T25.
- G khớp SL × ĐG × (1 − CK) do trùng hợp khi G thật ra là trước CK: chỉ xảy ra khi CK = 0, mà khi đó hai phép so là một.
- Đổi tên export `quoteTotalWarning` làm UI vỡ typecheck: cả plan lên trong một PR, typecheck là cổng cuối Phase 3.
