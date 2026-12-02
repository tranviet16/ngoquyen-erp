# Code review: Hộp tệp AI, phase 2 (uncommitted, `feat/hop-tep-ai` on a0a1362)

Scope: the 56 files in `git diff HEAD` (migration, `lib/hop-tep-ai/*`, `lib/ai-spool/queue-job.ts` + `ingest-loop.ts`, refactored `invoice-pdf-cli-queue.ts`, `contract-fields.ts`, `local-disk.ts statPlain`, ACL, UI, file route, tests).
Spec: `plans/261201-1051-hop-tep-ai-claude-cli/phase-02-hop-tep-ai-va-dinh-tuyen.md`.

Verification run in this review:

- `npx tsc --noEmit -p .`: clean.
- `npx eslint` on every changed source and test file: clean.
- `npx vitest run --project unit lib/hop-tep-ai test/unit/module-release-entrypoints.test.ts lib/acl/__tests__/effective.test.ts lib/acl/__tests__/role-permissions.test.ts`: 6 files, 153 tests passed.
- Related unit suites (`ai-cli-result`, `ai-cli-signals-parity`, `ai-pdf-pages-and-worker-status`, `ai-read-mode`, `admin-level-callsite-inventory`, `project-service-acl-contract`): 6 files, 96 tests passed.
- `npm run risk:verify`: passed (15 API routes, 21 server-action files).
- I did not run the integration suites, `migrate deploy` or `next build`, because the brief ruled them out.

No authorization hole, data-loss path or CHECK-constraint violation was found. The findings below are about pending work that can't be reached, orphan rows, and the shared core that phases 5–7 will reuse.

## Critical

None.

## High

**H1. The owner's work queue is capped at the 500 newest rows, and handed-off history counts toward that cap. Older pending files disappear without any notice.**
`lib/hop-tep-ai/inbox-queries.ts:17,75-85`: `listOwnerItems` loads `status <> 'discarded'` rows ordered by `createdAt desc` with `take: 500`. `handed_off` rows are never archived.
Failure scenario: staff upload about 20 files a day. After roughly a month, an invoice that was uploaded early, or that is still in "Chờ xác nhận", falls outside the 500 newest rows. It then drops out of every tab, the tab counts are wrong, and its "trùng nội dung với #n" note is lost (`duplicateOf` is computed from the same 500 rows). The only way to reach it is by typing its URL. The inbox's whole purpose is to be the owner's work queue, so silently losing items is a functional defect.
Fix:
- Query pending statuses (`uploaded`, `reading`, `proposed`, `extracting`, `extracted`) with no cap, or paginate them.
- Cap only `handed_off`, for example the last 200 rows or the last 30 days.
- Compute duplicates with a separate `GROUP BY "fileSha256"` over live rows.
- Show "còn N tệp cũ hơn" when the list is truncated.

## Medium

**M1. An orphan `ProjectInvoicePdf` is left behind when the handoff frame refuses after `saveInvoicePdf` has already run.**
`lib/hop-tep-ai/handoff-invoice.ts:49-61`. The PDF row is created outside the frame, which the spec intends. The frame can still refuse afterwards: `HANDOFF_STALE` or `ITEM_GONE`, a commit failure, or the PDF being discarded at that moment.
Failure scenario: the owner has the card open in two tabs. Tab A confirms "invoice → project P1" and tab B confirms "invoice → project P2" at the same moment. Both calls create a pending PDF (one in P1, one in P2), but only one frame wins. The other project's Sổ hóa đơn keeps a pending PDF that is attributed to the staff uploader and linked to nothing. The same orphan appears if the owner discards the inbox item while a confirm is running, or if the owner retries with a different project after a frame failure.
Dedupe only heals the case where both calls use the same project.
Fix: when `!saved.duplicate` and the frame throws, withdraw the new PDF. Do this with a compare-and-set `pending → discarded` (with an audit row), or call the existing discard path, and log it. Add an integration case where two confirms pick different projects.

