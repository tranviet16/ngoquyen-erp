# Code review: AI CLI worker, phase 1 (uncommitted diff on `feat/nhap-hoa-don-pdf-ai`)

Spec: `plans/261201-1051-hop-tep-ai-claude-cli/plan.md` and `phase-01-worker-cli-va-pr46.md`.
Scope: `git diff HEAD` (26 files, +379/-116) plus untracked `lib/ai-spool/*`, `lib/du-an/dt-hd-tt/invoice-pdf/{ai-messages,invoice-pdf-cli-queue}.ts`, `scripts/ai-worker/*`, `components/ai/*`, `docs/operations/ai-worker.md`, new tests and fixtures. About 2,100 new or changed lines.

Verification run in this review:
- `npx tsc --noEmit -p .`: exit 0.
- `npx vitest run --project unit`: 206 files and 2,260 tests passed, 8 skipped.
- `npm run risk:verify`: passed (14 API routes, 21 server-action files).
- **Not run:** integration tests (`du-an-hoa-don-pdf-cli-queue`, and the changed `du-an-hoa-don-pdf-upload`), `next build`, the probe. The brief forbade them because another process is using the test DB. The change is uncommitted, so CI has not run either.

## Critical

None found.

## High

### H1. The installed worker crashes on import: `worker-spool.mjs` is never copied

- **Evidence:**
  - `scripts/ai-worker/install-ai-worker.ps1:38` copies only `ai-worker.mjs`, `worker-core.mjs`, `cli-signals.json` and `run-ai-worker.ps1`.
  - `scripts/ai-worker/ai-worker.mjs:23` statically imports `./worker-spool.mjs`. That file was split out after the installer was written (timestamps 19:51 and 19:36).
- **Failure:**
  1. Every Task Scheduler run of `C:\nq-ai-worker\ai-worker.mjs` dies with `ERR_MODULE_NOT_FOUND`, before `main()` and before any `status.json` write.
  2. The owner's page shows "Máy đọc AI chưa báo trạng thái".
  3. Every queued PDF stays "Đang chờ máy đọc" for good. It never goes stale, so the owner can only discard it.
  4. Probe step 4 (`docs/operations/ai-worker.md:70`) would catch this, but only on the machine, after install.
- **Fix:** add `worker-spool.mjs` to the list. Better, copy `*.mjs` (excluding `probe-ai-worker.mjs`) plus `cli-signals.json`. Add a unit test that parses the relative imports of `ai-worker.mjs` and asserts that each one is in the installer's list.

### H2. A result in `done/` that the app cannot ingest pins its row forever: no re-read, no discard, no "kẹt"

- **Evidence:**
  - `ingestInvoiceResults` catches and logs every non-ENOENT error, and leaves `done/<job>` in place (`invoice-pdf-cli-queue.ts:208-210`).
  - `extractingState` treats `done/<job>` as alive (`:53`, via `spool-store.ts:81-83`), so the row is never `stale` and never reclaimable.
  - `releaseExtractingForDiscard` refuses to discard while `done/<job>` exists (`:133`). This contradicts the spec in phase-01 §1.1.7: "'Bỏ' thì xóa `queue/<job>` trước, còn `done/<job>` vẫn được nhận rồi bỏ qua".
  - The comment at `:124` ("lượt nhận sau sẽ ghi nó") assumes ingest always succeeds eventually.
