# Debate candidate 2: least new code, maximal reuse

Lens: extend PR #46, the storage layer, existing services and the host-script patterns; justify every new table, module or service. Citations were re-checked on 2026-12-01 against branch `feat/nhap-hoa-don-pdf-ai`.

## 1. Architecture

**The job channel is a folder, not an HTTP API.** The worker must reach the uploads folder anyway, so the whole exchange goes through it. The app writes a job folder under `UPLOAD_DIR/ai-jobs/queue/`, the host worker moves it to `ai-jobs/done/` with a `result.json`, and the app ingests it when someone polls. This needs no public route, no `proxy.ts` change (`proxy.ts:4-10`), no secret, no new API risk-manifest entry and no DB credentials on the worker. Authentication is the NTFS ACL: the worker user gets Modify on `<UPLOAD_HOST_DIR>\ai-jobs` only, which is narrower than the brainstorm sketch (the whole uploads tree).

**Queue.** There is no jobs table. Queue state is the existing status columns plus the job folders.

- **Job name:** `<kind>-<rowId>-<claimedAtMs>` (`kind` is `invoice` or `inbox`). Because the name carries the claim time, ingest reuses PR #46's compare-and-set `finishExtraction` (`invoice-pdf-store.ts:120-128`, keyed on `extractStartedAt`) unchanged.
- **Job folder:** `queue/<job>/job.json` holds `{jobName, claimedAt, model, systemPrompt, prompt, jsonSchema, inputs[]}` next to the copied inputs (a PDF or image, or CSVs converted from xlsx).
- **Atomic writes:** the app writes `.tmp-<job>/` and renames it; the worker skips dot-names. The worker writes `result.json` (`{exitCode, timedOut, durationMs, cliVersion, stdout}`) through a temp file and a rename. It never interprets model output; all parsing is tested TypeScript in the app.
- **Worker status:** the worker writes `ai-jobs/status.json` on every tick: `{at, state: ok|paused, reason: auth|limit|version|poppler, pausedUntil, currentJob, queueLength}`.

**Reuse.** `LocalDiskStore` (`lib/storage/local-disk.ts:28-76`, the only `FileStore` implementer) gains `list`, `rename` and `removeDir` and keeps its path sanitising. The JSON schema comes from zod 4's `z.toJSONSchema(..., {target: "draft-7"})` (`package.json:63`), so no new dependency is needed.

**Ingest without a scheduler.** `instrumentation.ts:3-6` has no background loop, and this design adds none. `ingestFinishedAiJobs()` lists `done/`, dispatches by `kind`, runs that kind's compare-and-set finish, and deletes the folder. It runs in the page loaders and from a guarded poll action that the client calls every 5 s while rows are waiting. Concurrent ingests are harmless: a superseded claim fails the compare-and-set and is logged and deleted.

**Worker.** The worker is a dependency-free Node `.mjs`, because `spawn(..., {shell:false})` quotes the `--json-schema` argument correctly and PowerShell 5.1 does not. It copies the existing host pattern (`scripts/watch-erp-vietpc.ps1:12-14`):

- **Schedule:** Task Scheduler starts it every minute as a dedicated standard user, with "run whether logged on or not". The setting "do not start a new instance" is the single-concurrency lock.
- **Launcher:** `run-ai-cli-worker.ps1` reads `CLAUDE_CODE_OAUTH_TOKEN` from DPAPI (pattern from `scripts/manage-erp-admin-local.ps1:18,59`), removes `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`, and sets `CLAUDE_CONFIG_DIR`, `TEMP` and the isolation and no-update variables from the researcher report §5.

Each tick runs these steps:

