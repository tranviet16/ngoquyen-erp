# Code Review: Hộp tệp AI phase 7 (Dự toán)

Branch `feat/hop-tep-ai-du-toan`, uncommitted change on top of `d836244`. Spec: `plans/261201-1051-hop-tep-ai-claude-cli/phase-07-du-toan.md`.

## Scope

- **Files:** the 15 files in `git diff d836244`, about 880 added lines, plus the docs changes (user guide §4d, changelog, architecture).
- **Read for context:** `handoff-tx.ts`, `handoff-record.ts`, `inbox-scan-attach.ts`, `inbox-confirm.ts`, `detail-read.ts`, `classify-prompt.ts`, `acceptance-*`, `delivery-draft.ts`, `lib/prisma.ts` (audit), `cli-result.ts`, `scripts/ai-worker/*`, `can-doi-service.ts`, `norm-service.ts`, the `vw_project_norm` and `vw_project_estimate_adjusted` SQL, `du-toan-client.tsx`, and `cost-kind.ts`.
- **Checks I ran:**
  - `npx tsc --noEmit`: clean.
  - Unit tests (`estimate-draft`, `estimate-service`, `module-release-entrypoints`): 67/67 pass.
  - A tsx probe of `estimate-draft.ts`, whose results are quoted below.
- **Not run:** the integration tests and anything that touches a database, as the brief required. The plan notes claim `hop-tep-ai-estimate` passes 8/8 on a throwaway database (port 5438). I did not reproduce that.

## Overall assessment

The write path is sound:

- **One transaction:** all lines are written inside `withInboxHandoff`. The locked row's project must equal the one read earlier.
- **Server checks:** `du-an` must be released, categories must belong to the project and not be deleted, and the append tick is counted again under a per-project advisory lock.
- **Totals and permissions:** `totalVnd` is computed with Decimal on the server, through the shared `estimateCreateData`. Only the owner can save.
- **Manual entry unchanged:** the extracted `estimateCreateData` is key-for-key identical to the old inline code, so `createEstimate` behaves the same.
- **"Lưu vào hồ sơ dự án" still works:** `estimates` was already in `RECORDABLE_KINDS` and `ATTACHABLE`, and the integration test exercises the button after a commit.

I found no Critical defects.

The serious risks sit around the write:

- whether a 300-line read can complete at all;
- duplicate join keys that the Định mức, Dự toán điều chỉnh and Cân đối VT views silently double-count;
- a 1-đồng arithmetic tolerance that pushes the owner to clear the only field that catches misreads.

Several fixes from phases 5 and 6 reached the server but not the page. The implementation notes say they were applied.

## Critical

None.

## High

### H1. A 300-line estimate probably cannot be read within the worker's limits. Each failure is charged and blocks the single worker.

- **Where:**
  - `lib/hop-tep-ai/extract/estimate-extract-schema.ts:13`
  - `lib/hop-tep-ai/detail-read.ts:31` (`DETAIL_BUDGET_USD = 1`)
  - `scripts/ai-worker/worker-config.example.json:6` (`timeoutSec: 300`)
  - `scripts/ai-worker/ai-worker.mjs:61` (the budget is capped at $1)
- **Evidence:**
  - I built a realistic line: a G8-style name, printed numbers, and a group header repeated on every line. Serialised, it is 214 characters, so 300 lines come to 64.6k characters. That is roughly 22–28k output tokens of Vietnamese JSON in one StructuredOutput call.
  - At typical Opus speeds of 40–80 tokens/s, writing that output alone takes about 280–700 s. The worker kills the run at 300 s.
  - If the "opus" alias is priced at $25 per million output tokens, the output costs about $0.6–0.7. Add the CLI system prompt and a 10-page PDF in context and the run reaches the $1 cap. At $75 per million it exceeds the cap on output alone.
  - The output is also close to the CLI's per-response output-token limit.
