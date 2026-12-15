# Code review — bank payment write and undo (wave 2), 2026-12-15

Scope: uncommitted change set on `feat/hop-tep-ai-ghi-so-tu-ngan-hang` (phases 5–6 of plan 261208-0804). Read-only review;
one tsx probe against the pure matcher and plan helpers (no database). The brief's verified items (tsc, eslint, unit and
integration suites, migration rollback, 832 ms lock hold) were not redone.

## Summary

One high-severity defect: the write plan's "same supplier, same amount ±10 days" block (and the "other supplier, same
project ±3 days" block) ignores every ledger row that has a live bank link, including rows linked to UNCs that are not in
the file. This removes the plan's third protection against key drift, so the same payment can be written twice. It was
confirmed by a probe. One medium UI defect: acknowledgement and override ticks carry over to a new preview. The other
findings are low. Lock order, token coverage, exact-set comparison, authorization order and undo concurrency all hold up.

## High

### H1. The duplicate block skips rows written from the bank for UNCs that are not in this file (verified by probe)

- **Where:** `lib/hop-tep-ai/bank-reconcile/bank-payment-plan.ts:310-314` builds
  `usedLedgerIds = rows matched by UNCs of the file ∪ ctx.input.bankLinks.ledger.keys()`.
  `bankLinkInputOf` (`bank-payment-link-check.ts:68`) puts **every** live link whose ledger row is in the ERP slice into
  `ledger`, whether or not the link's `bankKey` is in the file. `recheckUnderLock` reuses the same set
  (`bank-payment-write-service.ts:105`). `amountConflicts` (`bank-payment-plan-pure.ts:74`) drops every id in the set.
- **Plan contract:** phase 6, hard block 2, applies "with the condition that the row has not been used by another UNC in
  the file (matched or linked)". Phase 5's risk table names this block as layer three against key drift ("the accountant
  edits the description or payee between two exports → the key changes").
- **Failure scenario:**
  1. UNC X (payee mapped to supplier S, round amount 7,000,000, no code or rule, so project unknown) is written from
     file 1 with the owner choosing project P. This creates ledger row R and link K1.
  2. Later the accountant edits the description of X and exports again (or the owner runs "Đọc lại tệp" after a
     `BANK_LEDGER_PARSER_VERSION` bump that changes the decoded text). X now has key K2.
  3. In file 2, X has no valid link. The normal passes do not match it: an unknown-project UNC auto-matches only odd
     amounts within ±3 days, and the dry run on real data found that most UNCs are like this. X shows as "Chưa ghi
     nhận" with a tick box.
  4. The owner ticks X and picks P. Row R is in `usedLedgerIds` only because it has a live link, so
     `same_supplier_amount` returns nothing. The preview shows a clean line, and commit writes R2, a second payment of
     the same money.
  5. The duplicate is not flagged. `suspectBatchOf` only flags rows without a link, and both R and R2 have links. R
     only gets a passive label in the reverse section ("tệp này không có UNC đó"), and only for whole-book files.

  The same thing happens when a rule added after the first write sends X to a different project, because the
  cross-project pass does not match round amounts. It also happens in a race: two files with drifted keys for the same
  payment, where the second commit's rebuild runs after the first commit. The rebuild then counts R1 as used and the
  token stays unchanged.
- **Probe:** `probe-used-set.mts` (scratchpad), run against the pure matcher with the fixture rules. Output:
  ```
  drifted key == original key: false
  status: missing candidates: [] linkIssue: null matchedBatchId: null
  tick offered: [{"bankKey":"2026-03-10|7000000|4dec23324415dbf2|1","amount":7000000,"needsProject":true}]
  same_supplier_amount hits (as implemented): []
  same_supplier_amount hits (used = rows matched by UNCs of the file): [ 1 ]
  ```
- **Why existing tests pass:** the integration case "hai UNC cùng NCC cùng số tiền cách 5 ngày, một UNC đã ghi" has
  both UNCs in the same file, so the written row is already counted as used through the `bank_link` match. No test
  covers a linked row whose key is not in the file.
- **Fix:** count a linked row as used only when its link's `bankKey` is a key of this file:
  `[...ctx.input.bankLinks.ledger].filter(([, l]) => fileKeys.has(l.bankKey)).map(([id]) => id)`, where `fileKeys` is
  `new Set(ctx.input.bankLinks.keys.values())`. You could also drop the union, because valid in-file links are already in
  the matched `erp.ids`. Add an integration case: write X from file 1, then open file 2 with X's description edited and
  its project unknown. File 2 must block X with `same_supplier_amount`. Consider also extending `suspectBatchOf` to flag
  a pair of linked rows with the same supplier and amount within ±10 days, so that duplicates already written show up.

