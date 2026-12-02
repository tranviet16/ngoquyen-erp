# Code Review: Hộp tệp AI phase 5 (Phiếu giao hàng)

Branch `feat/hop-tep-ai-phieu-giao`, uncommitted diff against `299de1f` (26 files, about 1.37k insertions).
Spec: `plans/261201-1051-hop-tep-ai-claude-cli/phase-05-phieu-giao-hang.md`.

## Scope

- Refactor: `lib/vat-tu-ncc/delivery-lines-tx.ts` (new) and `lib/vat-tu-ncc/delivery-service.ts`
- Read step: `lib/hop-tep-ai/extract/delivery-extract-{schema,prompt}.ts`, `lib/hop-tep-ai/detail-read.ts`
- Review and commit: `lib/hop-tep-ai/delivery-{draft,duplicates,commit,review-data}.ts`, `inbox-service.ts` (`commitDeliverySlip`), `inbox-confirm.ts`, `inbox-queries.ts`, `inbox-action-support.ts`, `handoff-tx.ts`
- UI: `app/(app)/hop-tep-ai/[itemId]/{delivery-review,page,confirm-card}.tsx`
- Tests: `delivery-draft.test.ts`, `hop-tep-ai-delivery.integration.test.ts`, `hop-tep-ai-handoff.integration.test.ts`, `module-release-entrypoints.test.ts`