**M2. A stale `reading` row cannot be re-read from the UI, even though the server supports reclaiming it.**
`app/(app)/hop-tep-ai/inbox-tabs.tsx:23` only allows selection when `status === "uploaded"`. `queueClassifyRead` (`lib/hop-tep-ai/classify-queue.ts:54-57`) and `claimClassifyRead` (`lib/hop-tep-ai/inbox-store.ts:40-51`) both reclaim `reading` rows that have been stale for more than 10 minutes.
Failure scenario: a row is claimed but its job is never published. This happens if the container restarts between the claim and the rename, if the spool folder is removed (the turn-off runbook in `docs/operations/ai-worker.md` says to remove it by hand), or if `AI_SPOOL_DIR` changes. The row then shows "Đang đọc" in "Chờ cho AI đọc" forever. Its checkbox is disabled, and the uploader cannot discard it because it is no longer `uploaded`. The owner's only exit is "Bỏ", and then the staff member has to upload the file again. If the third attempt is the one that went stale, the row is also hidden from "Chưa rõ", because `ownerTab` only sends `uploaded` rows there.
Fix:
- Add the `readingState` result (`stale`) to `OwnerItemView`.
- Label stale rows "Kẹt — cho đọc lại" and allow selecting them.
- Route stale rows with no attempts left to "Chưa rõ".
- Add an integration test for the reclaim branch. It currently has none.

**M3. The counterparty role cannot be corrected on the card.**
`lib/hop-tep-ai/inbox-confirm.ts:47-54`: the role always comes from the AI's proposal. `confirm-card.tsx` only shows the party question when the AI role is `supplier` or `contractor`, and a `counterpartyId` sent with any other role is rejected ("Tệp này không có đối tác để chọn").
Failure scenario: the AI reads a delivery slip as `role: "none"`, or the owner changes the document type on the card. The owner then has no way to record the supplier (NCC) or crew (đội). In phase 2 this only affects `confirmed`. For phases 5–7, which reuse this card and route delivery slips by NCC and acceptances by đội, a misread role blocks the flow. The spec's risk mitigation ("chủ sửa trên thẻ; mọi ô đều có Khác…") does not hold for this field.
Fix:
- Add `counterpartyRole: supplier | contractor | none` to `confirmPayloadSchema`.
- Let the card switch the role.
- Validate the id against the role the owner chose, not the role the AI proposed.

**M4. A detail-read confirmation is not tied to the claim that uses it. This is the shared core for phases 5–7.**
`lib/hop-tep-ai/inbox-confirm.ts:64-73,87-88` and `lib/hop-tep-ai/detail-read.ts:56-75`. `recordConfirmation` and `claimDetailRead` are two separate compare-and-sets, and at ingest the schema is chosen from the row's current `confirmed` (`lib/hop-tep-ai/inbox-ingest.ts:43`).
Failure scenario: two confirms from two tabs with different types or projects. The sequence is: A records, B records, A claims and queues a job built with A's reader, B's claim fails. The row now holds B's `confirmed`, so A's result is checked against B's schema. Either an attempt is charged as `bad_output`, or (once phases 5–7 hand off from `extracted`) A's extraction is routed to B's project.
Fix: write `confirmed` inside the claim's `updateMany`, so confirm and claim are one compare-and-set. Alternatively, put `docType` (and `projectId`) in `job.json` and check them against the row at ingest.

## Low

**L1. `HANDOFF_AUDIT_SELECT` claims to keep the long AI JSON out of audit rows, but it does not.**
`lib/hop-tep-ai/handoff-tx.ts:48-49`. The audit extension reads the before-image with an unselected `findUnique` (`lib/prisma.ts:195`). So every handoff update audit row still stores the full `proposal`, `note` and, from phase 5 on, `extraction`. This is not a leak, because audit logs are not exposed outside admin and task paths. It does bloat `audit_logs`. Fix the comment, or accept and document the size.

**L2. `attachScan` does file I/O inside an interactive transaction that holds `FOR UPDATE`.**
`lib/hop-tep-ai/handoff-record.ts:70-87`.
- The transaction reads up to 20 MB and writes it again while holding a pool connection. `saveContractScan` and the audit insert each need further connections. Three parallel clicks hold three connections while they wait for the lock, which is acceptable only with a reasonably sized pool.
- If the commit fails after the `update` audit row was written, no `commit_failed` row is added.
- The `earlier` reuse branch (attachment created, then `handoff.scanId` not saved) has no test. The retry test only fails before `saveContractScan`.

Fix: add `auditHandoffFailed` around the transaction, and add a test that forces a failure after `saveContractScan`.

**L3. `ensureContract` does not re-check the project at save time.**
`lib/hop-tep-ai/handoff-record.ts:47-62` creates the contract without checking that the confirmed project is still active and not deleted. If the project is soft-deleted between confirm and save, a contract is created inside a deleted project. Fix: check the project inside the transaction.