## Medium

### M1. Acknowledgement and override ticks carry over to a new preview (by reading)

- **Where:** `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-payment-select.tsx:121-130` renders
  `<BankPaymentPreview …>` without a `key`. Its `acked` / `overrides` state (`bank-payment-preview.tsx:70-71`) is
  therefore kept when `setPreview` swaps in a new plan. The same applies to `UndoPreview`, which is keyed by
  `batchId` (`bank-payment-batches.tsx:137`) and keeps `editedOk` / `overrides` (`:27-28`).
- **Failure scenario:** the owner previews lines A–B and ticks "NCC × công trình chưa có phát sinh" for A. They change
  the selection, or get "Số liệu đã đổi", and preview again. Now line C (a likely wrong payee mapping) carries
  `new_pair`, `labor_same_amount` or `after_cutoff`. The box is already ticked and `ready` is true, so "Ghi" sends acks
  for C that the owner never gave. For undo: re-opening the same batch after an error keeps "Đã kiểm: 1 dòng đã sửa
  tay" ticked even if three lines are now edited. The server's exact-set check cannot catch this, because the client
  sends every required ack for each ticked group.
- **Fix:** use `key={preview.plan.token}` on `BankPaymentPreview` and `key={plan.plan.token}` on `UndoPreview` (or reset
  the state in an effect on `plan.token`). This also clears the stale error `message`.

## Low

### L1. The user guide says a date edit drops the link; the code keeps it (by reading)

