# AI reading worker (Claude Code CLI on VIETPC)

The ERP's "AI đọc tệp" can run in three modes, set by `AI_READ_MODE` in the production env file:

| Mode | Who reads | Notes |
|---|---|---|
| `off` (default; also any empty or unknown value) | nobody | Uploads and manual entry keep working. |
| `cli` | this worker, on the owner's Claude seat | Only `AI_OWNER_USER_ID` can trigger reads. |
| `api` | the ERP itself, through `ANTHROPIC_API_KEY` (SDK) | Fallback, invoices only. Owner-only as well. |

In `cli` mode the ERP and the worker share one folder (the **spool**). No HTTP route, no shared secret, no queue table. The worker has no database password and no ERP session.

```
AI_SPOOL_HOST_DIR (host)  ==  /data/ai-spool (container)
  queue/.tmp-<job>/   ERP is writing a job (the worker ignores .tmp- names)
  queue/<job>/        job.json + one document; .tries is the worker's crash counter
  done/.tmp-<job>/    worker is writing a result
  done/<job>/         result.json, ingested by the ERP when the owner's page polls
  status.json         worker heartbeat (every 30 s while running, every minute when idle)
```

A job name is `<kind>-<rowId>-<claimedAtMs>`. The ERP only accepts a result whose row is still at that claim (compare-and-set), so a late, duplicate or foreign result can never overwrite anything. Results are proposals: a person still reviews every invoice before it reaches the ledger.

## Owner's one-time setup (step 1.0 of the plan)

Do these on VIETPC as an administrator. Nothing here is automated by the ERP.

1. **Worker account.** Create a standard local user `nq-ai-worker` (not an administrator). Grant it **"Log on as a batch job"** (Local Security Policy → User Rights Assignment), which a task set to "run whether the user is logged on or not" needs. Without it the task never starts: Last Run Result stays `0x41303`, and the Security log shows event 4625 with status `0xC000015B` (VIETPC, 2026-12-02).
2. **Spool folder.** Create `AI_SPOOL_HOST_DIR`, for example `C:\Users\tranv\.ngoquyen-prod\ai-spool`. It must be **outside** `UPLOAD_HOST_DIR` and outside OneDrive. Give the worker Modify on that folder only, inherited:
   ```powershell
   icacls C:\Users\tranv\.ngoquyen-prod\ai-spool /grant "nq-ai-worker:(OI)(CI)M"
   ```
3. **Binaries for the worker account.** Download them, check SHA-256 against the vendor's published value, and record it below:
   - Claude Code native binary, a pinned version **≥ 2.1.323**. Older builds can leave large tool results on disk.
   - Node.js LTS, portable zip.
   - Do **not** install poppler: the ERP only sends PDFs of 10 pages or fewer, which Claude Code reads whole.

   On VIETPC both binaries live in `C:\nq-ai-worker\bin`, which is read-only for the worker account, so the worker cannot replace its own binaries. Point `claudeExe` in `worker-config.json`, and the task's `-NodeExe`, at that folder.

   | Binary | Version | SHA-256 (fill in at install) |
   |---|---|---|
   | `claude.exe` | 2.1.334 | `2D475C75332DFEB351A5B3596AFDEF2D9C9A221364B8C975C52BF350A3F62886` (release manifest checksum) |
   | Node.js | `node-v22.23.5-win-x64` | `247E9693D316DA9857E44990E5E11709F596F18112251B8026EC6EED80BDF38A` (`SHASUMS256.txt`) |

4. **Install the worker** (elevated PowerShell, from a checkout of the release commit):
   ```powershell
   scripts\ai-worker\install-ai-worker.ps1 -ClaudeExe <path> -ClaudeSha256 <hash> -NodeExe <path> -NodeSha256 <hash>
   ```
   It checks both hashes, copies the worker to `C:\nq-ai-worker` (read-only for the worker account), blocks outbound network for the worker's `node.exe` (only `claude.exe` may go out), and registers the task "NgoQuyen AI Worker": every minute, run whether the user is logged on or not, never two at once. Then edit `C:\nq-ai-worker\worker-config.json` (`spoolDir`, `claudeExe`, `expectedCliVersion`).
