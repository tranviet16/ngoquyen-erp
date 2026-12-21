# Planner debate candidate 2: exact numbers, tests first

Lens: numeric correctness and test-first design. This candidate delivers the whole accepted contract (brainstorm-261221-1625). All numbers below were recomputed with a plain-node BigInt script on 2026-12-21.

## Summary

The per-line check and the amount-basis price are computed as exact rationals with BigInt. Neither goes through float. Float `SL × ĐG × (1 − CK/100)` flips results at the tolerance boundary. Example: SL 2, ĐG 1.025, CK 18 %, printed 1.680 (the supplier truncated the net 840,5 to 840). Float gives a diff of 1,0000000000002, so it reports Lệch. The exact diff is 1, so the line is Khớp. Also, `preVatUnitPrice(A ÷ SL, …)` passes a repeating quotient through `toFixed(6)` (`price-quote-draft.ts:187-190`), which can misround once SL·(100+VAT) > 10⁶. To avoid both problems, the BigInt helpers move into a new leaf module and `preVatUnitPrice` gains a `per` divisor. The new state is one field, `priceBasis`, and one problem string. `arithmetic`/`scoreLines` (`price-quote-draft.ts:118-150`) are not touched. Everything ships as one PR in four ordered phases. Phases 1 and 2 can run in parallel.

## Key design choices

1. **Exact comparison.** The rule |C − A| ≤ max(1, SL ÷ 2) is checked as `2·|SL·ĐG·(100−CK) − 100·A| ≤ max(200, 100·SL)`. Both sides are scaled to integers with `scaled()` (×10⁶). The check therefore never depends on float rounding.
2. **Exact amount basis.** `preVatUnitPrice(price, discountPercent, vat, per = 1)` returns `round½↑(price × (100 − d) ÷ (per × (100 + VAT)))`. The amount basis is `preVatUnitPrice(A, dA, vat, SL)`, where dA = 0 when A is the after-discount amount and dA = CK when A is the gross amount. The code never rounds X or Y first and then divides by VAT. That would round twice: Y = 77.778 ÷ 1,08 gives 72.017, but the exact value is 72.016.
3. **Layering without import cycles.** The new leaf `lib/hop-tep-ai/quote-line-check.ts` holds pure numbers and only type imports. `price-quote-draft.ts` imports from the leaf and re-exports `preVatUnitPrice`, so existing importers keep working. Text, parsing and guards stay in the draft.
4. **What the code accepts as a number.** A cell is used only if it is finite, ≥ 0 and < 10¹⁵. Anything else counts as "not usable", and its existing "không đọc được …" warning stays. This guards two `scaled()` traps that I verified in node: `(-5.5).toFixed(6)` gives "-5.500000", which scales to −4,5; `(1e21).toFixed(6)` gives "1e+21", and BigInt throws on it, which would crash the render.
5. **Precedence of the price.** `priceEdit` (typed by the reviewer) wins. Otherwise the line's status decides: a Lệch line uses `priceBasis` and stays blank while the basis is null; every other status uses the computed price. Clicking a basis button sets `{ priceBasis, priceEdit: null }`.
6. **The new column shows the net rounded to the đồng.** "Giá sau CK (như in)" = `computedQuotePrice(l, { included: false })` (48.619, not 48.619,44). It matches the "Theo ĐG × CK" button and the saved price when VAT = 0.

## Corrections to the evidence packet (line numbers re-checked)

The packet's line numbers for `price-quote-draft.ts` are stale. The current locations are:
- `QuoteDraftLine`: 45-66
- `preVatUnitPrice`: 196-200; `scaled`: 187-190
- `computedQuotePrice`: 203-209
- `quotePriceText`: 212-216
- `quoteLineProblems`: 233-255
- `quoteLineWarnings`: 258-271, with the net warning at **269**
- `quoteTotalWarning`: 274-286

`QuoteDraftLine` objects are built literally only in `price-quote-draft.ts:347-350`. `priceEdit` is used only in the draft, `price-quote-line-row.tsx` and the draft test. Adding a required field therefore breaks no other file.

## Test matrix (write these first; all numbers verified)

