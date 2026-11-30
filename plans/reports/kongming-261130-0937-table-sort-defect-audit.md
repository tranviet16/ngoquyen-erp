# Table sort defect audit (independent read)

Date: 2026-11-30. Scope: shared sort core plus sampled call sites. Read-only; no code was changed.
Evidence labels: **[code]** read at file:line, **[run]** reproduced by running the comparator logic in Node or a read-only query on the dev database (`ngoquyen-dev-pg`), **[inferred]** not executed.

## TL;DR

The three-state cycle itself is correct everywhere. The defects are in what gets compared, not in the cycle. Four classes account for nearly all of the "sort is not right" experience:

1. **Dates sorted as text in 11 Glide grids** (deliveries, project transactions, cash flow, change orders, loan schedule, and others). Rows hold `dd/MM/yyyy` strings with `kind: "text"`, so the order is by day-of-month.
2. **Server-sorted lists use the database's code-point order**, which puts lowercase after uppercase and every accented Vietnamese initial (`Á`, `Đ`) after `Z`, has no natural number order, and puts empty values first on descending.
3. **Grouped tables sort contiguous runs, not groups**, so rows of one group separated by a material-group block are never compared with each other; and money columns in grouped reports never reorder the groups themselves.
4. **The comparator silently falls back to text** when a value does not parse under its declared kind, so a wrong accessor produces a plausible-looking wrong order instead of an error.

Header/accessor key mismatch, the class the caller suspected, was **not found**: all 214 literal `column=` props resolve to a key defined in the same file (pattern scan, not a type check).

## 1. Defects in the shared core

### C1. `date` kind parses with `new Date(String(v))` — `lib/table/semantic-compare.ts:22-26`

- **[run]** Input `["05/03/2026","01/12/2026","15/01/2026","20/02/2026"]`, asc, kind `date` gives `01/12, 05/03, 15/01, 20/02`. `01/12/2026` is read as 12 January (US order), `15/01/2026` is invalid, and the pair falls through to the text collator.
- **[run]** Two `Date` objects 800 ms apart compare equal, because `String(date)` drops milliseconds. `createdAt` ties then keep source order in both directions.
- **[run]** A mixed valid/invalid pair (`"2026-03-01"` vs `"n/a"`) is compared as text while valid pairs are compared as time, so the comparator is not one consistent ordering.
- Minimal correct behaviour: normalise once per value to epoch ms. Accept `Date` (`getTime()`), ISO `yyyy-MM-dd[...]`, `yyyy-MM`, and `dd/MM/yyyy[ HH:mm]` by explicit pattern. Anything else is "unparseable", sorts after valid values and before empties, and is reported in development.

### C2. `number`/`currency` fall back to the text collator — `semantic-compare.ts:28-38`

- **[run]** `["1.234.567","999.000","12.000.000","5.000"]`, asc, kind `currency` gives `1.234.567, 5.000, 12.000.000, 999.000`.
- **[run]** `[10, NaN, 5, 7]` desc puts `NaN` first, because `NaN` is neither empty nor finite and is compared as the string `"NaN"`.
- No current money accessor returns a formatted string (all sampled accessors return numbers or Decimal strings), so this is latent, not live. It is the reason a future wrong accessor will fail silently.
- Minimal correct behaviour: non-finite or unparseable values under a numeric kind are treated as empty (last in both directions) and reported in development. Never route a numeric kind to the collator.

### C3. `kind` undefined guesses numeric first — `semantic-compare.ts:28`

- **[run]** `["0012","12","012"]` are all equal, so descending does not move them. `"1e3"` and `"0x10"` sort as 1000 and 16.
- Reached by `components/data-grid/apply-filter-sort.ts:139-142` when a column id is not found, and by `cutover-review-ui.tsx:82` for every column declared without `kind` (admin import screens).
- Minimal correct behaviour: `kind` is required; text is the default only when explicitly chosen.

### C4. Text collator uses `sensitivity: "base"` — `semantic-compare.ts:6-9`

- **[run]** `["Hòa","Hoa","Hóa","hoa"]` returns the input order for both asc and desc. Names that differ only by tone or case tie, so the second and third click appear to do nothing for those rows.
- **[run]** With `numeric: true`, text values `"1.5","1.25","1.125"` sort as 5 < 25 < 125, and invoice numbers `"0001234"` and `"1234"` tie.
- Minimal correct behaviour: `sensitivity: "variant"` (or `"accent"` with a case tie-break) so the order is total and descending is the exact reverse for distinct strings. Keep `numeric: true` for codes; it is right for `VT2 < VT10`.