- **Failure scenario:**
  1. The owner confirms a 250-line dự toán.
  2. The run ends as `timeout` or `error_max_budget_usd`. Both are `doc_failure`, so the attempt is charged.
  3. The owner sees "AI đọc quá lâu — tách tệp hoặc nhập tay" and a **Đọc lại** button.
  4. Two more retries fail the same way. That costs up to $3 and blocks the sequential worker for 15 minutes, delaying invoices and other inbox files.
  5. The `truncated` path, with its workbook message, never fires, because the run produces no output at all.
- The implementation notes raise only the budget, as an owner question. They do not mention the timeout or the retry loop.
- **Fix:**
  - Measure one real 150-line and one 300-line read on VIETPC before release.
  - Until then, set `MAX_ESTIMATE_LINES` to the measured safe size (likely about 100–150), so long tables take the `truncated` → workbook path.
  - Shrink the output: nest lines under `groups: [{ name, lines: [...] }]` instead of repeating `group` on every line. That alone removes about 21% of characters.
  - For `docType = estimate`, map `timeout` and `error_max_budget_usd` to `LONG_ESTIMATE_MESSAGE`, and do not offer **Đọc lại** for those reasons.

### H2. Duplicate `(categoryId, itemCode)` rows are written silently, and three tabs double-count them.

- **Where:**
  - `lib/hop-tep-ai/estimate-commit.ts:99-102`
  - `estimate-draft.ts`, which has no duplicate check
  - `estimate-review-data.ts`, which does not load existing codes
- **Evidence:**
  - `vw_project_norm` (migration `20260504140000`, line 32) joins each estimate row to `project_transactions` on `projectId + categoryId + itemCode`.
  - `vw_project_estimate_adjusted` (line 50) joins change orders on the same key.
  - `listCanDoiVatTu` (`can-doi-service.ts:77-95`) does the same per estimate row.
  - `du-an-xay-dung.adapter.ts:9` dedups estimates by `(projectId, categoryId, itemCode)`. The system treats that triple as the logical key of an estimate line. The red-team note that `itemCode` is not unique only checked the database constraint.
- **Failure scenarios:**
  - **Within one batch.** Detailed dự toán tables reuse a norm code across floors or sections, for example `AF.22234` for "bê tông cột tầng 1" and "tầng 2". The owner assigns both to the project's single `…-VL` category. In Định mức, each row receives the full actual quantity, so both rows look over-used. Cân đối VT shows the invoice quantity and amount twice, and Dự toán điều chỉnh adds each CO's cost impact once per duplicate row.
  - **Against existing rows.** The project already has the same estimate imported. The owner ticks "thêm, không thay thế", and every matching code now double-counts. The page says "dòng trùng phải xóa tay", but it never shows which lines duplicate existing ones.
- **Fix:**
  - In `getEstimateReview`, load the live `(categoryId, itemCode)` pairs of the project.
  - In `estimateLineProblems` and the page, flag lines whose `(categoryId, normalised itemCode)` repeats within the batch or matches an existing row. Block until the code is changed or the owner ticks "gộp / giữ trùng" for that line, as phase 5/6 do for duplicates.
  - Recompute under the advisory lock, as `ACCEPTANCE_DUPLICATES_CHANGED` does.
  - Add an integration test for both cases.

## Medium

### M1. The 1-đồng tolerance blocks legitimate rounded lines and pushes the owner to clear the misread check.

- **Where:** `lib/hop-tep-ai/estimate-draft.ts:37` and `:91`
- **Probe results:**
  - KL printed "12,346" (true value 12,34567), ĐG 1.234.567, printed amount 15.241.557 (computed from the true KL). The line is blocked: "KL × ĐG = 15.241.964,182, khác thành tiền in 15.241.557".
  - ĐG printed "18.501" (true value 18.500,6) × 850, printed amount 15.725.510. The line is blocked by 340 đ.
