# Code Review: Hộp tệp AI phase 6 (Nghiệm thu)

Branch `feat/hop-tep-ai-nghiem-thu`, uncommitted diff against `9531884`. At review time this was 23 files: 18 code/test files plus docs and plan notes. The untracked estimate files were ignored.
Spec: `plans/261201-1051-hop-tep-ai-claude-cli/phase-06-nghiem-thu.md`. The phase 5 report (`code-reviewer-261202-0125-hop-tep-ai-phase5-delivery-review.md`) was used as a checklist of problems already fixed once.

## Scope

- Shared mapping: `lib/du-an/acceptance-create-data.ts` (new), `lib/du-an/acceptance-service.ts`
- Read step: `lib/hop-tep-ai/extract/acceptance-extract-{schema,prompt}.ts`, `detail-read.ts`
- Review and commit: `lib/hop-tep-ai/acceptance-{draft,commit,review-data}.ts`, `inbox-service.ts` (`commitAcceptances`)
- "Lưu vào hồ sơ dự án": `handoff-record.ts`, `inbox-scan-attach.ts`, `inbox-queries.ts`
- UI: `app/(app)/hop-tep-ai/[itemId]/{acceptance-review,page}.tsx`
- Tests: `acceptance-draft.test.ts`, `hop-tep-ai-acceptance.integration.test.ts`, `du-an-acceptance-create.integration.test.ts`, `module-release-entrypoints.test.ts`
- Docs: `docs/user-guide/hop-tep-ai.md` §4c, `docs/system-architecture.md`