- **Ways to get into this state:**
  1. **NUL character in model output.**
     - `invoiceExtractionSchema` strings are unbounded `z.string()` (`extraction-schema.ts:20`).
     - PostgreSQL `jsonb` rejects `\u0000` (error 22P05), so `finishExtraction` (`invoice-pdf-store.ts:122-130`) throws on every 5 s sync, forever.
     - Two sources: text extracted from PDFs often contains U+0000 for unmapped glyphs, and a hostile document can ask the model to write it. In the PR #46 `api` path the same error only costs an attempt and the row goes stale after 10 minutes. In `cli` mode it is permanent.
  2. **Oversized `result.json`.**
     - `result.json` is larger than 2.5 MB (`spool-store.ts:14,106`). The worker caps raw stdout at 2 MB (`worker-core.mjs:182`), but `JSON.stringify` of the payload re-escapes quotes and backslashes, so the file can exceed the app's limit.
     - Unlikely for invoices, but the two caps are inconsistent.
  3. **Wrong file type.** `done/<job>` or `result.json` has the wrong type or is a link: `existsPlain` throws at `spool-store.ts:25-26`.
  4. **No owner.** The owner account is deactivated, or `AI_OWNER_USER_ID` is changed or removed. Only the owner can ingest (`invoice-pdf-service.ts:117`), so staff "Bỏ" is refused with "Máy đọc vừa đọc xong PDF này — chờ vài giây…" for as long as that lasts.
  5. **The owner never opens that project's page.** The poller runs only while the page being viewed has waiting rows (`nhap-pdf/page.tsx:49`). Results for project B sit in `done/`, and B's staff cannot discard.
- **Fix:**
  - Let discard proceed when `done/<job>` exists: remove it, or leave it, since the compare-and-set in `finishExtraction` and `refundExtraction` already ignores a row that is no longer `extracting`. This matches the spec.
  - In `ingestOne`, treat deterministic failures (oversize, wrong type, Prisma known-request errors, 22P05) as a terminal `doc_failure`: run `finishExtraction` with a fixed message and no AI payload, write audit `ai_result {class: "doc_failure", reason: "ingest_failed"}`, then remove `done/<job>`.
  - Strip `\u0000` from `structured_output` before writing, or reject it with a zod `.refine` so it becomes `bad_output`.
  - Add integration tests: a NUL in the output, a 3 MB `result.json`, and staff discard while `done/` exists.

### H3. Not verified on a real database or a real mount

- **Evidence:** the new integration file (`test/integration/du-an-hoa-don-pdf-cli-queue.integration.test.ts`, 11 cases) and the reworked PR #46 integration file were not executed in this review, and the diff is uncommitted, so CI has not run them.
- **Untested paths:** `pg_try_advisory_xact_lock(${n}::int, ${n}::int)` through `$queryRaw`, the interactive transaction holding the lock while writes go through other connections, `Promise.all` ingest, and the time-travel tests with `vi.useFakeTimers({toFake: ["Date"]})` against Postgres `now`-free compare-and-set.
- **Fix:** run `npm run test:integration` on a throwaway Postgres (not 5433/5434) and `next build` in a worktree outside OneDrive before merge, and record the output.

## Medium

### M1. A hung CLI child freezes the worker while the heartbeat reports it healthy; there is no single-instance guarantee besides Task Scheduler

- **Evidence:**
  - `runClaude` resolves only on `close` (`ai-worker.mjs:159-162`). After the 300 s watchdog runs `taskkill /T /F` (`:151-154`), there is no second timer. If a grandchild keeps the stdout pipe open, `close` never fires.
  - The heartbeat interval (`:315`) keeps writing `state: "running"` with a fresh `at`, so `interpretWorkerStatus` returns `ok` with no banner (`worker-status.ts:176-177`).
  - The deadline is checked only between jobs (`:319`).
  - Task Scheduler's `-ExecutionTimeLimit 1h` (`install-ai-worker.ps1:121`) kills `powershell.exe`. Whether `node.exe` and `claude.exe` die with it is unverified. If node survives, the next scheduled instance starts and two workers process `jobs[0]` together:
    - both increment `.tries`, which can cause a spurious `quarantined` (the attempt is charged);
    - both write `done/.tmp-<job>`;
    - both write `state.json` (last write wins).
  - `killTree` spawns `taskkill` with no `error` listener (`:119`). An `error` event would crash node.
