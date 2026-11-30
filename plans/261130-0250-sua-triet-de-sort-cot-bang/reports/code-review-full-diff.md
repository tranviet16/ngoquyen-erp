# Code review: full diff of fix/sua-triet-de-sort-cot-bang compared with main

Date: 2026-11-30. Scope: 70 modified files, 23 new source and test files, about 1,800 lines added and 680 removed (ignoring line-ending-only changes and plans/). The review checked the code against the "Table Sorting Contract" in docs/code-standards.md.

## Checks run

- `npx vitest run --project unit` on the 21 test files for sorting (lib/table, the new lib tests, test/unit sort, navigation, guard and print-view tests): 286 of 286 passed.
- `npx tsc --noEmit`: clean.
- `npx eslint` on every changed and new .ts/.tsx file: clean.
- A scratch reproduction of finding 1 used the real `sortGroupedRows` and `materialBlockSortColumn`. The full `npm test`, the build, and a browser check were not run.

## Findings

### 1. Important: in Cân đối vật tư, hidden material-group blocks put sorted columns visibly out of order

- Where: `app/(app)/du-an/[id]/can-doi-vat-tu/can-doi-vat-tu-client.tsx:635-657` (sort columns and group path), `:939` (the "Nhóm thay thế" label row is only rendered when `mode === "tt-dt"`), and `lib/du-an/grouped-report-sort.ts:59-67` (`materialBlockSortColumn` turns every text column into a block-label column). The test `lib/du-an/__tests__/grouped-report-sort.test.ts:148-152` asserts the wrong order, with "Cát vàng" before "Cát mịn" in ascending order.
- Failing scenario: a hạng mục has material group 7 = {Cát vàng, HĐ 50tr; Cát đen, HĐ 40tr} plus an ungrouped Đá 1x2 with HĐ 60tr. The user is in the default mode "Lấy hóa đơn", where no block label row is shown.
  - Sorting "Tên vật tư" ascending shows `Cát vàng, Cát đen, Đá 1x2`.
  - Sorting "Hóa đơn đã lấy" descending shows `50, 40, 60`.
  - The scratch script reproduced both results.
  - The "TT vs HĐ" mode behaves the same way.
  - In "Thi công vs DT" the block is placed by its first source member's item name, not by the group name its label row shows.
- Why it matters: the contract says text columns keep groups in place and sort rows inside them. `groupLevel` is reserved for a column that shows the group's label, and the item code, name, unit and status columns are not such a column. In two of the three modes the user cannot see that a block exists, so the column just looks unsorted.
- Suggested fix: use the block as a sort unit only in modes that render its label row, and use the path `[category]` with a plain row sort in "hd" and "tt-hd". If blocks must stay whole in every mode, render the label row in every mode. On text columns, also place a block by its smallest member (ascending) or largest member (descending) and sort the members inside it, instead of using the first source row. Update the test expectations to match.

### 2. Minor (grows with data): sorting text columns in memory loads whole tables on common views

- Where: `lib/tai-chinh/journal-service.ts:121-145`, plus `lib/table/query-params.ts:223-227` and `:392-405` (`resolveSort` together with `buildListArgs`).
- Failing scenario 1: on Phân loại chi phí with no filters, sorting by Nhóm, Loại cụ thể, Nội dung or Nguồn loads every journal entry, with three relation includes, on every request. Every pagination click repeats the load.
  - `listJournalEntries` is a `"use server"` action, so any client can call it, and it puts no limit on `pageSize`.
  - Before this change only "Nguồn" behaved this way.
- Failing scenario 2: the default view (no `?sort`) of Danh mục vật tư (`code asc`), Nhà cung cấp and Đội thi công (`name asc`) now loads the whole table on every visit. The reason is that `hasDisplayOrderSort` now also counts `defaultSort`. Before, these views were paged in the database.
- The contract allows sorting in memory, so this is not a contract breach, but nothing bounds it.
- Suggested fix: sort in two phases with exactly the same order.
  1. Load only `id` plus the sort value, with the same `where`.
  2. Sort with `stableSemanticSort` and cut the page of ids.
  3. Run `findMany({ where: { id: { in: pageIds } }, include })` and reorder the results by the page ids.
  
  This keeps the semantic order and drops most of the payload. Also clamp `pageSize` inside the server action. Measure row counts on the dev copy before deciding how urgent this is.