| # | Input (SL, ĐG, CK, amounts) | Expected |
|---|---|---|
| T1 | 70, 59.292, 18, A 3.403.361 | Khớp (exact diff 0,2 ≤ 35). Giá ghi at VAT 8: **45.018** (float 59292·0,82/1,08 = 45017,99999999999). Column: 48.619 |
| T2 | 360 × 95.148 CK 18 → 28.087.690; 210 × 15.312 CK 0 → 3.215.520; 240 × 38.016 CK 28 → 6.569.165; 450 × 756 CK 18 → 278.964 (REAL_LINES) | All Khớp. Giá ghi at VAT 8 still [72.242, 14.178, 25.344, 574] |
| T3 | `preVatUnitPrice(95_148, 18, VAT8)` | 72.242. The existing preVat tests (lines 121-137) stay unchanged |
| T4 | 70, 59.292, 18, A 3.400.000 (deliberate mismatch) | Lệch. Giá ghi "". Problem `số in lệch — chọn giá`. X = 48.619, Y = 48.571 |
| T5 | T4 + basis "list" | VAT 8 → 45.018; VAT 10 → 44.199 |
| T6 | T4 + basis "amount" | VAT 8 → 44.974; VAT 10 → 44.156; excluded → 48.571 (VAT change re-computes) |
| T7 | Existing test 160-168: 360 × 95.148 CK 18, A 28.000.000, gross 34.000.000 | Warnings = gross only. Problems = [`số in lệch — chọn giá`]. Basis list → 72.242 (VAT 10: 70.929). Basis amount → 72.016 (VAT 5: 74.074, VAT 10: 70.707, excluded 77.778); **not** 72.017 |
| T8 | 2, 1.025, 18, A 1.680 / 1.682 / 1.679 | Khớp / Khớp / Lệch (the float-boundary case) |
| T9 | 10, 1.465, 18, A 12.008 / 12.007 | Khớp (diff exactly 5) / Lệch |
| T10 | 1, 1.000, 0, A 1.001 / 1.002 | Khớp (tolerance floor 1) / Lệch |
| T11 | 12,5 (m³), 1.000.000, 0, A 12.500.006 / 12.500.007 | Khớp (6 ≤ 6,25) / Lệch |
| T12 | 450, 757, 18: Excel A 279.333; supplier rounds unit first, A 279.450; rounds to hundreds, A 270.000 | Khớp / Khớp (117 ≤ 225) / Lệch |
| T13 | CK blank, no after amount, gross 2.160 = 2 × 1.080 | Khớp (against gross) |
| T14 | CK 10, no after amount, gross 1.000 = 1 × 1.000 | "khớp ĐG, %CK chưa đối chiếu"; filled 833 at VAT 8 |
| T15 | CK 10, no after amount, gross 1.200 ≠ 1.000 | Lệch. Y = 1.080 (1.200 × 0,9). Amount basis at VAT 8 → 1.000 |
| T16 | SL "" / "0" / "-5" / "x" | "không đối chiếu được" with a reason. Giá ghi still filled (72.242 at VAT 8) |
| T17 | No amounts at all | "không đối chiếu được (không in thành tiền)". Filled |
| T18 | CK "120" / "x" | "không đối chiếu được". Giá ghi "" as today. The existing warnings stay |
| T19 | A "abc", CK 0, gross matches | Khớp against gross, and the "không đọc được thành tiền sau CK in" warning stays |
| T20 | A "1.000.000.000.000.000.000.000" | No throw. A is treated as not usable |
| T21 | AI copied the Tiền CK column into A: 70 × 59.292 CK 18, A 747.079 | Lệch. Y = 10.673 (the absurd value is visible to the reviewer) |
| T22 | CK printed as a fraction, 0,18 | Lệch. The amount basis gives the real price |
| T23 | Lệch + basis amount + priceEdit "70.000" | Text "70.000", problems []. priceEdit → null restores the amount basis |
| T24 | `quoteTotalCheck` on REAL_LINES with total 38.151.339 / 38.151.400 / a line without qty and without A | match / mismatch (existing text) / unknown [line numbers] |
| T25 | `quoteNoteVat` round trip with `quoteNote(4, line, vat)` for VAT 0/5/8/10 and excluded | Returns the same vat, inboxItemId 4. Includes a 150-char "…" name |
| T26 | Real note `Hộp tệp AI #4: Ống PVC Đk 110 class 1 — giá in 95.148, CK 18%, đã gồm VAT 8%` | {4, included, 8} |
| T27 | Name containing "(đã gồm VAT 10%)" with suffix "chưa gồm VAT"; suffix "VAT 7%"; manual note; null; NFD-encoded note | excluded / null / null / null / parsed (NFC normalised) |

