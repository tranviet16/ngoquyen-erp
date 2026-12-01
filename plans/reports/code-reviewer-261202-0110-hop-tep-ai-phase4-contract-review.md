# Code review: Hộp tệp AI phase 4 (bản scan hợp đồng), uncommitted on `feat/hop-tep-ai-hop-dong`

Scope: `git diff HEAD` (17 files, about 660 added and 76 removed lines). The review covers the handoff, the attach step, ranking, the confirm card and picker, the tests, and the refactor of phase 2's "Lưu vào hồ sơ dự án".

Checks run here:
- `npx tsc --noEmit -p .` is clean.
- `npx eslint` on the changed files is clean.
- `npx vitest run --project unit lib/hop-tep-ai test/unit/module-release-entrypoints.test.ts`: 8 files, 128 tests passed.
- Integration tests were not run, because the brief forbids it.

Overall: the server side is sound on the points that matter most. Two "create new" clicks cannot create two contracts. The contract and project IDs are re-checked under the row lock. The party binding comes only from a counterparty the server has validated. No amounts come from the AI. There are no Critical findings. What remains is one verification gate, one hole in the attach heuristic that the new "existing contract" path opens, one swallowed error, and some UI state problems.

## Critical

None.

## High

**H1. The integration suites that cover the refactored phase-2 path have not been run (verification gate).**
- Where: `lib/hop-tep-ai/handoff-record.ts:27-62` now delegates the whole attach step to `inbox-scan-attach.ts`.
- What is unverified: phase 2's retry and adoption tests (`test/integration/hop-tep-ai-handoff.integration.test.ts:189-246`), the Excel suite that imports `NOT_SCANNABLE`, and the new `test/integration/hop-tep-ai-contract.integration.test.ts`. None of them ran in this review.
- What changed in the refactor:
  - The project now comes from `handoff.projectId` instead of `confirmed.projectId`.
  - A new check refuses soft-deleted contracts.
  - The early return on an existing `scanId` moved under the row lock.
- I traced each of these by hand and they look equivalent. However, `tsc` and the unit tests do not exercise any of them.
- Fix: run `npm run test:integration` for the three `hop-tep-ai-*` suites on a throwaway Postgres before committing, or push and rely on CI.

## Medium

**M1. The attach step can adopt an attachment that this inbox item never created, now that existing contracts are targets.**
- Where: `lib/hop-tep-ai/inbox-scan-attach.ts:57-60`.
- How it works: when `handoff.scanId` is missing, the step adopts any live attachment on the contract with the same `storedName(filename)` and `sizeBytes`.
- Why phase 2 was safe: the contract was always one the inbox had just created, so a match could only be the step's own earlier attempt.
- What phase 4 changes: an existing contract carries unrelated history (manual uploads, other inbox items). Here is a failure scenario:
  1. The contract already has a manually uploaded `scan.pdf`.
  2. The new inbox file is also named `scan.pdf` (scanner default names are common) and happens to have the same byte count.
  3. The owner sees "Đã gắn tệp vào hồ sơ hợp đồng", but nothing new is attached.
  4. `handoff.scanId` points at the other file, which a different user uploaded.
- Even in the benign case (the same file was uploaded manually earlier), the inbox's audit trail claims an attachment that the owner did not make.
- The collision needs an identical stored name and an identical size, so it is unlikely. But it is silent, and the fix is cheap.
- Fix: limit adoption to `uploaderId: ownerId` and `createdAt >= confirmedAt`. This needs `confirmedAt` added to `LockedInboxRow`; phase 2 still works because its confirmation always comes before `ensureContract`. Alternatively, compare a content hash with `fileSha256`.
- Add an integration test: an existing contract that already has a same-name, same-size scan must receive its own new attachment.

**M2. The first attach failure is swallowed without any server log.**
- Where: `lib/hop-tep-ai/handoff-contract.ts:90-95`.
- How it happens: the `catch` turns any non-plain error into "Gắn tệp thất bại — bấm Gắn tệp lại" and returns `ok: true`. Because nothing is thrown, `runAction` never logs it.
- Which errors are lost:
  - Prisma errors from the attach transaction (P2028 transaction timeout, P2024 pool timeout, P2003 if the contract was hard-deleted).
  - Any unexpected `TypeError`.
- Only storage errors are logged, inside `storageCall`.
- The operator then sees a stuck "Gắn tệp lại" with no trace to diagnose it.
- A side issue: the generic text already says "bấm Gắn tệp lại", and `confirm-card.tsx:108` appends the same instruction again.
- Fix: use `itemErrorMessage(err, "Gắn tệp thất bại")` from `inbox-action-support.ts`. It logs, keeps plain business messages, and also filters out Node system errors.

