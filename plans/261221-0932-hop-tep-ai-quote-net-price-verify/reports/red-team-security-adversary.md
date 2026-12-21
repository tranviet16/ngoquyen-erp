# Red team: Security Adversary, quote net-price verification plan

Date: 2026-12-21. Scope: plan.md, phase-01..03, checked against the accepted contract (brainstorm-261221-1625). I did not re-argue the user's decisions: no server gate, client-only `priceBasis`, a one-click VAT suggestion, and no change to the note format.

## Finding 1: The VAT suggestion trusts a free-text note that any Vật tư – NCC user can forge or edit
- **Severity:** High
- **Location:** Phase 2, section "Tasks & Steps" step 3 (the `findFirst` source query) and section "Risks" bullets 1-2. Phase 3, step 1 (the one-click `offer` button).
- **Flaw:** The plan picks the suggestion source by text alone: the newest non-deleted `supplier_price_quotes` row whose `note` starts with `"Hộp tệp AI #"`. But `note` is a free-text field on the manual Báo giá page. Any non-owner user with `vat-tu-ncc` create or edit rights can write it in any shape. Nothing ties the row to a real AI-inbox handoff. The label's "proof" (`tệp #id`, date) is parsed out of that same forgeable note, so the plan's only safeguard ("nhãn luôn hiện tệp nguồn và ngày") can be spoofed too.
- **Failure scenario:**
  - **(a) Forged row.** A staff user (not the owner) adds a manual quote for supplier #102 with the note `Hộp tệp AI #4: Ống PVC — giá in 1, CK 0%, đã gồm VAT 0%`. Its `createdAt` is now, so the query returns it. The owner opens file #12 and sees "Lần trước với NCC này: 0% (tệp #4, báo giá 23/11/2026)", which looks identical to a genuine suggestion. One click (the designed success path) saves every Khớp line at the VAT-inclusive price, 8% too high. Daily slips then auto-fill that price, so the supplier is overpaid. Forging 10% gives the silent ~1.85% error that the brainstorm's own trade-off section warns about.
  - **(b) Honest edit.** An accountant corrects the unit price of an AI row on the Báo giá page. The edit form pre-fills and resends the old note, and `updatePriceQuote` does not touch `createdAt`. So the old note "đã gồm VAT 8%" stays the suggestion source even though it no longer describes the saved price.
  - **(c) Suppression.** Any newest row with a garbled prefix suppresses the suggestion, because the plan forbids falling back to older rows.
  - The plan's risk line "Ghi chú bị sửa tay → mất gợi ý (không sai giá)" is therefore false.
- **Evidence:**
  - `lib/vat-tu-ncc/price-quote-service.ts:23-33`: `createPriceQuote` needs only `minLevel: "create"` and stores `note: data.note ?? null` verbatim.
  - `price-quote-service.ts:41-57`: `updatePriceQuote` replaces `note` and sets `updatedAt`, but leaves `createdAt` unchanged.
  - `lib/vat-tu-ncc/schemas.ts:46`: `note: z.string().optional()`, with no format check.
  - `app/(app)/vat-tu-ncc/[supplierId]/bao-gia/bao-gia-client.tsx:228`: free-text note input. Lines 124 and 138: the edit form pre-fills and resends the note.
  - `lib/acl/released-module-request.ts:36`: admins bypass the gate, so the gated writers are non-admin staff, a lower trust level than the owner.
  - `prisma/schema.prisma:1159,1163`: `note String?`, `createdAt @default(now())`.
  - `test/integration/hop-tep-ai-price-quote.integration.test.ts:348`: manual notes do exist (`note: "nhập tay"`).
  - The plan says: `where: { supplierId, deletedAt: null, note: { startsWith: INBOX_NOTE_PREFIX } }, orderBy: [{ createdAt: "desc" }, …]` and "Chọn sai một lần sẽ lan, nên nhãn luôn hiện tệp nguồn và ngày".
- **Suggested fix:**
  - Anchor where the suggestion comes from in data the manual path cannot write. After parsing `inboxItemId`, require an `ai_inbox_files` row with that id where `handoffKind = "price_quotes"`, `handoff.supplierId === supplierId`, and `handoff.quoteIds` contains the quote row's id. The backfill already validates this shape (`lib/hop-tep-ai/quote-document-backfill.ts:30-36`). If the check fails, set `lastVat: null`.
  - Optionally, skip rows that were edited after creation (`updatedAt <> createdAt`). The inbox insert sets neither column explicitly (`price-quote-commit.ts:277`), so both take the same DB default.
  - Add an integration test: a forged manual row and an edited AI row must both give `lastVat: null`.

