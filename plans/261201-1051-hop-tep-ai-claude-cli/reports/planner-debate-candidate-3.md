# Debate candidate 3: Hộp tệp AI through the owner's workday

Lens: how files arrive, how the owner triggers reads and answers questions with the fewest clicks, how routed files reach each module, what happens while the AI is paused, and how the owner tracks what is done. Citations were re-checked on `feat/nhap-hoa-don-pdf-ai` on 2026-12-01.

## 0. The owner's day

1. **Arrival.** Staff upload several files at once (PDF, JPG, PNG or XLSX) into `/hop-tep-ai`, from desktop or phone. An optional "Công trình" hint and note go with them. A duplicate (same sha256) is refused with a link to the existing item. Each staff batch sends the owner one notification.
2. **Trigger.** The owner presses **Cho AI đọc tất cả (n)** once. His own uploads queue at upload time. Excel files that match an import template skip the AI entirely.
3. **Waiting.** Each row shows its queue position and an estimated wait. When the queue empties, one notification says how many files wait for confirmation, how many have questions, and how many failed.
4. **Confirming.** A **Xác nhận nhanh** table routes all items without questions in one click. Each remaining item opens as a card, with the file preview beside the proposal. Each uncertain field is a question with up to 3 ERP options (each with the AI's quote), "Khác…" (a searchable ERP list), and "Không thuộc…" where the type allows it. **Xác nhận & chuyển** routes the item and opens the next one.
5. **Handoff.** The file lands on the module's review screen. The uploader gets the link, and the module page lists "Từ Hộp tệp AI — chờ duyệt (n)".
6. **Tracking.** The tab **Đã chuyển** shows each target's live status (Chờ duyệt, Đã ghi sổ, Đã bỏ), with a "Chưa xong" filter.
7. **Paused AI.** A banner names the reason and the fix. Uploads, queueing, cancelling and **Tự phân loại** (the card without AI) keep working, and queued jobs resume without losing attempts.

## 1. Architecture

**Queue.** The queue lives in Postgres: `ai_jobs` (one row per CLI call) and a singleton `ai_worker_state`. Jobs run first in, first out. Two partial unique indexes enforce the limits:

- `((true)) WHERE status='running'`: only one job runs at a time.
- `(kind, subjectId) WHERE status IN ('queued','running')`: each file has at most one active job.

**Channel.** The worker calls `http://127.0.0.1:3001`; the base URL is configurable, so acceptance tests can target a dev build on port 3003. There are two routes:

- `POST /api/ai-worker/claim` is both heartbeat and claim. The body is `{workerVersion, cliVersion, authOk}`. It returns `{action:"wait", seconds}` or `{action:"run", jobId, leaseToken, timeoutMs, model, prompt, jsonSchema, files:[{name, base64}]}`.
- `POST /api/ai-worker/result` takes `{jobId, leaseToken, exitCode, timedOut, durationMs, stdout ≤2 MB}`. A stale lease gets 409.

**Authentication.** `proxy.ts:4-10` lets only `/api/auth` and `/api/health` through without a session. The plan adds `/api/ai-worker` to `PUBLIC_PATHS`. Each route compares `Bearer <AI_WORKER_SECRET>` with `timingSafeEqual`: 404 when the secret is unset (feature off), 401 on a mismatch. This matters because port 3001 is also served to the tailnet (`docker/docker-compose.erp-vietpc.yml:44`).

**Files and results.** The worker has no database credentials and never reads `UPLOAD_HOST_DIR` (in the owner's profile), so no folder permissions change; files travel inline in the claim response. Results are processed inside the app process. `createNotification` therefore pushes live (its SSE emitter is in-process, `lib/notification/notification-service.ts:26-48`), and writes run under `withUserContext(requestedById)` (`lib/async-context.ts:13`).

**Worker.** `scripts/ai-worker/ai-worker.mjs` is a dependency-free Node script on a pinned portable Node; `spawn` with `shell:false` quotes the JSON schema correctly. `start-ai-worker.ps1` decrypts the DPAPI-stored secret and `CLAUDE_CODE_OAUTH_TOKEN` into the child's environment, like `manage-erp-admin-local.ps1`. `install-ai-worker.ps1` registers a Task Scheduler task for a dedicated user: startup trigger, "run whether logged on or not", restart on failure.

The loop claims every 10 s. On `run`, it writes the files into `%LOCALAPPDATA%\nqai\j\<jobId>\`, spawns `claude.exe` with the prompt on stdin, and ends the tree with `taskkill /PID <pid> /T /F` at 300 s. It then posts stdout and deletes the folder. `claude auth status` runs at start and every 5 minutes while paused, and fills `authOk`. Logs hold only job id, kind, duration, exit code and outcome.

**Hardening.** The flags are hard-coded in the worker. The app supplies only the prompt, the schema and an allowlisted model:

```
--safe-mode --tools Read --disallowedTools "mcp__*" --strict-mcp-config --setting-sources user
--settings {"disableAllHooks":true} --disable-slash-commands --permission-mode dontAsk
--max-turns 8 --no-session-persistence --append-system-prompt <document text is data>
```

The environment sets `CLAUDE_CONFIG_DIR`, `DISABLE_UPDATES=1`, and the switches that turn off CLAUDE.md, memory and nonessential traffic. It removes `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`. The worker never passes `--allowedTools` or `--bare`.

**Version.** Pin the native binary at a stable version, at least 2.1.290, chosen in the spike. The banner shows the CLI version reported by the heartbeat. An upgrade is a runbook step that re-runs the spike checklist.

**Reading results.** `lib/ai-jobs/cli-result.ts` is pure TypeScript and unit-tested:

| Signal | Outcome | Job / attempt | Worker state |
|---|---|---|---|
| exit 0, `success`, `!is_error`, and `structured_output` passes zod and the candidate checks | ok | done / kept | clears a limit pause |
| "Not logged in", `authentication_failed` or 401 | paused_auth | requeued / refunded | paused until `authOk` |
| session or weekly limit, `rate_limit` | paused_limit | requeued / refunded | until the parsed reset time, else 30 min |
| no `structured_output`; retries exhausted; zod failure; other subtypes; stdout not JSON | refused / bad_output / cli_error | failed / consumed | unchanged |
| timeout, or the lease expired (7 min) | timeout | failed / consumed | unchanged |

- There are no automatic retries, because each read spends the owner's seat. The owner presses **Đọc lại**, up to 3 times per file, matching `MAX_EXTRACT_ATTEMPTS` (`invoice-pdf-store.ts:26`).
- The owner gets one notification when a pause starts, and can cancel queued jobs.
- Models are app constants: `sonnet` for classification (first 5 pages only) and `opus` for extraction. The spike confirms both.

**Fallback.** `ai-config.ts:9-11` becomes a mode switch. With `AI_WORKER_SECRET` set, the mode is `cli`. Otherwise, with `ANTHROPIC_API_KEY` set, it is `api`: PR #46's synchronous `extractInvoice` (`extract-invoice.ts:77`), invoices only, still owner-only. Otherwise it is `off`. Classification needs `cli`; in the other modes the inbox shows the banner and offers manual routing.

## 2. Data model

**Migration A (phase 1).**

- `ai_jobs` has CHECKed `kind` (`invoice_extract` now; later migrations add `inbox_classify` and `draft_extract`), CHECKed `status` (`queued|running|done|failed|cancelled`) and CHECKed `outcome`. It also holds `subjectId`, `requestedById`, `leaseToken`, `leaseExpiresAt`, `exitCode`, `durationMs`, `cliVersion`, `model` and timestamps.
- `ai_worker_state` (CHECK `id=1`) holds `lastSeenAt`, `cliVersion`, `pausedReason` (`auth|limit`) and `retryAfter`.

**PR #46's `project_invoice_pdfs` is wrapped, not replaced.** No column or CHECK changes; its lifecycle stays.

- The claim route calls the CAS `claimExtraction` (`invoice-pdf-store.ts:104-117`).
- The result route reaches `finishExtraction` (`:120-128`) through an `applyExtractionOutcome` split from `runClaimedExtraction` (`:138-164`).
- A new CAS `refundExtraction` decrements attempts and returns the row to `pending` after a pause.
- `aiRequestId` stores the CLI `session_id`.

**Migration B (phase 2).** `ai_inbox_items` holds:

- the uploader, the file name, and `storedPath` (unique, `ai-inbox/…`);
- CHECKed `mimeType` (`pdf|jpeg|png|xlsx`) and size (≤20 MB, the CLI's PDF limit);
- `fileSha256`, unique among items not discarded;
- `note`, `hintProjectId`, `excelTemplate`;
- CHECKed `status` (`new|reading|proposed|routed|discarded`), `readAttempts`, `readError`;
- `proposal`, `decision`, and the confirmer and time;
- `targetKind` (`invoice_pdf|import_run|contract_attachment|draft`) with `targetId`, set exactly when the item is routed.

It also inserts the `module_availability` row for `hop-tep-ai`.

**Migration C (phase 4).** `ai_document_drafts` holds:

- `inboxItemId` (unique);
- `kind` (`delivery`; phases 5 and 6 add `acceptance` and `estimate`);
- the project, the supplier and a copy of the file;
- PR #46-style `status` and `extractAttempts`, and an `extraction` written once;
- `review`, `committedRefs`, and the committer and time.

## 3. Routing contract

**Candidate lists in the prompt:** document types with Vietnamese descriptions; active projects `{id, code, name, ownerInvestor}`; entities `{id, name}`; contractors `{id, name, leader}`; and the uploader's hint and note, labelled "may be wrong". Suppliers are not sent, because there are too many. The AI returns the printed name and tax code; the app matches with `matchSupplierByMst` (`invoice-pdf/supplier-match.ts:37`), then `findSimilarNames` (`lib/master-data/name-match.ts:17`). The set of candidate ids sent is stored on the job.

**Classifier schema.** Draft-07, built with `z.toJSONSchema(…, {target:"draft-7"})` (zod 4.4), with no `format` keyword:

```
docType: invoice|delivery_slip|contract|acceptance|estimate|excel_other|other|unreadable
docTypeConfidence: high|medium|low      summary: string ≤400      docDate, docNumber: string|null
project:      {id:int|null, confidence, evidence:string[≤3], alternatives:int[≤3]}
entity:       {id:int|null, confidence, evidence}
counterparty: {role: seller|contractor|none, printedName, printedTaxCode, contractorId:int|null, confidence, evidence}
```

**Resolution in the app.** `proposal-resolve.ts` is pure:

- Any id outside the stored candidate set becomes empty with low confidence. This is the injection guard.
- An exact tax-code match makes the supplier high confidence.
- The entity defaults to the project's `entityId`. A mismatch with the buyer name is shown as a warning, not a question.
- A field becomes a question only when the type requires it and it is not resolved at high confidence.

| Document type | Required fields |
|---|---|
| invoice, delivery slip | project, supplier |
| contract | project, contract (or "Tạo hồ sơ mới") |
| acceptance, estimate | project |
| other | project optional |

**Excel.** `excel-signature.ts` matches sheet names and headers against the six single-file adapters (`lib/import/adapters/adapter-registry.ts:20-29`). The bundle-only `vat-tu-chuyen-doi` (`vat-tu-chuyen-doi.adapter.ts:77`) stays on `/admin/import`.

- **Exactly one match.** No AI read is needed.
  - The fixed-project adapters (`PROJECT_CODE` at `du-toan-tong-hop-vt.adapter.ts:30` and `bang-can-doi-vat-tu.adapter.ts:41`) need the confirmed project to equal that project. Otherwise the handoff is refused with "Mẫu này chỉ nhập cho một công trình cố định".
  - The other adapters route directly.
- **No match.** The classifier reads the file as CSV: SheetJS `sheet_to_csv`, at most 10 sheets × 60 rows.

**Handoffs.** The owner's confirm action performs them:

| Document type | Handoff | Review screen |
|---|---|---|
| invoice (PDF ≤ 10 MB) | `saveInvoicePdf` (`invoice-pdf-store.ts:63`), deduplicated per project, then queue `invoice_extract` | PR #46 `/du-an/[id]/dt-hd-tt/hoa-don/nhap-pdf/[pdfId]` |
| Excel template | `previewImport` (`lib/import/import-preview.ts:160`) | `/admin/import/[runId]` |
| contract | `saveContractScan` (`contract-scan-service.ts:75`) on the matched contract; or "Tạo hồ sơ mới" with `createContract` (`contract-service.ts:124`), then attach | done; link to the contract |
| other | project record with `docType=other` (`schema.prisma:526`), the file attached, and the AI summary in `note` | done |
| delivery slip | draft, then `draft_extract` | `/vat-tu-ncc/[supplierId]/ngay/tu-tep/[draftId]` |
| acceptance | draft and extraction; the scan also becomes a record with `docType=acceptance` | `/du-an/[id]/nghiem-thu/tu-tep/[draftId]` |
| estimate | draft and extraction | `/du-an/[id]/du-toan/tu-tep/[draftId]` |

**Draft commits.** Each document commits in one transaction.

- Delivery lines use a transaction helper extracted from `createDelivery` (`lib/vat-tu-ncc/delivery-service.ts:193-221`). It keeps the supplier lock, the active-project check, the open-period check, the ledger sync and the automatic quote.
- Acceptance and estimate lines reuse the field mapping of `createAcceptance` (`acceptance-service.ts:20-46`) and `createEstimate` (`estimate-service.ts:21`).
- Unmatched materials or categories block the commit, with a link to master data. AI never creates master data.

Re-reads stay owner-only. Until a type's phase ships, its option routes the file as `other`.

**One trigger point.** Phase 1's per-project upload stays. Its unread PDFs appear as a second section in **Chờ cho AI đọc**, so the owner triggers everything from one place and no file is read twice.

## 4. Phases

Phases are sequential; within phase 1, parts 1A and 1B run in parallel and own separate files. Integration tests use a throwaway Postgres the executor starts (for example tmpfs on 5436), never 5433 or 5434. Back up production with `backup-erp-vietpc.ps1` before each migration.

**Phase 1: CLI worker and the PR #46 rework.** Branch `feat/nhap-hoa-don-pdf-ai`; size M.

- **1.0 Gate on VIETPC.** Create the worker user; install the pinned CLI, poppler and Node; run `claude setup-token`; run the researcher's 10 machine checks; save redacted stdout samples as fixtures.
- **1A, the app.** It owns:
  - migration A and `lib/ai-jobs/**` (`worker-protocol.ts` first);
  - the two routes, `proxy.ts`, `lib/env-schema.ts` and the compose file;
  - `invoice-pdf/ai-config.ts`, `invoice-pdf/invoice-pdf-store.ts`, `invoice-pdf-service.ts` and the `nhap-pdf/` UI;
  - `NotificationType` (`notification-service.ts:6-14`) and `test/risk-manifest.ts`.

  Changes:
  - `requestInvoicePdfRead(ids)` calls `requireActiveAdmin` (`lib/admin/require-active-admin.ts:5-15`). It replaces `extractInvoicePdf`, which admits any du-an `create` user (`invoice-pdf-service.ts:73`).
  - Upload no longer chains extraction (`upload-panel.tsx:61-68`) and stays open while the worker is down; today it is gated at `:57`.
  - The pages show status chips, "Cho AI đọc (tất cả)", a 5-second refresh while jobs are active, and the banner.
- **1B, the host.** It owns `scripts/ai-worker/**` and `docs/operations/ai-worker.md`. A unit test checks the worker's request bodies against the zod protocol.
- **Tests.**
  - Unit: the cli-result fixtures, the reset-time parser, and the worker arguments (every hardening flag present, never `--allowedTools`).
  - Integration: the one-running index; lease expiry; a pause refunds the attempt while a bad output consumes one; the 3-attempt cap; staff are denied the read; the secret answers 404 when unset and 401 when wrong; `extraction` is written once; no ledger rows before commit. Update `test/integration/du-an-hoa-don-pdf-upload.integration.test.ts`.
- **Acceptance.** Run 10 real invoices on a dev build on port 3003 with a throwaway database.
  - One click reads them all: each job ≤5 minutes, the batch ≤15 minutes, review and commit unchanged.
  - Removing the token raises the banner within one cycle with attempts unchanged; reading resumes after the token is restored.
  - An injection sample causes no tool use other than Read.
  - Then merge.
- **Rollback.** Before merge, do not merge. After merge, empty `AI_WORKER_SECRET` and disable the scheduled task. The new tables are additive.

**Phase 2: inbox, routing, and handoffs to invoices and Excel.** Size L.

- **Owns:**
  - migration B;
  - `lib/acl/modules.ts`: module `hop-tep-ai` with axis `open` and levels `read` and `create`. `create` means upload; `read` means seeing one's own uploads; the owner, an active admin, sees and acts on everything;
  - the sidebar;
  - `lib/hop-tep-ai/**`. Every export of its "use server" service calls `requireReleasedModuleRequest("hop-tep-ai")`, and owner actions also call `requireActiveAdmin`;
  - `app/(app)/hop-tep-ai/**` and the preview route `app/api/hop-tep-ai/[itemId]/file/route.ts`;
  - entries in `test/unit/module-release-entrypoints.test.ts` (`LIB_MODULE_PREFIXES` at `:72`, `API_MODULES` at `:30`) and in both risk manifests.
- **Tests.**
  - Unit: resolution per type, out-of-set ids, signatures on the adapters' fixtures, CSV caps.
  - Integration: upload deduplication, limits and file signatures; staff cannot read or confirm; an invoice confirm creates a `ProjectInvoicePdf` and a job; an Excel confirm creates an `ImportRun` preview; the fixed-project guard; manual routing while paused; the notification when the queue empties.
- **Acceptance.** 10 mixed files each get a quoted proposal within 5 minutes of their turn. An out-of-list id is rejected.
- **Rollback.** Turn the module's release off. Routed targets are ordinary rows.

**Phase 3: contracts and other documents (S).** Owns `handoff-contract.ts`, `handoff-other.ts` and their card fields. Tests: matching a contract by party and date; retrying the attachment with the stored `targetId`.

**Phase 4: delivery slips (L).**

- **Owns:** migration C; `lib/ai-drafts/**`; the transaction helper in `delivery-service.ts`; the new `vat-tu-ncc` route; the panel on `ngay/page.tsx`.
- **Tests:** a commit is one transaction; a locked period refuses it; an unmatched material blocks it; the extraction is written once.

**Phase 5: acceptances (M), then phase 6: estimates (M).** Each owns its draft files and its `tu-tep` page, which must be added to `PROJECT_PAGE_FILES`.

**Phases 3 to 6: acceptance and rollback.** Acceptance is 10 samples per type, each reaching its review screen with one confirm, with no row written before the reviewer commits. To roll back, revert the phase; the tables are additive.

## 5. Assumptions and decided responses

| # | Assumption | Failure signal | Response |
|---|---|---|---|
| A1 | `--tools Read` works with `--json-schema` and `--safe-mode` | no `structured_output` in the gate | Deny the write, shell and web tools with `--disallowedTools` instead. If that also fails, re-plan with the owner. |
| A2 | `dontAsk` denies reads outside the job folder | a sibling file is read in the gate | Add `blockReadsOutsideWorkingDirectories` or `--restricted`. |
| A3 | Auth and limit failures are recognisable on stdout | the fixtures differ from the docs | Edit only `cli-result.ts`. Unknown output is treated as `cli_error`, never as success. |
| A4 | The scheduled task can start `claude.exe` with its profile and token | the job never starts under the task | Run the task "only when logged on" with automatic sign-in for the worker user. |
| A5 | Usage fits the owner's seat windows | frequent `paused_limit` | Keep Sonnet and the 5-page cap. The owner decides about a worker seat. |
| A6 | Anthropic accepts owner-triggered use | sales answer, or an enforcement notice | Switch to `api` mode; the inbox falls back to manual routing. |
| A7 | The adapters can be told apart by signature | two adapters match | Ask the owner to choose from the matches. |

**Default answers to the open owner questions** (they go to the validation interview):

1. **Order after invoices and Excel:** contracts and other documents first, then delivery slips, acceptances, estimates.
   - Contracts and other documents are cheap: they reuse `contract-scan-service`, and nothing piles up in "chưa rõ".
   - Delivery slips are the daily volume.
   - Acceptances feed the CĐT figures.
   - Estimates are rare and mostly Excel.
2. **Where PDF and scanned estimates and acceptances land:** acceptance becomes `ProjectAcceptance` lines, with the scan kept as a project record (`docType=acceptance`). Estimate becomes `ProjectEstimate` lines.
3. **"Other documents":** a project record with `docType=other`, the file attached, and the AI summary in `note`. With no project, the item stays classified in the inbox.

## 6. What I would not build

- Automatic commits or retries, and reads triggered by staff.
- Database credentials or a shared uploads folder for the worker; parallel jobs.
- AI choice of the import adapter, and AI creation of master data.
- Undo for draft commits.
- HEIC, TIFF or Word conversion (the upload asks for JPG or PDF), and JPG invoices.
- Classification in the SDK fallback, and email intake.
- The PR #46 non-goals: multi-invoice PDFs, foreign currency, and invoices split across projects.

## Unresolved questions

1. Is "the owner" every active admin, or one named account?
2. Should staff batches notify the owner per batch (the default) or as a daily digest?
3. Is a separate Claude seat for the worker acceptable if limits bite?
4. Should JPG invoices be supported? That would extend PR #46 beyond PDF.