## Phase 1: exact verification core (pure, test-first)

**Goal:** per-line status, a basis-aware price, the blocking mismatch problem, removal of the net warning, and the document total status. Nothing in the UI changes yet.

**Files:**
- Create `lib/hop-tep-ai/quote-line-check.ts`
- Create `lib/hop-tep-ai/__tests__/quote-line-check.test.ts`
- Modify `lib/hop-tep-ai/price-quote-draft.ts`
- Modify `lib/hop-tep-ai/__tests__/price-quote-draft.test.ts`

**Steps:**
1. Write T1-T24 as failing tests. Exact numeric cases go in `quote-line-check.test.ts`. Draft-level cases (text, problems, warnings, total) go in the draft test.
2. Move `SCALE`/`HUNDRED`/`TWO`/`scaled`/`preVatUnitPrice` (`price-quote-draft.ts:181-200`) into the leaf. Keep the existing comment that ES2017 has no `1n` literal. Add `per`: `num = scaled(price)·(100S − scaled(d))·S` and `den = S·(100S + scaled(V))·scaled(per)`. In the draft, add `import { checkQuoteNumbers, preVatUnitPrice, type QuoteLineCheck } from "./quote-line-check"` and `export { preVatUnitPrice }`.
3. Add the following to the leaf (Vietnamese comments). Preconditions: qty > 0, price ≥ 0, 0 ≤ discount ≤ 100, amounts ≥ 0 or null, every value below the bound.
   ```ts
   export const MAX_CHECK_NUMBER = 1e15;
   export type QuoteLineCheck =
     | { status: "match"; against: "after" | "gross" }
     | { status: "listOnly" }                       // khớp ĐG, %CK chưa đối chiếu
     | { status: "mismatch"; amount: number; amountDiscount: number; qty: number }
     | { status: "unverifiable"; reason: string };
   export interface CheckNumbers { qty: number; price: number; discount: number; amount: number | null; amountAfter: number | null }
   export function checkQuoteNumbers(n: CheckNumbers): QuoteLineCheck;
   ```
   The ladder works like this:
   - If amountAfter is present, compare C with it. The result is match("after"), or mismatch with amountDiscount 0.
   - Otherwise, if the gross amount is present, compare SL·ĐG with it:
     - CK = 0: the result is match("gross"), or mismatch with amountDiscount 0.
     - CK > 0: the result is listOnly, or mismatch with amountDiscount CK.
   - Otherwise the result is unverifiable "không in thành tiền".
4. Changes to the draft:
   - Add `export type QuotePriceBasis = "list" | "amount"` and the field `priceBasis: QuotePriceBasis | null` (with a doc comment). `buildPriceQuoteDraft` sets it to `null`.
   - Add `export function quoteLineCheck(l: LineCells): QuoteLineCheck`. It parses the line and returns unverifiable with a reason ("không in SL", "SL phải > 0", "không đọc được giá in", "%CK không dùng được") before calling the leaf. Usable means `ok(n) && n >= 0 && n < MAX_CHECK_NUMBER`.
   - Add `export function amountBasisPrice(l: LineCells, vat: QuoteVatChoice): number | null`. It returns null unless the line is a mismatch.
   - Add `export function quoteLinePrice(l: QuoteDraftLine, vat: QuoteVatChoice | null): number | null`. It returns null when vat is null. For a mismatch it returns null while the basis is null, `computedQuotePrice` for "list", and `amountBasisPrice` for "amount". For every other status it returns `computedQuotePrice`.
   - `quotePriceText` becomes `priceEdit ?? (quoteLinePrice → formatPlain | "")`. `quotePriceValue` is unchanged.
   - `quoteLineProblems`: when the line is a mismatch with `priceEdit === null && priceBasis === null`, push `QUOTE_MISMATCH_PROBLEM = "số in lệch — chọn giá"` (exported). Push it even when vat is null, because it does not depend on VAT. In that case skip the "chưa có giá ghi" branch.
   - `quoteLineWarnings`: delete line 269 only. `arithmetic` stays, because `scoreLines` still uses it.
   - Replace `quoteTotalWarning` with `quoteTotalCheck(lines, printedTotal): QuoteTotalCheck | null`, where `type QuoteTotalCheck = { status: "match" | "mismatch"; sum: number; printed: number } | { status: "unknown"; missingLines: number[] }`. Keep the summation, the `ROUNDING_TOLERANCE × lines.length` tolerance and the mismatch wording. Per-line status is never upgraded from the total.
