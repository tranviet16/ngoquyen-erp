---
title: "Hộp tệp AI phase 2: inbox, phân loại và bàn giao, xếp chồng lên PR #46"
date: 2026-12-01
summary: "Phase 2 of the AI file box implemented on feat/hop-tep-ai (uncommitted); review findings fixed; real-worker acceptance waits on phase 1's machine gate"
---

# Hộp tệp AI phase 2: inbox, phân loại và bàn giao, xếp chồng lên PR #46

## What happened

Started phase 2 of `plans/261201-1051-hop-tep-ai-claude-cli` on `feat/hop-tep-ai`, stacked on `feat/nhap-hoa-don-pdf-ai` (PR #46, phase 1). The AI file box is built:

- **Data:** table `ai_inbox_files` (migration `20261201120000_hop_tep_ai`, CHECKs per status, partial unique on uploader + sha). The new module key `hop-tep-ai` is registered as `development`.
- **Upload:** staff upload, their files deduplicated per uploader; Excel is stored, never opened.
- **Classification:** the owner sends a batch to the CLI worker (`sonnet`, PDFs cut to 5 pages). `proposal-resolve.ts` drops ids outside the candidates and keeps the project a question unless the uploader's hint equals the AI's choice and the uploader can view it.
- **Confirm card:** routes invoices to PR #46's "Nhập từ PDF"; other types keep a summary that can be saved to project records.
- **`withInboxHandoff`:** row lock, state check, first write `handed_off`, 60 s transaction under the owner's user context, `commit_failed` audit.
- **Shared steps:** queueing and the ingest loop moved to `lib/ai-spool/queue-job.ts` and `ingest-loop.ts`; the phase 1 invoice queue uses them (invoice tests unchanged and green). `contractFields` moved to `lib/du-an/contract-fields.ts`.

The scout's key finding: a module with no `module_availability` row fails closed and cannot even be released from the admin UI, so the migration must insert the row. The lib "use server" entrypoint test only sees git-tracked files, so new files were marked intent-to-add to make it check them.

The independent review found 0 Critical, 1 High and 4 Medium:
- the owner list capped at 500 rows, letting pending files fall off;
- an orphan invoice PDF when the handoff is refused after the PDF was saved;
- stuck reading files that could not be re-read from the UI;
- a counterparty role the owner could not correct;
- a confirm/claim race for detailed reads.

All five are fixed with tests, plus most of the Lows. One of the review's questions also exposed a gap: invoice results queued from the inbox were only collected on that project's page. `syncInboxJobs` now collects them too.

Checks:
- tsc, eslint, and unit tests (2,299);
- integration: inbox 32/32 and invoice/contract 31/31 on a throwaway Postgres (5438, removed); the full suite (42/43, one environment-gated skip) before the fixes;
- `risk:verify`;
- `next build` outside OneDrive, before and after the fixes.

## Decisions

- **Batch notification:** a batch is one person's uploads with no gap of 10 minutes or more; the first file notifies the owner. No batch column.
- **Orphan cleanup:** an orphan PDF is discarded only by a single compare-and-set: still pending, never read, and referenced by no inbox row. A parallel confirm may have linked to the same PDF through content dedup, which this protects.
- **Detailed-read types (phases 5–7):** confirming stores `confirmed` and queues the detailed read. The claim is pinned to that exact confirmation.

## Next steps

- Acceptance with the real worker: 10 mixed files, including a large JPEG. This waits on phase 1's machine gate 1.0.
- Owner decision: retention of handed-off and discarded files.
- Commit and open the stacked PR when the user asks. Nothing is committed yet.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