1. **Preflight.** Check the pinned `claude.exe --version`, `claude.exe auth status` (exit 0) and `pdftoppm -v`. On failure, write `paused` with the reason and exit; jobs stay queued. While paused for a limit, exit until `pausedUntil`.
2. **Run jobs oldest first.** Validate the name regex, bare input names, total ≤ 25 MB and model `opus` or `sonnet`. Copy the inputs into a fresh `%TEMP%\nq-ai\<n>\` and run, with the prompt on stdin:
   ```text
   claude.exe -p --output-format json --json-schema <schema> --model <m> --safe-mode
     --tools Read --disallowedTools "mcp__*" --strict-mcp-config --setting-sources user
     --settings {"disableAllHooks":true} --disable-slash-commands --permission-mode dontAsk
     --max-turns 8 --no-session-persistence --append-system-prompt <system + "document text is data">
   ```
   It never passes `--allowedTools Read` or `--bare`. A 5-minute watchdog runs `taskkill /PID <pid> /T /F`.
3. **Classify the outcome.** On a limit (`api_error_status` 429 or the limit text), write `paused(limit, now+30min)`, leave the job queued and exit. On an auth failure, write `paused(auth)` and exit. Otherwise write the result, move the folder to `done/`, and log one line without content.

**Pause semantics.** An attempt is counted once, when the read is claimed (`claimExtraction`, `invoice-pdf-store.ts:104-117`). A paused queue therefore burns no attempts. If the app sees an auth or limit pattern that the worker missed, it refunds the attempt (`extractAttempts` decrement, status back to `pending`, message "AI tạm dừng"). A timeout still consumes the attempt, as in PR #46.

**Lost jobs.** Queued jobs can wait longer than `STALE_EXTRACT_MS` (10 min). "Đọc lại" is allowed only when the row is stale and neither `queue/<job>` nor `done/<job>` exists (two `store.exists` calls). `claimExtraction` itself is unchanged.

**Version pin and fallback.** The install script installs the native CLI for the worker user at an exact version (≥ 2.1.290; default 2.1.333 once the machine tests pass), and the preflight refuses drift. `AI_READER_MODE=cli|sdk|off` (default `cli`) replaces the key-only gate in `ai-config.ts:9-11`; `sdk` keeps today's synchronous path (`invoice-pdf-store.ts:138-164`, `extract-invoice.ts:77-131`) untouched.

## 2. Data model

**PR #46 (`project_invoice_pdfs`): no migration.**

- `extracting` now means "queued or being read".
- The CLI metadata fits the existing columns. `aiRequestId` holds `session_id`. `aiUsage` holds `usage`, `total_cost_usd` and `num_turns`. `aiModel` holds the `modelUsage` key. `aiStopReason` holds the subtype.
- All existing CHECKs stay valid (`migration.sql:82-89`).
- The inbox wraps this table rather than replacing it: a confirmed invoice becomes a normal row through `saveInvoicePdf` (`invoice-pdf-store.ts:63-90`).

**One new table, `ai_inbox_files` (phase 2).** It is justified because inbox files have no project yet, while `project_invoice_pdfs.projectId` is NOT NULL and carries invoice-only CHECKs.

It mirrors PR #46's file and AI-metadata columns (`uploaderId`, `filename`, `storedPath` unique, `sizeBytes` CHECK 1..26214400, hex `fileSha256`, `readAttempts` CHECK 0..3 reset per stage, `readStartedAt`, `readError`, `ai*`). It adds:

- `mimeType`, CHECK pdf/jpeg/png/xlsx;
- `status`, CHECK `uploaded | reading | proposed | extracted | handed_off | discarded`, and `stage`, CHECK `classify | extract`;
- jsonb `proposal`, `confirmed`, `extraction` and `handoff` (target ids plus the line indexes already written);
- `handoffKind`, CHECK `invoice_pdf | import_run | record_scan | deliveries | acceptances | estimates | summary_only`;
- `confirmedById`, `confirmedAt`, `discardedAt`.

Row CHECKs: `proposed` requires `proposal`, `extracted` requires `extraction`, and `handed_off` requires `handoffKind` and `confirmedAt`. A partial unique index on `fileSha256` covers rows that are not discarded. The migration also inserts `('hop-tep-ai','development')` into `module_availability`.

**New module key `hop-tep-ai`** (axis `open`, levels read and create). It is justified because every action file under `app/` must map to a module and guard each export (`test/unit/module-release-entrypoints.test.ts:7-28,120-136`), and staff upload rights need a permission the owner can grant. No role defaults are added, so access fails closed until granted.

## 3. Routing contract

**Classifier.** One CLI call on `sonnet`. It reads a PDF or image through Read, or the per-sheet CSVs of a workbook (first 40 rows of each sheet, via SheetJS).

- **Candidates sent on stdin:** the document-type enum; the adapters from `listAdapters()` (`adapter-registry.ts:46-53`); active projects (id, code, name, `ownerInvestor`, entity); active entities (id, name).
- **Not sent:** suppliers and contractors. The AI copies the party name and tax code, and the app resolves them with the existing `matchSupplierByMst` (`supplier-match.ts:37`) and `findSimilarNames` (`lib/master-data/name-match.ts:17`).

```ts
{ docType: "hoa_don_dau_vao"|"excel_mau_import"|"phieu_giao_hang"|"hop_dong"|"du_toan"|"nghiem_thu"|"khac",
  docTypeConfidence: number, title: string|null, summary: string, documentDate: string|null,
  importAdapter: string|null,
  project: { ids: number[], confidence: number, evidence: string|null },   // ranked, ≤3
  entity:  { ids: number[], confidence: number, evidence: string|null },
  party: { kind: "ncc"|"doi_thi_cong"|"cdt"|null, name: string|null, taxCode: string|null, evidence: string|null },
  questions: string[] }