**L4. Prompt size: candidates are cut silently, and nothing checks the prompt length before queueing.**
`lib/hop-tep-ai/classify-prompt.ts:16,60` silently drops active projects beyond 400 (ordered by `updatedAt`), so the AI can never pick those projects. Nothing checks the prompt against the worker's `MAX_PROMPT_CHARS = 200_000` (`scripts/ai-worker/worker-core.mjs:16,52`). If the prompt exceeds it (for example with long, decomposed-Unicode names), every classify job is `rejected` and charged an attempt. Fix: check `prompt.length` before the claim, and log when candidates are truncated.

**L5. Discarded inbox files are never removed from `UPLOAD_DIR`.**
`lib/hop-tep-ai/inbox-store.ts:109-130`. The staff list also filters out discarded rows (`lib/hop-tep-ai/inbox-queries.ts:58-66`), so the uploader sees the file vanish rather than "Đã bỏ". Decide on retention, and consider showing the discarded status to the uploader.

**L6. Raw file-system errors can reach the owner's screen.**
Node file-system errors are plain `Error` objects with `constructor === Error`. They therefore pass the filters in `lib/hop-tep-ai/inbox-service.ts:107` and in the `handOffInvoice` message, and show raw spool paths to the owner. This is owner-only, so the risk is low. Map `err.code` errors to `QUEUE_FAILED_MESSAGE`.

## Checked and found sound

- **Authorization:**
  - Every exported action in `inbox-service.ts` has exactly one `requireReleasedModuleRequest("hop-tep-ai", …)`. Every AI action also calls `requireAiOwner`, which checks the user is an active admin on every call.
  - Staff paths (`listUploaderItems`, `getUploaderItem`, the item page) select only `id`, `filename`, `createdAt` and `status`.
  - The file route returns 404 for anyone other than the owner or the uploader, writes the `view` audit before streaming, and uses `nosniff` with a strict CSP.
  - Admins who are not the owner get the uploader view.
  - The hint project is validated with `canUserViewProject` at upload and checked again at ingest.
- **Prompt injection:**
  - The note and every candidate line go through `promptLine`, which strips Cc/Zl/Zp characters and leading `>`, replaces `|`, and enforces a length cap.
  - The filename is never put into the prompt.
  - The schema is `.strict()` and bounds every length.
  - Ids outside the candidate set are dropped and recorded in `dropped`.
  - The project stays a question unless the uploader's hint equals the AI's choice and the uploader can view that project. The AI's confidence never removes the question.
  - AI text is rendered only as React text. Links come from `handoff` ids written by the server.
  - Supplier and crew matching run in memory: the AI text never becomes a query filter or a path.
- **State machine:**
  - Claim, finish and refund are compare-and-sets on (`stage`, `status`, `readStartedAt`).
  - `proposal` and `extraction` are only written while still NULL.
  - Every transition was checked against each CHECK constraint (`proposed`/`extracted`/`handed_off`/`discarded` invariants and `readAttempts` 0..3), and none can be violated.
  - A late result for a discarded or reclaimed row is dropped and `done/` is cleaned.
  - Discard is still allowed while `done/` exists, which fixes the phase 1 "done pins the row" class.
  - Ingest takes the stage from the row, and the claim-time check keeps stale-stage results from applying.
- **`withInboxHandoff`:**
  - Order is lock, check status and `handoff IS NULL`, first write, `fn`, then the ids, all inside `withUserContext` with a 60 s / 10 s transaction.
  - `commit_failed` is written only after the first write.
  - A concurrent confirm blocks on the row lock and then fails with `HANDOFF_STALE`.
  - Discard racing a confirm re-evaluates its WHERE after the lock and fails cleanly.
- **Invoice handoff:** concurrent confirms to the same project converge on one PDF through `findLiveDuplicate` and the unique violation on `project_invoice_pdfs_project_sha_live_unique`. A read is queued only when the PDF is still `pending`. A queueing failure does not undo the handoff.
- **"Lưu vào hồ sơ dự án":** the contract is created once under the row lock, the scan is attached under the row lock with an idempotent retry, and repeat calls return the same ids.
- **Refactor:**
  - `invoice-pdf-cli-queue.ts` on top of `queueSpoolJob` and `ingestDoneJobs` behaves the same as before: same order (`.tmp` → claim → audit → rename), same refund and messages, the same `processed` count and the same `projectIds` set.
  - `contract-fields.ts` is a pure move with a client parameter.
  - All new helpers live in files without `"use server"`, and the entrypoint test lists them.
