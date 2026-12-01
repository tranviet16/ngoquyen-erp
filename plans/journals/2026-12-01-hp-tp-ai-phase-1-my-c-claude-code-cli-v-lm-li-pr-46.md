---
title: "Hộp tệp AI phase 1: máy đọc Claude Code CLI và làm lại PR #46"
date: 2026-12-01
summary: "Phase 1 code (app spool queue + Windows worker) done and verified, uncommitted; owner's machine gate 1.0 pending"
---

# Hộp tệp AI phase 1: máy đọc Claude Code CLI và làm lại PR #46

## What happened

Ran `/ak-cook --auto` on `plans/261201-1051-hop-tep-ai-claude-cli`. Merged `main` into `feat/nhap-hoa-don-pdf-ai` (clean), then built phase 1: the PR #46 invoice reader gets `AI_READ_MODE=off|cli|api`, owner-only reads (`AI_OWNER_USER_ID`, active admin, checked on every use), and a spool-folder channel to a Windows worker that runs Claude Code CLI on the owner's seat.

- App: `lib/ai-spool/*` (paths with job-name regex, lstat-checked store, advisory-lock ingest, structured-field classifier, worker status, `pdf-lib` page count), `invoice-pdf-cli-queue.ts` (`.tmp` → claim → rename with refund, ingest by claim-time compare-and-set, audits `extract` / `ai_refund` / `ai_result`), owner poller every 5 s, "Đang chờ máy đọc" instead of "kẹt" while a job is alive.
- Worker: `scripts/ai-worker/` (`worker-core.mjs` pure flags/validation/classification/pause, `worker-job.mjs`, `worker-spool.mjs`, `ai-worker.mjs` loop with heartbeat and lock, PowerShell installer and DPAPI launcher, machine probe). One `cli-signals.json` shared by both sides, with a parity test over 21 synthetic fixtures.
- An independent review found an installer that skipped `worker-spool.mjs` (the installed worker would not start) and results that could pin a row forever (NUL in jsonb, oversized or linked `result.json`, discard refused while `done/` existed). Both fixed with tests; the job step was moved into `worker-job.mjs` so the crash/quarantine/cleanup paths are tested.

Checks: tsc, eslint, unit 2,268, invoice integration 25/25 on a throwaway Postgres (5438), full integration 39/40 (the mapping file deadlocked and timed out only while `next build` ran in parallel; alone 11/11), risk:verify, `next build` in a worktree outside OneDrive.

## Decisions

- Infra failures publish `infra` so the app refunds; a document that causes a second infra failure within 24 h is quarantined (the plan's per-job `.pauses` could never exceed 1 under that design).
- `is_error` with another HTTP status (5xx, 529) is `unknown/api_error`, charged as the plan says; making outages free is a one-line `cli-signals.json` change for the owner to decide.
- CLI prompt has its own version (`hd-dau-vao-v1+cli-1`); the API prompt and its version are unchanged.

## Next steps

- Owner: step 1.0 on VIETPC (worker account, spool folder, pinned `claude.exe` and Node with hashes, installer, `setup-token`, probe) per `docs/operations/ai-worker.md`; record `reports/probe-may-vietpc.md`.
- Then acceptance with the real worker, merge PR #46, release per `deploy.md`.
- Phases 2–7 wait on that gate (the plan stops and re-plans if the spool mount fails, and stops on a terms problem).
- Nothing is committed yet.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