- **Fix:**
  - Also resolve on `exit`, plus a hard timer (timeout + 30 s) that resolves `{timedOut: true}` and destroys the streams.
  - Add `currentJobStartedAt` to `status.json`, and have the app show "máy đọc treo" when `running` lasts longer than about 8 minutes.
  - Take an exclusive lock file in `workRoot` (`open(..., "wx")` holding the pid, broken when stale).
  - Attach `.on("error", () => {})` to the taskkill child.

### M2. A spool I/O error takes down the PDF list page for every user, staff included, in every mode

- **Evidence:**
  - `existsPlain` rethrows anything except ENOENT (`spool-store.ts:28-31`), including EACCES, EIO, ENOTDIR, a wrong-type entry and a link.
  - `listInvoicePdfRows` calls `extractingState` for each `extracting` row inside `Promise.all` (`invoice-pdf-queries.ts:149-150`).
  - Compose always sets `AI_SPOOL_DIR`, so `SPOOL_ROOT` is set even in `off` or `api` mode.
- **Failure:**
  1. The probe's A2 risk is that ACLs on container-created folders are not inherited, or a Docker Desktop file-sharing hiccup occurs, or the worker leaves an odd entry.
  2. Any of these makes `/du-an/<id>/dt-hd-tt/hoa-don/nhap-pdf` throw for all users while any row of that project is `extracting`.
- **Fix:**
  - On the read path (list and page), catch spool errors per row and show the row as "đang chờ máy đọc (không kiểm được thư mục)", counted as waiting, not stale.
  - Keep throwing only in the mutation paths (`extractInvoicePdf`, discard), where refusing is correct.

### M3. Anthropic 5xx/529 outages and CLI crashes charge attempts without pausing the queue

- **Evidence:**
  - `is_error && api_error_status` that is not in the signal list gives `unknown`/`api_error` (`cli-result.ts:86`; same in `worker-core.mjs:141`).
  - The ingest maps that to `doc_failure`, so the attempt is kept (`invoice-pdf-cli-queue.ts:169`).
  - The worker does not pause on it (`ai-worker.mjs:263`).
- **Failure:** during an Anthropic outage, the worker runs every queued PDF and each one loses one of its 3 attempts. The spec allows this ("khác → `unknown` → như `doc_failure`"), but it works against the goal that infrastructure failures do not consume attempts.
- **Owner decision:** add 500/502/503/529 to `infra.limit.apiErrorStatus` in `cli-signals.json`, or add a separate "transient" class that refunds and pauses briefly. Either is a one-file change, and the parity test already covers it.

### M4. The worker's I/O loop has no tests; the `.tries` test does not test anything

- **Evidence:**
  - `test/unit/ai-worker-core.test.ts:120-122`, "việc làm sập máy đọc 2 lần thì cách ly", only asserts `MAX_TRIES === 2`.
  - `processJob`, `readyToRun` and `main` (`ai-worker.mjs:237-341`) are untested: `.tries` quarantine, saving `docPauses`, infra then pause then publish, withdrawal mid-run, the health check after a pause, the auth precheck pause, and the early returns.
  - The spec's Verification section requires "`.pauses` / `.tries` đếm đúng".
- **Fix:** inject `fs` and `runClaude` into `processJob`/`readyToRun` (as `worker-spool.mjs` already does for `fs`) and test those paths with an in-memory fs.

### M5. Head-of-line blocking: a job that throws before `.tries` is written, or during the final `rm`, stalls the whole queue and re-runs the CLI every minute

- **Evidence:**
  - `main` breaks on any exception and restarts at `jobs[0]` on the next run (`ai-worker.mjs:327-333`).
  - `.tries` is stored inside the job folder (`:251`). If that write fails (EACCES on a folder the container created), `.tries` never reaches 2 and the job is never quarantined.
  - If `publishResult`'s `rm(queue/<job>)` fails (`worker-spool.mjs:68`, no `maxRetries`, e.g. antivirus holding the PDF), the next run calls `processJob` again. It does not check for an existing `done/<job>` first, so it runs `claude.exe` again: wasted seat usage until `.tries` quarantines it.