**M3. A contract choice made for one project survives a project change.**
- Where: `confirm-card.tsx:48` holds `contractChoice` and `confirm-card.tsx:164` renders `ContractPicker` without a `key`. The picker's own `mode` state sits at `contract-picker.tsx:32`.
- Failure scenario:
  1. The owner picks project P1 and selects ranked contract C, which belongs to P1.
  2. The owner then corrects the project to P2.
  3. The picker reloads P2's list, where no radio is checked (C is not in it). In "Khác…" mode, the select's value points at an option that does not exist.
  4. `contractChoice` is still `{existing, C}`, so the "chọn hồ sơ hợp đồng" problem does not appear and the submit button is enabled.
  5. On submit the server rejects with "Hợp đồng đã chọn không còn trong dự án này", which is confusing because the owner chose nothing for P2.
- No wrong data is written, because `handoff-contract.ts:73` re-checks the project.
- Fix: clear `contractChoice` whenever `projectId` changes, either in a wrapper around `setProject` or by keying the state on the project. Render `<ContractPicker key={projectId} …>` so `mode` resets too.

## Low

**L1. An invalid AI date can be prefilled.**
- Where: `confirm-card.tsx:168`, which accepts any `\d{4}-\d{2}-\d{2}` value.
- Failure scenario:
  1. The AI reads "2026-02-30".
  2. The browser's date input shows it as empty, but the state keeps "2026-02-30".
  3. On submit, `contractSchema`'s `isoDate` refine fails with "Ngày không hợp lệ".
  4. That happens after the first write of `withInboxHandoff` (`handoff-contract.ts:77`), so every attempt also leaves an orphan `update` audit row plus a `commit_failed` row.
- Fix: prefill only real calendar dates (the same check as `isoDate`). Also parse `contractSchema` before entering `withInboxHandoff`, since it is pure validation.

**L2. A contract deleted between handoff and attach leaves the item stuck.**
- Where: `inbox-scan-attach.ts:53-55`.
- Failure scenario: the attach fails (for example, storage is briefly down). The owner then sees the new, empty contract on the project's Hợp đồng tab and deletes it as junk. From then on, "Gắn tệp lại" fails for good.
- The only way out is to discard the item. Staff must re-upload, which costs a new AI read. Nothing in the inbox can re-route the file to another contract.
- This also newly affects phase 2: before the refactor, "Lưu vào hồ sơ dự án" would attach to the deleted record.
- Fix (any of):
  - Mention the way out in the error message.
  - When no `scanId` exists and the contract is gone, let the owner reset the item to `proposed`.
  - Document it in the user guide.

**L3. The reason for an attach failure disappears.**
- After a confirm, `router.refresh()` swaps `ConfirmCard` for the handed-off view (`page.tsx:72-83`). The `attachError` text vanishes, leaving "Tệp chưa gắn được…" with no reason.
- Fix: keep the reason, for example in `handoff.attachError`, or show it next to `RetryAttachButton`.

**L4. A racing second confirm shows the wrong message.**
- Where: `handoff-contract.ts:64` (and the pre-existing `inbox-confirm.ts:126`).
- When a second tab confirms after the first handoff has committed, it gets `ITEM_GONE` ("Tệp không còn trong Hộp tệp AI"), although the file has simply been handed off.
- Fix: use `HANDOFF_STALE` when the status is `handed_off`.

**L5. Ranking gaps.**
- Where: `contract-rank.ts:35-39`.
- Role "owner" can never get the counterparty match, because `ContractLite` has no `partyKind`.
- A non-ISO `documentDate` (the AI field is free text of up to 40 characters) never matches.
- Printed-name matching requires exact equality after normalisation, so "CÔNG TY TNHH Xi măng Phương Minh" does not match "Xi măng Phương Minh".
- None of these is a correctness defect; they only weaken the suggestions.

**L6. Missing tests.**
- Creating a new contract with a crew (`doi_thi_cong`) or with the project owner (`cdt`). These paths bind against the CHECK constraint `project_contracts_party_binding_check`.
- Adoption on an existing contract (M1).
- Retry after the target contract was soft-deleted (L2).
- An invalid `signedDate` (L1).
- `listContractChoices` with an item whose proposal has no `counterparty`.

**L7. Spec deviations (all benign; record them in the phase notes).**
- No `du-an` `edit` guard is called. The owner is an active admin, so this is equivalent, and phase 2 does the same.
- `proposal-resolve.ts` was not modified.
- The handoff key is `scanId`, while the spec says `attachmentId`.
- The attach step lives in `inbox-scan-attach.ts`, not in `handoff-contract.ts`.
- `docs/system-architecture.md` describes `handoff = {contractId, projectId}`; it also carries `kind`, `created` and `scanId`.
- A behaviour change worth stating in the user guide: a contract scan without a project can no longer be confirmed as "Hợp đồng" and must be kept as "Khác".

## Checked and found sound

