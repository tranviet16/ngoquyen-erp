# Debate evidence packet: AI inbox driven by the Claude Code CLI

Shared input for every debate candidate (2026-12-01). Facts come from a read-only scout of the repo on branch `feat/nhap-hoa-don-pdf-ai` and from the CLI research report [researcher-claude-cli-headless-windows.md](./researcher-claude-cli-headless-windows.md). Re-check any `file:line` you rely on; tag unconfirmed claims `[UNVERIFIED]`.

The repo is public: never write supplier names, invoice numbers or money amounts into plan files; say `NCC #id`. Production lives on this machine (VIETPC): Postgres 127.0.0.1:5433 and the app on 3001 are PRODUCTION; 5434 is a dev copy. Plans must never test against them; integration tests use a throwaway Postgres the executor starts itself. Back up before any schema change on production. Keep code files under about 200 lines (kebab-case). This Next.js (16) has breaking changes; read `node_modules/next/dist/docs/` before writing Next code.

## 1. Request and accepted decisions

Source: [brainstorm report](../../reports/brainstorm-261201-1735-hop-tep-ai-claude-cli.md).

- **Goal:** one fixed place in the ERP ("Hộp tệp AI") where files are uploaded. The AI proposes document type, target module/flow, project, legal entity (`Entity`), supplier or contractor, with confidence and evidence quotes. When unsure, the UI asks the owner a question whose options come from ERP data. After the owner confirms, the file goes to that module's existing (or new) review/commit flow. **AI never writes to ledgers or master data.**
- **Owner decisions (verbatim choices):**
  1. AI runs through the **Claude Code CLI on VIETPC, not an API key**.
  2. **Only the owner triggers a read** ("Cho AI đọc"). Staff may upload; they may not trigger the AI.
  3. The Claude account on the machine is a **Team / Enterprise** plan.
  4. Scope: input-invoice PDFs, Excel files in existing import templates, delivery slips (phiếu giao hàng / nhập vật tư), contract scans, **plus estimates (dự toán), acceptances (nghiệm thu) and "many other documents that need reading and analysis"**.
  5. **PR #46** (PDF input invoices, currently calling the API via the SDK) is **kept and reworked to the CLI worker on its own branch before merging**.
