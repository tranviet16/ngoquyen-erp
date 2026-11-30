# Phase 4 implementation report: server sort parity

Date: 2026-11-30. Status: done. The browser check on dev was not run, because this session had no dev server and no browser. The phase file and plan status were left for the orchestrator to update.

## Outcome

Server-sorted paginated lists now give the same order as client tables:

- Text, select and computed sort keys sort in memory through one shared helper. It uses the Vietnamese natural collator from `semantic-compare.ts`, and empty values stay last in both directions.
- Number and date keys stay in the database. Nullable ones get `{ sort, nulls: "last" }`.
- Every whitelist lookup uses `Object.hasOwn`. `?sort=constructor:asc` and `?sort=__proto__:desc` fall back to the default sort, where before they caused a Prisma validation error (a 500 page).
- Counts are unchanged: `count({ where })` is still a separate database query.

## Shared helper (`lib/table/query-params.ts`)

- `buildListArgs(state, spec, computed?)` returns the findMany args. For database keys these are the same as `buildPrismaArgs`. For memory keys it loads every row matching `where` in the spec's tie-breaker order (falling back to `id asc` when the spec has none), with `skip`/`take` set to undefined.
- `applyDisplayOrderPage(rows, state, spec, computed?)` extends the old helper. It sorts the loaded rows by the displayed value and cuts the page. When the database already sorted and paged the rows, it returns them unchanged. The active sort is the explicit sort or `defaultSort`, so a default text sort such as the supplier name is also sorted in memory.
- `sortRowsPage(rows, accessor, dir, kind, page, pageSize)` is the sort-then-slice core. `applyDisplayOrderPage` and `journal-service.ts` both use it.
- `ComputedSorts<T>` holds the accessor and kind for virtual keys (`_pending`, `categories._count`).
- `buildOrderBy` emits `nulls: "last"` for keys listed in the new `ResourceSpec.nullableSortKeys`. Two duplicate nested-orderBy builders were merged into one.
- Each page now makes two calls (`buildListArgs`, `applyDisplayOrderPage`) and no longer has its own `displaySort ? … : …` branch.

## Prisma null policy (checked, not assumed)

I ran a probe against Prisma 7.8 with the adapter pointed at a closed port, so no database was reached:

- `{ endDate: { sort, nulls: "last" } }` on a nullable column passes validation. It then fails only on the connection.
- The same shape on NOT NULL `createdAt` or `loanContract.startDate` throws `PrismaClientValidationError: Expected SortOrder, provided Object`.
- `{ constructor: "asc" }` throws `Unknown argument constructor`.

Because of this, nullable keys are declared per spec instead of being added to every key. A second probe ran every `buildListArgs` output for every sortable key, in both directions, plus `constructor` and `__proto__`, across all 7 specs. That is 112 cases, with 0 validation failures.

## Per-list strategy

Dev row counts are from `ngoquyen-dev-pg` (read-only). "Live" means `deletedAt IS NULL`.

| List | In memory (all matching rows loaded) | Database | Dev rows (live / total) |
|------|---------------------------------------|----------|-------------------------|
| `/du-an` | code, name, ownerInvestor (text); status (select) | startDate, endDate (`nulls: "last"`); default createdAt | 12 / 13 projects |
| `/master-data/suppliers` | name (also the default), taxCode, phone, address; kind (select) | none | 50 / 50 |
| `/master-data/items` | code (also the default), name, unit; type (select) | none | 135 / 135 |
| `/master-data/projects` | code, name, ownerInvestor; status; `categories._count` (computed) | default createdAt | 12 / 13 projects; 6 categories |
| `/master-data/entities` | name, note; type (select) | default createdAt | 3 / 3 |
| `/master-data/contractors` | name (also the default), leader, contact | none | 0 / 0 |
| `/tai-chinh/vay` | lenderName; paymentSchedule, status (select); `_pending` (computed) | principalVnd, interestRatePct, startDate, endDate (all NOT NULL, so no null policy); default startDate | 0 / 0 |
| `/tai-chinh/phan-loai-chi-phi` (`journal-service.ts`) | group, category, description, source | date, amountVnd (NOT NULL) | 0 / 0 journal entries |

Dev spot check, using the real helper and spec on the 50 dev supplier names: initials come out as `A B C Đ H K M N Ô P Q S T V X`. Database code-point order gives `A B C H K M N P Q S T V X Ô Đ`. Pages 1–3 hold 20+20+10 rows, with 50 unique and no overlap. On dev, all 12 live projects have NULL `startDate` and NULL `endDate`, so the `/du-an` null policy cannot be seen in the dev UI. It is covered by unit tests and the validator probe.

## C7: project category count

`PROJECT_COMPUTED_SORTS` in `lib/master-data/projects/table-spec.ts` sorts `categories._count` in memory from `row._count.categories`. That is the live-only count the page includes (`where: { deletedAt: null }`) and the cell shows. A relation-count orderBy (`{ categories: { _count } }`) cannot filter out deleted categories, so it is no longer used for this key. The URL key stays `categories._count`, because `projects-client.tsx` (not owned by this phase) sends it.