### 3. Minor: the Tổng quan "Đầu mối vượt dự toán" table sorts its two slices separately

- Where: `components/du-an/dt-hd-tt/tong-quan-view.tsx:98-101` and `components/du-an/dt-hd-tt/tong-quan-over-budget-table.tsx:40-41`.
- Failing scenario: with 8 over-budget đầu mối, sorting "Đầu mối" ascending shows the first 5 sorted A to Z, then the "Xem thêm" section repeats a second A to Z run for the other 3. That breaks the contract rule "Sort the complete nested source before applying any display slice".
- The author documents this as intended, so that the 5 most over-budget entries are always the visible ones. It needs an owner decision.
- Suggested fix, if the contract wins: sort the full list once, then slice it into the first 5 and "Xem thêm".

### 4. Minor (latent): the date-sort guard accepts `formatDateTime`, but the comparator cannot parse its output

- Where: `test/unit/data-grid-date-sort-guard.test.ts:16,19` and `lib/table/semantic-compare.ts:31`.
- Failing scenario: `formatDateTime` in the vi-VN locale produces `"14:30 05/03/2026"` (checked with Node ICU). `DMY_PATTERN` only accepts the date first. A future grid that adds `sortKind: "date"` to a `formatDateTime` field, as the guard advises, would see every value treated as invalid. Its sort would do nothing and only log warnings.
- The docs also promise `dd/MM/yyyy HH:mm`, but the app's formatter never produces that format. No grid uses `formatDateTime` today, so nothing is broken in production yet.
- Suggested fix: make the guard require `sortAccessor` (the raw value) for `formatDateTime` fields, or teach the parser to accept `HH:mm dd/MM/yyyy`.

### 5. Minor: Phần I rows in DT-TT use the row index as React key after sorting

- Where: `components/du-an/dt-hd-tt/dt-tt-screen.tsx:79` (`key={`${g.groupCodeId}-${i}`}`).
- Failing scenario: now that rows reorder inside a group, React reuses `<tr>` elements by position instead of by row. These rows hold no state today, so nothing visible breaks. Any future input, focus or anchor in these rows would follow the position instead of the row.
- Suggested fix: add a stable key to `PhanIRow` (for example the DT line key, or a group-only marker) and use it.

## Verified as not regressed

- Authorization and filter rules are kept. The du-an list keeps `id in viewable ids` and `deletedAt: null` in the same `where` for both the rows and `count`. Every master-data page and Vay keeps `deletedAt: null`.
- Paging in memory loads rows in `id asc` order, so ties are deterministic and pages have no duplicates or gaps. The cut uses the same page and page size, and `count` uses the same `where`. Page-reset-on-sort-change is still in `use-table-state.ts:38`.
- `Object.hasOwn` is used for URL sort keys in `parseSort`, `resolveSort`, the admin import page, the reconciliation page and the journal service.
- Nullable date keys (`startDate` and `endDate` on Project) use `nulls: "last"`. The Loan date and money columns are NOT NULL in the schema, so they need no null rule.
- Server/client boundaries hold: `SourceListTable` and `OverBudgetSortableTable` receive only data that can be serialized. The new `"use client"` files are only imported from client trees or receive plain props.
- Hooks are called before every early return (`OrphanAliases`, `ObligationReportTable`, `DetailReportTable`, the cutover `DataTable`). The memo dependencies are stable or memoized, so no render loops.
- Moving to the next row follows the on-screen order. The target is fixed before the save starts (`hd-tt-screen.tsx` `commit` → `nextEditKey`; `anh-xa-client.tsx` `advanceFrom` uses the `listKeys` of the render in which the user clicked).
- Subtotals, totals and footers are unchanged. They are still computed from unsorted or server data (Cân đối, Định mức NHÓM rows, Obligation, Ledger, SL-DT `placeSortedLots`, HĐ-TT `tfoot`).
- The formats behind every new `sortKind: "date"` grid column parse correctly: `formatDate` gives `dd/MM/yyyy`, `thang-grid` gives `MM/yyyy`, and the DT-HĐ-TT entry grids sort on the raw ISO date through `sortAccessor`.

## Open questions

- Does the owner accept the split sort on the Tổng quan over-budget table (finding 3)?
- How many rows do `journalEntry` and `item` have on the dev copy? The answer decides whether finding 2 should block the release.