- Estimate software routinely prints KL and ĐG rounded while computing thành tiền from the unrounded values. The page's own instruction is "sửa số hoặc xóa thành tiền".
- **Failure scenario:** on a 200-line estimate, most lines are blocked. The owner clears the printed amounts. That removes the only per-line check that catches AI digit misreads. Once amounts are cleared, a quantity like "1.500" is silently read as 1500 (probe: no problem raised). Phase 5's `qtyAmbiguity` echo is not used here. Wrong rows are then written, with only the non-blocking total warning left.
- **Fix:**
  - Use a precision-aware tolerance:

    `tol = 0.5·10^-dec(qtyText)·|ĐG| + 0.5·10^-dec(ĐGText)·|KL| + 0.5·10^-dec(amountText) + 1`

    Real misreads (a wrong digit, ×1000) stay far outside it.
  - Reuse `qtyAmbiguity` from `delivery-draft.ts` as a line warning.
  - Validate the rule on the 5 real PDFs from the acceptance check.

### M2. The page does not enforce the server's number limits, and the server reports only the first bad line. The implementation notes say this was applied.

- **Where:**
  - `estimate-draft.ts:84-92`, with no decimal or upper-bound checks
  - `estimate-commit.ts:27-42`
  - `inbox-action-support.ts:64-69`, which returns the first issue only
- **Probe:** a quantity of "0,12345" (5 decimals) raises no problem on the page. The server rejects it with "Dòng N: Khối lượng tối đa 4 chữ số thập phân".
- Vietnamese dự toán use units such as 100m3, 100m2 and tấn, with quantities like 0,12345. With 40 such lines, the owner needs 40 round trips to find them all.
- This repeats phase 5 L3 ("blocked on the page and rejected by the server") and phase 6 L2 (page-side bound of 1e15). `delivery-draft.ts` has `decimalsOf`, `QTY_DECIMALS` and `MONEY_DECIMALS`; `acceptance-draft.ts` checks `MAX_MONEY` on the page.
- The phase notes say "Áp dụng sẵn … giới hạn chữ số thập phân (KL 4, ĐG 2)". That is true only on the server.
- **Fix:** add the same `decimalsOf` checks to `estimateLineProblems`, plus the `MAX_QTY`/`MAX_MONEY` bounds and a bound on the product (see L8). Unit-test them.

### M3. The extraction schema cannot represent split VL / NC / MTC price columns, while estimate rows are stored per cost kind.

- **Where:** `extract/estimate-extract-schema.ts:18-27` and `estimate-extract-prompt.ts:19-24`
- The standard "bảng dự toán chi tiết" prints Đơn giá and Thành tiền split into VL / NC / MTC columns.
- The schema has one `unitPrice` and one `amount`. The prompt does not say which column to copy.
- Categories encode the cost kind in the code suffix (`cost-kind.ts:9-14`; `-VL`, `-NC`, `-MTC`), and DT-HĐ-TT keys and kindless filters depend on it.
- **Failure scenario:**
  1. The AI copies the VL pair, the arithmetic check passes, and the owner files the line under `…-VL`. Labour and machine cost are lost without notice.
  2. Alternatively, the AI sums the three prices and the line goes under `-VL`, so NC and MTC money is booked as material.
- **Fix, at minimum:** add a prompt rule to copy the total column when one exists, and otherwise put a warning that the table splits VL/NC/MTC. Show a page notice when that warning is present.
- **Better:** extract the split columns (`unitPriceVl`/`Nc`/`Mtc`) and let the page create one row per kind, with a category picker per kind.

### M4. The "estimate" doc type now writes ledger rows, but the classifier also puts supplier quotations in it.

- **Where:** `lib/hop-tep-ai/classify-prompt.ts:58` ("estimate: dự toán, bảng khối lượng dự toán, **báo giá theo hạng mục**")
- In phase 2 this class led only to a summary. From phase 7 it leads to a detail read and `ProjectEstimate` rows.
- **Failure scenario:**
  1. A supplier's itemised quotation (code, name, unit, quantity, price, amount) is classified as `estimate`.
  2. The owner accepts the suggestion.
  3. The quotation's lines pass every check and are added to the project's dự toán, inflating the budget in all four tabs.