5. Update the draft test. Lines 77-78 move to `quoteTotalCheck`. Lines 160-168 become T7. Add T23. The existing tests at lines 64-73, 121-137 and 139-157 must pass unchanged.

**Verify:** `pnpm install` (this checkout has no `node_modules`), then `pnpm vitest run --project unit lib/hop-tep-ai/__tests__/quote-line-check.test.ts lib/hop-tep-ai/__tests__/price-quote-draft.test.ts`. `git diff` must show no change in `price-quote-draft.ts:117-150`.

## Phase 2: VAT suggestion source (can run in parallel with Phase 1)

**Files:**
- Modify `lib/hop-tep-ai/quote-document-lines.ts`
- Modify `lib/hop-tep-ai/__tests__/quote-document-lines.test.ts`
- Modify `lib/hop-tep-ai/price-quote-review-data.ts`

**Steps:**
1. Write T25-T27 first. Reuse the test's existing `vi.mock("@/lib/prisma")` and the `quoteNote` import (lines 7-10).
2. Add `export interface QuoteNoteVat { inboxItemId: number; vat: QuoteVatChoice }` and `export function quoteNoteVat(note: string | null): QuoteNoteVat | null`. The function:
   - applies `normalize("NFC")` and `trimEnd()`;
   - requires the `INBOX_NOTE_PREFIX` followed by `(\d+): ` and the existing `NOTE_NAME_END` (line 24);
   - matches the suffix anchored at the end, `/, (?:đã gồm VAT (\d+)%|chưa gồm VAT)$/`;
   - accepts only rates in `QUOTE_VAT_RATES`, so 7 % returns null.

   The format is defined by `quoteNote` (`price-quote-commit.ts:174-181`), which stays unchanged.
3. In `getPriceQuoteReview` (`price-quote-review-data.ts:47-51`), add a fourth query to the `Promise.all`:
   ```ts
   prisma.supplierPriceQuote.findFirst({
     where: { supplierId, deletedAt: null, note: { startsWith: INBOX_NOTE_PREFIX } },
     orderBy: [{ createdAt: "desc" }, { id: "desc" }],
     select: { note: true, effectiveFrom: true },
   })
   ```
   Add the field `lastVat: (QuoteNoteVat & { effectiveFrom: string }) | null` to the model. `effectiveFrom` is a UTC-midnight business date (`lib/ledger/business-date.ts:59-64`), so `toISOString().slice(0, 10)` gives the ISO date. An unparseable newest note gives `null` (contract). Auto quotes created from delivery slips have the note "Tự tạo từ phiếu ngày #id" (`lib/vat-tu-ncc/auto-quote-sync.ts:4`), so they never match the prefix.

**Verify:** `pnpm vitest run --project unit lib/hop-tep-ai/__tests__/quote-document-lines.test.ts`.

## Phase 3: review UI (depends on Phases 1 and 2)

**Files:**
- Modify `app/(app)/hop-tep-ai/[itemId]/price-quote-line-row.tsx`
- Modify `app/(app)/hop-tep-ai/[itemId]/price-quote-review.tsx`
- Create `app/(app)/hop-tep-ai/[itemId]/price-quote-vat-choice.tsx`. It takes the VAT fieldset (`price-quote-review.tsx:156-182`) plus the new banner, so `price-quote-review.tsx`, already at 274 lines, does not grow.

