# Phase 3 implementation report: date columns in DataGrid

Date: 2026-11-30. Status: done. Browser check on dev was not run (out of scope for this session: no dev server, no browser).

## Outcome

Every Glide DataGrid column that shows a formatted date now sorts by time. The cells still show `dd/MM/yyyy` (or `MM/yyyy`), and the edit, paste and text-filter paths are unchanged. A source-scan guard fails if a new grid column shows a formatted date without a date sort.

## Core change

- `components/data-grid/types.ts`: `DataGridColumn` gains `sortKind?: SemanticKind`.
- `components/data-grid/apply-filter-sort.ts`: `applySort` uses `colDef.sortKind ?? semanticKind(colDef.kind)`. `sortAccessor` still supplies the value when present.

## Columns fixed

| Grid | Column id(s) | Fix |
|------|--------------|-----|
| `components/vat-tu-ncc/delivery-grid.tsx` | `date` | `sortKind: "date"` |
| `app/(app)/du-an/[id]/giao-dich/giao-dich-client.tsx` | `date` | `sortKind: "date"` |
| `app/(app)/du-an/[id]/dong-tien-3-ben/dong-tien-3-ben-client.tsx` | `date` | `sortKind: "date"` |
| `app/(app)/du-an/[id]/phat-sinh/phat-sinh-client.tsx` | `date` | `sortKind: "date"` |
| `app/(app)/du-an/[id]/tien-do/tien-do-client.tsx` | `planStart`, `planEnd`, `actualStart`, `actualEnd` | `sortKind: "date"` |
| `app/(app)/du-an/[id]/nghiem-thu/nghiem-thu-client.tsx` | `planEnd`, `actualEnd` | `sortKind: "date"` |
| `app/(app)/tai-chinh/phan-loai-giao-dich/phan-loai-giao-dich-client.tsx` | `date` | `sortKind: "date"` |
| `components/tai-chinh/loan-payment-schedule.tsx` | `dueDate`, `paidDate` | `sortKind: "date"` |
| `app/(app)/vat-tu-ncc/[supplierId]/thang/thang-grid.tsx` | `monthLabel` (`MM/yyyy`) | `sortKind: "date"` |
| `app/(app)/du-an/[id]/dt-hd-tt/chi-thuc-te/chi-thuc-te-client.tsx` | `date` | `sortKind: "date"` plus `sortAccessor` reading a new hidden row field `dateIso` |
| `app/(app)/du-an/[id]/dt-hd-tt/hoa-don/hoa-don-client.tsx` | `invoiceDate` | `sortKind: "date"` plus `sortAccessor` reading a new hidden row field `invoiceDateIso` |
| `app/(app)/du-an/[id]/dt-hd-tt/thuc-te-nhap/thuc-te-nhap-client.tsx` | `date` | `sortKind: "date"` plus `sortAccessor` reading a new hidden row field `dateIso` |

In the three DT-HĐ-TT grids, the hidden ISO field is filled by `toGrid` from the service row (`r.date` / `r.invoiceDate`). It is `null` when the row only has workbook free text (`dateText` / `invoiceDateText`), so those rows sort like empty cells (last in both directions) and do not trigger the development warning. No column shows the hidden field. `onCellEdit` already returns `toGrid(result.row)`, so the field is refreshed after an edit.

The step 4 sweep (`formatDate(` / `isoToDmy(` / `toLocaleDateString` / `formatDateTime(` / `getFullYear()` across every file declaring `DataGridColumn`) found no grid beyond the 12 listed. Other grids with `kind: "date"` (ledger transaction/opening grids, journal, obligation grids, giao-dich ledger rows, demo page) already hold ISO strings and sort correctly through the `kind` mapping, so the coverage manifest needs no new entries from this phase.

## Guard test: `test/unit/data-grid-date-sort-guard.test.ts`

- Walks every `.ts` / `.tsx` file under `app/` and `components/` that contains `DataGridColumn`. It uses `fs.readdirSync` recursively, so untracked files are scanned too.
- A formatted-date field is any `field: <expression without a comma> formatDate( | formatDateTime( | isoToDmy(`, which also matches the ternary `r.date ? isoToDmy(r.date) : r.dateText`. A template literal containing `getFullYear()` (the `MM/yyyy` label) also counts.
- For each such field, it finds every object literal containing `id: "<field>"` together with `title:` and `kind:`, using brace counting so multi-line column objects are handled. Each of those objects must declare `sortKind: "date"` or `sortAccessor`. A formatted field that has no column at all is also reported, so a declaration the scanner cannot see fails loudly instead of passing silently.
- Three fixture cases pin the detector itself: the pre-fix pattern is flagged; ternary, template-label and multi-line columns are read correctly; `sortKind` or `sortAccessor` is accepted and a field with no column is reported. The real scan also asserts it found at least one file and one field, so a vacuous scan cannot pass.
- Fails on pre-change code (checked empirically without stash): `git archive HEAD app components` was extracted into a scratch directory. A copy of the guard pointed at that directory reported exactly the 17 expected violations (the 12 files and 17 columns in the table above) and no false positives. The scratch copy was then deleted.

## Unit tests: `test/unit/data-grid-sort-kind.test.ts`

- `sortKind: "date"` on `["01/12/2026","05/03/2026","15/01/2026"]` sorts ascending as 15/01, 05/03, 01/12 and descending as the exact reverse.
- `MM/yyyy`: 12/2025 < 01/2026 < 11/2026 in both directions.
- Empty date cells stay last in both directions.
- Without `sortKind`, the same values fall back to text order (01/12 first), which shows the defect being fixed.
- `sortAccessor` on the original ISO date puts a free-text row last in both directions with no `console.warn`.

## Verification

- `npx vitest run --project unit components/data-grid test/unit/data-grid-date-sort-guard.test.ts`: 1 file, 4 tests passed.
- `npx vitest run --project unit test/unit/data-grid-date-sort-guard.test.ts test/unit/data-grid-sort-kind.test.ts test/unit/data-grid-sort.test.ts test/unit/data-grid-filters.test.ts test/unit/data-grid-create-option.test.ts`: 5 files, 28 tests passed.
- `npx tsc --noEmit -p .`: clean, no errors anywhere.
- `npx eslint` on all 16 changed and new files: exit 0, no warnings.

## Left open

- The browser check on dev (project transactions, delivery slips and the loan payment schedule, across all three sort states, plus the text filter on the date column) has not been done. It belongs with the phase 8 dev pass.
- `phase-03-data-grid-date-sort.md` and `plan.md` status fields are left for the orchestrator to update.
