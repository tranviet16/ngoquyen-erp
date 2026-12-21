# Debate evidence packet — Hộp tệp AI: quote net-price verify

Shared input for the three independent planner candidates. Facts below are verified against source and the production database on 2026-12-21. Accepted contract: `plans/reports/brainstorm-261221-1625-hop-tep-ai-quote-net-price-verify.md` (read it first; it is authoritative for outcome, constraints, non-goals, acceptance criteria, and the user's VAT decision).

## User request

Supplier quote slips print only unit price and % discount, not the final price, so the final price was not entered. Make the AI file box compute the final price from those facts, cross-check against the printed values, and when they match, write it into the price field.

## Root cause (proven)

- Production inbox files #11/#12/#13 (`báo giá ngô quyền 15/16/17.12.xlsx`, supplier #102) share one template: STT | Tên | ĐVT | SL | Đơn giá | Thành tiền | %CK | Tiền CK | Tổng tiền SCK. Money cells are Excel formulas (`K = G − G×I%`) displayed `#,##0`, so printed amounts are rounded from fractions (70 × 59,292 × 0.82 = 3,403,360.8 printed "3,403,361"). Some lines have blank %CK (= 0). Footer "Giá trên đã bao gồm VAT", no VAT rate printed.
- File #11 extraction is correct (18 lines; `vatIncluded: "yes"`, `vatRate: null`; one duplicated line warned). #12/#13 were still extracting.
- `computedQuotePrice` (`lib/hop-tep-ai/price-quote-draft.ts:220-227`) returns null when the VAT choice is null. `price-quote-review.tsx:38-53`: `vatIncluded "yes"` preselects radio "included" but the rate select stays "" → `vat = null` → "Giá ghi" blank on every row; page problem "chọn thuế suất VAT" (`price-quote-review.tsx:84-86`). This is what the user saw.
- History: file #4 (2026-12-03, same supplier) saved 52 prices with "đã gồm VAT 8%" chosen manually; stored prices correct (95,148 × 0.82 ÷ 1.08 = 72,242). Notes look like `Hộp tệp AI #4: Ống PVC Đk 110 class 1 — giá in 95.148, CK 18%, đã gồm VAT 8%`.

## Relevant code (read before planning)

| File | Lines | What matters |
|---|---|---|
| `lib/hop-tep-ai/price-quote-draft.ts` | 354 total | Pure, shared client/server. `QuoteDraftLine` (47-68), `parseQuoteLine` (101-109), `discountOf` (112-115), `arithmetic` (118-128, also used by `scoreLines` 140-150 to choose number style — do not change its semantics), `preVatUnitPrice` (208-217, BigInt half-up), `computedQuotePrice` (220-227), `quotePriceText` / `quotePriceValue` (230-240), `quoteLineProblems` (251-272), `quoteLineWarnings` (275-289, net warning at ~287 with 1-đồng tolerance), `quoteTotalWarning` (292-304). File is already over 200 lines → new logic belongs in a new kebab-case module. |
| `app/(app)/hop-tep-ai/[itemId]/price-quote-review.tsx` | 274 | Client component. VAT state (38-39, 52-53), page problems (83-92), warnings incl. total (96-103), submit payload (105-133: `unitPrice: String(quotePriceValue(l, vat))`), VAT fieldset (155-180), table header (~190-205). |
| `app/(app)/hop-tep-ai/[itemId]/price-quote-line-row.tsx` | 131 | Row cells: printed name, ĐVT, SL, giá in, %CK, Giá ghi input (`quotePriceText`, `priceEdit`, "Theo giá tính (X)" reset button), item picker. |
| `lib/hop-tep-ai/price-quote-review-data.ts` | 59 | Server (`server-only`). Builds `PriceQuoteReviewModel { itemId, draft, items, supplier, excelTruncated }` for `app/(app)/hop-tep-ai/[itemId]/page.tsx:116`. Place to add the supplier's last VAT choice. |
| `lib/hop-tep-ai/price-quote-commit.ts` | 295 | `server-only`. Strict payload schema (66-100): `effectiveFrom`, `vat`, `lines[{lineIndex, unitPrice, item}]`, `acks`. `quoteNote` (174-181) writes the note suffix `đã gồm VAT N%` / `chưa gồm VAT`. Server takes client `unitPrice` as-is (reviewer may type any price). |
| `lib/hop-tep-ai/quote-document-lines.ts` | — | Pure (no server-only; tsx scripts import it). Already parses notes: `printedNameOfQuoteNote` (~85-90) uses `lastIndexOf(" — giá in ")`; `INBOX_NOTE_PREFIX = "Hộp tệp AI #"` from `delivery-duplicates.ts:18`. Natural home for a note-suffix VAT parser. |
| `lib/hop-tep-ai/__tests__/price-quote-draft.test.ts` | 236 | Vitest. Real 4-line fixture (English number style, "18.0"). Test at 160-168 asserts the net-warning text "SL × ĐG × (1 − CK) = 28.087.689,6, khác thành tiền sau CK in 28.000.000". |
| `lib/vat-tu-ncc/...` `SupplierPriceQuote` | `prisma/schema.prisma:1153` | Table `supplier_price_quotes` (supplierId, itemId, unitPrice Decimal(18,2), effectiveFrom, note, deletedAt, createdAt). |
| `docs/user-guide/hop-tep-ai.md` | §4e ~194-225 | User guide for the price-quote review page (VAT line 209, note format 225). |
| `docs/project-changelog.md` | top | Changelog entries are prose paragraphs per change. |

Other facts:
- `delivery-quote-prefill.ts` auto-fills delivery-slip unit prices from saved quotes; stored quote prices must stay pre-VAT.
- Number helpers: `parseNumberText(text, "vn", {money:true})`, `formatPlain(n)` (Vietnamese format).
- Project stack: Next.js (non-standard version — read `node_modules/next/dist/docs/` before touching Next APIs), React client components, Prisma, Vitest, pnpm. Code comments are Vietnamese. Run `pnpm vitest run <file>`, `pnpm tsc --noEmit` (check package.json scripts), `pnpm lint`.

## Accepted direction (from brainstorm + kongming)

1. Per-line verification status, computed without VAT: C = SL × ĐG × (1 − CK) vs A = printed after-discount amount. Khớp when |C − A| ≤ max(1, SL ÷ 2) (same net unit price to the đồng). Fallbacks: no after-discount amount and CK = 0 → compare with printed amount; no after-discount, CK > 0, printed amount present → "khớp ĐG, %CK chưa đối chiếu" (fill, labelled); no SL / SL = 0 / no amounts → "không đối chiếu được" (fill, labelled). Remove the old net warning in `quoteLineWarnings` so a line is never both Khớp and warned.
2. Always-visible column "Giá sau CK (như in)" = ĐG × (1 − CK).
3. Lệch → Giá ghi blank + blocking problem "số in lệch — chọn giá" + two buttons "Theo ĐG × CK: X" / "Theo thành tiền in ÷ SL: Y". Choice stored as client-only `priceBasis: "list" | "amount" | null`; amount basis still converts to pre-VAT via `preVatUnitPrice(A ÷ SL, 0, vat)`. `priceEdit` (manual typing) stays.
4. One doc-level status line: lines' sum vs printed TỔNG CỘNG. Does not upgrade per-line status.
5. VAT: one-tap suggestion (user's decision, not prefill). Banner "Báo giá không in thuế suất — chọn để ra giá ghi" + button "Lần trước với NCC này: N% (tệp #id, dd/mm/yyyy)" sourced from the newest non-deleted `supplier_price_quotes` row of the supplier whose note starts with `Hộp tệp AI #`, parsing suffix `đã gồm VAT N%` / `chưa gồm VAT`. Unparseable → no suggestion.
6. No server gate, no payload change, no migration, no note-format change, no extraction change.

## Acceptance criteria (verbatim from contract)

- Files #11/#12/#13: after one tap on the VAT suggestion, every Khớp line has a Giá ghi without typing.
- Line 70 × 59,292, CK 18%, printed 3,403,361 → Khớp.
- 95,148 × 0.82 ÷ 1.08 still → 72,242.
- A deliberately mismatched line → Giá ghi blank, both numbers and both buttons shown; after choosing, changing VAT re-computes.
- Pure tests for verification and note-VAT parser; old net-warning test updated; typecheck and lint clean.
