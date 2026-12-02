---
title: "Hộp tệp AI phase 4: bản scan hợp đồng vào hồ sơ dự án"
date: 2026-12-01
summary: Phase 4 (contract scans to project contracts) implemented on feat/hop-tep-ai-hop-dong; review findings fixed
---

# Hộp tệp AI phase 4: bản scan hợp đồng vào hồ sơ dự án

## What happened

Phase 4 of `plans/261201-1051-hop-tep-ai-claude-cli`, on `feat/hop-tep-ai-hop-dong`, stacked on phase 3. The user asked to run the remaining plan phase by phase with `--auto`.

Contract scans in the AI file box now attach to a project contract:
- `contract-rank.ts` ranks the project's contracts with no AI attempt. It looks at the confirmed supplier, crew or project owner (or the printed party name), then the contract number in the record name, then the signing date.
- The card offers the top 3, "Khác…", or a new record prefilled from the reading. Amounts never come from the AI.
- Choosing or creating a record runs inside `withInboxHandoff` (`contract_scan`), so concurrent "create new" clicks make one record.

The attach step was extracted from phase 2's "Lưu vào hồ sơ dự án" into `inbox-scan-attach.ts` and is shared by both flows. It is retry-safe under the inbox row lock; "Gắn tệp lại" never creates a record.

The review found no Critical issue and three Medium ones:
- **M1:** the attach step's reuse of an "earlier" scan by name and size was safe in phase 2, where the target was always a brand-new record. With existing contracts as targets, it could silently adopt someone else's manual scan. Adoption now requires the owner as uploader and a time at or after the confirmation.
- **M2:** an attach failure was swallowed without a log.
- **M3:** a contract choice survived a project change in the UI.

Also fixed: only real dates are prefilled, a new record is schema-checked before the frame, a racing second confirm gets the right message, and the owner-side party matches.

Checks:
- `tsc`, eslint, unit tests;
- integration: the full suite 44/45 files (316 tests), then the inbox files 48/48 after the fixes;
- `risk:verify`, and `next build` outside OneDrive after the fixes.

## Next steps

- Phase 5 (delivery slips), then 6 and 7, each on its own stacked branch and PR.
- Acceptance with real files waits on the VIETPC worker.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