## C9: `fk` branch, fixed rather than removed

- `derive-spec.ts` now builds `displayOrder` only for `select` columns. The old `fk` branch ranked option ids, but the `fk` sort key `relation.sortField` already holds the displayed label, not an id.
- `applyDisplayOrderPage` reads sort values by dot path (`readPath(row, "entity.name")`) instead of `row["entity.name"]`. An `fk` key (type `"string"`) therefore sorts as text from the loaded relation.
- If the relation was not `include`d, development logs a warning instead of silently keeping load order.
- Why fix rather than delete: `ColumnDef.fk` is a documented public option in `components/data-table/types.ts` (not owned by this phase), and the fix is small. No production spec uses `fk` today, so production behaviour does not change.

## `journal-service.ts`

- Group sorts by the badge label (`Chi biến đổi … Thu cố định`), not by raw codes.
- Category sorts by the displayed `code - name`. Entries without a category come last in both directions.
- Description and source use the same in-memory mechanism. The source string now matches the cell: the account-ref name first, and `?` for a missing transfer side.
- All four go through `sortRowsPage`.
- Date and amount stay in the database (NOT NULL, so there is no null policy).
- The server-action input is validated: an unknown direction becomes `desc`, and an inherited key uses the default order.
- `JOURNAL_GROUP_LABEL` copies `GROUP_LABEL` from `components/tai-chinh/expense-filter-client.tsx`, a client file not owned by this phase. The comment names the source.

## Other owned call sites

- `app/(app)/admin/import/page.tsx` uses `Object.hasOwn` for the sort whitelist. Its status column now sorts by the displayed Vietnamese label (`importRunStatusLabel`) instead of the raw code.
- `app/(app)/vat-tu-ncc/[supplierId]/doi-chieu/[reconciliationId]/page.tsx` uses `Object.hasOwn`.
- `parseFilters` and `buildWhere` use `Object.hasOwn` too.

## Files changed

`lib/table/{query-params,types,derive-spec}.ts`, `lib/table/__tests__/{query-params,derive-spec}.test.ts`, `lib/master-data/{du-an,projects}/table-spec.ts`, `app/(app)/du-an/page.tsx`, `app/(app)/master-data/{suppliers,items,projects,entities,contractors}/page.tsx`, `app/(app)/tai-chinh/vay/page.tsx`, `lib/tai-chinh/journal-service.ts`, `app/(app)/admin/import/page.tsx`, `app/(app)/vat-tu-ncc/[supplierId]/doi-chieu/[reconciliationId]/page.tsx`. One new test file: `lib/tai-chinh/__tests__/journal-service-sort.test.ts`. In total, 17 files were modified (+657/−157) and 1 file was added (145 lines).

## Verification

- `npx vitest run --project unit lib/table lib/tai-chinh/__tests__/journal-service-sort.test.ts`: 7 files, 152 tests, all pass. They cover:
  - `nulls: "last"` (asc, desc, nested), and plain direction on NOT NULL keys;
  - `an, Ánh, ânh, Bình, DA2, DA10, Dung, Đức, Vũ, Zebra` order with empties last, and desc as the exact reverse;
  - seamless pages with no duplicates or gaps, for text and for tie-heavy select keys;
  - computed keys, fk relation paths, and the unloaded-relation warning;
  - `?sort=constructor|__proto__|toString|hasOwnProperty` falling back to the default sort;
  - journal group, category, description and source order, plus database paging for date and amount.
- `npx tsc --noEmit -p .`: clean. An earlier run showed three errors in `app/(app)/du-an/[id]/du-toan/du-toan-client.tsx` from a concurrent phase; they were gone on the final run.
- `npx eslint` on every changed file: clean.

## Limitations

- **Load size:** Memory-sorted lists load every matching row. This is fine for current master-data volumes (largest is items, 135 on dev). It is the first thing to revisit if `items` or the journal grows to tens of thousands of rows. Dev has 0 journal entries, so the production journal volume was not measured; production was out of bounds. The source sort already loaded the full journal before this phase.
- **Displayed labels in client files:** Select keys rank by `filterOptions` labels. Some badges show different wording: projects show `Đang thực hiện` where the option says `Đang thi công`, and loans show `Đã trả xong` / `Đã chấm dứt`. The resulting order is identical today, but the labels live in client files outside this phase.
- **Stale loan comment:** `lib/tai-chinh/loans/table-spec.ts` (not owned) still says `_pending` is skipped. It is sortable, and the page now sorts it as a computed key.
- **Browser check not run:** The dev browser check from the phase file is still to do. It covers `/master-data/suppliers?sort=name:asc`, `/du-an?sort=endDate:desc`, page changes and `?sort=constructor:asc`.
