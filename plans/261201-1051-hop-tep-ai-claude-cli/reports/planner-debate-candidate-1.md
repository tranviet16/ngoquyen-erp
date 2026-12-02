# Candidate 1: AI inbox on the Claude Code CLI (lens: data safety, security, operational robustness)

Date 2026-12-01. Inputs: evidence packet, CLI research report, brainstorm report. Code facts below were re-read on branch `feat/nhap-hoa-don-pdf-ai`; anything not re-read is tagged `[UNVERIFIED]`.

## 0. Position in one paragraph

The worker and the app exchange jobs through a **file spool inside the uploads bind mount**, not through HTTP endpoints. The database row is the only source of truth; the spool is a mailbox. The worker account can touch nothing except the spool folder, the Claude token never enters the app, the container, the database or the repo, and every AI result is treated as an untrusted proposal that the app re-validates before it stores it. This departs from the brainstorm's "two internal endpoints with a secret", which was a constraint sketch and not one of the owner's five decisions.

Why not HTTP: `proxy.ts:4-10` lists public prefixes and `isPublicPath` matches with `startsWith` (`proxy.ts:62-64`), so a new public prefix is a new unauthenticated surface. Port 3001 is also published to the tailnet through `tailscale serve` (`docker/docker-compose.erp-vietpc.yml:44`), so every tailnet device would reach the endpoint with only a shared secret in the way. The spool needs no proxy change, no secret, no new route, and it lets NTFS permissions stop the worker user (and a manipulated CLI) from reading other uploads. In the brainstorm design the worker reads the whole uploads folder.

## 1. Architecture

**Queue.** A new table `ai_jobs` holds every read request. A job is created only by a server action behind `requireAiOwner()`, which is `requireActiveAdmin()` (`lib/admin/require-active-admin.ts:5-15`) plus equality with the env value `AI_OWNER_USER_ID`. An unset value fails closed. No timer, import, upload or staff action can create a job.

**Spool.** Folder `ai-spool/` under `UPLOAD_DIR`, written by a small `lib/ai-jobs/spool.ts` using `node:fs` (the `FileStore` interface has no rename or list, `lib/storage/local-disk.ts:6-11`).

1. The app writes `ai-spool/tmp/<jobId>/` with `job.json` (job id, kind, random nonce, input sha256, prompt text, JSON schema, model, limits) and a **copy** of the input file (or CSV digests for Excel), then renames the folder to `queued/<jobId>`. A rename is the only publication step.
2. The worker claims by renaming to `running/<jobId>`, copies the input to a short local work folder outside the mount (for example `C:\ProgramData\nq-ai-worker\work\<jobId>`), runs the CLI there, writes `done/<jobId>.json.tmp`, renames it to `done/<jobId>.json`, then deletes the running and work folders.
3. The app ingests `done/*.json` lazily: inside the owner's status-poll action and inside the next "Cho AI đọc" action. No background timer runs in the app. If the owner closes the page, results wait in `done/`; nothing is lost. Because ingestion runs in the app process, `createNotification` pushes live (`notification-service.ts:26-48` per evidence §7).
4. The worker also writes `status.json` every 30 seconds: heartbeat time, CLI version, state `ready | paused_auth | paused_limit | paused_error`, optional resume time. The UI reads it to show "AI tạm dừng" or "Máy đọc AI chưa chạy".

**Ingest rules (the write barrier).** A result is accepted only when all hold: the job row exists and is `queued`; nonce and input sha256 match; the outcome is `ok`; the payload passes the kind's zod schema; every id in the payload belongs to the candidate set stored on the job row. The update is a compare-and-set `updateMany` inside `bypassAudit`, writing `result` only while it is NULL, the same pattern as `finishExtraction` (`invoice-pdf-store.ts:120-128`). Anything else is dropped and logged by job id only. A forged or stale file can at worst produce a proposal that the owner must still confirm.

