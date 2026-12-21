# Planner debate — candidate 3 (kongming) — lens: reviewer UX and failure modes in real use

Date: 2026-12-21. Model: Fable 5.2. Inputs read: evidence packet, brainstorm contract, and all listed sources. Nothing was run (no node_modules); every number below is hand-computed and must be confirmed by the planned tests.

## Summary

The full accepted scope is delivered in three phases: a pure verification and price-resolution module, a pure VAT-suggestion path (note parser, server lookup, offer rule), and the review-page UI with docs. The design principle is "one voice per line": each line shows exactly one verification status, the status alone decides whether Giá ghi is filled, and every number on a button is in paper space (as printed, VAT untouched) while the Giá ghi input is always in storage space (pre-VAT). Client and server stay consistent because the payload, schema, note format and server code do not change at all; the client still sends one integer `unitPrice` string per line. The main real-use risks I plan for are OCR misreads that produce mass Lệch, a stale 8% suggestion after 31/12/2026, and a Khớp line that still carries an amber arithmetic warning.

Key design choices:

1. **Dependency direction new → draft, no cycle.** `quotePriceText`, `quotePriceValue`, `quoteLineProblems` must know the verification status, so they move out of `price-quote-draft.ts` (354 lines) into the new module. The server imports none of the three (`lib/hop-tep-ai/price-quote-commit.ts:36-39`), so server code is untouched.
2. **`priceBasis` lives on `QuoteDraftLine`** (client state already flows through `updateLine` patches, `price-quote-review.tsx:59-64`). The server's own draft gets `priceBasis: null`, which is inert.
3. **Buttons show paper-space numbers** ("Theo ĐG × CK: 78.021" / "Theo thành tiền in ÷ SL: 77.778"). They work before VAT is chosen, they are comparable with the paper and with the new column, and the input next to them shows the pre-VAT result once VAT exists.
4. **Status and Giá sau CK share one new column**; mismatch detail and the two buttons sit in the Giá ghi cell, next to the field they unblock, not at the bottom of the Vật tư cell where issues render today (`price-quote-line-row.tsx:122-127`).
5. **The suggestion is demoted from a button to plain text** when it conflicts with the document or crosses the 8% end date. A wrong one-tap is worse than no one-tap.

## Phase 1 — Pure verification and price resolution

**Goal.** Status per line without VAT; Giá ghi filled only when the status allows; mismatch resolved by `priceBasis`.

**Files.**
- Create `lib/hop-tep-ai/price-quote-verify.ts` (pure, no `server-only`).
- Create `lib/hop-tep-ai/__tests__/price-quote-verify.test.ts`.
- Modify `lib/hop-tep-ai/price-quote-draft.ts`: add `priceBasis: QuotePriceBasis | null` to `QuoteDraftLine` (init `null` at line 348-349); export `quoteDiscountOf` (today private `discountOf`, 112-115), `LineCells`, and `quoteMatchTolerance(qty) = Math.max(1, qty / 2)`; delete `quotePriceText`, `quotePriceValue`, `quoteLineProblems`, `quoteTotalWarning` (moved); in `quoteLineWarnings` delete the net line (269) and compute the gross warning inline with `quoteMatchTolerance` instead of `arithmetic().gross`. `arithmetic` and `scoreLines` stay byte-identical.
- Modify `lib/hop-tep-ai/__tests__/price-quote-draft.test.ts` (imports and the test at 160-168).

**Types and signatures.**

```ts
export type QuotePriceBasis = "list" | "amount";
export type QuoteVerifyStatus = "match" | "match_gross" | "unverified" | "mismatch";
export interface QuoteLineVerification {
  status: QuoteVerifyStatus;
  /** ĐG × (1 − CK) như in, làm tròn tới đồng; null khi ĐG / %CK không dùng được. */
  netPrinted: number | null;
  /** Phép so đã dùng khi lệch: số tính, số in, so với cột nào. */
  diff: { computed: number; printed: number; against: "after" | "gross" } | null;
  /** Đơn giá sau CK suy từ thành tiền in ÷ SL (như in, chưa làm tròn); chỉ có khi mismatch. */
  amountUnitPrice: number | null;
}
export function verifyQuoteLine(l: LineCells): QuoteLineVerification;
/** Giá tự điền: null khi chưa có VAT, khi lệch mà chưa chọn basis, hoặc thiếu số. */
export function autoQuotePrice(l: QuoteDraftLine, vat: QuoteVatChoice | null): number | null;
export function quotePriceText(l, vat): string;            // moved, now uses autoQuotePrice
export function quotePriceValue(l, vat): number | null;     // moved, unchanged body
export function quoteLineProblems(l, vat, items): string[]; // moved, one new branch
export const MISMATCH_PROBLEM = "số in lệch — chọn giá";
export type QuoteTotalStatus =
  | { kind: "none" } | { kind: "match"; total: number }
  | { kind: "mismatch"; sum: number; total: number }
  | { kind: "unsummable"; lines: number[] };               // 1-based line numbers
export function quoteTotalStatus(lines, printedTotal): QuoteTotalStatus;
export function quoteVerifyCounts(lines): Record<QuoteVerifyStatus, number> & { pending: number };
```

