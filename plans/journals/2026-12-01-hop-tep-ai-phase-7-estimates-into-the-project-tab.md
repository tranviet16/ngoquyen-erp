---
title: "Hop tep AI phase 7: estimates into the project tab"
date: 2026-12-01
summary: "Phase 7 estimates: one-transaction append, category-code duplicate ticks, long-estimate routing; all phases code-complete"
---

# Hop tep AI phase 7: estimates into the project tab

## What happened

Phase 7 of `plans/261201-1051-hop-tep-ai-claude-cli`, on `feat/hop-tep-ai-du-toan`, stacked on phase 6. This finishes the `--auto` run through all seven phases.

Estimates in the AI file box now add `ProjectEstimate` rows:
- The worker (opus) copies up to 300 lines, grouped under their printed group.
- The owner assigns a category and code to each line.
- The server always computes the total as qty × price.
- When the project already has rows, the owner must tick that the new lines are added, not replacing.
- `createEstimate` now uses the shared `estimate-create-data.ts`.

The phase 5/6 checklist was applied from the start: the locked-row check, the module release check, line-numbered messages, add/remove lines, and keep-as-summary.

The review still found two High issues:
- **H2 was a real data-integrity gap.** Định mức, Dự toán điều chỉnh and Cân đối VT join actuals and change orders to estimate rows on `(project, category, code)`. Duplicate pairs are therefore double-counted, even though the database does not enforce uniqueness. Repeated pairs in the batch, and pairs that already exist, now need a tick each. Both checks are recomputed under the per-project lock, and a change rolls back and returns to the page instead of throwing.
- **H1:** a 300-line opus read probably exceeds the worker's $1 / 300 s caps. The 300-line limit comes from the accepted plan, so it stays until the owner measures a real read. The extraction was compacted, and every too-long failure now points to the workbook import.

Also fixed:
- split VL / NC / MTC price columns (`costKind`);
- supplier quotations were being classified as estimates (classify prompt v2);
- a rounding-aware arithmetic tolerance;
- column limits on the page;
- race tests that slept 1.5 s; they now wait for a real lock waiter in `pg_locks`.

Checks:
- `tsc`, eslint, unit tests (217 files), `risk:verify`;
- integration: the full suite 48/49 files (353 tests);
- `next build` outside OneDrive.

## Next steps

All seven phases are code-complete as stacked PRs, #46 → #52 → #53 → #54 → #55 → #56 → phase 7. Everything left needs the owner and VIETPC:
- gate 1.0;
- acceptance with real documents;
- one real 300-line estimate read, to decide the line limit;
- the open questions listed in each phase file.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