- **Fix:**
  - Narrow the guide to "dự toán / bảng khối lượng dự toán của công trình". Route báo giá to `other`, with a prompt-version bump.
  - Optionally show the printed title prominently on the review page as "Bảng in: …"; it is already rendered, but small.

## Low

### L1. The review page opens for a deleted project (repeats phase 6 L5).

- **Where:** `estimate-review-data.ts:32`
- `project.findUnique` has no `deletedAt: null`; `acceptance-review-data.ts` uses `findFirst({ deletedAt: null })`.
- **Failure scenario:** the owner edits 300 lines, then the commit fails in the frame with "Dự án đã chọn không còn", and all edits are lost.
- **Fix:** use `findFirst({ where: { id, deletedAt: null } })`. The page then falls back to the keep-as-summary view.

### L2. The extracted `projectText` is never shown (repeats phase 6 L6).

The phase 6 review page shows the printed project under the confirmed project; this page does not. That is a missed check for a wrong project.

**Fix:** render "Công trình in: …" under the Dự án line.

### L3. The `truncated` block exists only on the page.

- **Where:** `estimate-review.tsx:40`. `commitEstimateItem` never reads `extraction.truncated`.
- A stale tab, or a direct action call, can commit the first 300 lines of a longer estimate as if they were complete.
- **Fix:** select `extraction` in `commitEstimateItem` and reject when `truncated === true`. One test.

### L4. The in-lock append rejection tells the owner to tick a checkbox that is not shown.

- **Where:** `estimate-review.tsx:64-66` and `estimate-commit.ts:96`
- **Failure scenario:**
  1. The page loaded with `existingCount = 0`.
  2. Another write lands between the pre-check and the lock.
  3. The server throws `ESTIMATE_APPEND_REQUIRED`. The page shows that text, but `existingCount` stays 0, so the checkbox never renders.
  4. The owner must click again, and only then does the pre-check return `committed:false` and show the checkbox.
- The user guide says "bấm ghi sẽ hỏi lại", which is only true for the pre-check path.
- **Fix:** move the constant to a client-safe module. On that message, call `setExistingCount((c) => Math.max(c, 1))`, or `router.refresh()`.

### L5. The append-race test is timing-dependent.

- **Where:** `hop-tep-ai-estimate.integration.test.ts:170`
- The test sleeps 1500 ms. If the commit's pre-check has not run by then (slow CI), it sees the committed row and returns `{ok:true, committed:false}`, and the test fails.
- **Fix:** poll `pg_locks` for a waiting advisory lock before `release()`.

### L6. Tests are missing compared with the phase 6 standard.

- a deleted category is refused;
- a deleted project is refused, and the review data returns null;
- a failure partway through the batch writes nothing (for example, force a database error on line 2);
- a truncated extraction is refused (after L3);
- page-side decimal and bound checks (after M2);
- duplicate-key detection (after H2).

The spec's own verification list is covered.

### L7. A PDF over 10 pages gets a generic message, not the workbook pointer.

- **Where:** `detail-read.ts:107-109` ("PDF quá 10 trang — xử lý tay")
- Spec step 2 requires "Dự toán dài — nhập bằng workbook DT-HĐ-TT của đội ở /admin/import". For estimates, page overflow is the most common "long" case.
- **Fix:** add an optional `tooLongMessage` to `DetailReader`; for estimates, use `LONG_ESTIMATE_MESSAGE`.

### L8. `totalVnd` can overflow without a line number.

- `qty < 1e13` and `unitPrice < 1e15` allow products up to 1e28, but `totalVnd` is `Decimal(18,2)`, which holds values below 1e16. For example, a misread quantity of 1.234.567.890 × 10.000.000 = 1.2e16.
- Postgres raises numeric overflow inside the frame. The owner sees "Lỗi hệ thống…" with no line number, and a `commit_failed` audit is written.
- The manual path has the same gap.
- **Fix:** add a `superRefine` on the product (< 1e16) with a line-numbered message, and the same check on the page.