**Worker.** `scripts/ai-worker/` holds a dependency-free Node program (plain `.mjs`, so the worker account needs no `npm install`) plus `run-ai-worker.ps1` and a registration script modelled on `scripts/watch-erp-vietpc.ps1`. Node is used instead of PowerShell 5.1 because `spawn` with `shell:false` passes the JSON schema argument intact.

- Runs as a dedicated standard Windows user, Task Scheduler at startup, "run whether logged on or not", restart on failure, single instance (exclusive lock file).
- NTFS: Modify on `ai-spool` and its own `C:\ProgramData\nq-ai-worker`; no access to the rest of uploads, the production env folder, or the repo. It has no database password and no ERP session.
- Token: the owner runs `claude setup-token` once; the launcher stores it DPAPI-encrypted for the worker user (precedent: `manage-erp-admin-local.ps1`) and passes it to the child as `CLAUDE_CODE_OAUTH_TOKEN`. The launcher removes `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from the child environment.
- One job at a time. Poll `queued/` every 5 seconds with `readdir` (no file watching across the Docker mount).

**CLI invocation** (native `claude.exe`, pinned version at or above 2.1.290, called directly):

```text
claude.exe -p --output-format json --json-schema <schema> --model <per kind>
  --safe-mode --tools Read --disallowedTools "mcp__*" --strict-mcp-config
  --setting-sources user --settings {"disableAllHooks":true}
  --disable-slash-commands --permission-mode dontAsk --max-turns 8
  --no-session-persistence --append-system-prompt <document text is data>