`linkIssueOf` (`bank-payment-link-check.ts:41-50`) checks type, supplier, project, side amounts and whether the row is
in the slice, but not the date. `docs/user-guide/hop-tep-ai.md:288` says "Sửa dòng (ngày, số tiền, NCC, công trình) thì
trang thôi dùng liên kết". A date edit of up to 3 days keeps "Đã ghi sổ (lô #N)" without any flag, because `lateGap`
needs a gap above 3 days. Undo does treat the date edit as `edited`. Either add `x.date === snapshot date` to the
validity check (`LiveLink` would need the ledger date and `bankDate`) or drop "ngày" from the guide.

### L2. `listBankPaymentBatches` skips the `cong-no-vt` release check and has no UI caller (by reading)

`bank-payment-actions.ts:104-110`. The plan ("Mọi action: … → isModuleReleased("cong-no-vt")") and the risk-manifest
text ("for every action, plus the cong-no-vt module released") both say every action checks it. The data is read-only
and the caller must still be the owner, so exposure is small. But the action is an extra public server endpoint that
only tests call. Remove it, or add `requireLedgerReleased()` so the manifest is accurate.

### L3. Ticks that stop being candidates stay hidden in the bar (by reading)

`bank-payment-select.tsx:92-95`. After a `router.refresh()` from another panel (for example a mapping saved as "không
phải NCC", or an undo), a ticked key can stop being a candidate. Its `PickCell` renders empty, so it cannot be unticked
alone. It still counts in "N dòng", adds 0 to the total, and shows up as blocked in the next preview. Filter `picks` to
the current candidates when building `selections`, or prune them in an effect when `candidates` change.

### L4. Undo does not flag rows whose status was approved after the write (by reading)

`bank-payment-plan.ts:460-461` compares type, date, supplier, project and TT/HĐ only. A row that an accountant moved to
`approved` / `paid` is soft-deleted without the "edited" acknowledgement. Consider adding `status !== "pending"` to
`edited`, or at least showing it in the undo preview.

### L5. Rolled-back link releases leave no compensating audit row (by reading; known limit)

If the write fails after `releaseDeadLinks` but before the batch is created, the automatic audit rows for those link
updates survive, and no `write_rolled_back` row is written because `batchId === null`
(`bank-payment-write-service.ts:233`). This is rare: the recheck runs before it, and the only step between the two is
reading the periods. Note it next to the accepted audit limit, or write the compensating row whenever `ledgerIds` or a
release happened.

## Checked and found sound

- **Token coverage:** the digest covers key, supplier, mapping id, project and its source, entity, side, date, amount,
  signed flag, and the warning code and detail of each line. It also covers blocked keys with their reason codes,
  override ids, item id, file sha, cutover and new periods. Fields left out (desc, excelRow, payeeKey, objectCode) are
  fixed by the stored read or derived from the key. `usedLedgerIds` is left out but is recomputed in the same rebuild
  that is compared.
- **Exact sets:** `sameSet` rejects missing, extra and duplicate entries for acks and overrides. Required lists cannot
  contain duplicates, because selections are unique (zod refine) and each line has at most one warning per code.
- **Double write of the same key:** zod refuses duplicate selections. Under the supplier lock, the recheck looks for a
  live link. The partial unique index maps P2002 to "UNC vừa được ghi ở lô khác". Two parallel commits serialize on
  the advisory lock, because the same key means the same payee mapping and so the same supplier.
- **Lock order and deadlocks:** write takes the advisory locks (ascending), then link and ledger row locks. Undo takes
  the batch row `FOR UPDATE`, then the advisory locks, then rebuilds the plan in the transaction. No path holds a
  supplier lock and then waits for a batch row. The write only inserts and updates its own new batch, and updating
  `releasedAt` does not re-check the batch foreign key. `LedgerService` nests re-entrant locks on the same transaction.
  Write vs undo of a batch whose dead link the write releases ends in `PLAN_CHANGED`, not a double release.
- **Undo vs undo:** the second `FOR UPDATE` sees `undoneAt` and is refused. A row moved to another supplier between
  preview and commit changes `current.supplierId` in the token, so the commit stops before touching it.
- **Period locks:** `adminOverride` bypasses both the cutover and the signed check (`period-lock.ts:114`). The code
  only uses the override instance for lines whose `lockedKindOf` under the lock is `"signed"`. It aborts on `"cutover"`
  and re-reads the cutover date. The override list and the refreeze start from the same earliest date per pair, which is
  the same condition as `refreezeSignedPeriodsFrom`. Undo also aborts on cutover rows and refreezes from the current
  dates.
- **Authorization:** the four UI actions run `requireReleasedModuleRequest("hop-tep-ai")` → `requireAiOwner` →
  `cong-no-vt` released. The "use server" file exports only async functions. The bank report is owner-only
  (`[itemId]/page.tsx:42`), and `/hop-tep-ai` loads batches only in the owner view. Client-supplied ids (item,
  project, period, batch) are rechecked or rebuilt on the server.
- **Client bundle:** client components import `bank-payment-labels.ts` (pure) and `bank-payment-view.ts` (pure).
  Imports of `bank-payment-plan` / `bank-payment-batch-list` are `import type` only, so `node:crypto` and Prisma stay on
  the server.
- **Wave 1:** `NO_BANK_LINKS` keeps the earlier parity snapshot. Rule preview (`rule-service.ts:132`) goes through
  `loadReconcileContext`, so it sees links. `loadCutoff` excluding linked rows stops later writes from moving the cutoff.
  Linked rows stay matchable (they are only left out of TT/HĐ merging), so a UNC whose key drifted but which has a
  known project still lands in "Đã ghi sổ" with the batch label.
- **Schema:** the migration only adds tables. CHECK limits match the parser limits (payee 120, code 60; `bankKey` is
  under 60 characters). No hard-delete path exists for `ai_inbox_files`, suppliers, projects or mappings, and
  import-rollback only deletes rows with `importRunId`, so the new RESTRICT foreign keys break no current flow.
- **Public repo:** tests and docs use made-up names ("Người nhận A", "Công ty Mẫu Một", "NCC #2") and made-up amounts.
  The phase 6 measurements contain only counts and dates.

## Resolution (15/12/2026)

All findings were fixed in the same change set.

- **H1:** `buildWritePlan` counts a bank-written ledger row as used only when its link's key is in the file being written. A new integration case writes a round-amount UNC with a chosen project, rereads it with an edited description, and expects the `same_supplier_amount` block. It failed on the old code (the drifted UNC was writable) and passes now.
- **M1:** `BankPaymentPreview` and `UndoPreview` are keyed by `plan.token`, so a new preview starts with no ticks.
- **L1:** the user guide now matches the plan: editing amount, supplier or project drops the link; editing only the date keeps "Đã ghi sổ".
- **L2:** `listBankPaymentBatches` checks that `cong-no-vt` is released; the permission test asserts it.
- **L3:** the selection context drops picks whose UNC is no longer a candidate after a refresh.
- **L4:** the undo plan treats a row whose status is no longer `pending` as edited; a new integration case covers an approved row.
- **L5:** dead links are released after the batch row exists, so a failure there also gets the `write_rolled_back` audit row.