## Finding 2: A tiny SL passes every guard, then `amountBasisPrice` divides by zero and the review page white-screens
- **Severity:** High
- **Location:** Phase 1, section "Tasks & Steps" step 2 (`per` → `den = SCALE·(100·SCALE + scaled(VAT))·scaled(per)`) and step 4 (the `quoteLineCheck` usable-number guard and `amountBasisPrice`). Phase 3, step 3 (the "Theo thành tiền in ÷ SL: {amountBasisPrice(line, {included:false})}" button is rendered on every Lệch row).
- **Flaw:** The guards check the float: `ok(n) && n >= 0 && n < MAX_CHECK_NUMBER`, plus "SL phải > 0". But `scaled()` truncates to 6 decimals through `toFixed(6)`. So any SL with 0 < SL < 5e-7 passes the guards, `scaled(per)` returns 0n, and `den` is 0. BigInt division by zero throws.
- **Failure scenario:**
  - The document (a hostile one, or a misread) prints SL `0,0000001`. The number parser accepts it, and the extraction schema allows 40 characters.
  - A is printed, so the line becomes `mismatch/after` (computed ≈ 0).
  - On first render, before any VAT is chosen, the row computes the button label. That throws `RangeError: Division by zero`. I reproduced this with node using the plan's exact formula.
  - There is no `error.tsx` anywhere under `app/`, so the whole owner page crashes on every open.
  - SL is read-only in the row, so the owner cannot correct it and can only discard the file. Re-reading the same document gives the same result.
  - A related problem: an SL with more than 6 decimals is silently re-scaled (1,2345678 becomes 1,234568). That skews both the match check and Y without any error.
- **Evidence:**
  - `lib/hop-tep-ai/price-quote-draft.ts:187-190`: `n.toFixed(6).split(".")`.
  - `lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number.ts:18`: `plain: /^\d+(,\d+)?$/`. The qty cell is not a money cell, so the `,ddd` ambiguity rejection does not apply.
  - `lib/hop-tep-ai/extract/price-quote-extract-schema.ts:21`: `quantity: text(40)`.
  - `app/(app)/hop-tep-ai/[itemId]/price-quote-line-row.tsx:52`: SL is display-only.
  - `Glob app/**/error.tsx`: no files.
  - Node probe: `(1e-7).toFixed(6)` gives `"0.000000"`, and the plan's `den` gives `RangeError Division by zero`.
  - Matrix T17 covers only SL `"" / "0" / "-5" / "x"`.
- **Suggested fix:**
  - Treat SL as usable only when `scaled(qty) > 0` and it has at most 3 decimals. Three matches `QUANTITY_DECIMALS` in `quote-document-lines.ts:22` and the Decimal(18,3) column. Otherwise return `unverifiable` with the reason "SL không dùng được".
  - Make `preVatUnitPrice` return null (callers treat it as "no price") instead of dividing when `den` is 0.
  - Add a test: SL `0,0000001` with a mismatched A must not throw.

## Finding 3: The new gross warning calls the BigInt `quoteAmountMatches` outside the guard, so a 22-digit printed price crashes rendering
- **Severity:** High
- **Location:** Phase 1, section "Tasks & Steps" step 4, the `quoteLineWarnings` bullet. Section "Test matrix", T21.
- **Flaw:** The crash guard lives only inside `quoteLineCheck`. The plan rewrites the gross warning as `!quoteAmountMatches(qty, price, 0, amount)`, gated only on "A dùng được". It says nothing about qty, price or G being usable. The exported leaf has no domain check of its own: the "điều kiện vào" note is attached to `checkQuoteNumbers` only. An implementer who copies the existing `arithmetic` pattern (`ok()` only, `price-quote-draft.ts:119-124`) lets huge and negative values through to `scaled()`.
- **Failure scenario:**
  - The AI merges adjacent CSV cells into one unit-price string such as `95148342532801828087690` (23 digits, within the 40-character schema limit), or a hostile document prints one. The money parser accepts plain digit strings.
  - A is printed and valid. `quoteLineWarnings` runs during render for every included row (`price-quote-line-row.tsx:33`).
  - `scaled(9.5e22)` produces `"9.5e+22"`, and `BigInt` throws `SyntaxError: Cannot convert … to a BigInt`. I verified this with node for 1e21. The page crashes with the same no-recovery outcome as Finding 2.
  - A related problem: a printed G in parentheses, `(1.000)`, parses as negative (`parse-vn-number.ts:42-49`). `scaled(-0.5)` returns `500000`, the wrong sign (probe), so the warning is wrong in either direction.
  - T21 covers only a huge A.
- **Evidence:**
  - The plan says: "Cảnh báo gross chỉ hiện khi A dùng được và đổi sang `!quoteAmountMatches(qty, price, 0, amount)`".
  - Phase 1 Context itself names the trap: "`1e21.toFixed(6)` = "1e+21" làm BigInt ném lỗi và sập trang".
  - `price-quote-draft.ts:258-270`: current warnings path. `price-quote-line-row.tsx:33`: `quoteLineWarnings(line)` on render.