### Checks run

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npx eslint` on the 17 changed code/test files | clean |
| `vitest --project unit lib/hop-tep-ai/__tests__ test/unit/module-release-entrypoints.test.ts` | 11 files, 149 tests pass |
| `vitest --project unit` ACL source scans (`admin-level-callsite-inventory`, `project-service-acl-contract`, `p0-server-action-contracts`) | 3 files, 44 tests pass |
| `npm run risk:verify` | pass (21 server-action files) |
| Integration tests | **not run** (the brief forbids DB access). The plan notes say both suites passed on Postgres 5438. The change is uncommitted, so CI has not run them either. Unverified. |
| tsx probe of `acceptance-draft.ts` / `parseNumberText` | confirms M1 and L3 below |

### Refactor verdict (manual entry)

`acceptanceCreateData` produces exactly the object literal it replaced (`acceptance-service.ts:26-43` at the base commit): same 14 fields, same `? new Date(...) : null` for the three dates, and optional fields stay `undefined`. `createAcceptance` still runs guard → `acceptanceSchema.parse` → `create` → `revalidatePath`. The new file has no `"use server"` and is listed in `module-release-entrypoints.test.ts`. **No regression in manual entry.**

### "Lưu vào hồ sơ dự án" for other kinds

`summary_only` / `project_record` still create a `docType: "other"` record and map to `project_record`. `contract_scan` is unchanged. `ensureContract` spreads the existing `handoff`, so `acceptanceIds` survive (the integration test checks this). No test asserted the old error text. **No regression found.**

### Spec verification list

| Spec item | Status |
|---|---|
| Several lines in one transaction, with audit | covered (test 2) |
| Category from another project blocked | covered (test 3) |
| Deleted category blocked | **not covered**: the test title says "đã xóa", but only a foreign category is tested |
| Two parallel commits give one set of rows | covered for the **same** item only. The cross-item race that the advisory lock exists for is untested (M2) |
| Duplicate of a manual row: untick blocks, tick commits | covered, but only through the pre-check outside the transaction |
| Staff denied | covered |
| `createAcceptance` regression test | present; run unverified |
| Unit: number and date parsing, category suggestion, unknown category blocked | covered. The result parser is tested only on standard spellings (M1) |
| UAT "SL-DT changes by exactly the sum of the new lines" | **cannot pass as written**: SL-DT does not read acceptances (M5) |

## Overall assessment

The commit frame is sound:
- owner-only gate;
- project taken from server-side `confirmed`, never from the client (strict zod);
- categories checked inside the transaction;
- per-project advisory lock, then duplicates recomputed under it;
- one transaction per record, no automatic project record.

I found no Critical issue. The main risk is upstream of the transaction again: **which column a printed amount lands in**. The flow ignores whether the document is an acceptance with the CĐT or an internal one with a đội (H1). Smaller defects: the result parser turns "Chưa đạt" into Đạt (M1), and several phase 5 fixes were not carried over (M2, L1–L4).

---

## Critical

None found.

## High

### H1. The confirmed counterparty (CĐT vs đội) is ignored, so an internal acceptance's printed value is pre-filled as the CĐT amount

- `lib/hop-tep-ai/classify-prompt.ts:57` classifies every "biên bản nghiệm thu khối lượng / công việc" as `acceptance`. `:86` lets the counterparty be `contractor` (đội / bên nhận khoán) or `owner` (CĐT).
- `inbox-confirm.ts:105-107` stores `confirmed.counterparty.role`, but no `acceptance-*` file reads it. The detail-read prompt and the review page are the same for both kinds.
- `extract/acceptance-extract-prompt.ts:24` defines `amountCdt` as "giá trị nghiệm thu với chủ đầu tư", and `amountInternal` as non-null only "khi biên bản in riêng cột đó".
- `acceptance-draft.ts:89` pre-fills "Giá trị CĐT" from `amountCdt`. Nothing warns.

**Failure scenario.**
1. A đội's internal acceptance record ("nghiệm thu khối lượng giao khoán đợt 3 — 85.000.000") is confirmed with counterparty = đội.
2. The single printed value column is the acceptance value, so opus is likely to put it in `amountCdt`. Nothing guarantees `amountInternal`.
3. The review page shows 85.000.000 under "Giá trị CĐT" and asks the owner to type "Giá trị nội bộ". The owner types the same 85.000.000.
4. The row adds 85 M to Σ nghiệm thu CĐT (`cdt-source.ts:40`) and to the CĐT contract's figures. The receivable from the CĐT is overstated.

The duplicate check does not help, because the CĐT side has no such record. This is the same class as phase 5 H1: a printed value written with the wrong meaning, not a parsing error.

**Fix (product decision; options):**
- (a) Minimum:
  - show the confirmed counterparty on the review page;
  - when the role is not `owner`, pre-fill the printed value into **Giá trị nội bộ** and leave CĐT empty and required;
  - or block until the owner ticks "Giá trị in là giá trị nghiệm thu với CĐT".
- (b) Also pass the role into the detail-read prompt, so the model knows which side the printed value belongs to.
- (c) Refuse acceptances confirmed with a `contractor` counterparty, and route them to the đội ledger instead.

## Medium

### M1. "Chưa đạt", "Ko đạt" and "Chưa đạt yêu cầu" are parsed as **Đạt**

- `acceptance-draft.ts:57-59`: only `\bkhong dat\b` counts as fail. Any other text containing the word `dat` falls through to `pass`.
- Probe results:
  - `"Chưa đạt"` → `pass`, `"Ko đạt"` → `pass`, `"K.đạt"` → `pass`, `"Chưa đạt yêu cầu"` → `pass`;
  - `"Đạt (có tồn tại)"` → `pass`, arguably `partial`.

**Failure scenario.** A failed inspection is pre-filled as "Đạt". The small "In: Chưa đạt" hint is the only clue. The owner accepts the defaults and the Nghiệm thu tab shows the item as passed.

**Fix:**
- treat `(khong|ko|k|chua)\s*dat` as fail, checked before the partial and pass rules;
- add these spellings to `acceptance-draft.test.ts`;
- consider leaving `result` empty (owner must choose) whenever the text contains a negation the parser does not recognise.

### M2. The race protection is untested; phase 5 M2 is repeated

- `acceptance-commit.ts:131` (`ACCEPTANCE_DUPLICATES_CHANGED`) never runs in tests. Every duplicate test is caught by the pre-check at `:118-119`.
- The only parallel test (`hop-tep-ai-acceptance.integration.test.ts:172-178`) commits the **same** item. The inbox row lock already serialises that, so the advisory lock at `:125` is never exercised.
- Phase 5 fixed the same gap for delivery slips with a deterministic test: a second transaction holds the lock while the commit waits.

**Add:**
- Two different extracted items carrying the same record:
  - commit them with `Promise.all`, or hold `pg_advisory_xact_lock(hashtext('hop-tep-ai:acceptance:<p>'))` in a side transaction and insert a matching row before releasing it;
  - expect exactly one set of rows;
  - the loser stays `extracted` with a `commit_failed` audit and gets `ACCEPTANCE_DUPLICATES_CHANGED`.
- A soft-deleted category (the test title already claims this case).
- A project soft-deleted after confirm.
- The 100-line maximum commits within the 60 s frame, and 101 lines are refused.

### M3. The duplicate key requires the same category, so the most likely double write is not caught

- `acceptance-commit.ts:81,89`: the key is (project, **categoryId**, normalised checkItem, CĐT amount).
- The category is the owner's choice per line. It is only pre-selected on an exact code or name match.

**Failure scenario.** The owner entered "Bê tông móng M1 — 125.500.000" by hand under "HM1 Phần móng". Later a photo of the same record arrives, the printed category does not match exactly, and the owner picks "HM2 Kết cấu". No warning appears, and 125.5 M is counted twice in the CĐT figures.

This matches the spec. It is the same class as phase 5 M4 (date in the key), which was widened after review.

**Suggest:**
- also flag (project, normalised checkItem, CĐT amount) in any category, still acknowledgeable;
- optionally flag another inbox item of the same project with the same `acceptanceBatch` and inspector.

### M4. An extracted record with no lines, or with lines the AI missed, is a dead end

- `acceptance-extract-schema.ts:41`: `lines` has no minimum, so `[]` is a valid extraction.
- `acceptance-review.tsx:52-55,59,193`: lines can be removed but not added, and zero lines blocks saving.
- The spec's risk note says: "Biên bản không có giá trị tiền: người duyệt gõ số tiền, hoặc chỉ 'Lưu vào hồ sơ dự án' mà không ghi dòng nào".
  - With zero lines there is nowhere to type an amount.
  - "Lưu vào hồ sơ dự án" exists only after a commit (`page.tsx:130-136`).
  - The implementation note's workaround ("xác nhận là Văn bản khác") is no longer possible once the item is extracted. The owner must discard, re-upload, pay for another classification read and confirm as "other". The record then becomes `docType: "other"`, not `acceptance`.

**Failure scenario.** A one-paragraph acceptance record ("Nghiệm thu hoàn thành hạng mục móng") is extracted with `lines: []`. The owner gets a page with "Cần biên bản cần ít nhất một dòng" and no action except discard. The same applies when the AI skips one row of a table: the owner cannot add it before committing.

**Fix:**
- add a "Thêm dòng" button (an empty line with all fields to fill);
- add a "Chỉ lưu vào hồ sơ dự án, không ghi dòng" action for `extracted` acceptances, which hands off with kind `acceptances` and `acceptanceIds: []` and then runs `saveItemToProjectRecords`.

### M5. "Acceptances feed SL-DT" is false, but the UI, guide, code and spec all say it

- SL-DT reads only `slDtLot`, `slDtMonthlyInput`, `slDtPaymentPlan`, `slDtProgressStatus`, `slDtMilestoneScore` and `slDtSubtotalLabel`.
- The view that summed `project_acceptances` (`vw_sl_dt_actual`) was dropped in `20260506150000_drop_sl_dt_legacy`.
- `amountInternalVnd` is read only by the Nghiệm thu tab. `amountCdtVnd` feeds only `contract-detail/cdt-source.ts` and `hop-dong/hoa-don-cdt/page.tsx`.
- Wrong claims:
  - `acceptance-review.tsx:104`: "Số liệu nghiệm thu dùng cho SL-DT của dự án…";
  - `docs/user-guide/hop-tep-ai.md:140`: "giá trị nội bộ là SL, giá trị CĐT là DT";
  - `inbox-service.ts:254-256`: comment, plus a needless `revalidatePath("/sl-dt", "layout")`;
  - the spec's Context section and its UAT step.

**Impact.** The UAT check "SL-DT changes by the sum" will fail, or be misread as a bug. The owner is told the internal amount drives SL when it drives nothing outside the tab. They may then believe SL-DT is up to date without entering the monthly SL-DT inputs.

**Fix:** correct the banner and the guide (internal amount shown only in the Nghiệm thu tab; CĐT amount feeds the CĐT contract figures), drop the `/sl-dt` revalidation, and fix the spec's UAT step. If acceptances *should* feed SL-DT, that is a separate feature.

## Low

**L1. `confirmed` is read outside the lock and the locked row is ignored (phase 5 L1 repeated)**
- `acceptance-commit.ts:100-105,121-123`: `fn` never looks at `row.confirmed`. The pre-lock `item.confirmed` is written back.
- Safe today, because `recordConfirmation` requires `extraction IS NULL`.
- Delivery added `acceptanceTargetOf(row.confirmed)` compared with the earlier read → `HANDOFF_STALE`. Do the same here.

**L2. Validation messages are English, and the client has no upper bound (phase 5 L2 partly repeated)**
- `acceptance-commit.ts:34-37`: `.lt(MAX_AMOUNT)`, `.int().min(0).max(999_999)` and `z.enum` use zod's default English messages.
- So "1.000.000.000.000.000" passes the page, and the server answers "Dòng 1: Too big: expected number to be <1000000000000000".
- The bound itself is fine against `Decimal(18,2)`.
- **Fix:** Vietnamese messages, and the same bound in `acceptanceLineProblems`.

**L3. More than 2 decimals is accepted, and duplicates compare unrounded values (phase 5 L3 repeated)**
- The probe shows `"1,2345"` → 1.2345 passes both the page and `lineSchema`. Postgres stores 1.23.
- `findAcceptanceDuplicates` (`:85,89`) compares `Decimal(1.2345)` with the stored 1.23, so a re-upload of that line is not flagged.
- **Fix:** reuse delivery's `maxDecimals(2)` refine (block on the page too).

**L4. No release guard on the target module (phase 5 L6 repeated)**
- `commitAcceptances` (`inbox-service.ts:244-260`) writes `du-an` rows without `isModuleReleased("du-an")`. Delivery now checks `vat-tu-ncc` (`delivery-commit.ts:78`).
- Impact is small, since the owner is an admin, but make the choice deliberately.

**L5. A review page is rendered for a soft-deleted project**
- `acceptance-review-data.ts:29` uses `findUnique` without `deletedAt: null`.
- The owner can fill the whole page and only then gets "Dự án đã chọn không còn" from the commit. The fallback text at `page.tsx:97-105` covers exactly this case but is never reached.
- Delivery has the same pattern (`delivery-review-data.ts`).
- **Fix:** filter `deletedAt: null` in both.

**L6. The printed project text is extracted but never shown (phase 5 M3 class)**
- `acceptance-extract-schema.ts:40` asks for `projectText`. `buildAcceptanceDraft` drops it.
- `ProposalFacts` shows the classification step's project evidence, so this is partly mitigated.
- **Fix:** show `projectText` next to "Dự án:" on the review page, so a wrong-project confirmation is visible where amounts are checked.

**L7. Date handling**
- `acceptanceCommitSchema.acceptedAt` (`:43`) only checks the format with a regex. A crafted `"2026-02-30"` is stored as 2026-03-02 (V8 rolls the date over; probe). Use `parseSlipDate` or a refine.
- The page allows saving with no date, so `acceptedAt` is null on every line. The only consumer is the date column and the ordering of the CĐT list on the contract page. Consider at least a warning.
- `slipDateWarning` says "Ngày của phiếu…" on the acceptance page.

**L8. Manual edits on the Nghiệm thu tab erase the AI-written `acceptedAt` (pre-existing)**
- `nghiem-thu-client.tsx:161-178` (cell edit) and `:265` (full-edit defaults) never send `acceptedAt`.
- `updateAcceptance` (`acceptance-service.ts:55`) then writes `null`. The tab has no `acceptedAt` column, so the owner never sees it.
- Imported rows already had this bug. This phase makes it common: every AI row has a date, and the handed-off card tells the owner to edit rows there.
- **Fix (outside this phase):** carry `acceptedAt` through the patch and the form, and add a column.

**L9. Duplicate protection is AI-vs-AI only (informational)**
- `createAcceptance` and the `du-an-xay-dung` import do not take `hop-tep-ai:acceptance:<projectId>`.
- A manual entry racing an AI commit can still double-write. The implementation notes say so; record it in the guide.

**L10. Phase 7 scope pre-wired (informational)**
- `"estimates"` was added to `RECORDABLE_KINDS`, `ATTACHABLE`, `savedRecordHref` and `page.tsx:130`. It is harmless now (no writer exists) but untested for estimates.
- `ACCEPTANCE_DUPLICATES_CHANGED` repeats delivery's `DUPLICATES_CHANGED` text.

## Edge cases checked (no issue)

- **Same item, two tabs:** the second waits on `FOR UPDATE`, then gets `HANDOFF_STALE`.
- **Different items, same project:**
  - lock order is inbox row, then project advisory lock; no cycle with `ensureContract` (row lock only) or the estimate lock (different key);
  - under READ COMMITTED, the recompute after the lock sees the other commit's rows.
- **Client cannot choose the project:** `projectId` is not in the strict payload. Categories are checked in the transaction with `deletedAt: null` against a de-duplicated id set.
- **Rendering:** React text only. The prompt includes the "data, not instructions" line. AI output is length-capped strings. Category suggestion needs an exact code or normalised name match on exactly one category.
- **Review page state:**
  - duplicate ticks are cleared only by category, checkItem or CĐT edits, and by line removal (indexes shift);
  - the whole form is disabled while saving;
  - the server re-checks every tick.
- **Errors:** Prisma errors map to the generic message and are logged. Per-line zod errors carry "Dòng N:".
- **"Lưu vào hồ sơ" after a failed attach:** `recordHref` needs `scanId`, so the button reappears and the retry reuses the existing `contractId`.
- **Inputs:** Excel cannot be confirmed as `acceptance` (`EXCEL_DOC_TYPES`). Detail-read MIME types equal the scan MIME types.
- **Size:** a 100-line commit is about 100 creates plus 100 audit writes, well inside 60 s.

## Recommended actions

1. **H1:** decide how the CĐT / đội side is handled. Minimum: show the counterparty and do not pre-fill CĐT from a đội record without a tick.
2. **M1:** fix the negation handling in `parseAcceptanceResult` and add tests.
3. **M5:** correct the SL-DT claims in the banner, guide, comment and spec; drop the `/sl-dt` revalidation.
4. **M2:** add the cross-item race test, plus the deleted-category, deleted-project and 100-line tests. Run both integration suites before merge.
5. **M4:** add "Thêm dòng" and a "record only" exit for extracted acceptances.
6. **M3:** decide whether duplicates should ignore the category.
7. **L1–L5, L7:** carry over the phase 5 fixes (locked-row target check, Vietnamese bounds, 2-decimal refine, module guard, `deletedAt` on the review project, date refine).

## Unresolved questions

1. Should lines marked "Không đạt" contribute their amount to Σ nghiệm thu CĐT? `loadCdtTotals` has no `result` filter, and the AI path will write fail lines with amounts routinely. This is a product decision.
2. Are printed acceptance amounts before or after VAT, and does the CĐT contract figure expect one or the other? Neither the prompt nor the page says.
3. H1: should a đội acceptance record be accepted in this flow at all?
4. `DETAIL_BUDGET_USD = 1` for opus on a 10-page, 100-line record: still unmeasured (carried over from phase 5).

## Resolution (implementer, 2026-12-02 02:20)

- **Integration evidence.** On a throwaway Postgres (5438), `hop-tep-ai-acceptance` passes 10/10 after the fixes and `du-an-acceptance-create` passes 3/3, green both before and after the extraction. The full suite was rerun before commit (see the plan's implementation notes).
- **H1** fixed with the conservative default. The review data reads the confirmed counterparty. For a record confirmed with a đội (`contractor`):
  - the printed value is pre-filled as the internal amount;
  - the CĐT amount is left empty and must be typed;
  - the printed total is not compared with CĐT amounts;
  - the page shows the counterparty, plus a notice for crew records.

  Records with the owner, or with no counterparty, keep the printed value as the CĐT amount. Unit test and integration test added.
- **M1** fixed. "Chưa đạt", "Chưa đạt yêu cầu", "Ko đạt", "K. đạt" and "Không được nghiệm thu" are now read as fail. Unit tests added.
- **M2** fixed with tests:
  - A row inserted under the per-project lock after the pre-check makes the commit fail with `ACCEPTANCE_DUPLICATES_CHANGED` and write nothing. The test is deterministic: a second transaction holds the lock while the commit waits.
  - A deleted category is refused.
  - A deleted project is refused, and the review page no longer opens for it.
  - 101 lines are refused and 100 lines commit.
  - A misleading test title was corrected.
- **M3** fixed. The duplicate check now matches the same project, normalised check item and CĐT amount in **any** category. A test with a different category was added.
- **M4** fixed:
  - The review page has "Thêm dòng".
  - A new action, `keepAsSummary`, turns any extracted item (delivery, acceptance, or the fallback page) into `summary_only` without writing rows. "Lưu vào hồ sơ dự án" then works. Tested.
- **M5** fixed. SL-DT does not read acceptances. The banner, user guide, architecture doc, changelog and comment now say only that the CĐT amount feeds the contract detail page, and the `/sl-dt` revalidation was removed. The spec's acceptance step "SL-DT changes by the sum" is recorded as not applicable in the plan notes.
- **L1** fixed: the project on the locked row must equal the one read before the frame.
- **L2** fixed: Vietnamese messages with line numbers; amounts are bounded (1e15) on the page and the server.
- **L3** fixed: amounts are limited to 2 decimals on both sides, so duplicates compare stored values.
- **L4** fixed: `du-an` must be released (`PROJECT_MODULE_CLOSED`), with a test.
- **L5** fixed: the review data requires the project to be undeleted.
- **L6** fixed: the printed project is shown under the project line.
- **L7** fixed:
  - the server accepts only a real calendar date ("2026-02-30" is refused, with a test);
  - a missing date is allowed (the column is optional, as in manual entry) but shows a warning;
  - the warning says "biên bản".
- **L8** fixed even though it predates this phase. The Nghiệm thu grid's quick edit and the edit dialog now carry over `acceptedAt`, `fixRequest` and `note`. The dialog used to erase the note, which is the inbox trace.
- **Not changed:**
  - L9: the lock only orders inbox writes against each other, and this is documented in the code.
  - L10: the `estimates` kind is wired into record saving now, and phase 7 tests it.
- **Open questions** for the owner, recorded in the plan:
  - (1) whether "Không đạt" lines should count in CĐT totals (the contract page sums every row today);
  - (2) whether printed amounts are before or after VAT;
  - (3) whether crew records belong in this flow (they are supported, with the internal amount pre-filled);
  - (4) the read budget is unmeasured.
