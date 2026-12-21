# Candidate 1: minimal diff, lowest regression risk

Lens: deliver every acceptance criterion while touching as few files, call sites and concepts as possible. All citations were re-checked against source on 2026-12-21.

## Summary

Every consumer of the line price already goes through two functions: `quotePriceText` (`lib/hop-tep-ai/price-quote-draft.ts:212-216`), which feeds `quotePriceValue` (219-222) and so the submit payload (`price-quote-review.tsx:112`), and `quoteLineProblems` (233-255), which feeds the row and the page's blocking list. Putting "Lệch → blank unless a basis is chosen" inside those two functions means the submit, the page problems and the row all follow with no change at their call sites. Before this plan, grep found these functions used only in `price-quote-review.tsx`, `price-quote-line-row.tsx` and the draft test.

The comparison rule goes into one new pure leaf module. The chosen basis is one new field on `QuoteDraftLine`, `priceBasis`, which works the same way as `priceEdit`. The VAT note parser goes into `quote-document-lines.ts`, which already parses this note. The server write path (`price-quote-commit.ts`), the payload, the schema and the note format are not touched.

Key design choices:
1. **Leaf module `lib/hop-tep-ai/price-quote-verify.ts`.** It takes parsed numbers and the resolved %CK and returns the status. Its only import is `import type { ParsedQuoteLine }`. This avoids a runtime import cycle (the draft must call it from `quotePriceText`) and avoids copying the private `discountOf` (112-115).
2. **`priceBasis` lives on `QuoteDraftLine`, not in a separate client map.** The existing `updateLine(index, patch)` (`price-quote-review.tsx:59-64`) and `onChange(patch)` already carry it, and the server leaves it at `null` (`price-quote-draft.ts:349`).
3. **One fallback model.** The check compares either against the printed after-discount amount A (remaining %CK = 0) or against the printed gross amount (remaining %CK = CK). The "Theo thành tiền in ÷ SL" price is always `preVatUnitPrice(printed ÷ SL, remainingCK, vat)`. This covers all of the contract's fallbacks with one code path.
4. **The status sits under the number in the new "Giá sau CK (như in)" cell.** There is no separate status column. The total status line replaces both the amber total warning (`price-quote-review.tsx:101-102`) and the "Tổng in trên báo giá" paragraph (190).
5. **The VAT suggestion is one extra `findFirst` in the existing `Promise.all`** (`price-quote-review-data.ts:47-51`). It adds one model field, `lastVatRate`, and one button.

## Phase 1: pure logic and unit tests (about 2h)

**Goal:** add the per-line check, the basis-aware price, blocking for Lệch lines, the total status and the note VAT parser, all as pure functions covered by tests.

**Files:**
- create `lib/hop-tep-ai/price-quote-verify.ts`
- modify `lib/hop-tep-ai/price-quote-draft.ts`
- modify `lib/hop-tep-ai/quote-document-lines.ts`
- modify `lib/hop-tep-ai/__tests__/price-quote-draft.test.ts`
- modify `lib/hop-tep-ai/__tests__/quote-document-lines.test.ts`

**Proposed types and signatures:**
```ts
// price-quote-verify.ts (pure; only `import type { ParsedQuoteLine } from "./price-quote-draft"`)
export type QuoteCheckStatus = "match" | "listOnly" | "mismatch" | "unchecked";
export interface QuoteLineCheck {
  status: QuoteCheckStatus;
  listNet: number | null;          // ĐG × (1 − CK) as printed; null if ĐG or %CK is missing or unreadable
  compared: {                      // null when status is "unchecked"
    computed: number;              // SL×ĐG×(1−CK) when compared with A; SL×ĐG when compared with the gross amount
    printed: number;               // A, or the gross amount
    printedUnit: number;           // printed ÷ SL
    discountLeft: number;          // 0 when compared with A; CK when compared with the gross amount
  } | null;
}
export function checkQuoteNumbers(p: ParsedQuoteLine, discount: number | null): QuoteLineCheck;

// price-quote-draft.ts
QuoteDraftLine.priceBasis: "list" | "amount" | null;   // client-chosen basis for a Lệch line; never sent
export function quoteLineCheck(l: LineCells): QuoteLineCheck;  // checkQuoteNumbers(p, discountOf(p))
export type QuoteTotalCheck = { status: "match" | "mismatch" | "unchecked"; text: string };
export function quoteTotalCheck(lines: readonly QuoteDraftLine[], printedTotal: number | null): QuoteTotalCheck | null; // renamed from quoteTotalWarning

// quote-document-lines.ts
export interface QuoteNoteVat { inboxItemId: number; vat: QuoteVatChoice }
export function vatOfQuoteNote(note: string | null): QuoteNoteVat | null;
```