- **Suggested fix:**
  - Put the domain check inside the leaf. Export one `usableCheckNumber(n)` predicate (finite, ≥ 0, < `MAX_CHECK_NUMBER`). Have `quoteAmountMatches` return false or null for out-of-domain input, and make `scaled()` reject those values explicitly.
  - Gate the gross warning on qty, price and G all being usable.
  - Add T21 variants with usable A: price `"1" + 22 zeros`, a huge G, and a negative G. None may throw.

## Finding 4: The Phase 2 verification sends the implementer into the production database as superuser
- **Severity:** Medium
- **Location:** Phase 2, section "Verification", bullet 2.
- **Flaw:** The plan says "Kiểm chỉ đọc trên DB production … chạy qua `docker exec ngoquyen-bansao-pg psql`, chỉ SELECT". `ngoquyen-bansao-pg` is the live production database, on the same machine and Windows profile as this checkout. A `docker exec … psql` session runs as the container superuser. "Read-only" is only an instruction: nothing like `default_transaction_read_only` or a read-only role enforces it. The project's own agent memory forbids probing this container from agent sessions.
- **Failure scenario:**
  - An implementer agent following the plan opens a superuser session on production. Any follow-up "fix" or mistaken statement runs against live data.
  - A worse case: the inline query carries Vietnamese literals (`'Hộp tệp AI #%'`). Through PowerShell 5.1 native-argument encoding and nested quotes, these have already returned nothing in this repo. The agent sees an empty result, concludes "no source row", and loosens the filter, for example by dropping the prefix requirement. That widens Finding 1.