**Rules for `verifyQuoteLine`** (d = `quoteDiscountOf`, tol = `quoteMatchTolerance(SL) + 1e-6`):
1. ĐG unreadable/negative or d null → `unverified`, `netPrinted: null`.
2. SL missing, unreadable, or ≤ 0 → `unverified`.
3. A (after-discount amount) readable → compare C = SL × ĐG × (1 − d/100) with A; within tol → `match`, else `mismatch` with `amountUnitPrice = A ÷ SL`.
4. A not usable, printed amount G readable: compare SL × ĐG with G. Within tol and d = 0 → `match`; within tol and d > 0 → `match_gross`; outside tol → `mismatch` with `amountUnitPrice = G ÷ SL × (1 − d/100)`. The accepted direction is silent on this last case; a gross mismatch is the classic OCR one-digit misread and must not be filled silently.
5. Neither amount usable → `unverified`.

**Rules for `autoQuotePrice`.** `vat` null → null. Status `mismatch`: basis null → null; `"list"` → `computedQuotePrice`; `"amount"` → `preVatUnitPrice(amountUnitPrice, 0, vat)` (guard `amountUnitPrice < MAX_QUOTE_PRICE`; no intermediate rounding, one half-up at the end). Any other status → `computedQuotePrice` and `priceBasis` is ignored. `quotePriceText`: `priceEdit !== null` wins, as today.

**`quoteLineProblems` new branch.** When the price text is empty, `priceEdit === null`, and status is `mismatch` with basis null → push `MISMATCH_PROBLEM` (even when `vat` is null, so the owner sees all pending work before choosing VAT). Otherwise the existing `"chưa có giá ghi"` logic is unchanged.

**Tests (concrete numbers).**
- 70 × 59.292, CK 18, G 4.150.440, A 3.403.361 → `match` (C = 3.403.360,8); `netPrinted` 48.619; Giá ghi 45.018 at 8% (48.619,44 ÷ 1,08 exactly), 44.199 at 10%.
- Tolerance edge, same line: A 3.403.395 → `match` (diff 34,2 ≤ 35); A 3.403.397 → `mismatch`. ĐG misread 59.293 with A 3.403.361 → `mismatch` (diff 57,2).
- Real fixture: all four lines `match`; `netPrinted` of line 1 = 78.021; `computedQuotePrice` still `[72_242, 14_178, 25_344, 574]`; `preVatUnitPrice(95_148, 18, VAT8)` still 72.242 (existing tests stay).
- Mismatch `lineOf({ amountAfterText: "28.000.000" })`: status `mismatch`, `diff.computed` 28.087.689,6; `quotePriceText(l, VAT8)` = ""; problems = `["số in lệch — chọn giá"]`; basis `"list"` → 72.242 (8%), 70.929 (10%), 78.021 (no VAT); basis `"amount"` → 72.016 (8%), 70.707 (10%), 77.778 (no VAT); problems `[]` after choosing; `priceEdit: "70.000"` beats basis.
- Fallbacks: `2 × 1.080`, G 2.160, no CK, no A → `match`; `1 × 1.000`, G 1.000, CK 10, no A → `match_gross`, price 833 at 8%; `2 × 1.000`, G 2.500, CK 10, no A → `mismatch`, `amountUnitPrice` 1.125; SL "" and SL "0" → `unverified`, price still filled; CK "120" → `unverified`, price null.
- Updated old test (160-168): `quoteLineWarnings(l)` equals only `["SL × ĐG = 34.253.280, khác thành tiền in 34.000.000"]`.
- Drift guard: for every case above, `String(quotePriceValue(l, vat))` matches `/^\d{1,16}(\.\d{1,2})?$/` (the server regex at `price-quote-commit.ts:73`).
- `quoteTotalStatus`: real lines vs 38.151.339 → `match`; vs 38.151.400 → `mismatch` (sum 38.151.339); one line without SL and A → `unsummable: [n]`; printedTotal null → `none`.