No new Next.js API is used (client state only). If the implementer touches any Next API anyway, they must first read `node_modules/next/dist/docs/` as `AGENTS.md` requires.

**Row changes:**
1. Add a cell after %CK showing `computedQuotePrice(line, { included: false })` formatted, or "—" when it is null. Under it, show the status label:
   - "Khớp" (emerald)
   - "khớp ĐG, %CK chưa đối chiếu" (muted)
   - "không đối chiếu được (reason)" (muted)
   - "Lệch" (destructive)
2. For a Lệch line, add two buttons under the Giá ghi input:
   - `Theo ĐG × CK: {X}`, where X is `computedQuotePrice(l, {included:false})`
   - `Theo thành tiền in ÷ SL: {Y}`, where Y is `amountBasisPrice(l, {included:false})`

   Each button carries `aria-pressed` and is disabled when the line is not included. Clicking one calls `onChange({ priceBasis, priceEdit: null })`.
3. The label of the reset button "Theo giá tính" uses `quoteLinePrice(line, vat)` instead of `computedQuotePrice`.

**Review changes:**
1. Add the `<th>` "Giá sau CK (như in)" and raise `min-w-[1180px]` to `min-w-[1300px]`.
2. Replace the total warning (lines 101-102) with a status line. Match is muted ("… khớp tổng in …"), mismatch is amber (existing text), and unknown reads "không so được với tổng in: dòng …".
3. The banner shows when `vatMode === "included" && vatRate === ""`: "Báo giá không in thuế suất — chọn để ra giá ghi". When `model.lastVat?.vat.included` is set, it adds a button `Lần trước với NCC này: {rate}% (tệp #{id}, {isoToDmy(effectiveFrom)})` that calls `setVatRate(String(rate))`. Nothing is preselected.
4. The submit payload stays the same as at lines 107-118.

**Verify:** `pnpm exec tsc --noEmit` and `pnpm lint`. Then run `pnpm dev` against a database that holds files #11/#12/#13 and supplier #102 (file #4 recorded):
- open `/hop-tep-ai/11`;
- confirm the banner and the button "8% (tệp #4, …)";
- after one tap, every Khớp row has a Giá ghi;
- edit nothing else.

Then test a deliberate mismatch (T4) in a local copy of an extraction: confirm both buttons appear, choose amount, switch VAT 8 → 10, and see 44.974 → 44.156.

## Phase 4: docs and full verification

**Files:** `docs/user-guide/hop-tep-ai.md` §4e and `docs/project-changelog.md` (one prose entry under `[Unreleased]`).

**User guide changes:**
- Line 209 (VAT): describe the banner and the one-tap suggestion.
- Line 210 (rows): add the new column, the four statuses, the rule "Lệch → trống + hai nút", and that priceEdit still wins.
- Line 218: remove "SL × ĐG × (1 − CK) khác thành tiền sau chiết khấu in" from the yellow warnings, and add "số in lệch — chọn giá" to the red errors.

**Verify:** `pnpm test` (the whole unit project, because the shared `QuoteDraftLine` type changed), `pnpm exec tsc --noEmit` and `pnpm lint`.

## Edge cases handled explicitly