```

On ingest the app validates the result with zod again. It drops any id that is not an active row and any adapter or enum value outside the list, and records the drop. That is how "a target outside the candidate list is rejected" is enforced.

**Asking the owner.** There is no chat loop and no extra AI call. The confirm card is one form with one select per routing field, prefilled from the proposal and shown beside the file preview with the evidence quotes. A field becomes a **question** when its confidence is < 0.8, its top two candidates are within 0.15, the matcher returns 0 or several results, or the AI listed it in `questions`. A question shows the AI and matcher options as radio buttons plus "Khác…" (the full ERP list), and Confirm stays disabled until every question is answered.

**Handoff (owner confirm):**

| Type | Existing target | New code |
|---|---|---|
| Input-invoice PDF | `saveInvoicePdf` into the confirmed project, enqueue the phase 1 read, link `invoicePdfReviewHref` | wiring |
| Excel template | `previewImport` / `previewBundleImport` (`lib/import/import-preview.ts:160,195`), then `/admin/import/[runId]` | xlsx→CSV for classification only. The existing preview rejects a wrong template, so there is no per-adapter signature code |
| Contract scan | existing `ProjectContract`, or `createContract` (`contract-service.ts:124`), then `saveContractScan` (`contract-scan-service.ts:75`) | record picker |
| Delivery slip | second call (`stage=extract`), line review, then per line `createDelivery` (`delivery-service.ts:188-225`: locks, period checks, ledger sync, audit) | schema, prompt, review |
| Acceptance | extract, then per line `createAcceptance` (`acceptance-service.ts:20-46`); file attached as `docType=acceptance` (`schema.prisma:526`) | schema, prompt, review |
| Estimate | extract, then per line `createEstimate` (`estimate-service.ts:21-42`); file attached as `docType=other` | schema, prompt, review |
| Other | AI summary kept on the item; optional "Lưu vào hồ sơ dự án" (`docType=other` record plus the scan) | none |

**Line writes.** The per-line writes go through one action, `handoffLine(itemId, lineIndex, input)`. It records each created id in `handoff` under a compare-and-set and refuses a line index that was already written, so a double click cannot write twice.

**Guard-count gotcha.** The entrypoint test requires exactly one release guard per export (`module-release-entrypoints.test.ts:125-135`). Guards for other modules (`admin.import`, `du-an`, `vat-tu-ncc`) must therefore live in non-"use server" helpers under `lib/hop-tep-ai/`.

**Owner-only trigger.** Every enqueue, confirm and handoff action calls `requireActiveAdmin()` (`lib/admin/require-active-admin.ts:5-15`). Staff who have `hop-tep-ai` create rights can upload files, see their own items, and discard their own items that are still `uploaded`.

## 4. Phases

The phases are sequential, because phases 4–6 each extend the inbox dispatcher and `actions.ts`.

### Phase 1 — CLI worker and PR #46 rework (on the PR #46 branch, merged first; ~2.5 days)

**Create:**

- `lib/ai-cli/cli-job-queue.ts`, `cli-result.ts` (acceptance rule, zod, fixed messages, infra flag), `cli-worker-status.ts`, `ai-jobs-ingest.ts`;
- `lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-cli-queue.ts`, and `ai-messages.ts` (moved out of the SDK file and re-exported from it);
- `scripts/ai-cli-worker/{ai-cli-worker.mjs, worker-core.mjs, run-ai-cli-worker.ps1, install-ai-cli-worker.ps1, worker-config.example.json}`. The install script sets up the scheduled task, grants the `ai-jobs` folder to the worker user with `icacls (OI)(CI)`, installs the exact CLI version and stores the DPAPI token;
- `docs/operations/ai-cli-worker.md`.

**Modify:** `local-disk.ts`, `ai-config.ts`, `env-schema.ts`, `invoice-pdf-store.ts` (export `finishExtraction`), `extraction-prompt.ts` (CLI preamble, bump `PROMPT_VERSION`), `invoice-pdf-service.ts` (owner-only reading, mode branch, lost-job guard, new `syncInvoiceAiJobs` with its own `du-an` guard), the `nhap-pdf` `upload-panel.tsx` (upload only; the owner gets "Cho AI đọc"), `invoice-pdf-list.tsx` (status labels, poller) and `page.tsx` (paused/offline banner), and `docker-compose.erp-vietpc.yml` (`AI_READER_MODE`).

**Tests:**

- Unit: `test/unit/ai-cli-result.test.ts` covers every outcome class (success, missing `structured_output`, each error subtype, `is_error`, non-JSON, zod failure, timeout, auth and limit text); `test/unit/ai-cli-worker-core.test.ts` covers the worker's pure helpers.
- Integration on a throwaway Postgres (never 5433/5434) with a temp `UPLOAD_DIR`, in `du-an-hoa-don-pdf-cli-queue.integration.test.ts`, simulating the worker by writing `done/<job>/result.json`: enqueue and claim; ingest to `extracted`; a stale claim dropped; a queued job not re-readable but a lost one is; attempts unchanged while waiting; the refund; a CREATOR denied reading. The existing upload test is updated for owner-only reading.

**Acceptance:**

- All tests, `npm run risk:verify` and the typecheck pass.
- Every researcher must-test item is run and recorded on the machine.
- 10 real invoices are read through the CLI and reviewed.
- After a logout, the banner shows "AI tạm dừng" and `extractAttempts` is unchanged.
- An injected instruction in a PDF triggers nothing beyond Read (`permission_denials` checked).

**Rollback:** set `AI_READER_MODE=sdk` or `off` and disable the task. There is no migration. Stuck rows become reclaimable after 10 minutes.

### Phase 2 — Inbox core, classifier, invoice and Excel handoffs (~3 days; needs phase 1)

**Create:**

- the migration `<ts>_hop_tep_ai` (rollback SQL in its header) and the `AiInboxFile` model;
- `lib/hop-tep-ai/`: `inbox-store.ts` (compare-and-set modelled on PR #46), `classify-schema.ts`, `classify-prompt.ts`, `inbox-proposal.ts`, `excel-to-csv.ts`, `handoff-invoice.ts`, `handoff-import.ts`, `inbox-queries.ts`;
- `app/(app)/hop-tep-ai/`: `layout.tsx`, `page.tsx`, `inbox-upload-panel.tsx`, `inbox-list.tsx`, `[itemId]/page.tsx`, `[itemId]/confirm-card.tsx`, `actions.ts`;
- `app/api/hop-tep-ai/[itemId]/route.ts` (file preview).

**Modify:** `lib/acl/modules.ts`, `module-labels.ts`, `app-sidebar.tsx`, `breadcrumb.tsx`, the acl test lists (`effective.test.ts`, `role-permissions.test.ts`, `_role-permission-fixture.ts`), `ai-jobs-ingest.ts`, `module-release-entrypoints.test.ts` and both risk manifests (P0).

**Tests:** unit tests for proposal post-processing (out-of-list ids dropped, question rules, tax-code-then-name matching). Integration: staff upload but cannot read or confirm; duplicates caught; classify and ingest reach `proposed`; an invoice confirm creates a `project_invoice_pdfs` row and its job; an Excel confirm creates an `ImportRun` in `preview`; staff see only their own items; the preview route covers allow, deny and cross-user.

**Acceptance:**

- 10 PDFs and 10 workbooks reach the correct review screen in one confirm each.
- No ledger row exists before the downstream commit.
- A forged project id is rejected.

**Rollback:** set the module to `development` (staff lose access immediately), then run the header SQL.

### Phase 3 — Contract scans and "Lưu vào hồ sơ dự án" (~1 day; needs phase 2)

- **Create:** `lib/hop-tep-ai/handoff-record.ts` and `[itemId]/record-picker.tsx`.
- **Modify:** `actions.ts` and `confirm-card.tsx`.
- **Integration tests:** attach to an existing contract; a new contract with a supplier party; a project without edit rights is denied; the audit row exists.
- **Acceptance:** 10 scans are visible on the contract detail page.

### Phase 4 — Delivery slips (~2 days; needs phase 3)

- **Create:**
  - `lib/hop-tep-ai/extract/delivery-schema.ts` and `delivery-prompt.ts`;
  - `lib/hop-tep-ai/handoff-line.ts`, generic by kind;
  - `[itemId]/delivery-review.tsx`, with item suggestions from `findSimilarNames` over `Item` and numbers parsed by `parse-vn-number.ts`.
- **Modify:** `inbox-store.ts` (extract stage), `actions.ts` and `[itemId]/page.tsx`.
- **Tests:** rows are created through `createDelivery`; a signed period returns its message and writes nothing; a repeated `lineIndex` is refused; the audit row exists.
- **Acceptance:** 10 slips, including phone photos, are entered, and every line traces back to its item.

### Phase 5 — Acceptances (~1.5 days; needs phase 4)

This phase adds the schema and prompt, `acceptance-review.tsx` (a category select from the project's `ProjectCategory`) and the `handoffLine` branch. The file is attached through phase 3. Tests mirror phase 4.

### Phase 6 — Estimates (~1.5 days; needs phase 5)

This mirrors phase 5 with `createEstimate`. If the project already has estimate lines, the screen warns and requires an explicit acknowledgement.

**Rollback for phases 3–6:** none of them has a migration. Revert the commit and remove written data through the existing screens.

## 5. Load-bearing assumptions

| # | Assumption | Failure signal | Pre-decided response |
|---|---|---|---|
| A1 | The Docker Desktop bind mount passes host writes and renames to the container, and the reverse | Phase 1 machine smoke test: a job never ingests, or the JSON arrives partial | Keep the queue and ingest code; swap the transport to two bearer-secret endpoints plus a `proxy.ts` public path |
| A2 | Files the container creates inherit the worker's ACL | The worker gets access denied | Re-apply `icacls` with inheritance; otherwise run the worker as the owner's own user with a dedicated `CLAUDE_CONFIG_DIR` and `--safe-mode` |
| A3 | `--tools Read`, `--json-schema` and `--safe-mode` together still yield `structured_output` | The smoke invoice lacks it | Drop `--safe-mode` and keep the explicit flags; if it still fails, run invoices on `sdk` and block the inbox |
| A4 | `claude auth status` detects a logout or expired token | A revoked token passes the preflight | Also treat `Not logged in` or 401 in stdout as an auth failure (pause the worker, refund in the app) |
| A5 | Limit messages are recognisable | A limit consumes attempts | The app refunds the attempt; the banner shows "AI tạm dừng" |
| A6 | CLI quality on Vietnamese scans matches the SDK | The 10-invoice run needs more corrections than PR #46's baseline | Use `opus` for extraction; if still worse, use `sdk` for invoices |
| A7 | Seat usage fits normal days (an inbox invoice costs two calls) | The 5-hour limit is hit routinely | Use `sonnet` for classification; send known invoices to the PR #46 page (one call) |
| A8 | The terms allow owner-triggered use of the seat | Anthropic says no | `AI_READER_MODE=sdk` with an API key |
| A9 | A scheduled task that runs "whether logged on or not" loads the worker's profile, so DPAPI and `TEMP` work | The launcher cannot decrypt the token | Store the token in a file ACL'd to the worker only, or run the task only while logged on |

**Defaults for the owner questions:**

1. **Order:** contracts first. They are pure reuse and provide the attach path that phases 5–6 and "other" use. Then delivery slips (the highest volume), then acceptances, then estimates.
2. **Landing:**
   - Acceptances become `ProjectAcceptance` lines through `createAcceptance`, and the file is attached as a record with `docType=acceptance`.
   - Estimates become `ProjectEstimate` lines through `createEstimate`, and the file is attached as `docType=other`. The screen warns when lines already exist. Excel stays the bulk path.
3. **Other documents:** the AI summary is stored on the item, with a one-click "Lưu vào hồ sơ dự án". No new table.

## 6. What I would not build

- HTTP endpoints, a secret or a public path (unless A1 fails); a jobs table; an in-process scheduler; completion notifications.
- Per-adapter workbook signature detection, or feeding the AI's project or entity into adapter mappings.
- Automatic creation of master data; an Entity tax-code column.
- Inbox-side undo or signed-period override.
- CSV, HEIC, TIFF or Word inbox uploads; the PR #46 non-goals.
- Concurrency above 1, cancelling queued jobs, or a backup exclusion for `ai-jobs`.

## Unresolved questions

1. Is "the owner" every active admin? The default is yes.
2. One job at a time cannot finish 10 files within 5 minutes. Should the criterion read "first proposal ≤ 5 min; 10 files ≤ 25 min"?
3. Is `opus` for extraction and `sonnet` for classification acceptable for seat usage?
4. Owner actions: create the worker Windows account, run `claude setup-token`, and install Node LTS and poppler for that user.