### C5. Grouped hook sorts contiguous runs, not groups — `components/grouped-table/use-grouped-sortable-rows.ts:23-31`

- **[code]** The loop cuts a new run whenever `groupKey` changes. Keys `[A, B, A]` with values `[9, 1, 1]` asc return `[9, 1, 1]`: the two `A` rows are in different runs and are never compared.
- This is live at two call sites (section 2, class D). `lib/table/group-sort.ts` has the correct shape (it takes real groups) but no component uses it.
- Minimal correct behaviour: bucket rows by key in first-appearance order, sort each bucket, emit buckets in order.

### C6. Server `orderBy` has no null policy and no collation — `lib/table/query-params.ts:231-256`

- **[run]** On dev (`postgres:16-alpine`, `datlocprovider = c`), `ORDER BY` text gives `Bình | DA10 | DA2 | Dung | Vũ | Zebra | an | Ánh | ânh | Đức`. Client tables give `an, Ánh, ânh, Bình, DA2, DA10, Dung, Đức, Vũ, Zebra`. The same column sorts differently depending on which table the user is in.
- **[run]** `ORDER BY x DESC` returns `NULL` first. Client tables keep empties last in both directions (`semantic-compare.ts:47-52`).
- Concrete: `/du-an?sort=endDate:desc` lists every project without an end date first; `/master-data/suppliers?sort=name:asc` lists `Đ…` and `Á…` suppliers after `V…`.
- Minimal correct behaviour: nullable sort keys emit `{ sort: dir, nulls: "last" }`; text keys sort under a Vietnamese natural collation (section 3).

### C7. Relation-count sort disagrees with the displayed count — `lib/master-data/projects/table-spec.ts:58`

- **[code]** Sort key `categories._count` becomes `{ categories: { _count: dir } }`, which counts all categories. The cell shows `_count.categories` filtered by `deletedAt: null` (`app/(app)/master-data/projects/page.tsx:29`).
- Concrete: project A has 3 live and 5 soft-deleted categories (shows 3), project B has 4 live (shows 4). Ascending returns B then A, displayed as `4, 3`.
- Minimal correct behaviour: sort in memory by the displayed value, as `/tai-chinh/vay` already does for `_pending` (`app/(app)/tai-chinh/vay/page.tsx:34-40`).

### C8. Whitelist checks use plain object lookup — `query-params.ts:57`, `:235`

- **[code]** `spec.sortable["constructor"]` is truthy, so `?sort=constructor:asc` passes the whitelist and reaches Prisma as `{ constructor: "asc" }`, which throws. **[inferred]** result is a 500 page; not executed.
- Same pattern, crashing on `.accessor` of a function: `app/(app)/admin/import/page.tsx:25`, `app/(app)/vat-tu-ncc/[supplierId]/doi-chieu/[reconciliationId]/page.tsx:94`.
- Minimal correct behaviour: `Object.hasOwn(map, col)`.

### C9. `displayOrder` reads the row by sort key — `query-params.ts:312`, `lib/table/derive-spec.ts:116-125`

- **[code]** For an `fk` column the sort key is `relation.field`, and `row["relation.field"]` is always `undefined`, so every rank is null and the sort is a no-op.
- Latent: no production spec uses `fk` with options today (only tests do). Fix or delete the `fk` branch.

### Checked and found correct

`lib/table/sort-state.ts` (cycle), `sortable-table-head.tsx`, `server-sortable-table-head.tsx` (cycle, page reset, `aria-sort`), `sort-header.tsx`, `use-table-state.ts`, stability and non-mutation in `stableSemanticSort`, tie-breakers on all seven `ResourceSpec`s, totals/footers (all sampled tables compute totals outside the sorted rows).

## 2. Defect classes at call sites

### A. Formatted date sorted as text (live, highest impact)

Rows are built with `formatDate(...)` (`lib/utils/format.ts:21,71`, `dd/MM/yyyy`) and the column is `kind: "text"`. **[run]** order is by day-of-month.