### L9. Typing in a 300-line draft is slow, and the draft is easy to lose.

- **Cost per keystroke:** every line's problems are computed twice, numbers are parsed in 4 or more passes, and `formatPlain` creates a new `Intl.NumberFormat` on each call. In Node that is about 9.5 ms per render for 300 lines, before React reconciles about 2,400 controlled inputs. It will lag on office PCs.
- **Draft loss:** the help text tells the owner to reload after adding a category, which loses every edit.
- **Fix:**
  - Use one module-level formatter.
  - Compute problems once per line with `useMemo`, keyed on `lines`.
  - Use a memoised row component.
  - Consider keeping the draft in `sessionStorage` per item.

### L10. The append lock only orders writes from the AI file box (informational).

Manual `createEstimate` and imports do not take `hop-tep-ai:estimate:<id>`, so a manual row that commits after the in-lock count is not caught. The comment at `estimate-commit.ts:89` scopes the lock correctly. This is acceptable, as phase 6 L9 was.

## Fixes from phases 5 and 6, checked again

| Fix | Status |
|---|---|
| Project re-checked on the locked row | Carried over (`estimate-commit.ts:88`) |
| Module release guard (`du-an`) | Carried over, with a test |
| Decimal limits | Server only. **Not on the page** (M2) |
| Line-numbered messages | Carried over for schema errors. In-frame errors (category, overflow) have no line number |
| Real dates | Not applicable |
| Add / remove lines | Carried over |
| Keep-as-summary | Carried over (`KeepSummaryButton` on the estimate page) |
| Review data requires an undeleted project | **Not carried over** (L1) |
| Printed header fields shown | **Not carried over** (L2) |
| Ambiguous-quantity echo (phase 5 M1) | **Not carried over** (M1) |
| Accurate docs | The changelog and guide match the code. The plan notes overstate the decimal fix (M2). The guide's "sẽ hỏi lại" is only partly true (L4) |

## Edge cases found while scouting

- **Consumers of `project_estimates`:** Định mức, Dự toán điều chỉnh and Cân đối VT all join on `(projectId, categoryId, itemCode)`. This is the basis for H2.
- **Workbook import racing an AI commit:** the DT-HĐ-TT import's supersede set is fixed at preview, and its guard counts only that set. Rows added by the AI after the preview survive the import alongside the file rows. This is consistent with "append" and was not filed.
- **Rolled-back commits leave audit rows:** a failed 300-line commit leaves up to 300 orphaned `create` audit rows, because the audit is written on its own connection. This was accepted in phase 5 L7.
- **Notes stay visible on the Dự toán tab:** both edit paths keep `note`, so the "Hộp tệp AI #id" trace survives edits (unlike the phase 6 L8 bug).

## Recommended actions

1. **H1:** measure the read time and cost on the real worker, then lower the line cap or compact the schema accordingly. Map timeout and budget failures to the workbook message.
2. **H2:** detect duplicate `(categoryId, itemCode)` pairs within the batch and against existing rows. Recheck them under the lock and add tests.
3. **M1, M2:** use a precision-aware tolerance, carry the decimal, bound and ambiguity checks onto the page, and correct the plan note.
4. **M3, M4:** add prompt rules for split VL/NC/MTC columns, and narrow the classifier's `estimate` definition.
5. **L1–L9:** small fixes, as listed above.

## Metrics

- **Type check:** `tsc` clean.
- **Unit tests:** 67/67 in the touched suites.
- **Integration tests:** 8 tests, not run in this review.
- **Lint:** not run (outside the allowed commands).

## Unresolved questions

1. Which model does the "opus" alias map to on VIETPC, and what is its output-token price? This decides whether H1 is "always fails" or "only fails on time".
2. Should a supplier quotation (báo giá) ever become estimate rows? This affects M4.
3. Is the 1-đồng block (spec) meant to apply to tables printed with rounded quantities and prices? A product decision on M1.