**Verify.** `pnpm vitest run --project unit lib/hop-tep-ai/__tests__/price-quote-verify.test.ts lib/hop-tep-ai/__tests__/price-quote-draft.test.ts`

## Phase 2 — VAT suggestion (parser, lookup, offer rule)

**Goal.** A serializable suggestion on the review model, plus a pure rule deciding whether it is a one-tap button or only information.

**Files.**
- Modify `lib/hop-tep-ai/quote-document-lines.ts`: add `vatChoiceOfQuoteNote`.
- Create `lib/hop-tep-ai/price-quote-vat-suggestion.ts` (pure) and `lib/hop-tep-ai/__tests__/price-quote-vat-suggestion.test.ts`.
- Modify `lib/hop-tep-ai/price-quote-review-data.ts`: add `vatSuggestion` to the model and one query in the existing `Promise.all` (47-51).
- Modify `lib/hop-tep-ai/__tests__/quote-document-lines.test.ts`: round-trip with `quoteNote` (the file already mocks `@/lib/prisma`, line 8).

**Signatures.**

```ts
// quote-document-lines.ts
export function vatChoiceOfQuoteNote(note: string | null): { inboxItemId: number; vat: QuoteVatChoice } | null;
// price-quote-vat-suggestion.ts
export interface QuoteVatSuggestion { vat: QuoteVatChoice; inboxItemId: number; effectiveFrom: string } // ISO yyyy-mm-dd
/** Mức giảm còn 8% theo NQ 204/2025/QH15 áp dụng đến hết ngày này. */
export const VAT_8_REDUCTION_ENDS = "2026-12-31";
export type VatSuggestionOffer = { kind: "offer"; label: string } | { kind: "info"; text: string };
export function vatSuggestionOffer(
  s: QuoteVatSuggestion, printedVat: PriceQuoteDraft["vatIncluded"], effectiveFrom: string,
): VatSuggestionOffer;
```

**Parser.** Require the prefix `/^Hộp tệp AI #(\d+): /` (build from `INBOX_NOTE_PREFIX`), take the text after the last `" — giá in "`, and match the tail anchored at the end: `/, đã gồm VAT (\d+)%$/` or `/, chưa gồm VAT$/`. The rate must be in `QUOTE_VAT_RATES`, otherwise null. Anchoring after the last separator stops a printed name that itself contains "đã gồm VAT 10%" from being read as the choice.

**Lookup.** `prisma.supplierPriceQuote.findFirst({ where: { supplierId, deletedAt: null, note: { startsWith: INBOX_NOTE_PREFIX } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { note: true, effectiveFrom: true } })`. Order by `createdAt` ("the last decision the owner made"), not `effectiveFrom` (can be backdated). Deleted rows are excluded on purpose: quotes deleted because the VAT was wrong must not feed the next suggestion. Unparseable newest row → `vatSuggestion: null` (no fallback to older rows).