### Checks run

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx eslint` on the changed paths | clean |
| `vitest --project unit lib/hop-tep-ai lib/vat-tu-ncc test/unit/module-release-entrypoints.test.ts` | 21 files, 264 tests pass (includes `delivery-actions.test.ts`) |
| `npm run risk:verify` | pass (21 server-action files) |
| Integration tests | **not run** (brief forbids DB). The changes are uncommitted and not pushed, so CI has not run them either. The "8/8 + 48 vat-tu tests on 5438" claim in the plan's implementation notes is unverified. |
| tsx probe of `delivery-draft.ts` | confirms the parsing and unit-warning behaviour cited in H1 and M1 |

### Refactor verdict (manual entry)

`createDeliveryLineInTx` keeps the old order exactly: `anyLocked` (admin only) → `create` → `applyAdminSlipChange` or `syncDeliveryLedger` → `syncAutoQuote` → `{...created, ledgerStatus, quoteChange}`. `createDelivery` still runs guard → `lockSuppliers` → `assertProjectActive` → `assertPeriodOpen(guard)` before calling it. `updateDelivery` and `softDeleteDelivery` only switched their imports. The type re-export from a `"use server"` file has repo precedent (`lib/tai-chinh/state-obligation-matrix.ts`). **I found no regression in manual entry.**

### Spec verification list

| Spec item | Status |
|---|---|
| One transaction, audit, ledger sync | covered (test 2; ledger goes through the auto-created monthly period) |
| Signed period: error, no rows | covered (test 3) |
| Line without an item is blocked | covered (zod, test 4) |
| Two parallel commits of the **same** item | covered (test 5) |
| Duplicate with a manual row: untick blocks, tick commits | covered (test 6) |
| 50 lines within the tx limit | covered (test 8); the schema allows 100 |
| Staff denied | covered (test 4) |
| Recompute under lock rejects changed duplicates | **not covered**. `DUPLICATES_CHANGED` is never thrown in tests (M2). |
| All old vat-tu-ncc tests green | unit: yes; integration: unverified |

## Overall assessment

The transaction frame, owner-only gate, server-side supplier/project, lock ordering (inbox row, then supplier advisory lock) and the signed-period behaviour are correct. No Critical issues. The main risk is upstream of the transaction: **what quantity and unit actually get written**. Unit mismatches only produce a warning, and quantity parsing can silently be off by 1000×. Both turn into wrong stock figures and polluted auto-quotes that later price other slips.

---

## Critical

None found.

## High

### H1. A printed unit different from the catalogue unit only warns; the line is saved in the catalogue unit and the per-printed-unit price becomes an auto-quote

- `lib/hop-tep-ai/delivery-draft.ts:131-133`: the mismatch goes into `lineWarnings` (amber, never blocks).
- `lib/hop-tep-ai/delivery-commit.ts:92-100`: `unit` is always `item.unit` from the catalogue; quantity and price are written as printed.
- `app/(app)/hop-tep-ai/[itemId]/delivery-review.tsx:145,163`: there is no unit field per line. Manual entry does let the user set `unit` per row (`deliverySchema.unit`).

**Failure scenario.** The slip prints "Xi măng PCB40 — 250 bao × 90.000 = 22.500.000". The page suggests "Xi măng PCB40 (tấn)" and shows the amber warning. The owner clicks Ghi.
1. The row says 250 **tấn** at 90.000/tấn, so stock is off by 20×.
2. `syncAutoQuote` creates "Tự tạo từ phiếu ngày #id" at 90.000/tấn, effective from that date.
3. The manual form now auto-fills 90.000 for cement.
4. Chốt kỳ prices the unpriced cement slips of later days from that quote, so the debt is understated.

**Warning fatigue.** The comparison is an exact normalised string, so routine synonyms warn on every line. The probe shows `m³` vs `m3` warns; `khối` vs `m3` warns the same way. Owners will learn to ignore the one warning that matters.

**Fix (product decision; options):**
- (a) Minimum: make a unit mismatch a blocking problem that the owner clears with a per-line tick (same pattern as the duplicate acks), and add a small synonym map (`khối`/`m3`/`m³`, `cái`/`chiếc`, …) so only real conversions trigger.
- (b) Add an editable unit and a conversion step per line, like manual entry.
- (c) Block the line until the quantity is re-entered in the catalogue unit.

## Medium

### M1. Quantity parsing can be off by 1000× with no visible parsed value

- `lib/hop-tep-ai/delivery-draft.ts:98-104`: quantity uses `parseNumberText(…, "vn")` without the ambiguity guard that money cells get. The probe shows `"1.500"` → 1500 and `"12,500"` → 12.5.
- `delivery-review.tsx:168`: the page shows only the text, never the parsed number.

**Failure scenario.** A slip printed by English-locale software reads "1.500" (m³) meaning 1.5. It is saved as 1500. Delivery slips often carry no price, so the arithmetic warning never fires.

**Fix:** show the parsed value next to each quantity input (e.g. "= 1 500"). Treat quantities matching `^\d{1,3}[.,]\d{3}$` as ambiguous: at least a warning, preferably a tick.

### M2. The race protection is untested: the recompute under the supplier lock never runs in tests

- `lib/hop-tep-ai/delivery-commit.ts:95` (`DUPLICATES_CHANGED`). Every duplicate test is caught by the pre-check outside the transaction (`:78-79`), so the branch the spec relies on for concurrency (step 5) has no coverage.
- The only parallel test commits the **same** item, which the inbox row lock already serialises.

**Add these tests:**
- Two different extracted items with the same slip committed with `Promise.all`: one commits, the other gets `DUPLICATES_CHANGED`, only one set of rows exists, and the loser is still `extracted` with a `commit_failed` audit.
- Supplier soft-deleted after confirm; project soft-deleted after confirm.
- A slip dated before the cutover (`cutover_locked`).
- The 100-line upper bound (`MAX_DELIVERY_LINES = 100`; only 50 are tested).

### M3. The slip header is extracted but never used; the supplier is not cross-checked

- `lib/hop-tep-ai/extract/delivery-extract-schema.ts:29-35` asks opus for `supplierName`, `supplierTaxCode` and `projectText`.
- `delivery-draft.ts:67-89` drops all three, and the review page never shows them.
- The supplier comes from the classification step (`ProposalFacts` shows only that step's printed name).

**Failure scenario.** The owner picked the wrong supplier on the confirm card (two cement suppliers with similar names). The detail read prints a different tax code, nothing compares it, and the debt goes to the wrong supplier.

**Fix:** carry these fields into `DeliveryDraft`, show them in the header, and warn (or block with a tick) when `supplierTaxCode` differs from the confirmed `Supplier.taxCode`.

### M4. The slip-level duplicate key requires the exact date

- `lib/hop-tep-ai/delivery-duplicates.ts:226-236` matches supplier, project, **date** and slip key. The row check (`:213-215`) is also keyed on date.

**Failure scenario.** A second photo of the same slip comes from another uploader (a different file, so the sha duplicate marker does not apply). The AI reads 26/11 instead of 20/11 (handwritten 0/6). Neither check fires, and the slip is written twice.

This matches the spec, but it is the most plausible double-write path that remains. **Suggest:** match `slip:` on (supplier, slipKey) regardless of date, or within ±31 days. It stays acknowledgeable.

## Low

**L1. The commit reads `confirmed` outside the lock and ignores the locked row**
- `delivery-commit.ts:64,84-85`: `fn` receives `row` but uses `item.confirmed` read earlier.
- This is safe today: `recordConfirmation` requires `proposed` with `extraction IS NULL`, so `confirmed` cannot change once `extracted`.
- It is brittle if a later phase allows re-targeting. Derive `deliveryTargetOf(row.confirmed)` inside `fn` and reject on mismatch.

**L2. Upper bounds do not match the columns, and validation messages are English**
- `MAX_AMOUNT = 1e15` (`delivery-commit.ts:27,33`), but `qty` is `Decimal(18,4)` (max < 1e14). A quantity in [1e14, 1e15) passes zod, then Postgres raises a numeric overflow. Because the Prisma error has a `code`, the owner sees the generic "Lỗi hệ thống".
- The client has no upper bound.
- zod's default English messages with no line number are returned verbatim (`inbox-service.ts:229`).
- **Fix:** use `qty.lt(1e14)`, Vietnamese messages, and map `path[1]` to "dòng N".

**L3. Duplicates are compared on unrounded values**
- `delivery-duplicates.ts:220` compares the raw JS quantity. Postgres then rounds the stored quantity to 4 dp and prices to 2 dp. A re-upload whose quantity has more than 4 decimals is not flagged.
- `0,00001` passes `> 0` and is stored as `0.0000` (there is no CHECK constraint).
- **Fix:** round in a zod transform before both the duplicate check and the write, and reject a rounded quantity of 0.

**L4. Review page state**
- `delivery-review.tsx:48-51`: every keystroke in the note or price fields clears the duplicate list and the ticks, although only date, slip number, item and quantity affect duplicates. The owner has to re-submit and re-tick after fixing a note.
- `:81-95`: inputs stay editable while the request is pending. Edits made in flight are then overwritten by `setDuplicates` computed for the old payload (wrong row highlights), or silently not saved on success.
- **Fix:** invalidate only on key-field changes, and disable the form while pending.

**L5. An `extracted` item without a review model is a dead end**
- `page.tsx:74-85`: if `getDeliveryReview` returns null (missing supplier or project row, or an extraction from a future document type), the page falls through to the generic "Chờ chủ duyệt" with no action. Show the reason and a discard hint.

**L6. No guard on the target module**
- `commitDeliverySlip` (`inbox-service.ts:223-237`) writes `vat-tu-ncc` rows without `requireReleasedModuleRequest("vat-tu-ncc", …)`. The import handoff checks its target (`handoff-import.ts:30-38`).
- Impact is limited because the owner is an active admin, but make the choice deliberately.

**L7. Audit entries for rows that never existed**
- A failure in the middle of the loop (timeout, overflow) rolls back the rows. The per-row `create` audits (written on a separate connection, `handoff-tx.ts:12-14`) remain for ids that never existed. Only one inbox `commit_failed` entry compensates.
- The property already exists, but 100-line batches make the blast radius larger. Consider listing the attempted line count in the `commit_failed` reason.

**L8. Lock wait can time out**
- A long `vat-tu-ncc` import transaction holding the same supplier's advisory lock (up to 300 s) makes the commit die at the 60 s timeout with the generic message.

**L9. No date sanity warning**
- The AI date is pre-filled with no check. A misread year posts into an old, closed but unsigned period's ledger.
- **Suggest:** warn when the date is more than about 60 days from the upload date.

## Edge cases checked (no issue)

- Two tabs on the same item: the second waits on the `FOR UPDATE` lock, then gets `HANDOFF_STALE`.
- Discard racing a commit: the `updateMany` compare-and-set is re-evaluated after the lock is released and fails cleanly.
- No deadlock: lock order is always inbox row, then supplier.
- Under READ COMMITTED, the recompute sees the other item's committed rows and its `handoff` JSON.
- Business-day dates: legacy rows were normalised by migration `20261006110000`.
- `MaterialScopeError` messages now reach the owner (`inbox-action-support.ts:28-29`).
- Rendering AI text is safe: React text nodes only. Items are suggested only on an exact normalised name match. Supplier and project come from the server-side `confirmed`, never from the client.
- `.xlsx` is blocked for `delivery_slip` at confirm. A PDF over 10 pages fails after confirm, but the item stays `proposed` and can be re-confirmed.

## Recommended actions

1. **H1:** decide the unit policy; at minimum, block-with-tick plus a synonym map.
2. **M1:** show the parsed quantity and flag ambiguous quantity patterns.
3. **M2:** add the cross-item parallel test and the soft-delete and cutover tests; run the integration suites before merge (unverified here).
4. **M3:** surface the printed supplier and tax code, and warn on a tax code mismatch.
5. **M4:** decide whether the slip duplicate key should ignore the date.
6. **L2 and L3:** fix the upper bounds and rounding.
7. **L4:** fix the review page state.

## Unresolved questions

1. Unit policy for AI lines (H1): product decision for the owner.
2. Should `slip:` duplicates ignore the date (M4)?
3. `DETAIL_BUDGET_USD = 1` (`detail-read.ts:28`): is it enough for opus on a 10-page, 100-line slip plus the CLI overhead? Not measured.
4. The spec asks to update the "kế toán" user guide; the change updates `can-bo-vat-tu.md` §3.5 instead (that is where the daily slip tab is documented). Is this intended?

## Resolution (implementer, 2026-12-02 01:45)

- **Integration evidence.** Before the review, the full integration suite passed on a throwaway Postgres (5438): 45 of 46 files, 326 tests, with one environment-gated skip. That run included `hop-tep-ai-delivery` and every `vat-tu*` file. After the fixes below, `hop-tep-ai-delivery` passes 11/11, and the other hop-tep-ai and vat-tu files were rerun (see the plan's implementation notes).
- **H1** fixed with the conservative default, since there was no user decision to override.
  - Units are compared through `unitKey`. It ignores accents, case and spaces, treats "³" and "²" as digits, and uses a small alias list (m3 = khối, m2 = mét vuông, cái = chiếc). Equivalent spellings no longer warn.
  - A real mismatch now blocks the line until the owner ticks "Đã đổi SL / ĐG về «ĐVT danh mục»". Changing the item clears the tick.
  - The page explains that lines are saved in the catalogue unit and that the price becomes an auto quote.
  - The tick is only a client-side gate; the server still writes the catalogue unit.
- **M1** fixed. The parsed quantity is shown under each SL input. Quantities like "1.500" or "12,500" get a warning that says what they were read as.
- **M2** fixed with tests:
  - A manual line written under the supplier lock after the pre-check makes the commit fail with `DUPLICATES_CHANGED` and write nothing. The test is deterministic: a second transaction holds `lockSuppliers` while the commit waits.
  - The supplier is soft-deleted after confirm.
  - The 100-line maximum commits, and 101 lines are refused.
  - No cutover-date test was added, because it needs a cutover setting that the suite does not seed. The cutover guard is `assertPeriodOpen`, which is unchanged and covered by the vat-tu suites.
- **M3** fixed. The review page shows the printed supplier name and tax code. If the printed tax code differs from the chosen supplier's, saving is blocked until the owner ticks that the slip belongs to that supplier.
- **M4** fixed. The slip-number duplicate now matches the same supplier, project and slip number on any date, and the warning shows the other slip's date.
- **L1** fixed. Inside the frame, the supplier and project read from the locked row must equal the ones read before; otherwise the commit fails with `HANDOFF_STALE`.
- **L2** fixed. The quantity bound is 1e13 and the money bound 1e15. Line fields have Vietnamese messages, and the action prefixes the first line error with "Dòng N:".
- **L3** fixed. Quantities with more than 4 decimals and money with more than 2 are blocked on the page and rejected by the server schema.
- **L4** fixed. Only changes to the date, slip number, item or quantity clear the duplicate ticks. The whole form is disabled while saving.
- **L5** fixed. An extracted item without review data shows why and points to discard.
- **L6** fixed. The commit requires `vat-tu-ncc` to be released (`DELIVERY_MODULE_CLOSED`), with a test.
- **L9** fixed. Future dates and dates more than a year old get a warning.
- **Not changed:**
  - L7: the per-row audit rows of a rolled-back slip stay. The frame writes the compensating `commit_failed` audit, as in phases 2–4.
  - L8: a long import holding the same supplier lock can make the 60 s frame time out. Retrying is safe.
- **Open questions:**
  - (3) The $1 read budget for opus on a 10-page slip is unmeasured until the VIETPC worker runs.
  - (4) The daily-slip section lives in the materials officer guide (`can-bo-vat-tu.md`), not the accountant guide, so that is where it was documented.