Status: DONE_WITH_CONCERNS
Summary: The write path is atomic, owner-only and checked under a lock. There are no Critical defects. Two High risks remain: a 300-line read probably cannot finish within the worker's 300 s and $1 limits, and duplicate `(categoryId, itemCode)` rows are written silently and double-counted in Định mức, Dự toán điều chỉnh and Cân đối VT.
Concerns/Blockers: Integration tests were not run (brief). H1 rests on estimated token counts and speeds and needs one real measurement.

## Resolution (implementer, 2026-12-02 02:55)

- **Integration evidence.** On a throwaway Postgres (5438), `hop-tep-ai-estimate` passes 11/11 after the fixes, and all seven hop-tep-ai integration files pass (80 tests). The full suite was rerun before commit (see the plan's implementation notes).
- **H1** is partly addressed. The 300-line limit is a decision in the accepted plan, so it was not lowered without the owner.
  - The extraction now groups lines under their printed group, so the group name is written once instead of on every line. This is the output saving the review suggested.
  - `DetailReader.tooLongMessage` with `TOO_LONG_REASONS` makes a detail read that times out, hits the budget or runs out of turns show `LONG_ESTIMATE_MESSAGE`, which points to the workbook import. The same message is used for a PDF over 10 pages (L7).
  - The worker's $1 / 300 s caps are unchanged; they are phase 1 safety decisions.
  - **Owner decision, after one real read on VIETPC:** keep 300 lines, or lower `MAX_ESTIMATE_LINES` to whatever fits. Recorded in the plan notes.
- **H2** fixed with the same pattern as delivery-slip duplicates. `findEstimateDuplicates` flags:
  - repeated `(categoryId, trimmed itemCode)` pairs within the batch (`batch:<cat>:<code>`);
  - pairs that already exist in the project (`row:<id>`).

  Each one needs a tick. The check runs before the frame and again under the per-project lock. A change under the lock rolls the frame back and returns `{committed: false, existingCount, duplicates}` instead of an error, which also fixes L4: the page re-shows the ticks. Tests cover batch repeats, a pair matching an existing row, and partial ticks.
- **M1** fixed:
  - The arithmetic tolerance now follows the printed rounding. It is 1 đồng, plus half a unit of the quantity's printed decimals × price (a whole-number quantity is treated as exact), plus half a unit of the price's printed decimals × quantity.
  - "1.500"-style quantities get the ambiguity warning. "12,345" does not, since that is the normal decimal form in estimates.
  - The parsed quantity is shown under the input.
- **M2** fixed: the page enforces 4 decimals for quantity, 2 for price, and upper bounds for quantity, price and total.
- **M3** fixed in the read step. The schema adds `costKind` (VL / NC / MTC), and the prompt tells the worker to copy each priced part of a split row as its own line. The page shows the part. Category suggestion falls back to the cost kind when the project has exactly one category of that kind. The 300-line limit counts lines after splitting.
- **M4** fixed. The classify prompt (now v2) lists supplier and crew quotations under "other", not "estimate".
- **L1** fixed: the review data requires an undeleted project. **L2** fixed: the printed project is shown.
- **L3** fixed: the server refuses a truncated extraction. **L5** fixed: the three race tests (delivery, acceptance, estimate) wait for a real advisory-lock waiter in `pg_locks` instead of sleeping 1.5 s.
- **L6** fixed with tests for a deleted category, a deleted project and a truncated read. An overflowing line is refused by the schema with a line number (**L8**: `qty × unitPrice < 1e16`).
- **Not changed:**
  - L9: typing speed in a 300-line draft, and losing the draft when reloading to add a category. The page keeps edits only in the browser, as the plan requires.
  - L10: the lock only orders inbox writes, as noted in the code.
- **Open questions:**
  - (1) the model and price behind "opus" on VIETPC, which decides H1;
  - (2) supplier quotations are now classified as "other";
  - (3) whether the rounding tolerance is acceptable.
