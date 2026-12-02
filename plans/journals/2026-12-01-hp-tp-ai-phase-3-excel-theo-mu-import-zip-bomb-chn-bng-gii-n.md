---
title: "Hộp tệp AI phase 3: Excel theo mẫu import, zip bomb chặn bằng giải nén có trần"
date: 2026-12-01
summary: "Phase 3 (Excel template recognition and import handoff) implemented on feat/hop-tep-ai-excel, uncommitted; review's zip-bomb bypass and other findings fixed"
---

# Hộp tệp AI phase 3: Excel theo mẫu import, zip bomb chặn bằng giải nén có trần

## What happened

Ran `/ak-cook --auto` with no task. It resumed the active plan (`plans/261201-1051-hop-tep-ai-claude-cli`) at phase 3 on a new branch `feat/hop-tep-ai-excel`, stacked on phase 2 (PR #52).

Excel workbooks in the AI file box are now recognised by template signatures, only when the owner asks:
- `zip-guard`, then a single SheetJS read of 61 rows per sheet;
- the 7 single-file adapters' sheet names and key headers, reusing the adapters' own finders.

A match costs no AI attempt. Confirming it creates an `/admin/import` preview run inside `withInboxHandoff`. Workbooks that match nothing go to the AI as a bounded CSV summary and can only become "other".

A scout produced the signature spec and ran the adapters' current name-only finders over every real SOP file. Several real files would have matched the wrong adapter, for example:
- the supplier ledger as labour;
- the NQ finance file as "Quản lý dự án".

The proposed rules give exactly one match or none per real file.

The independent review found a Critical issue. The first zip guard only read the sizes the central directory declares. SheetJS inflates every entry regardless, so an 8 MB file that declares small sizes but unpacks to 8 GB passed and blocked the server for more than 150 s. The guard now inflates every entry with a hard cap at its declared size, checks local headers against the central directory, and rejects any data outside it. The separate `bookSheets` read is gone.

Other review findings, fixed:
- Excel "other" could be saved to project records, creating a contract and then always failing, because scans only accept PDF, JPG and PNG.
- The supplier-ledger exclusion could be bypassed by dropping the "Nhập Liệu" sheet.
- The fixed-project guard could never trigger from the UI. It now shows the file's "Công trình:" line and needs an explicit tick.
- `previewImport` (300 s) ran inside a 60 s frame, and orphan runs were left after failures.

One fix had to be fixed itself before it was safe: the first orphan-run cleanup would have deleted the run of a concurrent confirm that won. It now skips runs that an inbox row references.

The work also surfaced a real phase-2 leftover. The classify claim still excluded Excel at the database level, so the CSV path could never claim a file.

Checks:
- `tsc`, eslint, `risk:verify`, and `next build` outside OneDrive (after the fixes);
- unit 2,336, including real `SOP/` workbooks and the real `.xls` / `.csv` samples converted to `.xlsx`;
- full integration 43/44 files (one environment-gated skip), on a throwaway Postgres on 5438, since removed.

## Decisions

- **No-match state:** stays in `readError` (`EXCEL_NO_TEMPLATE`), with no new column. The server re-runs the signature check whenever the AI is asked to read an Excel file.
- **Excel "other":** summary-only.
- **Fixed-project templates:** require an explicit owner tick rather than a silent block or a silent pass.

## Next steps

- Acceptance with 10 real workbooks through the inbox, once the worker from phase 1 runs on VIETPC.
- Owner decisions: `mem_limit` for the app container; whether the cân đối template is used outside MNTC-GD1.
- Commit and open the stacked PR when the user asks. Nothing is committed yet.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
