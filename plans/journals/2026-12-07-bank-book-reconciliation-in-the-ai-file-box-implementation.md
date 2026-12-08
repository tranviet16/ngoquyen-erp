---
title: "Bank book reconciliation in the AI file box: implementation"
date: 2026-12-07
summary: All five phases coded and tested; production release waits for the owner
---

# Bank book reconciliation in the AI file box: implementation

## What happened

Implemented all five phases of the "Hộp tệp AI: đối chiếu chi ngân hàng trả NCC" plan on `feat/hop-tep-ai-doi-chieu-ngan-hang`: TCVN3 decoding and bank-book layout parsing with totals and running-balance checks, the pure matcher with ordered first-match-wins description rules, the `bank_ledger` doc type and `bank_reconciliation` handoff, the owner-only report page with rule management (preview before save, checked server-side), and the Excel export route.

Checks at the end: tsc and eslint clean on the touched paths, the full unit suite passed (235 files, 2610 tests), the full integration suite passed on the session's throwaway Postgres on 5436 (54 files, 403 tests), and `risk:verify` passed with the new export route registered as P0.

## Problems worth remembering

- The 2,000 × 2,000 matcher performance test ran at about 3.1 s under load, over its 3 s budget. Profiling showed every UNC scanning the whole ledger. `ledgerWindow` now binary-searches the date window on the ledger, which is already sorted by date then id, so iteration order and tie-breaking are unchanged. It is about 5× faster (about 0.27 s), and equivalence was checked on 206 generated cases plus the real-data parity run.
- Running the unit and integration suites at the same time caused unrelated delivery integration tests to fail on a user-id unique constraint. Each suite passed when run on its own, so run them one after the other.
- The scout hook blocks every read of `node_modules`, so the Next 16 docs that AGENTS.md asks for could not be read. The new page, client components and route follow the existing local Next 16.2.10 patterns in `app/(app)/hop-tep-ai` and `app/api/hop-tep-ai/[itemId]/file`.
- Late in the session, the Git Bash tool hung on simple `grep` calls after the session's working directory moved into the plan folder. PowerShell and the dedicated Grep tool kept working.

## Decisions

- The report is rebuilt on every open and never stored. The page and the Excel file both use `getBankReconcileReport` and the shared `reconcile-view` helpers, so their totals cannot drift apart. Tests assert this on both the unit and the route level.
- The Excel export is owner-only. Everyone else, and any file not yet opened for reconciliation, gets 404 (the same rule as the file route). Every download writes an `export` audit row.

## Review fixes

`next build` passed in a worktree outside OneDrive. A code review found no authorization or data-leak gaps. It found three real defects, each fixed and each with a test that I watched fail without the fix:

- **Real date cells were rejected.** The book was read without `cellNF`, so a Ngày column of real Excel dates lost its date format and every row was skipped. The test now goes through the real read path.
- **Negative Chi rows disappeared.** TK 331 rows with a negative Chi (reversals) were dropped from every section. They are now counted and shown as a page warning.
- **Two saves could both pass the preview check.** Saves of the same preview that run at the same time both passed the check outside the transaction. Rule add, move and delete now take one advisory lock, and a save re-compares the rule order inside the transaction.

One finding was left as is: books with other titles, or a book on another sheet, are not detected. Detection by title is the plan's accepted scope.

## Next steps

- Production release only with the owner's go-ahead: back up `ngoquyen-bansao-pg`, `migrate deploy`, restart the app, then owner acceptance on the real file. This includes measuring the "under 2 seconds on VIETPC" criterion, which has not been measured yet.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