5. **Token.** As `nq-ai-worker` (for example `runas /user:nq-ai-worker powershell`), run `claude setup-token`. It prints a one-year token for the owner's Team/Enterprise seat, starting with `sk-ant-oat01-`. In that console window, select only the token, from `sk-ant-oat01-` to its last character, and press Enter to copy it. Then, in the same window:
   ```powershell
   C:\nq-ai-worker\run-ai-worker.ps1 -SetToken
   ```
   `-SetToken` reads the token from the clipboard: do not paste it at the prompt, which would put it in the command history. The token is longer than one console line, so the copy holds a line break at each wrap. `-SetToken` removes every space and line break to rejoin it, and stores it only if what is left is one `sk-ant-oat01-` token of 80 to 160 characters. A cut token, or extra text copied with it, is rejected and nothing is stored: copy again and rerun. It stores the token with DPAPI, readable only by `nq-ai-worker` on this machine, prints only its length, and clears the clipboard. Never pass the token on a command line, in a file, or in an env file.

   Remote-control tools (TeamViewer, UltraViewer) copy the clipboard to the viewing computer, and Windows clipboard history (Win+V) keeps its own copy. Turn the tool's clipboard sync off for this step, or do it at the machine, and delete the entry from clipboard history if that is on. If the probe shows 401 everywhere, the stored token is wrong: set it again.

## Probe (gate before enabling `cli`)

The probe answers the questions the design depends on, with a synthetic PDF, and prints structured fields only.

1. Build the release image as for a normal release (deploy.md), then write a probe job **from inside a throwaway container of that image**, through the real spool mount:
   ```powershell
   docker run --rm -v "C:\Users\tranv\.ngoquyen-prod\ai-spool:/data/ai-spool" -v "<checkout>\scripts\ai-worker:/probe:ro" --entrypoint node ngoquyen-erp-vietpc:<tag> /probe/probe-ai-worker.mjs container-write /data/ai-spool
   ```
   Note the printed job name. Disable the scheduled task while probing so the worker does not take the probe job.