- **SL = 0, negative, missing or unreadable:** the line is "không đối chiếu được" with a reason, and Giá ghi is still filled from ĐG × CK (contract). `scaled()` never sees qty ≤ 0.
- **Unreadable numbers:** a NaN cell counts as absent for the ladder, and its warning stays. An unreadable or too-large ĐG gives unverifiable and a blank Giá ghi, so the reviewer types it, as today.
- **%CK out of 0-100 or unreadable:** unverifiable, Giá ghi blank, and the existing warning stays (`price-quote-draft.ts:266`).
- **priceEdit vs priceBasis:** priceEdit always wins. A basis click clears priceEdit. Reset restores the basis, or blank if no basis was chosen. `priceBasis` is ignored on lines that are not Lệch. Status is a pure function of the read-only printed cells, so it never changes under the reviewer.
- **VAT changed after choosing a basis:** `priceBasis` is an enum and not text, so `quoteLinePrice` recomputes (T5, T6, T7).
- **Total when some lines are unverifiable:** a line without A uses C. A line with no numbers to sum makes the total "unknown", listed by line number. The total never changes a line's status.
- **The last note says "chưa gồm VAT":** `lastVat.vat.included === false`, so no button is shown, only the banner. Switching the document to "excluded" against its printed footer would be unsafe.
- **The current document is "unknown" VAT:** no banner until the reviewer picks "đã gồm VAT". After that the banner and button appear.
- **CK > 50 %:** a 1-đồng misread of ĐG can pass, because it moves C by SL·(1−CK) < SL/2. Example: SL 10.000, ĐG 1.001 instead of 1.000, CK 60 % → Khớp. The stored price would be 371 instead of 370, an impact of at most 1 đồng. This is accepted and documented in the user guide.
- **Gross mismatch while the after-discount amount matches:** the line is Khớp and the gross warning stays, because it concerns a different column.

## Risks and rollback

| Risk | Likelihood × impact | Mitigation |
|---|---|---|
| A wrong BigInt formula silently corrupts prices, which then spread to delivery prefill | M × H | T1-T3 and T5-T7 pin real and historical numbers. The existing preVat tests stay untouched. Phase 1 lands red-green first |
| The amount basis forgets VAT, so tax is charged twice | L × H | T7 asserts 72.016, not 77.778. `amountBasisPrice` requires `vat` |
| Render crash from `scaled()` on a negative or ≥ 1e21 value | L × H | Usable-number guard plus T16 and T20 |
| False Lệch hides prices (a supplier that rounds to hundreds) | M × M | Lệch here is the intended result. Two one-click buttons are offered |
| A stale or edited note gives a bad suggestion | L × M | The button is visible and shows its source file. The user taps it deliberately |
| Partial merge (Phase 1 without Phase 3) blocks Lệch lines with no buttons | M × M | Ship one PR |

**Rollback:** revert the PR. There is no migration, no payload change and no note-format change. Prices saved while the feature was live are ordinary pre-VAT prices, so nothing needs cleaning up.

## Disagreements with the accepted direction

1. **Refinement: the amount basis should be exact.** The direction's literal `preVatUnitPrice(A ÷ SL, 0, vat)` (packet §3) feeds a float quotient into `toFixed(6)` (`price-quote-draft.ts:188`). For SL·(100+VAT) > 10⁶ (SL > ~9.260 at 8 %), a non-tie value can then misround by 1 đồng. The `per` parameter keeps it exact at no extra cost.
2. **Refinement: the matching rule must be evaluated exactly.** The existing float idiom (`price-quote-draft.ts:124`, `gross * (1 - discount / 100)`) returns Lệch for T8. That float idiom stays only in `arithmetic`.
3. **Gap in the ladder.** The case "no after-discount amount, CK > 0, gross amount present but not matching" is unspecified. I classify it as Lệch with amount basis Y = gross × (1 − CK) ÷ SL (T15). The alternative, unverifiable with a fill, would write a price that the printed numbers contradict.
4. **Wording.** The brainstorm says the rule "vẫn bắt được đọc sai 1 đồng ở ĐG". That only holds when CK < 50 % (see edge cases). The guide should not promise it.

## Unresolved questions

1. The date in the suggestion button: should it be the earlier quote's effective date (my choice: a timezone-free business date, which would read 23/11/2026 for file #4), or the date it was recorded (03/12/2026, which needs a VN timezone conversion)?
2. Should the as-printed X and Y in the buttons also show the resulting pre-VAT price once VAT is chosen ("→ ghi 44.974")? I left it out to keep the scope as accepted. The Giá ghi input already shows that value.
3. Files #12/#13 were still extracting when the evidence was taken, so whether every one of their lines is Khớp is unverified. Phase 3's manual check covers this.

Status: DONE
Summary: The plan uses exact BigInt checking and pricing (a new leaf `quote-line-check.ts` and a `per` divisor on `preVatUnitPrice`), with a 27-row verified test matrix, four phases in one PR, and no change to `arithmetic`/`scoreLines`, the payload or the note format.