**Offer rule (ordered).**
1. `printedVat === "yes"` and suggestion is "chưa gồm VAT", or `printedVat === "no"` → `info`: "Lần trước ghi «chưa gồm VAT» (tệp #4) — khác với câu VAT in trên báo giá này." No button.
2. Suggestion rate 8 and `effectiveFrom` (the page's current date field; empty counts as today) > `VAT_8_REDUCTION_ENDS` → `info`: "Lần trước 8% (tệp #4, báo giá 23/11/2026) — mức 8% chỉ áp dụng đến 31/12/2026; hỏi lại NCC thuế suất." No button; 8% stays selectable in the dropdown.
3. Otherwise → `offer` with label "Lần trước với NCC này: đã gồm VAT 8% (tệp #4, báo giá 23/11/2026)" or "…: chưa gồm VAT (tệp #4, …)".

**Tests.** Round trip for 0/5/8/10 and "chưa gồm VAT" via `quoteNote`; the real note `Hộp tệp AI #4: Ống PVC Đk 110 class 1 — giá in 95.148, CK 18%, đã gồm VAT 8%` → `#4`, 8; name containing `— giá in 5, CK 0%, đã gồm VAT 10%` followed by a real tail of 8% → 8; "VAT 7%" → null; hand-typed note → null; null → null. Offer rule: 8% + `2026-12-17` → offer; 8% + `2027-01-02` → info; 10% + `2027-01-02` → offer; excluded + printed "yes" → info; excluded + printed "unknown" → offer.

**Verify.** `pnpm vitest run --project unit lib/hop-tep-ai/__tests__/price-quote-vat-suggestion.test.ts lib/hop-tep-ai/__tests__/quote-document-lines.test.ts`

## Phase 3 — Review page UI, docs, changelog

**Files.**
- Create `app/(app)/hop-tep-ai/[itemId]/price-quote-vat-fieldset.tsx` (review.tsx is 274 lines; move lines 156-182 here and add banner + suggestion).
- Create `app/(app)/hop-tep-ai/[itemId]/price-quote-price-cell.tsx` (Giá ghi input, reset link, mismatch detail, two buttons).
- Modify `price-quote-review.tsx`, `price-quote-line-row.tsx`, `docs/user-guide/hop-tep-ai.md` §4e (lines 209, 210, 218), `docs/project-changelog.md`.

**What the owner sees.**
- **VAT fieldset.** While `vat === null`, an amber bordered banner with `role="status"`: printed "yes" without rate → "Báo giá ghi giá đã gồm VAT nhưng không in thuế suất — chọn thuế suất để ra giá ghi."; printed "unknown" → "Báo giá không ghi rõ VAT — chọn cách hiểu giá in để ra giá ghi." Under it, the `offer` button (one tap sets `vatMode` and `vatRate`) or the `info` sentence. After any choice the banner disappears; the offer stays as a small secondary button so the owner can return to it, with `aria-pressed` when the current choice equals it. When the document printed a usable rate (`draft.vatRate !== null`), nothing new is shown.
- **Table.** One new column after %CK: header "Giá sau CK (như in)", right-aligned value `netPrinted` (or "—"), and under it a text chip: "Khớp" (emerald), "Khớp ĐG — %CK chưa đối chiếu" (amber), "Không đối chiếu được" (muted), "Lệch" (destructive). Status is always text, never colour alone. Widths: table `min-w-[1180px]` → `min-w-[1300px]`, Giá ghi `w-36` → `w-44`; the wrapper already scrolls horizontally (`price-quote-review.tsx:192`).
- **Giá ghi cell on a Lệch line.** Detail "Tính 28.087.690 ≠ in 28.000.000 (thành tiền sau CK)" then two stacked `text-xs` buttons with `aria-pressed`: "Theo ĐG × CK: 78.021" and "Theo thành tiền in ÷ SL: 77.778". A click sends `{ priceBasis, priceEdit: null }` (the click is the newer intent). Buttons remain after choosing so the owner can switch. Input placeholder: "chọn VAT" when `vat` is null, "chọn giá" when Lệch and unresolved. "Theo giá tính (X)" shows `autoQuotePrice`, so after a reset the line returns to the chosen basis.
- **Doc-level status line** (replaces the bare "Tổng in" paragraph at line 190 and the total warning at 101-102): "Đối chiếu N dòng ghi: 16 khớp · 1 chưa đối chiếu %CK · 1 lệch (1 chưa chọn giá). Tổng sau CK các dòng 38.151.339 khớp TỔNG CỘNG in." Variants: mismatch shows both numbers plus "tổng in có thể gồm VAT hoặc dòng chưa chép" when `model.excelTruncated` or the 300-line cap applies; `unsummable` names the lines; `none` says the quote prints no total. Counts cover ticked lines; the sum covers all lines, because the printed total does.
- **Mass-Lệch hint.** When at least 3 lines and more than half of the ticked lines are Lệch: "Nhiều dòng lệch — có thể máy đọc nhầm cột (Tiền CK ↔ Tổng tiền SCK) hoặc kiểu số; so lại với tệp, cần thì bỏ tệp rồi tải lại." No bulk-accept button: it would defeat "khớp thì mới ghi".

**Server/client consistency without a payload change.** `submit()` keeps `unitPrice: String(quotePriceValue(l, vat))` with only the import path changed. `priceBasis` never leaves the browser. Old tab + new server and new tab + old server both send the identical strict shape. The Phase 1 drift-guard test pins the integer-string contract.

**Verify.** `pnpm exec tsc --noEmit`; `pnpm lint`; `pnpm test`. Manual on files #11/#12/#13: banner visible, one tap on the suggestion fills every Khớp line; line "Đai ốc 48" still blocked by `repeatedItemProblems`; with DevTools unavailable, verify the mismatch path on a copy of the xlsx with one edited K cell uploaded to a dev database.

## Edge cases handled explicitly

- **SL = 0 or blank:** `unverified`, price filled from ĐG × CK, chip "Không đối chiếu được"; the amount-basis division never runs.
- **Unreadable numbers:** unreadable A falls to the gross comparison; unreadable ĐG gives `netPrinted` "—" and the existing "chưa có giá ghi"; existing "không đọc được …" warnings stay.
- **%CK out of range:** `quoteDiscountOf` null → `unverified`, no price, existing warning.
- **`priceEdit` vs `priceBasis`:** typed text wins; a basis click clears the typed text; reset returns to the basis price. Typed prices do not follow VAT changes (existing behaviour, now stated in the guide).
- **VAT changed after choosing basis:** the price is derived on every render from `priceBasis` + `vat`; back to "no VAT chosen" blanks the field but keeps the basis.
- **Total with unverifiable lines:** `unsummable` names them; the total never changes a line's status.
- **Last note says "chưa gồm VAT":** one tap only when the document does not say "đã gồm VAT"; otherwise information only.
- **Suggestion chain:** after #11 is committed, #12 is offered "tệp #11"; a wrong choice would propagate, which is why the label always shows file and date and the suggestion is never a prefill.
- **Khớp plus amber warning:** removed for net (accepted) and also for gross by using the same tolerance in the gross warning; without this, a formula-driven ĐG (display 59.292, real 59.292,4) gives "Khớp" and "SL × ĐG khác thành tiền in" on the same line.
- **CK above 50%:** a 1-đồng ĐG misread passes as Khớp; the net unit price error is under 0,5 đồng, so it is acceptable.

## Risks and rollback

- **Mass Lệch on scanned PDFs** makes the page slower to approve than today. Mitigation: the hint above; measure Lệch share on the first real PDF quotes.
- **Notes do not record the basis.** A line saved on the amount basis (or typed) carries a note claiming "giá in P, CK d%", which no longer reproduces the stored price. This already exists for typed prices; it is now one click away.
- **Hard-coded legal date.** If the 8% reduction is extended, rule 2 wrongly demotes the suggestion; the cost is one manual dropdown choice until the constant is updated. A web search on 2026-12-21 found no extension beyond 31/12/2026 (secondary sources only, see links).
- **Moved exports.** Three functions change module; `tsc` catches every missed import. Grep shows only the two tsx files and one test use them.
- **Rollback.** One revert restores everything: no migration, no stored-data change, no payload or note change. Prices saved meanwhile remain valid pre-VAT prices.

## Disagreements with the accepted direction

1. **Module placement.** The brainstorm says "viết hàm thuần mới trong `price-quote-draft.ts`"; the packet says a new module. The new module also has to own `quotePriceText` / `quotePriceValue` / `quoteLineProblems`, otherwise `price-quote-draft.ts` and the new module import each other.
2. **Gross mismatch without an after-discount amount** is not covered by the accepted fallbacks; I classify it as Lệch (rule 4), not "khớp ĐG".
3. **Gross warning tolerance** (`price-quote-draft.ts:123`, 1 đồng) should follow `max(1, SL ÷ 2)` on the review page, while `arithmetic` stays as is for `scoreLines`. This leaves a small, deliberate difference between style scoring and the page.
4. **Suggestion is not always a button.** The accepted text implies a button whenever a note parses; I demote it in the two cases above.
5. **Packet line numbers are stale** (not a design issue): `computedQuotePrice` is at 203-209, `quoteLineWarnings` 258-271, `quoteTotalWarning` 274-286, `quoteNote` at `price-quote-commit.ts:174-181` is correct.

## Unresolved questions

1. Should the note record the basis for amount-basis lines (for example a trailing "; giá theo thành tiền")? It needs a note-format decision the contract currently forbids.
2. Is `effectiveFrom` of `supplier_price_quotes` always UTC midnight of the business date, so `toISOString().slice(0, 10)` is the right label? I assumed yes from `toBusinessDateFromInput` (`price-quote-commit.ts:207`); confirm in `lib/ledger/business-date.ts`.
3. Does the owner want the 8% cut-off keyed on the effective date (my choice) or on today's date?
4. Should a Lệch line caused by a misread SL also warn that the stored order quantity (`quoteDocumentLine`) is suspect? Out of scope here, but the same misread feeds "Báo giá ↔ Thực nhập".

Sources for the VAT end date: [thuvienphapluat.vn — Resolution 204/2025/QH15](https://thuvienphapluat.vn/van-ban/Thue-Phi-Le-Phi/Resolution-204-2025-QH15-reduction-in-value-added-tax-663154.aspx), [luatvietnam.vn](https://luatvietnam.vn/tin-van-ban-moi/da-co-nghi-quyet-204-2025-qh15-ve-giam-thue-gia-tri-gia-tang-den-het-nam-2026-186-102713-article.html), [PwC Vietnam news brief](https://www.pwc.com/vn/vn/publications/news-brief/250618-approval-for-extending-vat-cut.html).

Status: DONE_WITH_CONCERNS — full scope planned in three phases; concerns are the unrecorded price basis in notes, mass Lệch on OCR sources, and a hard-coded 8% end date.