2. As `nq-ai-worker`, with the token loaded the same way `run-ai-worker.ps1` does it:
   ```powershell
   node C:\nq-ai-worker\probe-ai-worker.mjs host C:\nq-ai-worker\worker-config.json <job>
   ```
   (copy `probe-ai-worker.mjs` next to the worker for the probe, delete it afterwards). It checks: the job arrived intact through the mount; the worker can write, rename and delete in the spool; CLI version and `claude auth status`; `--json-schema` with `--tools Read`, `--safe-mode` and `--restricted` (falling back flag by flag); that a read outside the job folder is blocked; the JSON of a bad token; that `taskkill /T` removes the whole process tree. It writes `probe-report.json` and redacted fixtures under `%LOCALAPPDATA%\nq-ai\probe\`.
3. Back in a throwaway container: `... probe-ai-worker.mjs container-read /data/ai-spool <job>`.
4. Re-enable the task, run it once by hand (`schtasks /Run /TN "NgoQuyen AI Worker"`) with an empty queue, and check that `status.json` appears in the spool within a minute — this proves the "run whether logged on or not" environment can decrypt the token. Then check over a few minutes that "Last Run Time" keeps advancing (the trigger repeats every minute) and that `status.json` keeps a recent `at`. Keep `maxRunMinutes` (50) below the task's 1-hour execution limit, so Task Scheduler never has to kill a run.
   If `status.json` never appears and Last Run Result stays `0x41303`, the task could not log on. Check the Security log for event 4625: status `0xC000015B` means the "Log on as a batch job" right is missing (setup step 1), and a bad-password status means you should re-enter the password on the task.
5. Record the results in `plans/261201-1051-hop-tep-ai-claude-cli/reports/probe-may-vietpc.md` (VIETPC, 2026-12-02: passed).

Acting on the results:

- **Spool through the mount fails** (missing or partial files, rename not visible, ACL not inherited): stop. Do not switch to HTTP on port 3001 — `tailscale serve` exposes that port to the tailnet. Plan another channel with the owner (loopback-only listener on a port Tailscale does not forward, exact paths, per-job tokens, HMAC-signed results, rate limits, audited claims).
- **Structured output only works without `--restricted`** (or without `--safe-mode`): set `useRestricted` / `useSafeMode` to `false` in `worker-config.json`. If it fails without both, keep invoices on `api` and stop.
- **Bad-token JSON carries different fields** than `scripts/ai-worker/cli-signals.json` expects: change only that file (worker and ERP read the same one; the parity test keeps them in step) and add the redacted fixture to `test/fixtures/ai-cli/`.
- **The scheduled task cannot decrypt the token**: stop and tell the owner. Never fall back to auto-logon or a token file.

## Enabling and day-to-day

- Env file: `AI_READ_MODE=cli`, `AI_OWNER_USER_ID=<the owner's user id>` (must be an active admin; checked on every use), `AI_SPOOL_HOST_DIR=<spool folder>`. Recreate the container (deploy.md).
- The owner clicks **Đọc** on a PDF; the ERP queues a job (one attempt is counted), the worker reads it (one job at a time, ≤ 5 minutes), and the owner's page picks the result up every 5 seconds. Staff never trigger the AI.
- Pauses: logout, revoked token or seat limit → the worker publishes `infra` (the ERP refunds the attempt), pauses the queue for 30 minutes (doubling, at most 5 hours) and shows "AI tạm dừng" on the owner's page. After a pause it runs one probe without any document before touching documents again. A document that triggers an infrastructure failure twice within 24 hours is quarantined instead (the attempt is charged), so a document cannot hold the queue.
- Logs: `%LOCALAPPDATA%\nq-ai\worker.log` (job names, classes, exit codes, durations only; rotated at 1 MB). Never add document text or CLI output to logs.
- Stuck rows: a result the ERP can never ingest (corrupt, too large, a link) is recorded as a failed read (one attempt charged) and removed. A PDF still "Đang chờ máy đọc" can always be withdrawn with **Bỏ**. A `.tmp-` job left by an interrupted queue step is removed after an hour.
- One run at a time: besides "Do not start a new instance", the worker holds `%LOCALAPPDATA%\nq-ai\worker.lock` (ignored after 70 minutes, when a crashed run left it). A `claude.exe` that survives the 5-minute watchdog is abandoned 30 seconds after `taskkill`, so it never holds the queue.

## Token rotation and revocation

- **Rotate** before the one-year expiry: as `nq-ai-worker`, run `claude setup-token` again, copy the new token and run `run-ai-worker.ps1 -SetToken`, exactly as in setup step 5. If it rejects the copy, the old token stays stored and the worker keeps using it; copy again. Otherwise the next run uses the new token. If `-SetToken` asks for the token at a prompt instead of reading the clipboard, the installed worker is older than the clipboard flow: reinstall it (setup step 4) first, so a wrapped paste cannot store a cut token.
- **Revoke** (lost machine, staff change, suspicion): revoke the token at claude.ai, then `run-ai-worker.ps1 -ClearToken`. With no stored token the task stops before the worker starts, so no heartbeat is written: after 7 minutes the owner's page shows "Máy đọc AI không chạy". Queued PDFs keep waiting and nothing is charged. (Revoking at claude.ai alone, without `-ClearToken`, gives "AI tạm dừng" instead: the worker runs and `claude auth status` fails.)

## Upgrading Claude Code

1. Disable the task. Install the new pinned version for `nq-ai-worker`, check its SHA-256 and record it above.
2. Update `expectedCliVersion` in `worker-config.json`. Until both match, the worker reports `paused_version` and does not run jobs.
3. Re-run the probe steps 2–4, then re-enable the task.

## Turning it off

- Quick: set `AI_READ_MODE=off` (or `api`) and recreate the container; disable the task. Queued jobs stay in the spool and are ignored; "Bỏ" on a waiting PDF withdraws its job.
- For good: unregister the task (`Unregister-ScheduledTask "NgoQuyen AI Worker"`), clear the token, delete the firewall rule, remove the spool folder by hand. The spool is never backed up; there is nothing to restore.