| File:line (column) | Row field built at |
|---|---|
| `components/vat-tu-ncc/delivery-grid.tsx:161` | `:147` |
| `app/(app)/du-an/[id]/giao-dich/giao-dich-client.tsx:228` | `:178` |
| `app/(app)/du-an/[id]/dong-tien-3-ben/dong-tien-3-ben-client.tsx:148` | `:137` |
| `app/(app)/du-an/[id]/phat-sinh/phat-sinh-client.tsx:233` | `:222` |
| `app/(app)/du-an/[id]/tien-do/tien-do-client.tsx:184-187` | `:150-153` |
| `app/(app)/du-an/[id]/nghiem-thu/nghiem-thu-client.tsx:185-186` | `:146-147` |
| `app/(app)/tai-chinh/phan-loai-giao-dich/phan-loai-giao-dich-client.tsx:60` | `:51` |
| `components/tai-chinh/loan-payment-schedule.tsx:85`, `:89` | `:73`, `:77` |
| `app/(app)/vat-tu-ncc/[supplierId]/thang/thang-grid.tsx:51` | `:44` (`MM/yyyy`; **[run]** `12/2025` sorts after `11/2026`) |

Not verified: `dt-hd-tt/chi-thuc-te-client.tsx:111`, `hoa-don-client.tsx:116`, `thuc-te-nhap-client.tsx:103` are also `kind: "text"` date columns; I did not confirm their stored string format.

### B. Server-sorted text, nulls and enum codes (live)

- Code-point text order and nulls-first on desc (C6): all `DataTable` + `resourceSpec` lists — `app/(app)/du-an/page.tsx:48`, `master-data/{suppliers,items,projects,entities,contractors}/page.tsx`, `app/(app)/tai-chinh/vay/page.tsx:22`.
- `lib/tai-chinh/journal-service.ts:82-86`: `group` sorts by raw `entryType`/`costBehavior` codes, `category` and `description` by code-point order, while `source` in the same table (`:110-120`) sorts in memory with the Vietnamese collator. One table, two orderings.
- Count mismatch (C7): `master-data/projects`.

### C. Sort appears dead in grouped reports (live, behavioural)

The grouped hook only reorders rows inside a group; group order never changes.

- `components/ledger/detail-report-table.tsx:157-161`: group is (entity, supplier). Most groups hold one or two project rows, so clicking `Cuối kỳ` changes almost nothing. `Chủ thể` and the supplier column are plain `<th>` (`:177-185`).
- Same shape: `components/tai-chinh/obligation-report-table.tsx:51-55`, `components/sl-dt/sortable-doanh-thu-report-table.tsx:44`, `sortable-san-luong-report-table.tsx:40`, `app/(app)/sl-dt/chi-tieu/chi-tieu-client.tsx:102`, `tien-do-nop-tien/payment-plan-client.tsx:35`, `tien-do-xd/tien-do-xd-client.tsx:25`, `du-an/[id]/du-toan/du-toan-client.tsx:202`, `du-toan-dieu-chinh-client.tsx:113`.
- `app/(app)/cong-no-vt/tong-hop-cong-trinh/project-debt-pivot-table.tsx:49-55` already does the better thing: money columns sort groups by group total and children within the group.

### D. Fragmented sort from non-contiguous groups (live)

- `app/(app)/du-an/[id]/can-doi-vat-tu/can-doi-vat-tu-client.tsx:641-645`: key is `category + ("ungrouped" | material:N)`. `groupedRows` (`:605-625`) pulls material-group members together at the first member's position, which splits the category's ungrouped rows into separate runs. Input: ungrouped A (9), material block, ungrouped B (1); ascending leaves A above B.
- `app/(app)/du-an/[id]/dinh-muc/dinh-muc-client.tsx:212-216` with `presentationRows` (`:193-211`): same construction, same result.

### E. Tables with no sorting at all

`app/(app)/du-an/[id]/cong-no/cong-no-client.tsx`, `du-an/[id]/hop-dong/hop-dong-client.tsx`, `hop-dong/hoa-don-cdt/hoa-don-cdt-client.tsx`, `hop-dong/[contractId]/contract-{scan-section,source-lists,unfulfilled-section}.tsx`, `du-an/[id]/dt-hd-tt/anh-xa/anh-xa-{key-table,orphans,source-lines}.tsx`, `components/du-an/dt-hd-tt/{dt-hd-screen,dt-hd-screen-part-b,dt-hd-screen-block,hd-tt-screen-table,tong-quan-view}.tsx`. The `dt-hd-tt` screens are fixed-layout reports and are probably intentionally unsorted; the debt and contract lists are flat lists.

### Classes looked for and not found

- **Key mismatch → silent no-op**: none. 214 literal `column=` props across 38 files all match a key in the same file (pattern scan); dynamic keys in `debt-matrix.tsx:72,82,145,158`, `tong-hop-client.tsx:100,198,206`, `detail-report-table.tsx:76,197,201` are built from the same expression on both sides.
- **Totals sorted with rows**: none in the sampled money tables.
- **Page-only client sorting**: `LegacyDataTable` (`components/data-table.tsx:74-98`) would do this, but every production `DataTable` passes `resourceSpec`.
- **Wrong kind on money columns**: none. Decimal strings (`round-detail-client.tsx:194-198`, `detail-report-table.tsx:76`) parse correctly.