**Concurrency (several "create new" clicks).** Each request does an unlocked pre-check, then `withInboxHandoff` takes `FOR UPDATE`. The later requests wait for the lock, see `handed_off`, and roll back with `HANDOFF_STALE`. Result: one contract and one scan; the integration test with three parallel calls asserts exactly this.

**Concurrent "Gắn tệp lại" and the confirm's own attach.** Both take the inbox row lock. The second one sees `scanId` and returns the same result, so no second scan and no second contract. Retry never creates a contract, because `attachInboxScan` has no create path.

**Authorization.**
- All three new or changed actions call `requireReleasedModuleRequest` and then `requireAiOwner`, which requires the configured owner to be an active admin. `confirmInboxItem`, `listContractChoices` and `retryAttachScan` each do this.
- The client's `projectId`, `contractId` and `counterpartyId` are coerced with `toItemId` or zod.
- The project is re-checked: active outside the transaction, not deleted inside it.
- An existing contract must match `{id, projectId, deletedAt: null}` inside the transaction, and again in the attach step.
- `partyKind`, `supplierId` and `contractorId` come only from the role and ID that `checkedConfirmation` validated. `contractFields` re-checks the supplier or crew inside the transaction (deleted ones are refused). Every branch of `partyOf` satisfies the CHECK constraints on party kind, binding and doc type.

**Data.**
- The `new` object in the payload is `.strict()`, so no `valueVnd` or `valueTtVnd` can get in. `contractSchema` plus `contractFields(tx, …)` plus `tx.projectContract.create` without a `select` gives a full audit `create` row.
- `docName` is trimmed, 1–200 characters; `partyName` is at most 200, which matches the AI's `text(200)` limit.
- `signedDate` is stored as UTC midnight through `contractFields` (the same as manual creation and `parseExcelDate`), and `iso()` reads it back as the same calendar day.

**Phase 2's "Lưu vào hồ sơ dự án" after the refactor.**
- `ensureContract` still writes `{contractId, projectId}`.
- The attach step reads both from `handoff`.
- `summary_only` becomes `project_record` only on success.
- `NOT_SCANNABLE` is re-exported for existing importers.
- The source scan in `module-release-entrypoints` covers the new files.

**Picker data loading.** The `alive` flag and the `requestKey` guard stop a slow response for an old project or counterparty from being displayed.

**Read-only helpers.** `contractChoices` reads only one project's live contracts, and the owner is an admin, so nothing leaks.

## Unresolved questions

1. Should "existing contract" be limited to `docType = contract`? At the moment "Khác…" also offers licences, insurance and "other" records.
2. Is the stuck exit after a contract is deleted (L2) acceptable as "discard and re-upload", or should the owner be able to re-route the file?
3. Should a contract scan with no project still be allowed to end as "Chỉ tóm tắt" under the "Hợp đồng" type, as it did before phase 4?

## Resolution (implementer, 2026-12-02 01:30)

- **H1** done. On a throwaway Postgres (5438), the full integration suite passes: 44 of 45 files, 316 tests, with one environment-gated skip. That run includes the new contract suite and phase 2's "Lưu vào hồ sơ dự án" on the refactored attach step. After the fixes, the four hop-tep-ai integration files pass 48/48. `tsc`, eslint and unit tests pass, and `next build` outside OneDrive passes after the fixes.
- **M1** fixed. The attach step now only adopts a scan the owner uploaded at or after the item's `confirmedAt`, with the same name and size. `lockInboxRow` now reads `confirmedAt`. New integration test: an existing contract that already has a manual scan with the same name and size still gets the inbox file as a new scan.
- **M2** fixed. The first attach failure goes through `itemErrorMessage`, so it is logged and system errors are not shown.
- **M3** fixed. The contract choice is stored together with its project, so a project change drops it, and the picker remounts per project (`key={projectId}`).
- **L1** fixed. The card only prefills real calendar dates. A new contract is schema-checked before `withInboxHandoff`, so invalid input writes nothing.
- **L4** fixed. A racing second confirm on an item that was already handed off gets `HANDOFF_STALE`.
- **L5** partly fixed. An owner ("CĐT") counterparty now matches contracts whose party kind is `cdt` (unit test added). Non-ISO dates and fuzzy printed names are left as they are.
- **L6** partly fixed. Tests were added for the crew path and for M1.
- **Not changed:** L2 (a contract deleted after the handoff: discard and re-upload is the way out), L3 (the attach error disappears after refresh, but the "Gắn tệp lại" button stays), and L7 (the handoff key stays `scanId`, the same name as phase 2).
- **Open questions:**
  1. The "Khác…" list keeps every record of the project, including licences and insurance. The ranked suggestions still favour contracts.
  2. Discard and re-upload is the recovery for L2.
  3. A contract scan without a project can still be confirmed as "Văn bản khác" (summary only).