- **Non-goals:** auto-commit without human confirmation; staff-triggered AI; multi-invoice PDFs, foreign-currency invoices, one invoice split across projects (as in PR #46).
- **Open owner questions (planners: propose a default for each; they go to the validation interview):**
  1. Order of the new flows after invoices and Excel: delivery slips, contracts, estimates, acceptances.
  2. Where PDF/scan estimates and acceptances should land (tables below).
  3. What "other documents to read and analyse" should produce: a stored summary on the project, an attachment in project records, or classification only.

## 2. Terms (verified against code.claude.com/docs/en/legal-and-compliance)

- OAuth subscription login is "intended exclusively for purchasers" of the plans and "designed to support ordinary use" of Claude Code. Advertised Pro/Max limits assume ordinary individual use.
- Developers building products or services "should use API key authentication". Anthropic does not permit routing requests through Free/Pro/Max/Ultra credentials **on behalf of their users**; developers may not collect, store or intermediate claude.ai credentials or session tokens.
- Team/Enterprise fall under the Commercial Terms; the page has no separate automation rule for them and points to sales for specific cases.
- The authentication docs offer `claude setup-token` "for CI pipelines, scripts" (researcher report §1, §6).
- Consequence already accepted by the owner: owner-triggered reads only. Keep the API-key SDK path as an off-by-default fallback. Getting written confirmation from Anthropic sales is an owner action, not a code task.

## 3. Claude Code CLI facts (researcher report; installed version 2.1.143)

- **Upgrade first.** 2.1.143 is ~190 releases behind (2.1.333) and lacks fixes that hit this design: structured-output correctness, `-p` hanging after an internal error, Windows PDF reads failing on long paths / stalling on files > 3 MB, automatic retry on server throttling (2.1.199), schema validation (invalid schema silently ignored before 2.1.205), `--safe-mode` (2.1.169: load no customisations, keep the subscription login), `--restricted` (2.1.248). Pin the version (`DISABLE_UPDATES=1` / `DISABLE_AUTOUPDATER=1`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`).
- **Auth:** `claude setup-token` → `CLAUDE_CODE_OAUTH_TOKEN` for the worker (one-year token, no refresh, Team/Enterprise allowed). The worker must unset `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` (an API key wins in `-p`). `--bare` cannot be used (forces API-key auth). `claude auth status` exits 0/1 (health check). Usage limits are per seat (rolling 5-hour + weekly), shared with the owner's own use.
- **Output** (`-p --output-format json --json-schema …`): one JSON object; accept only when exit code 0, `subtype == "success"`, `is_error == false`, and `structured_output` present; then re-validate with the app's zod schema. Failure subtypes: `error_max_turns`, `error_during_execution`, `error_max_budget_usd`, `error_max_structured_output_retries`. Logged-out / expired / session-limit messages are printed on stdout with a non-zero exit (exact code `[UNVERIFIED]`).
- **Files:** Read handles PNG/JPEG/GIF/WebP and PDFs (≤ 100 pages, 20 MB; > 10 pages read in ranges needs poppler `pdftoppm` on PATH on Windows; scanned PDFs work as page images). HEIC refused, TIFF unlisted. **`.xlsx` is refused**: the app must convert sheets to CSV (SheetJS `xlsx` already in deps) before handing them over.
- **Isolation without `--bare`:** dedicated `CLAUDE_CONFIG_DIR`, `--setting-sources user`, `--settings {"disableAllHooks":true}`, `--strict-mcp-config`, `--disallowedTools "mcp__*"`, `--tools Read`, `--disable-slash-commands`, `--permission-mode dontAsk`, `--no-session-persistence`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. Do **not** pass `--allowedTools Read` (pre-approves reads outside the job folder). Run each job in its own empty folder holding only the copied file; send the prompt on stdin.
- **Windows:** `claude` here is a Volta shim (`claude.cmd`), probably invisible to another Windows user; install the native binary for the worker user and call `claude.exe` directly without a shell (cmd.exe mangles JSON). Kill the tree on timeout with `taskkill /PID <pid> /T /F`. One job at a time. Task Scheduler as a dedicated user (recommendation, not documented by Anthropic).
- **Must be tested on the machine** (researcher list): `--tools Read` + `--json-schema` together; `dontAsk` denying reads outside the job folder; exit codes/JSON when logged out, expired, at the session limit; whether `--setting-sources user` skips parent CLAUDE.md; schema retry count; Vietnamese scan quality, TIFF/HEIC; Task Scheduler "run whether logged on or not" environment; `taskkill /T` on the process chain; overlapping jobs; whether setup-token usage counts against the owner's seat windows.

## 4. PR #46 today (verified by scout)

- The single AI call: `extractInvoice(pdf, apiKey)` in `lib/du-an/dt-hd-tt/invoice-pdf/extract-invoice.ts:77-131` (SDK, `claude-opus-5-5`, countTokens 60k cap, streamed, structured output, fixed error messages).
- Gate: `isInvoiceAiConfigured()` reads `ANTHROPIC_API_KEY` (`ai-config.ts:9-11`, `lib/env-schema.ts:29`); checked at upload (`invoice-pdf-service.ts:57`), extract (`:74`) and the page (`nhap-pdf/page.tsx:29,40`).
- Flow: `extractInvoicePdf` (`invoice-pdf-service.ts:70-90`) → `claimExtraction` (CAS `updateMany` in `bypassAudit`: pending or extracting > 10 min → extracting, attempts+1; `invoice-pdf-store.ts:104-117`) → manual audit `extract` row → `runClaimedExtraction` (`store:138-164`: read file, call AI, `finishExtraction` CAS on `extractStartedAt`, writes `extraction` only while NULL). Runs synchronously inside the server action; the client chains upload → extract per file (`upload-panel.tsx:61-68`).
- Statuses `pending | extracting | extracted | committed | discarded` with DB CHECKs (migration `20261201100000_du_an_hoa_don_pdf`). `MAX_EXTRACT_ATTEMPTS=3`, `STALE_EXTRACT_MS=10min`, PDF max 10 MB. AI metadata columns `aiModel, aiPromptVersion, aiRequestId, aiStopReason, aiUsage`.
- Storage: `invoice-pdfs/<projectId>/<uuid>-<name>` under `UPLOAD_DIR` (`/data/uploads` in prod, bound to host `${UPLOAD_HOST_DIR}`); sha256 dedupe per project.
- `invoiceExtractionSchema` (`extraction-schema.ts:46-72`) already extracts `buyerName`, `buyerTaxCode` — unused for `Entity` matching today.
- Commit/undo/discard never call AI; they rebuild from the stored `extraction`. The upload is per project today (project chosen before upload).

## 5. Handoff targets (verified by scout)

- **Import engine** (`lib/import/`, `/admin/import`): admin only (`requireReleasedModuleRequest("admin.import")` + `requireActiveAdmin`, `app/(app)/admin/import/import-actions.ts:104-196`). Source stored in `ImportRun.sourceFile` (Bytes in DB, not `UPLOAD_DIR`). **Adapter chosen manually** from a dropdown (`import-upload-form.tsx:58`; registry `adapter-registry.ts:20-37`); no workbook-level auto-detection. Lifecycle preview → refresh → `commitImport(runId, reviewVersion)` → rollback. Commit re-parses the stored source (`import-engine.ts:82-84`). Project/entity per adapter: `du-an-dt-hd-tt` maps project during review; `du-toan-tong-hop-vt` and `bang-can-doi-vat-tu` hard-code one project (`MNTC-GD1`); `du-an-xay-dung` takes the code from the file and may create the project; `cong-no-nhan-cong` resolves entity/project by name and **auto-creates Entity**; `vat-tu-chuyen-doi` has name-resolution mapping.
- **Delivery slips** (`vat-tu-ncc`): `SupplierDeliveryDaily` = one item per row (`schema.prisma:915-944`): `supplierId`, `projectId` (CHECK required), `date`, `itemId` (master `Item`), `qty`, `unit`, optional `unitPrice`/`totalAmount`, signer fields, `note`; no `entityId` (derived from `Project.entityId`). Create path `createDeliveryAction` → `createDelivery` (`delivery-service.ts:188-225`): `vat-tu-ncc` create permission, zod, transaction with `lockSuppliers`, `assertProjectActive`, `assertPeriodOpen` (signed periods / cutover), audited `create`, `syncDeliveryLedger`, `syncAutoQuote`.
- **Contract scans:** `lib/du-an/contract-scan-service.ts` (PDF/JPG/PNG ≤ 25 MB, magic bytes, `contract-scans/<projectId>/<contractId>/<uuid>-<name>`), model `ProjectContractAttachment`; upload needs `du-an` edit on the project; `ProjectContract.docType` includes `acceptance`.
- **Estimates:** `ProjectEstimate` (`schema.prisma:402-433`); non-Excel path is manual `createEstimate` (`lib/du-an/estimate-service.ts:21-42`, needs `categoryId, itemCode, itemName, unit, qty>0, unitPrice`). Change orders `ProjectChangeOrder`. Excel adapter `du-toan-tong-hop-vt` (hard-coded project, in-place update, no rollback).
- **Acceptances:** `ProjectAcceptance` (`schema.prisma:374-400`), page `/du-an/[id]/nghiem-thu`, created by `createAcceptance` (`acceptance-service.ts:20-46`, needs `categoryId`, `checkItem`) or the `du-an-xay-dung` import. Consumed by contract detail CĐT figures and SL-DT.

## 6. Matching data (verified by scout)

- `Entity`: `name`, `type` only — **no tax code**; soft delete; partial-unique name. Entity of most records is derived from `Project.entityId`.
- `Supplier`: `name`, `taxCode`, `kind`. `Contractor`: `name`, `leader`, `contact` (no tax code). `Project`: `code` (partial unique), `name`, `ownerInvestor`, `entityId?`.
- Helpers: `normalizeMst`, `matchSupplierByMst` / `isBranchOf` (PR #46), `normalizeRecordName` / `findSimilarNames` (`lib/master-data/name-match.ts`), token-overlap `resolveSupplier` / `resolveContractor` (`lib/import/conflict-resolver.ts:8-50`).

## 7. Cross-cutting facts (verified by scout)

- Body limits 26 MB / 27 MB (`next.config.ts:39-48`); magic bytes `lib/task/file-signature.ts`; storage rejects `..`.
- Module release: `requireReleasedModuleRequest` (`lib/acl/released-module-request.ts:24-44`, admins skip the release gate); a new module needs `MODULE_KEYS` / `MODULE_AXIS` / `MODULE_LEVELS` (`lib/acl/modules.ts:1-80`) and a `module_availability` row (missing rows fail closed). Entry-point contract tests: `test/unit/module-release-entrypoints.test.ts`; risk manifests `test/risk-manifest*.ts` (`scripts/verify-risk-manifest.ts` only discovers actions under `app/`).
- Admin: `requireActiveAdmin` (`lib/admin/require-active-admin.ts:5-15`).
- Notifications: `createNotification` pushes via an **in-process** SSE emitter (`notification-service.ts:26-48`); rows written from another process do not push live.
- Audit: `createMany/updateMany/deleteMany/upsert` throw outside `bypassAudit`; single-row `create/update/delete` are always audited (on a separate connection, outside the caller's transaction); `withUserContext` attributes writes; `writeAuditLog` for manual rows.
- **No internal-only route exists today**: `proxy.ts` makes only `/api/auth` and `/api/health` public (`proxy.ts:4-10`); everything else needs a session cookie.
- Docker (`docker/docker-compose.erp-vietpc.yml`): container `ngoquyen-prod-erp`, `UPLOAD_DIR=/data/uploads` bound to `${UPLOAD_HOST_DIR}`, port `127.0.0.1:3001:3000`, external network with the DB container.
- Host-side precedents: `scripts/watch-erp-vietpc.ps1` (Task Scheduler every 5 min, headless conhost, polls `http://127.0.0.1:3001/api/health`), `scripts/backup-erp-vietpc.ps1` (nightly, `-UploadsDir`), `manage-erp-admin-local.ps1` (DPAPI-stored secrets). Env file and uploads live in `C:\Users\tranv\.ngoquyen-prod\` (outside git and OneDrive). `child_process` is used only in scripts, never in `app/` or `lib/`.

## 8. What each candidate must produce

Write `reports/planner-debate-candidate-{N}.md` (in English or Vietnamese, ≤ ~2,500 words) containing:
1. Architecture: job queue location and shape, how the host worker talks to the app (and how that channel is authenticated given §7), how files reach the worker, CLI invocation, failure/limit handling, version pinning.
2. Data model changes (tables, CHECKs, migrations) and how PR #46's `project_invoice_pdfs` relates to the generic inbox (reuse, wrap, or replace).
3. Routing contract: the classifier's JSON schema, candidate lists the app sends, how "ask the owner" works, how a confirmed item hands off to each target flow (invoice review; import engine incl. adapter choice and xlsx→CSV; delivery slips; contract scans; estimates; acceptances; "other documents").
4. Phase list in order with file ownership, dependencies, tests (unit + integration on a throwaway DB), and acceptance criteria per phase. The PR #46 rework must be phase 1 (it ships before the inbox).
5. Load-bearing assumptions, each with the failure signal and the pre-decided response; and a default answer for each open owner question in §1.
6. What you would NOT build.