## 3. Recommended fix architecture

Smallest set of changes that removes classes A–D and makes C1–C4 impossible to hit silently. Ordered by value.

1. **Strict comparator with a per-kind normaliser** (`semantic-compare.ts`). One `toSortValue(kind, raw)` returning a number, a string, or "empty"; explicit date patterns including `dd/MM/yyyy`; no cross-kind fallback; `kind` required; development-only `console.error` once per column on the first unparseable non-empty value. This fixes C1–C4 and turns every future wrong accessor into a visible error.
   - Depends most on: every date string in the app being one of the four accepted shapes. Fails first on a free-text date column (possibly the three unverified `dt-hd-tt` columns).
2. **`sortKind` on `DataGridColumn`** (`components/data-grid/types.ts`, `apply-filter-sort.ts:113-127`). The cell `kind` stays `"text"` for rendering; `sortKind: "date"` drives the comparator. Set it at the 11 sites in class A. Combined with item 1 this is a one-line change per site.
   - Depends most on: display format staying `dd/MM/yyyy`. The cleaner alternative, storing ISO in the row and formatting in `format`, also repairs the date filter but touches edit and paste paths in each grid.
3. **Bucket-based grouped sort with optional group ordering** (`use-grouped-sortable-rows.ts`). Bucket by key; accept an optional `groupValue(rows, column)` so money columns can order groups by subtotal as the pivot table does. Fixes D outright; fixes C once call sites pass `groupValue`.
   - Depends most on: the owner wanting groups to move. This is a product decision; default recommendation is yes for money columns, no for name columns. It fails first on the SL-DT reports, where phase/group order mirrors a paper form.
4. **Server ordering parity** (`query-params.ts`). Add `nulls: "last"` for keys flagged nullable in the spec, use `Object.hasOwn`, and pick one of:
   - (a) *Recommended:* sort text, select and computed keys in memory with the shared comparator, reusing the existing `displayOrder`/`_pending` path. Depends most on these lists staying small (a few thousand rows); fails first on `items`.
   - (b) An ICU collation on the sorted text columns. **[run]** dev has 908 ICU collations and `"vi-x-icu"` orders `an | Ánh | ânh | Bình | … | Dung | Đức | Vũ`; natural number order needs a custom `vi-u-kn-true` collation. Depends most on production being the same image and on a raw-SQL migration Prisma will not model; fails first on unique indexes and on any query comparing the column across collations.
5. **Typed header keys** (`use-sortable-rows.ts`, `sortable-table-head.tsx`). Make the hook generic over the column record and return `headProps(column: keyof C)`. Cheap, but it prevents a class that does not currently occur, so do it last.
6. **Guardrail tests.** Property tests on the comparator (antisymmetry, transitivity over mixed inputs, empties last, desc is the reverse of asc for distinct values); a unit test for the bucket sort with interleaved keys; one source-scan test that fails when a grid row field is assigned from `formatDate(` while its column has no `sortKind`.

Stays per call site: the accessor and kind for each column, `sortKind` on the 11 grids, `groupValue` where groups should move, and adding sort to the flat lists in class E.

What to avoid: a heuristic in the comparator that guesses "this text looks like a date"; it would fix class A with no call-site edits but re-creates the silent-guess behaviour that caused C1–C3. Also avoid changing the cycle or the header components; they are correct.

## Assumptions

- Production Postgres has the same locale as dev (same `postgres:16-alpine` image seen running for both). Confidence medium; a different `initdb` locale would shrink C6 to the nulls and natural-order parts.
- "Sort is not working well" refers mainly to date order in the grids and name order in the lists. Confidence medium; it is the owner's wording, not a reproduction. Class C is the other likely reading.
- Master-data lists are small enough to sort in memory. Confidence medium; not counted.

## Unresolved questions

1. Which screens did the owner have in mind? One example would rank classes A, B and C.
2. In grouped reports, should a money-column sort reorder the groups by subtotal, or only the rows inside each group?
3. What string format do the three `dt-hd-tt` date columns store?
4. Should the flat lists in class E become sortable as part of this work?

Status: DONE_WITH_CONCERNS
Summary: The cycle is sound; the live defects are text-sorted dates in 11 grids, code-point and nulls-first ordering on server-sorted lists, and run-based grouped sorting, all traceable to a comparator and helpers that fall back silently.