- **Fix:**
  - At the start of `processJob`, if `done/<job>` exists, remove the queue folder and return.
  - Keep crash counters in `workRoot/state.json` keyed by job name, not inside the spool.
  - Skip the job for the rest of this run instead of `break`.
  - Use `fs.rm(..., { recursive: true, force: true, maxRetries: 3 })`.

## Low

1. **The quarantine counter is per document over 24 h, not per job as the spec says** (`worker-core.mjs:168-173`, `ai-worker.mjs:264-266`; spec §1.2.5 says `.pauses` per job). A PDF that legitimately hits the seat limit twice within 24 h (once on each owner click) is charged, which conflicts with the criterion "chạm giới hạn: lượt đọc không bị trừ". The runbook documents this (`ai-worker.md:84`). The owner should confirm it.
2. **A partial read through the mount cannot be undone.**
   - A truncated `result.json` (risk A1) parses as `bad_result_file`, which gives `unknown`, charges the attempt and deletes `done/<job>` (`cli-result.ts:118-125`, `invoice-pdf-cli-queue.ts:182`).
   - Suggestion: when the JSON does not parse and the mtime is under 30 s, skip this round.
3. **Leftover temp folders and lost attempts.**
   - `queue/.tmp-*` is left behind when the app crashes between writing and renaming, or when cleanup fails. `done/.tmp-*` is left when the worker crashes mid-publish. Both keep invoice PDFs or results in the spool indefinitely, and nothing sweeps them.
   - A crash between claim and rename also loses the attempt: there is no refund, and the row goes stale after 10 minutes.
   - Suggestion: sweep `.tmp-*` older than 1 h during ingest.
4. **Link checks are partial in the app's spool code.**
   - Only the last path component is checked with `lstat`. `listJobs` calls `readdir` on `done`/`queue` and would follow them if they were links (`spool-store.ts:88`).
   - `readBounded` checks with `lstat` and then reads with `readFile`, leaving a race window (`:103-110`).
   - Practically moot: Windows junctions do not resolve inside the Linux container. But the spec says "mọi thao tác dùng `lstat`". Use `open(O_NOFOLLOW)` plus `fstat`, and `lstat` `queue`/`done` on the read paths.
5. **`cli-signals.json` exists as two physical copies.** One is bundled into the ERP at build time; the other is copied to `C:\nq-ai-worker` at install. The runbook (`ai-worker.md:77`) says "change only that file", but both must be redeployed together. If they diverge, the worker pauses while the app charges the attempt, or the other way round. Put `signalsVersion` in `result.json`, log a mismatch, and state in the runbook that both must be redeployed.
6. **`pdf-lib` parses PDFs uploaded by staff on the Node event loop** (`pdf-pages.ts:89`), triggered by the owner's action. `pdf-lib` 1.17.1 has not been maintained since 2021, and a pathological PDF can stall the whole ERP. Consider `worker_threads` with a timeout.
7. **The A7 mitigation "20 tệp mỗi lần bấm" is not enforced.** `upload-panel.tsx:73-89` queues every selected file.
8. **Heartbeat and the main loop write `status.json` through the same temp name** (`${file}.tmp-${pid}`, `ai-worker.mjs:84-88`, `:315`, `:339`). This occasionally produces a garbled file or an ENOENT on rename, and briefly "không rõ" in the app. Use a per-write suffix or serialise the writes.
9. **Two audit gaps.**
   - The `extract` audit is written after the job is published and outside any compensation (`invoice-pdf-cli-queue.ts:115-118`). If it fails, the owner sees an error although the job is queued.
   - If the `ai_result` audit fails after the compare-and-set applied, the retry's compare-and-set fails, so that audit row is lost for good.