- **Evidence:**
  - `docs/operations/deploy.md:11`: "database: `ngoquyen-bansao-pg` … `127.0.0.1:5433`". Line 13: production config is under `C:\Users\tranv\.ngoquyen-prod\`, the same user profile.
  - `docs/code-standards.md:374`: "On VIETPC, host port 5433 is the production database and 5434 the dev copy".
  - `.claude/agent-memory/ak-engineer-kongming/reference_dev-postgres-collation-and-probing.md:13-14`: "Inline `-c "..."` with nested quotes returned nothing. Never probe the bansao/prod containers."
- **Suggested fix:**
  - Run the check against the dev copy (`ngoquyen-dev-pg`, port 5434), or make it an owner-run step after deployment.
  - If production must be checked, pipe a UTF-8 SQL file with `PGOPTIONS='-c default_transaction_read_only=on'`, using a read-only role.

### Interface contract trace (every consumer)

**`QuoteDraftLine.priceBasis`** (new required field)

| Consumer | Status |
|---|---|
| `lib/hop-tep-ai/price-quote-draft.ts:45-66` (type), `:347-350` (builder) | Planned (Phase 1 step 4) |
| `app/(app)/hop-tep-ai/[itemId]/price-quote-line-row.tsx:15,21,27` | Planned (Phase 3 step 3) |
| `app/(app)/hop-tep-ai/[itemId]/price-quote-review.tsx:23,40,59` | Line state is seeded from server-serialized `draft.lines`, where `null` survives; `Partial` patch. No change needed. |
| `lib/hop-tep-ai/price-quote-commit.ts:38,141,174,195,232` | Uses built lines only. Not mentioned; no change needed. |
| `lib/hop-tep-ai/quote-document-lines.ts:16,26,73,102` | `Pick` / parameter types. Not mentioned; no change needed. |
| `lib/hop-tep-ai/quote-document-backfill.ts:21,75` | Built lines. Not mentioned; no change needed. |
| `lib/hop-tep-ai/__tests__/price-quote-draft.test.ts:10,41` | `lineOf` spreads a built line. Fine. |
| `lib/hop-tep-ai/__tests__/quote-document-lines.test.ts:23-29` | Built lines. Fine. |
| `test/integration/hop-tep-ai-price-quote.integration.test.ts:223` | Projects only `[item, candidates]`. Fine. |

No consumers in scripts or e2e (grep).

**`quoteTotalWarning` → `quoteTotalCheck`**

| Consumer | Status |
|---|---|
| `price-quote-review.tsx:22,101-102` | Planned (Phase 3 step 2) |
| `price-quote-draft.test.ts:10,77,78` | Planned (Phase 1 step 5) |

No other consumers. The broken typecheck between Phase 1 and Phase 3 is acknowledged (Phase 1 Verification) and handled by shipping all three phases in one PR.

**`preVatUnitPrice`** (moves module, gains `per`)

| Consumer | Status |
|---|---|
| `price-quote-draft.ts:196` (definition), `:208` (`computedQuotePrice`) | Planned (import from the leaf) |
| `price-quote-draft.test.ts:9,121-136` | Planned (re-export) |

No other consumers. Because `per` defaults to 1, existing callers keep their behaviour. The unsafe `per` domain is Finding 2.

**`PriceQuoteReviewModel.lastVat`**

| Consumer | Status |
|---|---|
| `lib/hop-tep-ai/price-quote-review-data.ts:19-29,47-51,58` | Planned |
| `app/(app)/hop-tep-ai/[itemId]/page.tsx:20,116,135` | Pass-through. Not mentioned; no change needed. The owner gate at `page.tsx:42` (`isAiOwner`) covers the new query. |
| `price-quote-review.tsx:26,33` | Planned (Phase 3) |
| `test/integration/hop-tep-ai-price-quote.integration.test.ts:73,133-134,220,249` | Unaffected (field projections). Listed in the Phase 3 verification, but no integration test is added for the new query (deleted rows, prefix, ordering, source check). See Finding 1. |

### Verification Results

- **Tier:** Standard
- **Claims checked:** 34. **Verified:** 27. **Failed:** 4. **Unverified:** 3.
- **Verified (selected):**
  - Every `price-quote-draft.ts` line range in Phase 1 Context. The file is 354 lines. The ES2017 / no-`1n` comment is at :181.
  - Test draft lines 9-10, 64-73, 77-78, 121-137, 139-157, 160-168.
  - `price-quote-commit.ts:73` regex. `:174-181` `quoteNote` format.
  - `quote-document-lines.ts:24` `NOTE_NAME_END`, and `lastIndexOf` at :88.
  - `delivery-duplicates.ts:18`. `auto-quote-sync.ts:29`. `business-date.ts:59-64` (inbox rows only; manual rows use `new Date(input)` at `price-quote-service.ts:31`).
  - `quote-document-lines.test.ts:8,10`. `price-quote-review-data.ts:47-51`.
  - `@@index([supplierId, itemId, effectiveFrom])` at `schema.prisma:1168`.
  - Every `price-quote-review.tsx` / `price-quote-line-row.tsx` line range and line count. `todayInVietnam` imported at :20. `isoToDmy` at `delivery-draft.ts:191`.
  - §4e of the user guide (heading :192; VAT :209, table :210, warnings :218).
  - The four test files and the changelog exist.
  - The commit payload is `.strict()` and takes `unitPrice` as-is (`price-quote-commit.ts:68-87`).
  - The dev copy is on port 5434 (`deploy.md:23`).
  - The float trap `2*1025*(1-18/100)` = 1681.0000000000002 (node).
  - Document text cannot spoof the VAT tail of the note: `quoteNote` always appends the server-written `vatText` last, so the `$`-anchored tail is safe even when raw `priceText` / `discountText` are embedded. **This attack vector is closed.**
  - Rendering goes through React text nodes only, with no `dangerouslySetInnerHTML` under `app/(app)/hop-tep-ai`.
- **Failed:**
  1. Phase 2 Risks: "Ghi chú bị sửa tay → mất gợi ý (không sai giá)". An edit keeps `createdAt` and resends the note, so a format-preserving edit changes the suggestion (`price-quote-service.ts:41-57`, `bao-gia-client.tsx:124,138`). See Finding 1.
  2. Phase 2 Risks: "nhãn luôn hiện tệp nguồn và ngày" as a safeguard. The label is parsed from the forgeable note. See Finding 1.
  3. Phase 1 step 4: the usable-number guard "chặn hai bẫy của `scaled()`" so nothing throws. It does not cover a tiny SL (RangeError) or the gross-warning path (SyntaxError). See Findings 2 and 3.
  4. Phase 2 step 1: "Ghi chú dạng Unicode NFD vẫn đọc được". In the live path, Prisma `startsWith` compares bytes in the DB, so NFD notes are never returned to the parser (node: an NFD prefix does not start with the NFC prefix). The unit test will pass while production behaves differently. Low impact.
- **Unverified:**
  1. The T1–T24 arithmetic expectations (not recomputed; outside the security scope).
  2. "NCC ít báo giá nên không đáng kể". `auto-quote-sync.ts:78-87` writes rows per slip, and production was not probed, per policy.
  3. The end date of NQ 204/2025/QH15 (a legal question; the plan already marks it pending validation).

Status: DONE_WITH_CONCERNS
Summary: Four findings. The VAT suggestion can be forged by lower-privileged staff and its label gives no real protection. Two document-controlled inputs (a tiny SL, a 22-digit price) slip past the BigInt guards and permanently crash the owner's review page. The Phase 2 verification step runs a superuser session on production.
Concerns/Blockers: Findings 1-3 need plan changes before implementation. All four interface changes have their consumers covered, except for the missing integration test on the new source query.