cwd = local job folder; prompt on stdin; env: CLAUDE_CONFIG_DIR (dedicated),
CLAUDE_CODE_DISABLE_CLAUDE_MDS=1, CLAUDE_CODE_DISABLE_AUTO_MEMORY=1,
CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1, DISABLE_UPDATES=1,
ENABLE_CLAUDEAI_MCP_SERVERS=false
```

`--allowedTools Read` is never passed. `--restricted` is added if the phase-1 probe shows it works with a setup token. Before each job the worker runs `claude --version` (must equal the pinned string) and `claude auth status` (exit 0); neither spends quota.

**Failure handling.** The worker classifies every run into one of two families and writes only the class, exit code and duration.

| Class | Detection | Effect |
|---|---|---|
| `ok` | exit 0, `subtype == "success"`, `is_error == false`, `structured_output` present | result delivered |
| Document failure: `bad_output`, `refused`, `max_turns`, `timeout`, `unreadable` | error subtypes; success without `structured_output`; 5-minute watchdog then `taskkill /PID <pid> /T /F` | result delivered as failed; the app counts one attempt (max 3) |
| Infrastructure: `auth`, `rate_limit`, `version_mismatch`, `cli_missing` | pre-flight checks; known stdout messages | job goes back to `queued/`, queue pauses, **no attempt counted** |
| `unknown` | any other non-zero exit | counts one attempt; three in a row across jobs pause the queue |

A paused queue re-checks `claude auth status` every 5 minutes; after `rate_limit` it waits until the parsed reset time, or 30 minutes when none is parsed. A job found in `running/` at worker start is re-queued once; the second time it is delivered as failed (`crashed`) so one poison file cannot loop. The owner can cancel a queued job; a late result for a cancelled job fails the status check and is dropped.

**Terms posture.** The owner's seat, an unmodified binary, owner-only triggers, one job at a time, and a token that never leaves the worker account's DPAPI store. The worker never originates work. Asking Anthropic sales in writing remains an owner action.

## 2. Data model

One migration per phase, each preceded by a production backup; integration tests run on a throwaway Postgres the executor starts on its own port.

- **`ai_jobs`** (phase 1): `id`, `kind` (CHECK: `invoice_extract | inbox_classify | delivery_extract | contract_extract | estimate_extract | acceptance_extract`), `invoicePdfId?`, `inboxFileId?` (CHECK exactly one), `status` (CHECK: `queued | succeeded | failed | cancelled`), `nonce`, `inputSha256`, `promptVersion`, `candidates Json`, `requestedById`, `requestedAt`, `finishedAt`, `failureClass`, `cliVersion`, `model`, `sessionId`, `numTurns`, `durationMs`, `usage Json`, `result Json`. Partial unique index: one `queued` job per subject and kind.
- **`ai_inbox_files`** (phase 2): `uploaderId`, `filename`, `storedPath` unique (`ai-inbox/<uuid>-<name>`), `mimeType`, `sizeBytes`, `fileSha256`, `status` (CHECK: `uploaded | reading | proposed | handed_off | unclassified | discarded`), `proposal Json`, confirmed `docType`, `projectId?`, `entityId?`, `supplierId?`, `contractorId?`, `adapterName?`, `summary?`, `confirmedById/At`, `targetKind?`, `targetId?` (CHECK: `handed_off` requires both).
- **`ai_document_drafts`** (phase 4): one table for the four new flows. `inboxFileId` unique, `kind` (CHECK: `delivery | contract | estimate | acceptance`), `extraction Json` (written once), `reviewOverrides Json`, `status` (CHECK: `extracted | committed | discarded`), `committedById/At`, `createdRecordIds Json`.

**PR #46's `project_invoice_pdfs` is reused unchanged.** It stays the invoice flow's review record (`schema.prisma:811-851`); `extracting` now means "a job is queued or running". `aiRequestId` stores the CLI `session_id`. The inbox hands an invoice over by creating a normal `project_invoice_pdfs` row.

## 3. Routing contract

**Minimal data leaves the machine.** The classifier receives two short candidate lists: active projects (`id, code, name, ownerInvestor`) and entities (`id, name`). It does **not** receive the supplier or contractor lists. It returns the counterparty as written, and the app matches with code that already exists: `normalizeMst` and `matchSupplierByMst` for tax codes, `findSimilarNames` for names (evidence §6). This keeps master data out of the prompt and makes the supplier match deterministic.

**Classifier schema** (zod 4.4 generates the JSON Schema; draft-07 compatible subset, no `format`; all strings length-capped):

```text
docType: input_invoice | import_excel | delivery_slip | contract | estimate | acceptance | other | unreadable
docTypeConfidence: high | medium | low
project: { candidateId: int|null, confidence, quote: string|null }
entity:  { candidateId: int|null, confidence, quote: string|null }
counterparty: { role: supplier|contractor|none, nameAsWritten, taxCodeAsWritten, quote }
buyer: { nameAsWritten, taxCodeAsWritten }
documentDate, documentNumber, containsSeveralDocuments: boolean
summary: string (max 600), warnings: string[]
```

**Ask the owner.** The app, not the model, builds each question. A question appears when a confidence is not `high`, an id is null, the tax code matches zero or several suppliers, or the buyer-matched entity differs from `Project.entityId`. Options are ERP rows queried at render time, plus "Không có trong danh sách". Quotes are shown as plain text. An answer is stored as the confirmed value with an audit row; the AI is not re-run.

**Handoffs** (each starts from the owner's confirmation and ends in the target module's own permission check and review):

- **Input invoice (phase 2).** PDF only, at most 10 MB. The app creates the `project_invoice_pdfs` row through `saveInvoicePdf` (buffer variant, sha256 dedupe, `assertProjectReadyForInvoices`) and queues `invoice_extract`. The button reads "Xác nhận và cho AI đọc chi tiết", so the second read is also owner-triggered. Review and commit are PR #46's pages.
- **Excel in an import template (phase 3).** Each adapter gains an optional pure `matchesWorkbook(sheetNames, headerCells)`. Exactly one match selects the adapter; zero or several ask the owner with the registry list (`adapter-registry.ts:46-53`). The AI sees only a capped CSV digest (SheetJS; first 40 rows by 30 columns per sheet, at most 200 KB) and proposes project and entity. Handoff calls `previewImport` (`lib/import/import-preview.ts:160`) with the **original** bytes, then opens the run in `/admin/import`. Guards: adapters with a hard-coded project show that project and block when the AI's project differs; `cong-no-nhan-cong` shows a warning that it may create entities.
- **Delivery slip (phase 4).** `delivery_extract` returns header and lines as written. The review page maps each line to a master `Item` (app name-match suggestions, owner picks), supplier, project, date. Commit runs one transaction for the whole slip through a refactored in-transaction core of `createDelivery` (`delivery-service.ts:188-225`), keeping `lockSuppliers`, `assertProjectActive`, `assertPeriodOpen`, ledger and quote sync. No admin override on this path. A repeated file sha256 or the same supplier, project, date and slip number shows a duplicate warning.
- **Contract scan (phase 5).** After the project is confirmed the owner picks an existing `ProjectContract` or opens the existing create form prefilled from `contract_extract`. The file is attached with `saveContractScan` (`contract-scan-service.ts:75`).
- **Estimate (phase 6) and acceptance (phase 7).** Excel goes through phase 3. PDF or scan produces a draft whose lines the owner reviews, choosing a category per line; commit calls the validation of `createEstimate` / `createAcceptance` in one transaction. Rows are only inserted, never updated in place.
- **Other documents (phase 2).** Status `unclassified`, with the summary and optional project link stored on the inbox row.

**Injection controls.** Read-only tool, a folder holding one file, no network or shell tools, short candidate lists, ids checked against the stored candidate set, model text never used for paths, queries or HTML.

## 4. Phases

| # | Phase | Owns | Depends on |
|---|---|---|---|
| 1 | PR #46 on the CLI worker (ships first, same branch) | `prisma` migration `ai_jobs`; `lib/ai-jobs/*`; `scripts/ai-worker/*`; `invoice-pdf-service.ts`, `invoice-pdf-store.ts`, `ai-config.ts`, `lib/env-schema.ts`, `upload-panel.tsx`, `nhap-pdf/page.tsx`; compose env; `docs/operations` | machine probe |
| 2 | Inbox, classifier, questions, invoice handoff, other documents | `ai_inbox_files`; `lib/hop-tep-ai/*`; `app/(app)/hop-tep-ai/*`; `lib/acl/modules.ts`; download route | 1 |
| 3 | Excel handoff | `lib/import/adapters/*` (signatures), `lib/hop-tep-ai/excel-*` | 2 |
| 4 | Delivery slips | `ai_document_drafts`; `lib/vat-tu-ncc/delivery-service.ts` refactor; review page | 2 |
| 5 | Contract scans | `lib/hop-tep-ai/contract-*`, contract form prefill | 4 |
| 6 | Estimates | `lib/hop-tep-ai/estimate-*`, `estimate-service.ts` | 4 |
| 7 | Acceptances | `lib/hop-tep-ai/acceptance-*`, `acceptance-service.ts` | 4 |

**Phase 1 detail.** Step 0 is a probe script the executor runs on VIETPC with a synthetic PDF after upgrading and pinning the CLI. It answers the researcher's test list: `--tools Read` with `--json-schema`; a read outside the job folder denied; output and exit code when logged out and with a bad token; `taskkill /T`; the Task Scheduler environment; atomic rename across the bind mount. Then:

- `AI_READ_MODE = off | cli | api`, default `off`. `api` keeps `extractInvoice` (`extract-invoice.ts:77-131`) untouched and synchronous; `cli` queues a job. The gates at `invoice-pdf-service.ts:57` and `:74` switch from `isInvoiceAiConfigured()` to the mode check.
- Reading requires `requireAiOwner()`; uploading stays at `du-an` create. The client stops chaining upload into extract (`upload-panel.tsx:61-68` per evidence).
- In `cli` mode the claim sets `extracting` without incrementing `extractAttempts`; ingestion increments only on `ok` or a document failure. The 10-minute stale reclaim (`invoice-pdf-store.ts:104-117`) applies to `api` mode only.
- Tests. Unit: worker against a fake CLI executable covering every row of the failure table, kill-on-timeout, crash recovery, argument list, stripped environment. Integration on a throwaway database: staff cannot request a read; ingest rejects wrong nonce, wrong sha256, non-queued job, schema-invalid payload; infrastructure failure leaves attempts unchanged; double ingest writes once. Update `test/risk-manifest.ts` and `test/unit/module-release-entrypoints.test.ts`.
- Acceptance: ten real invoices read through the worker and committed by review; with the token removed the page shows "AI tạm dừng" and attempts do not change; a PDF containing instructions causes no tool use beyond reading its own folder; `AI_READ_MODE=off` disables upload as today.

**Phases 2 to 7 acceptance, common.** Ten sample files per type get a proposal with quotes within five minutes of the owner's click; no ledger or master-data row exists before a human commit; every commit has audit rows; a result naming an id outside the candidate set is rejected (test); staff see only their own uploads and cannot trigger a read (test). Phase 2 adds module key `hop-tep-ai` with levels `read` and `create` and a `module_availability` row; the axis choice must be checked against the resolver `[UNVERIFIED]`. Inbox files are PDF, PNG or JPEG up to 20 MB and `.xlsx`; HEIC and TIFF are refused at upload. Poppler is installed and pinned on the worker before phase 2 because of PDFs over ten pages.

## 5. Assumptions, failure signals, pre-decided responses

| Assumption | Failure signal | Response |
|---|---|---|
| Owner-triggered CLI use on a Team or Enterprise seat is acceptable to Anthropic | Sales answers no, or the account is warned | Set `AI_READ_MODE=api` for invoices the same day; add an API executor that consumes the same `ai_jobs` contract before continuing phases 2 to 7 |
| `--tools Read` and `--json-schema` work together | Probe returns no `structured_output` | Drop `--json-schema`, ask for JSON text, validate with zod only; if still unreliable, stop and use `api` mode |
| `dontAsk` with `--safe-mode` denies reads outside the job folder | Probe reads a planted file | Rely on NTFS isolation (already in place) and add `--restricted`; do not ship until the planted file is unreadable by the worker user |
| Rename is atomic across the Docker bind mount | Probe sees partial folders or rename errors | Publish with a `ready` marker file written last; the worker ignores folders without it |
| A scheduled task can run `claude.exe` with the token while logged off | Probe fails pre-flight | Start the worker at logon of the dedicated account instead (no auto-logon); when it is not running the page shows "Máy đọc AI chưa chạy" and jobs wait in the queue |
| Auth and limit failures are recognisable | Unknown non-zero exits appear | The `unknown` rule pauses the queue after three; add the new message to the classifier |
| Exactly one account is the owner | Several admins need to trigger | Interview; more than one person on one seat is the case the terms forbid, so the answer is API mode |
| Vietnamese scans read well enough | Fewer than eight of ten samples usable for a type | That type stays "classify and attach only" until prompts improve |
| Setup-token usage shares the owner's seat limits | Owner's own sessions hit limits | Lower the per-click batch cap (default 20 files) |

**Defaults for the open owner questions.**

1. Order: delivery slips, contract scans, estimates, acceptances. Slips have the strongest existing guards; estimates and acceptances feed computed figures, so they come after the most evidence about reading quality.
2. PDF or scan estimates land in `ProjectEstimate` and acceptances in `ProjectAcceptance`, insert-only, after line-by-line review; the source file stays linked from the inbox item.
3. Other documents: classification plus a stored summary on the inbox item with an optional project link; no new project-records attachment.

Also for the interview: the departure from HTTP endpoints to a file spool; `AI_OWNER_USER_ID` as the owner definition; staff seeing only their own uploads.

## 6. What I would not build

- Internal HTTP endpoints, a shared secret, or any change to `proxy.ts`.
- A database connection, ERP session, or uploads-wide read access for the worker.
- Any automatic read: on upload, on a timer, or on retry after a document failure.
- An API executor for the new document kinds before the terms signal demands it.
- Supplier or contractor lists in prompts; a tax-code column on `Entity`; auto-creation of suppliers, items, projects or contracts from AI output.
- In-place updates of estimates or acceptances from AI output; admin period overrides on the slip path.
- Parallel jobs, a queue library, file watchers, or a background loop inside the Next.js process.
- Undo for the new flows beyond what each module already offers; multi-invoice PDFs, foreign currency, split invoices.
- Logging of prompts, CLI output or document text anywhere.