10. **A transient `readdir` error turns into a `rejected` result** (`ai-worker.mjs:244`: `.catch(... : [])` is followed by `missing_document`), which charges the attempt. Retry instead, or let it count toward `.tries`.
11. **Runbook mismatch on `-ClearToken`.** The runbook (`ai-worker.md:90`) says the queue then shows "AI tạm dừng". In fact `run-ai-worker.ps1:38` throws before node starts, `status.json` goes stale, and the app shows "Máy đọc AI không chạy" after 7 minutes.
12. **The ingest lock opens an interactive transaction every 5 s per owner tab, even when `done/` is empty** (`ingest-lock.ts`, `invoice-pdf-cli-queue.ts:198`). Call `listDoneJobs` before taking the lock.

## Checked and found sound

- **Queue order:** `.tmp` is written, then the claim is taken with compare-and-set, then the folder is renamed. The `.tmp` is removed when the claim fails or throws. On rename failure the attempt is refunded (compare-and-set on `extractStartedAt` and `extractAttempts > 0`) with audit `ai_refund`. The 10-page limit is checked before the claim, so a refused PDF costs no attempt.
- **Results bind to the claim:** a result applies only if `extractStartedAt` still equals the job's `claimedAtMs` (`timestamp(3)` round-trips milliseconds exactly). Late, duplicate, refunded, discarded and re-claimed results are all ignored. A double write is impossible even without the advisory lock. Audit is written only when the compare-and-set applied.
- **Alive check order:** `queue/` is checked before `done/`, matching the worker's publish order (rename to `done/<job>`, then remove `queue/<job>`), so there is no window in which a live job looks dead.
- **Classification ignores model text:** it uses only `type`, `subtype`, `is_error`, `api_error_status`, category fields matched by exact value, exit code and the worker's `authCheckFailed`. Of the worker's own labels, the app trusts only `rejected` and `quarantined`. Pauses come only from structured fields or `claude auth status`. The parity test and the fixture "result text claims limit" cover this.
- **Path handling:** job and file names are regex-checked on both sides, the app's path stays under the spool root, links are skipped when listing, and the worker uses `lstat`, rejects non-files and allows a fixed set of entries.
- **Child environment:** it is built from an allowlist, so `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` cannot reach `claude.exe`. The runner also removes them. The token is entered with `Read-Host -AsSecureString` into DPAPI with an ACL for the worker account only, is never on a command line, and is cleared from the runner's environment in `finally`.
- **CLI flags:** there is no `--allowedTools` and no `--bare`. The prompt goes on stdin, there is no shell, and the job's budget can only lower the cap. The `--json-schema` argument is about 3 KB, well under Windows' 32 K command-line limit.
- **Access control:**
  - `extractInvoicePdf` and `syncInvoiceAiJobs` require module access plus `requireAiOwner` (exact id, admin, active, re-checked on each call).
  - Upload works in every mode.
  - Staff cannot queue or sync (integration test, not run here).
  - `module-release-entrypoints` and `risk:verify` pass.
  - The new modules are not `"use server"` files.
- **Environment variables:** an empty or unknown `AI_READ_MODE` becomes `off` with a warning and never breaks startup (unit-tested).
- **API mode:** behaviour is unchanged apart from the owner gate and the "job still in spool" guard. The stale reclaim and `runClaimedExtraction` compare-and-set are intact. The review page no longer depends on the removed `stale`/`aiConfigured` fields (`tsc` is clean).
- **Backup:** the robocopy `/XJ` flag combined with the existing size check fails loudly if a junction is planted in the uploads folder.

## Unresolved questions

1. **Staff still see AI output and can commit it.** In phase 1, staff with `read` see the AI extraction on the list and review pages, and staff with `create` can commit it. The plan-level criterion says "Nhân viên … không xác nhận được, và không thấy đầu ra của AI". Is that deferred to phase 2, or does it apply to invoices now?
2. **Probe-gated assumptions:**
   - whether `claude auth status` exits 0 when the token comes only from `CLAUDE_CODE_OAUTH_TOKEN` (if not, the worker stays `paused_auth` permanently);
   - whether the `error`/`terminal_reason` fields hold fixed category ids;
   - whether `New-ScheduledTaskTrigger -Once -RepetitionInterval` without `-RepetitionDuration` repeats indefinitely on this Windows build;
   - whether Task Scheduler's time limit kills the child `node.exe`.