**Steps:**
1. Write `checkQuoteNumbers` in the leaf module:
   - Compute `listNet` only when the price is finite and ≥ 0 and the %CK is not null.
   - Return `"unchecked"` when `listNet` is null, or SL is not finite, or SL ≤ 0.
   - Set the tolerance to `max(1, SL / 2)`.
   - If A is finite and ≥ 0, compare `SL × listNet` with A. The status is `match` or `mismatch`, with `discountLeft: 0`.
   - Otherwise, if the gross amount is finite and ≥ 0, compare `SL × ĐG` with it. A match gives `match` when CK = 0 and `listOnly` when CK > 0. A failure gives `mismatch`. In both cases `discountLeft: CK`.
   - Otherwise return `"unchecked"`.
   - An unreadable A (`NaN`) counts as absent, the same as the existing `ok()` checks (`price-quote-draft.ts:98,280`). Its "không đọc được" warning still shows.
2. Change `price-quote-draft.ts`:
   - Add `priceBasis` to `QuoteDraftLine` (45-66) and set `priceBasis: null` at 349.
   - Add the `quoteLineCheck` wrapper next to `computedQuotePrice` (203-209).
   - Make `quotePriceText` (212-216) work like this:
     - `priceEdit` wins.
     - Otherwise `basisPrice(l, vat)`:
       - A non-mismatch line, or `priceBasis === "list"`, uses `computedQuotePrice(l, vat)`.
       - `priceBasis === "amount"` (with VAT set and `printedUnit < MAX_QUOTE_PRICE`) uses `preVatUnitPrice(c.printedUnit, c.discountLeft, vat)`.
       - Otherwise the result is `null`, so the cell is blank.
     - `basisPrice` stays private.
   - In `quoteLineProblems` (235-242): when `priceEdit === null && priceBasis === null && status === "mismatch"`, push `"số in lệch — chọn giá"` instead of running the price checks. It does not depend on VAT.
   - In `quoteLineWarnings` (267-269): delete the `check.net` warning. Show the `check.gross` warning only when `ok(p.amountAfter)`. When A is absent, the gross comparison is the status itself; keeping the warning (tolerance 1 against the status's SL ÷ 2) would recreate the "khớp and warned" contradiction. Leave `arithmetic` (118-127) and `scoreLines` unchanged, so the number-style choice is unchanged.
   - Rename `quoteTotalWarning` (274-286) to `quoteTotalCheck` and return three states:
     - match: `Tổng sau chiết khấu các dòng khớp tổng in X`
     - mismatch: keep the current wording
     - unchecked: `Chưa đối chiếu được tổng in X với các dòng — dòng N thiếu số`
   - Update the header comment (lines 6-7: "kiểm số học, chỉ cảnh báo").
3. In `quote-document-lines.ts`, add `vatOfQuoteNote`:
   - The note must start with `INBOX_NOTE_PREFIX` followed by `(\d+): `, and must contain `NOTE_NAME_END` (24), so it is a price-quote note.
   - The suffix must match `/, (?:đã gồm VAT (\d{1,2})%|chưa gồm VAT)$/`, and the rate must be in `QUOTE_VAT_RATES`. Anything else returns `null`.
   - Import `QUOTE_VAT_RATES` and the types from `./price-quote-draft`. The file already imports from there and stays pure.

**Tests** (`price-quote-draft.test.ts`, new describe "đối chiếu số in"; numbers checked with a scratch Node script that copies `preVatUnitPrice`):

| Case | Input | Expected |
|---|---|---|
| Real 4 lines, English style (`REAL_LINES`) | built by `buildPriceQuoteDraft` | all `match` (diffs 0.4 / 0 / 0.2 / 0, tolerance 180 / 105 / 120 / 225) |
| AC line, 1-line English extraction | `row("…","m","70","59,292","4,150,440","18.0","3,403,361")` | `match`; listNet ≈ 48,619.44; computed ≈ 3,403,360.8; at VAT 8% the text is `"45.018"` |
| Tolerance edge (SL 70 → 35) | A `"3,403,395"` / `"3,403,396"` | `match` (34.2) / `mismatch` (35.2) |
| ĐG misread by 1 đồng | ĐG `"59,293"`, A 3,403,361 | `mismatch` (57.2 > 35) |
| SL 1 (tolerance 1) | `qty 1, ĐG 1.000, CK 10, A 901 / 902` | `match` / `mismatch` |
| Blank %CK | `row("Đai ốc 48","Cái","10","12,000","120,000",null,"120,000")` | `match`, `discountText ""` |
| Lệch on A | `lineOf({ amountAfterText: "28.000.000" })` | `mismatch`; computed ≈ 28,087,689.6; printedUnit ≈ 77,777.78; text `""` at VAT 8% and at null; problems `["số in lệch — chọn giá"]` |
| Basis `list` | same line | VAT 8% → `"72.242"`; excluded → `"78.021"` |
| Basis `amount`, then change VAT | same line | VAT 8% → `"72.016"`, VAT 10% → `"70.707"`, excluded → `"77.778"` |
| priceEdit wins | `{ priceBasis: "amount", priceEdit: "70.000" }` | `"70.000"`, problems `[]` |
| No A, CK 18, gross matches | `lineOf({ amountAfterText: "" })` | `listOnly`; `"72.242"`; warnings `[]` |
| No A, CK 0, gross matches | `{ amountAfterText: "", discountText: "" }` | `match` |
| No A, CK 18, gross Lệch | `{ amountAfterText: "", amountText: "34.000.000" }` | `mismatch`, discountLeft 18; amount basis at VAT 8% → `"71.708"` |
| Unchecked | `qtyText "0"` / `""`; both amounts `""`; `discountText "120"` | `unchecked`; the first three still give `"72.242"`; CK 120 gives listNet null, text `""`, and the old warning stays |
| Unreadable A | `amountAfterText "x"` | `listOnly`, plus the warning `không đọc được thành tiền sau CK in «x»` |
| Total | real draft; total 38,151,400; one line with neither A nor SL | `match` text / existing mismatch text / `unchecked … dòng 1 thiếu số` |

Existing tests to update:
- Test 160-168: warnings become only `["SL × ĐG = 34.253.280, khác thành tiền in 34.000.000"]`; problems become `["số in lệch — chọn giá"]`; rename the test.
- Lines 77-78: switch to `quoteTotalCheck` objects.
- Imports at 9-10.
- These must stay green unchanged: 65-66 (`[72_242, 14_178, 25_344, 574]`, `"72.242"`), 133 (`preVatUnitPrice(95_148, 18, VAT8) = 72_242`), and 182 (null VAT gives `[]` for a matching line).

Note parser tests (`quote-document-lines.test.ts`, which already imports `quoteNote` with prisma mocked at 7-10):
- Round trips for rates 0 / 5 / 8 / 10 and for `{ included: false }`.
- The literal file #4 note `"Hộp tệp AI #4: Ống PVC Đk 110 class 1 — giá in 95.148, CK 18%, đã gồm VAT 8%"` → `{ inboxItemId: 4, vat: { included: true, rate: 8 } }`.
- A 400-character name (cut to "…") still parses.
- These return null: `null`, `""`, `"Tự tạo từ phiếu ngày #5"` (`lib/vat-tu-ncc/auto-quote-sync.ts:29`), `"Hộp tệp AI #4"`, `"…, đã gồm VAT 7%"` and `"…, đã gồm VAT 8% (sửa tay)"`.

**Verify:** `pnpm install`, then `pnpm vitest run lib/hop-tep-ai/__tests__/price-quote-draft.test.ts lib/hop-tep-ai/__tests__/quote-document-lines.test.ts lib/hop-tep-ai/__tests__/price-quote-commit-schema.test.ts`. Do not run typecheck yet: `price-quote-review.tsx` still imports `quoteTotalWarning` until Phase 2.

## Phase 2: server suggestion and UI (about 2h; blocked by Phase 1)

**Goal:** add the column, the statuses, the Lệch buttons, the VAT banner with its one-tap suggestion, and the total status line.

**Files:**
- modify `lib/hop-tep-ai/price-quote-review-data.ts`
- modify `app/(app)/hop-tep-ai/[itemId]/price-quote-review.tsx`
- modify `app/(app)/hop-tep-ai/[itemId]/price-quote-line-row.tsx`
- optional: modify `test/integration/hop-tep-ai-price-quote.integration.test.ts`

**Steps:**
1. **`price-quote-review-data.ts`:**
   - Add `lastVatRate: { rate: QuoteVatRate; inboxItemId: number; effectiveFrom: string } | null` to `PriceQuoteReviewModel` (19-29).
   - Add a fourth entry to `Promise.all` (47-51): `prisma.supplierPriceQuote.findFirst({ where: { supplierId, deletedAt: null, note: { startsWith: INBOX_NOTE_PREFIX } }, orderBy: { id: "desc" }, select: { note: true, effectiveFrom: true } })`.
   - Map the row through `vatOfQuoteNote`. Keep only `vat.included === true`, with `effectiveFrom.toISOString().slice(0, 10)` (same pattern as `delivery-review-data.ts:47`; dates are stored at UTC 00:00).
   - Auto-created quotes cannot match the prefix (`auto-quote-sync.ts:29`).
2. **`price-quote-line-row.tsx`:**
   - Import `quoteLineCheck` in place of `computedQuotePrice` (14) and compute `const check = quoteLineCheck(line)`.
   - Add a `<td>` after %CK (54) showing `listNet`, rounded to 2 decimals for display (or "—"), with one status label under it:
     - `Khớp` (emerald)
     - `khớp ĐG, %CK chưa đối chiếu` (amber)
     - `không đối chiếu được` (muted)
     - `Lệch: tính X, in Y` (destructive)
   - Under the Giá ghi input (55-65), when `status === "mismatch"`, show two buttons with `aria-pressed={line.priceBasis === …}`:
     - `Theo ĐG × CK: {listNet}`
     - `Theo thành tiền in ÷ SL: {printedUnit × (1 − discountLeft/100)}`
     
     Both values are as printed, so the buttons work before VAT is chosen and match the paper. Each button calls `onChange({ priceBasis, priceEdit: null })`.
   - The reset button label uses `quotePriceText({ ...line, priceEdit: null }, vat)` instead of `computedQuotePrice` (62), so it shows the basis price or no number. No new export is needed.
   - The blocking text already renders through `issues` (124).
3. **`price-quote-review.tsx`:**
   - Import `quoteTotalCheck` (22).
   - Replace 101-102 and 190 with one `<p>` coloured by `totalCheck.status`.
   - Add `<th>` "Giá sau CK (như in)" after %CK (204) and change `min-w-[1180px]` to `min-w-[1300px]` (193).
   - Inside the VAT fieldset, after 181: when `vatMode === "included" && vatRate === ""`, show an amber banner "Báo giá không in thuế suất — chọn để ra giá ghi". When `model.lastVatRate` is set, add `<Button size="sm" variant="outline">` "Lần trước với NCC này: N% (tệp #id, dd/mm/yyyy)" (`isoToDmy`, already imported at 19), which calls `setVatRate(String(rate))`.
   - The submit code (105-134) does not change.
   - Update the header comments in both UI files.
4. **Optional integration test.** In the commit test, after 308: `expect((await reviewOf(await extractedQuote(w))).lastVatRate).toEqual({ rate: 8, inboxItemId: id, effectiveFrom: DATE })`. After 343, where the newest note is "chưa gồm VAT": `.toBeNull()`. Confirm the `extractedQuote` / `quotePayload` defaults use `w.s1` and `DATE` before writing these.

**Verify:**
- `pnpm exec tsc --noEmit` (there is no typecheck script in `package.json`)
- `pnpm lint`
- `pnpm test`, the unit project, which also runs `test/unit/module-release-entrypoints.test.ts`. There is no new route, action or "use server" file, so no manifest entries are needed.
- When a test database is available: `pnpm vitest run --project integration test/integration/hop-tep-ai-price-quote.integration.test.ts`
- Manual check (opening the review page does not write anything): open files #11, #12 and #13, tap the suggestion once, and confirm that every Khớp line has a Giá ghi and the duplicated "Đai ốc 48" line is still blocked.
- For the Lệch criterion on dev: upload a copy of `báo giá ngô quyền 15.12.xlsx` with one "Tổng tiền SCK" cell overwritten. Confirm the Giá ghi is blank, both numbers and both buttons show, and after choosing, switching between 8% and 10% re-computes.
- Read-only database check that the source note exists: `SELECT id, note, "effectiveFrom" FROM supplier_price_quotes WHERE "supplierId" = 102 AND "deletedAt" IS NULL AND note LIKE 'Hộp tệp AI #%' ORDER BY id DESC LIMIT 1;` The quoted camelCase columns are inferred from the absence of field `@map` in `prisma/schema.prisma:1153-1171`.

## Phase 3: docs (about 0.5h; blocked by Phase 2)

**Files:** modify `docs/user-guide/hop-tep-ai.md` (§4e) and `docs/project-changelog.md`.

**Steps:**
- §4e line 209: add the banner and one-tap suggestion.
- §4e line 210: add the column, the four statuses, and the Lệch flow with its two buttons (amount basis still converted to pre-VAT).
- §4e line 218: drop the net warning, move the total to the status line, and add the red error "số in lệch — chọn giá".
- Changelog: add one prose entry under `[Unreleased] → Changed` stating no migration, no payload change and no note-format change.

## Edge cases handled explicitly

- **SL = 0, empty, negative or unreadable:** `unchecked`. The line is still filled from ĐG and labelled "không đối chiếu được". The amount basis can never divide by zero, because a mismatch requires SL > 0.
- **Unreadable numbers:**
  - Unreadable ĐG or %CK: no `listNet`, so `unchecked`, blank cell and "chưa có giá ghi", exactly as today.
  - Unreadable A: treated as absent, so it falls back to the gross amount, and the "không đọc được" warning stays.
  - Negative printed amounts are not compared.
- **%CK out of 0–100:** `discountOf` gives null, so `unchecked`, blank, and the existing "ngoài 0–100" warning.
- **English number style:** the check runs on cells already converted by `buildPriceQuoteDraft`. `arithmetic` and `scoreLines` are untouched, so the style choice cannot change. The tests use English fixtures ("95,148", "18.0").
- **priceEdit vs priceBasis:** a typed `priceEdit` always wins. A basis button clears `priceEdit`. "Theo giá tính" returns to the basis, or to blank when there is none. `priceBasis` is ignored on lines that are not Lệch.
- **VAT changed after choosing a basis:** the basis is stored, not a number, so every render re-computes through `preVatUnitPrice`. This is tested at 8% → 10% → excluded.
- **Total line when some lines are unverifiable:** the total sums A, or else SL × ĐG × (1 − CK), as today. If a line has neither, the status is `unchecked` and names the first such line. The total never changes a line's status, and it never blocks.
- **Last note says "chưa gồm VAT":** the banner shows with no button. The slip prints "đã gồm VAT", so suggesting "chưa gồm" would contradict it, and the plan does not look further back for an older "đã gồm" note. An unparseable or hand-edited note also gives no button.
- **Lệch line unticked:** problems apply only to ticked lines (`price-quote-review.tsx:88-91`, row 32), so it does not block.
- **The brainstorm's claim that a 1-đồng ĐG misread is caught** holds only when (1 − CK) > 0.5. Below that, the misread moves the net unit price by less than 0.5 đồng, so the stored price is unaffected, which is acceptable.

## Risks and rollback

| Risk | L × I | Mitigation |
|---|---|---|
| The amount basis taxes twice (stored price includes VAT) | M × H | Routed only through `preVatUnitPrice`; tested at 72,016 (8%) against 77,778 (excluded) |
| Lines that used to auto-fill are now blank (suppliers that round to hundreds) | M × L | This is the intended "khớp thì mới ghi"; one tap per line fixes it |
| Wrong VAT suggestion (supplier change; 8% reduction ends 31/12/2026) | L × M | One tap, not a prefill; the label shows the source file and its quote date |
| Phase 1 renames an export that the UI imports | H × L | Phases 1–3 ship as one PR; typecheck gates the end of Phase 2 |
| Float error at the tolerance edge | L × L | Tolerance ≥ 1 đồng; the closest test diff is 35.2 against 35 |
| Extra query on every review load | L × L | One indexed `findFirst` (`@@index([supplierId, …])`) |

**Rollback:** revert the PR. There is no migration, no payload or schema change, and no note-format change. Prices saved while the feature was live are pre-VAT, either from the same `preVatUnitPrice` or from the reviewer's explicit choice, so the old code reads them correctly. No data clean-up is needed.

## Disagreements with the accepted direction

1. **Where the code lives.** The brainstorm puts the check in `price-quote-draft.ts`; the packet asks for a new module. I put only the comparison rule in a leaf module, with a type-only import, and the integration inside the existing `quotePriceText` / `quoteLineProblems`. Moving those functions out instead would create a runtime cycle or change three call sites.
2. **Where the parser lives.** The brainstorm says "next to `quoteNote`" (`price-quote-commit.ts:174-181`, which is server-only). I put it in `quote-document-lines.ts` beside `printedNameOfQuoteNote` (85-90). The round-trip test against the real `quoteNote` guards against drift, and the write path is not edited.
3. **Gap in the contract: gross amount Lệch with CK > 0.** The contract does not define it. I treat it as Lệch, with the amount basis = gross ÷ SL × (1 − CK).
4. **Gross warning kept, but suppressed when the gross comparison is the status itself.** The contract only says to remove the net warning; without this suppression the same contradiction returns.
5. **Total.** One three-state line replaces the amber warning and the existing paragraph, instead of adding a third element.

## Unresolved questions

1. Should the banner also appear when the slip says nothing about VAT (`vatIncluded "unknown"`)? I kept it to the accepted case, "đã gồm VAT" printed without a rate.
2. The suggestion date shows the source row's `effectiveFrom` (the quote date, which is what matters for the 2027 rate change), not the date it was saved. Please confirm.
3. When the newest note says "chưa gồm VAT", should the plan fall back to the newest "đã gồm VAT" note? I chose no.

Status: DONE
Summary: Three phases, one new file, no change at any call site in the write path. The Lệch rule and the price basis sit inside `quotePriceText` / `quoteLineProblems`, so the submit, the page problems and the row follow automatically.