- **Spec Verification list:** every unit and integration item listed has a test, except the stale-reclaim and orphan cases above. Docs (`system-architecture.md`, `project-changelog.md`, `docs/user-guide/hop-tep-ai.md`) are present.

## Unresolved questions

1. Were `hop-tep-ai-inbox` and `hop-tep-ai-handoff` integration suites and `migrate deploy` actually run against a throwaway Postgres? The running container `ngoquyen-hop-tep-ai-test-pg` (port 5438) suggests yes, but the implementation notes only cite the invoice tests (25/25). I did not re-run them, per the brief. The raw `FOR UPDATE` SQL, the CHECK constraints and the `Promise.all` concurrency tests are only proven on real Postgres.
2. Images up to 20 MB are sent to the worker unchanged. Does Claude Code CLI downscale large photos before calling the API? If not, phone photos will fail as charged document errors. This needs a probe with a large JPEG.
3. Invoice jobs queued from the inbox are only ingested when the owner opens that project's "Nhập từ PDF" page, because the inbox poller ingests only `inbox` jobs. Is that the intended experience?
4. What retention and archiving policy should `handed_off` and `discarded` rows (and their files) follow? This decides the fix for H1 and L5.

## Resolution (implementer, 2026-12-01 23:20)

All High and Medium findings are fixed, with tests. Verification after the fixes:

- `tsc` clean, and eslint clean on `app lib components scripts test`.
- Unit: 210 files, 2,299 tests.
- Integration on a throwaway Postgres (127.0.0.1:5438), migrated with `migrate deploy` including `20261201120000_hop_tep_ai`:
  - the two hop-tep-ai files: 32/32;
  - the invoice and contract files: 31/31.
- `risk:verify`: 15 routes.
- `next build` outside OneDrive, rebuilt after the fixes.

The full integration suite (42/43 files, one environment-gated skip) ran before the fixes. The fixes only touch hop-tep-ai code and add `hasPendingJobs` to the spool store.

- **H1** fixed:
  - The owner list loads every unfinished file without a cap, plus only the 200 most recent handed-off files.
  - The "same content" note comes from a separate query over all live rows.
- **M1** fixed:
  - When the handoff transaction refuses after `saveInvoicePdf` created a new PDF, that PDF is discarded by one compare-and-set, with an audit row `discard` (`reason: inbox_handoff_failed`).
  - The compare-and-set requires the PDF to still be `pending`, never read, and not referenced by any inbox row.
  - Tests: a deterministic case where the item is discarded while the confirm waits on the row lock, and a case with two tabs confirming to two projects.
- **M2** fixed: the owner list marks a `reading` file as stale ("Kẹt — chọn để đọc lại") when its job is gone and it is older than 10 minutes. Such a file can be selected and re-read. Test added.
- **M3** fixed:
  - The confirm card has a counterparty role select, defaulting to the AI's role.
  - The payload carries `counterpartyRole`, and the server validates the id against that role.
  - `confirmed.counterparty` keeps `aiRole` for audit.
  - Tests added.
- **M4** fixed: `claimDetailRead` requires the row's `confirmed` to equal the confirmation the job was built from, so a confirmation that changed in between cannot be claimed. Test added.
- **L1:** the comment is corrected.
- **L2:** the attach step writes `commit_failed` when it fails after creating a scan, and the branch that reuses an earlier scan is tested.
- **L3:** `ensureContract` checks that the project still exists.
- **L4:** the prompt says when the project list was cut, and the queue refuses a prompt over 190,000 characters before an attempt is charged.
- **L5** partly fixed: staff now see their discarded files as "Đã bỏ". Files stay on disk, as invoice PDFs do, until a retention policy exists.
- **L6:** Node system errors (those with an errno `code`) become a generic message, both per file and per action.

Answers to the reviewer's questions:

- **Question 1:** yes; see the verification above.
- **Question 3:** fixed. `syncInboxJobs` also ingests invoice results, and the owner's inbox page keeps polling while invoice jobs remain in the spool.
- **Questions 2 and 4** stay open for the owner:
  - a large-JPEG probe on VIETPC, to add to the acceptance run;
  - a retention policy for handed-off and discarded files.