3. **Has anyone run the two integration files on a throwaway Postgres yet?**

Status: DONE_WITH_CONCERNS
Summary: The core compare-and-set protocol and model-text-free classification are sound, but the worker installer omits `worker-spool.mjs` (the worker cannot start), and a result in `done/` that cannot be ingested pins its row with discard blocked. Integration tests and `next build` were not run.
Concerns/Blockers: H1–H3 should be fixed or verified before merge; M1–M3 need an owner decision or follow-up.

---

## Resolution (implementer, 2026-12-01 20:30)

All High and the actionable Medium findings are fixed in the same uncommitted change. Verification after the fixes: `tsc` clean, eslint clean on `app lib components scripts test`, unit 207 files / 2,268 tests passed, the two invoice integration files 25/25 on a throwaway Postgres (127.0.0.1:5438), `next build` outside OneDrive (rebuilt after the fixes).

- **H1** fixed: the installer copies `worker-job.mjs` and `worker-spool.mjs`; `test/unit/ai-worker-job.test.ts` walks the relative imports of `ai-worker.mjs` and fails if the installer list misses one.
- **H2** fixed: discard no longer refuses when a result waits in `done/` (spec §1.1.7: the late result is ingested and ignored). Ingest turns an unreadable result (too large, link, wrong type) into a failed read and removes it; NUL characters are stripped before zod and the DB write; a valid result the DB still rejects is written as `bad_output`; only a failure of that fallback write (a real DB outage) leaves the job for the next poll. `listDoneJobs` now lists every entry with a job name, so a planted link is ingested-as-failure and removed instead of pinning its row. Integration tests cover each case.
- **H3** done: the full integration suite ran on 5438 (39/40 files green; the 9 failures in `du-an-dt-hd-tt-mapping` were deadlocks/timeouts while `next build` loaded the machine, and that file passes 11/11 alone). `next build` passes.
- **M1** fixed: `runClaude` gives up 30 s after `taskkill` (hung process reported as timed out); `taskkill` has an error handler; a `worker.lock` (stale after 70 min) backs up Task Scheduler's no-overlap setting.
- **M2** fixed: `extractingState` catches spool errors, logs them and treats the job as alive (no "kẹt", no re-claim) instead of failing the list page.
- **M3** not changed: 5xx/529 stay `unknown` (charged, no pause) as the spec says; owner decision, one-line change in `cli-signals.json` if wanted.
- **M4** fixed: the job step moved to `scripts/ai-worker/worker-job.mjs` with injected side effects; tests cover ok, rejected, `.tries` crash counting and quarantine, already-published cleanup, withdrawn job, infra pause and 24 h document quarantine, auth-status fallback.
- **M5** fixed: an existing `done/<job>` only finishes the queue cleanup (no second CLI run); an unwritable `.tries` quarantines the job; a non-ENOENT `readdir` error is thrown (retried next run) instead of becoming `rejected`.
- **Low** handled: `.tmp-*` older than one hour are cleaned on ingest; ingest skips the DB transaction when `done/` is empty; the `extract` audit is written before the rename (a failed rename adds `ai_refund`); heartbeat and main loop use unique temp names; runbook `-ClearToken` text corrected and task-repetition / time-limit checks added. Kept as designed and documented: quarantine counts per document over 24 h (a document cannot buy unlimited refunded retries); `cli-signals.json` is one repo file installed from the release commit; `pdf-lib` on the main thread is bounded by the 10 MB PDF limit; "20 files per click" belongs to the phase 2 inbox action.
- **Open question 1** (staff see AI output): the invoice review page of PR #46 is meant for staff with `read`/`create`, and phase 1 keeps "duyệt và ghi sổ như PR #46". The "staff never see AI output" criterion applies to the phase 2 inbox, which hides proposals from uploaders.
