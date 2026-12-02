---
title: "Hop tep AI phase 6: acceptance records into the project tab"
date: 2026-12-01
summary: "Phase 6 acceptance records: one-transaction commit, crew-side amounts and SL-DT claim corrected after review"
---

# Hop tep AI phase 6: acceptance records into the project tab

## What happened

Phase 6 of `plans/261201-1051-hop-tep-ai-claude-cli`, on `feat/hop-tep-ai-nghiem-thu`, stacked on phase 5. This is part of the `--auto` run through the remaining phases.

Acceptance records in the AI file box now become `ProjectAcceptance` rows:
- The owner confirms the project. The worker (opus) copies the record as printed strings.
- The review page assigns a project category to each line, maps the printed verdict, and requires both amounts.
- Saving writes the whole record in one `withInboxHandoff` transaction. It takes a per-project advisory lock, checks the project and categories, and recomputes the duplicate check against the owner's ticks.
- The row data was extracted into `lib/du-an/acceptance-create-data.ts`. A new regression test for `createAcceptance` was written first and stayed green before and after the extraction.

The review found no Critical issue, one High and five Medium:
- **H1:** the confirmed counterparty was ignored, so a crew (đội) record's value would be pre-filled as the CĐT amount and flow into the contract page's CĐT figures. Crew records now pre-fill the internal amount, and the CĐT amount must be typed.
- **M1:** "Chưa đạt" and "Ko đạt" were read as pass. They are now read as fail.
- **M2:** the under-lock recheck is now tested deterministically, along with a deleted category or project and the 100-line limit.
- **M3:** duplicates are now matched across categories.
- **M4:** the review page can add lines. A new "keep as summary only" action covers records with no usable lines.
- **M5:** the plan and the first draft claimed acceptances feed SL-DT. They do not (the view was dropped in migration `20260506150000`), so those claims were removed from the page, the docs and the revalidation.

The review also exposed an existing bug: editing an acceptance on the Nghiệm thu tab erased its date, fix request and note, which would have erased the inbox trace. Both the grid and the dialog now carry those fields over.

Lesson: several phase 5 fixes (locked-row check, module release, decimal limits, line-numbered messages) had to be re-applied here. The next phase should start from that checklist.

Checks:
- `tsc`, eslint, unit tests, `risk:verify`;
- integration: the full suite 47/48 files (342 tests);
- `next build` outside OneDrive.

## Next steps

- Phase 7 (estimates): apply the phase 5/6 checklist from the start.
- Owner questions:
  - Should "Không đạt" lines count in CĐT totals?
  - Are printed amounts before or after VAT?
  - Should crew records go through this flow?
- Acceptance with real records waits on the VIETPC worker.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
