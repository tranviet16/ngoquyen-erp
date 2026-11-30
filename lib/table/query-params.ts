/**
 * URL ↔ Prisma query-params helper.
 * Pure functions — no React/Next deps.
 *
 * Security: all column access is gated by ResourceSpec whitelists, checked with
 * `Object.hasOwn` so inherited names (`constructor`, `__proto__`) never pass.
 * Non-whitelisted columns are silently skipped with console.warn.
 *
 * Ordering parity with client tables: text, select and computed sort keys are
 * sorted in memory by the shared semantic comparator (Vietnamese natural order,
 * empties last in both directions); number and date keys stay in the database
 * with NULL last on nullable columns. See `buildListArgs` + `applyDisplayOrderPage`.
 */

import type {
  TableQueryState,
  ResourceSpec,
  FilterValue,
  SortDir,
  SortState,
  PrismaArgs,
  PrismaListArgs,
  PrismaOrderBy,
  PrismaWhere,
} from "./types";
import { stableSemanticSort, type SemanticKind } from "./semantic-compare";

// ---------------------------------------------------------------------------
// parseTableQuery
// ---------------------------------------------------------------------------

/**
 * Parse a URLSearchParams instance into a typed TableQueryState.
 * Columns outside the ResourceSpec whitelist are silently skipped.
 */
export function parseTableQuery(
  searchParams: URLSearchParams,
  spec: ResourceSpec
): TableQueryState {
  const search = searchParams.get("search") ?? undefined;
  const page = parsePositiveInt(searchParams.get("page"), 1);
  const pageSize = parsePositiveInt(
    searchParams.get("pageSize"),
    spec.defaultPageSize
  );

  const sort = parseSort(searchParams.get("sort"), spec);
  const filters = parseFilters(searchParams, spec);

  return { search, sort, filters, page, pageSize };
}

function parsePositiveInt(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseSort(
  raw: string | null,
  spec: ResourceSpec
): TableQueryState["sort"] {
  if (!raw) return undefined;
  const [col, dir] = raw.split(":");
  if (!col || !Object.hasOwn(spec.sortable, col)) {
    if (col) {
      console.warn(
        `[table] sort column "${col}" is not in spec.sortable — ignored.`
      );
    }
    return undefined;
  }
  const safeDir: SortDir = dir === "asc" ? "asc" : "desc";
  return { col, dir: safeDir };
}

function parseFilters(
  searchParams: URLSearchParams,
  spec: ResourceSpec
): TableQueryState["filters"] {
  const filters: TableQueryState["filters"] = {};

  // Collect all filter.* keys from the URL
  const filterKeys = new Set<string>();
  searchParams.forEach((_v, key) => {
    if (key.startsWith("filter.")) {
      // Extract base column name: filter.col, filter.col.gte, filter.col.from, etc.
      const withoutPrefix = key.slice("filter.".length);
      const parts = withoutPrefix.split(".");
      filterKeys.add(parts[0]);
    }
  });

  for (const col of filterKeys) {
    if (!Object.hasOwn(spec.filterable, col)) {
      console.warn(
        `[table] filter column "${col}" is not in spec.filterable — ignored.`
      );
      continue;
    }

    const parsed = parseFilterValue(searchParams, col, spec.filterable[col].kind);
    if (parsed !== null) {
      filters[col] = parsed;
    }
  }

  return filters;
}

function parseFilterValue(
  searchParams: URLSearchParams,
  col: string,
  kind: string
): FilterValue | null {
  if (kind === "text") {
    const value = searchParams.get(`filter.${col}`);
    if (!value) return null;
    return { kind: "text", value };
  }

  if (kind === "equals") {
    const value = searchParams.get(`filter.${col}`);
    if (!value) return null;
    return { kind: "equals", value };
  }

  if (kind === "range") {
    const gte = searchParams.get(`filter.${col}.gte`) ?? undefined;
    const lte = searchParams.get(`filter.${col}.lte`) ?? undefined;
    if (!gte && !lte) return null;
    return { kind: "range", gte, lte };
  }

  if (kind === "dateRange") {
    const from = searchParams.get(`filter.${col}.from`) ?? undefined;
    const to = searchParams.get(`filter.${col}.to`) ?? undefined;
    if (!from && !to) return null;
    return { kind: "dateRange", from, to };
  }

  return null;
}

// ---------------------------------------------------------------------------
// buildPrismaArgs
// ---------------------------------------------------------------------------

/**
 * Convert a TableQueryState + ResourceSpec into Prisma findMany args.
 * Output can be spread directly into `prisma.X.findMany(buildPrismaArgs(...))`.
 */
export function buildPrismaArgs(
  state: TableQueryState,
  spec: ResourceSpec
): PrismaArgs {
  const where = buildWhere(state, spec);
  const orderBy = buildOrderBy(state, spec);
  const skip = (state.page - 1) * state.pageSize;
  const take = state.pageSize;

  return { where, orderBy, skip, take };
}

function buildWhere(state: TableQueryState, spec: ResourceSpec): PrismaWhere {
  const andClauses: PrismaWhere[] = [];

  // Full-text search: OR across searchableColumns
  if (state.search && spec.searchableColumns.length > 0) {
    andClauses.push({
      OR: spec.searchableColumns.map((col) => ({
        [col]: { contains: state.search, mode: "insensitive" },
      })),
    });
  }

  // Per-column filters (AND)
  for (const [col, filter] of Object.entries(state.filters)) {
    if (!Object.hasOwn(spec.filterable, col)) continue; // extra safety guard

    const clause = buildFilterClause(col, filter);
    if (clause) andClauses.push(clause);
  }

  if (andClauses.length === 0) return {};
  if (andClauses.length === 1) return andClauses[0];
  return { AND: andClauses };
}

function buildFilterClause(
  col: string,
  filter: FilterValue
): PrismaWhere | null {
  switch (filter.kind) {
    case "text":
      return { [col]: { contains: filter.value, mode: "insensitive" } };

    case "equals":
      return { [col]: { equals: filter.value } };

    case "range": {
      const cond: Record<string, string | number> = {};
      if (filter.gte !== undefined) cond.gte = filter.gte;
      if (filter.lte !== undefined) cond.lte = filter.lte;
      if (Object.keys(cond).length === 0) return null;
      return { [col]: cond };
    }

    case "dateRange": {
      const cond: Record<string, Date> = {};
      if (filter.from) cond.gte = new Date(filter.from);
      if (filter.to) cond.lte = new Date(filter.to);
      if (Object.keys(cond).length === 0) return null;
      return { [col]: cond };
    }
  }
}

/**
 * The sort that actually applies: the parsed sort when it is whitelisted, otherwise
 * `spec.defaultSort` (always pre-whitelisted by the spec author).
 */
function resolveSort(state: TableQueryState, spec: ResourceSpec): SortState {
  return state.sort && Object.hasOwn(spec.sortable, state.sort.col)
    ? state.sort
    : spec.defaultSort;
}

/**
 * One Prisma `orderBy` entry, supporting nested dot-notation:
 *
 * - `"name"` → `{ name: "asc" }`
 * - `"entity.name"` → `{ entity: { name: "asc" } }`
 * - `"a.b.c"` → `{ a: { b: { c: "desc" } } }`
 *
 * With `nullsLast`, the innermost value is `{ sort, nulls: "last" }` so NULL stays
 * last in both directions (Postgres puts NULL first on DESC by default).
 */
function buildOrderEntry(sort: SortState, nullsLast: boolean): PrismaOrderBy {
  const parts = sort.col.split(".");
  const leaf: PrismaOrderBy[string] = nullsLast ? { sort: sort.dir, nulls: "last" } : sort.dir;
  // Build right-to-left: ["a","b","c"] → { a: { b: { c: leaf } } }
  let entry: PrismaOrderBy = { [parts[parts.length - 1]]: leaf };
  for (let index = parts.length - 2; index >= 0; index -= 1) {
    entry = { [parts[index]]: entry };
  }
  return entry;
}

function isNullableSortKey(spec: ResourceSpec, col: string): boolean {
  return spec.nullableSortKeys?.includes(col) ?? false;
}

function buildOrderBy(
  state: TableQueryState,
  spec: ResourceSpec
): PrismaArgs["orderBy"] {
  const resolved = resolveSort(state, spec);
  const orderBy = [buildOrderEntry(resolved, isNullableSortKey(spec, resolved.col))];
  if (spec.tieBreaker && spec.tieBreaker.col !== resolved.col) {
    orderBy.push(buildOrderEntry(spec.tieBreaker, isNullableSortKey(spec, spec.tieBreaker.col)));
  }
  return orderBy;
}

// ---------------------------------------------------------------------------
// buildQueryString
// ---------------------------------------------------------------------------

/**
 * Serialize a TableQueryState back to a URL query string.
 * Neutral defaults are stripped. An explicit sort is always preserved, even
 * when it matches `defaultSort`, so the UI can distinguish user-selected
 * ascending/descending from the neutral source order.
 */
export function buildQueryString(
  state: TableQueryState,
  spec: ResourceSpec
): string {
  const params = new URLSearchParams();

  if (state.search) {
    params.set("search", state.search);
  }

  if (state.sort) {
    params.set("sort", `${state.sort.col}:${state.sort.dir}`);
  }

  for (const [col, filter] of Object.entries(state.filters)) {
    serializeFilter(params, col, filter);
  }

  if (state.page !== 1) {
    params.set("page", String(state.page));
  }

  if (state.pageSize !== spec.defaultPageSize) {
    params.set("pageSize", String(state.pageSize));
  }

  return params.toString();
}

// ---------------------------------------------------------------------------
// In-memory display-order sorting (parity with client tables)
// ---------------------------------------------------------------------------

/** Accessor + comparator kind for a sort key computed on the server (no database column). */
export type ComputedSort<T> = {
  kind: SemanticKind;
  value: (row: T) => unknown;
};

/** Computed sort keys of one list page, keyed by the whitelisted sort key. */
export type ComputedSorts<T> = Readonly<Record<string, ComputedSort<T>>>;

type DisplaySortPlan<T> = {
  /** Row path read for the sort value; absent for computed keys. */
  path?: string;
  accessor: (row: T) => unknown;
  kind: SemanticKind;
  dir: SortDir;
};

/** Read a dot path (`"entity.name"`) from a loaded row; undefined when a segment is missing. */
function readPath(row: unknown, path: string): unknown {
  let value: unknown = row;
  for (const key of path.split(".")) {
    if (value == null || typeof value !== "object") return undefined;
    value = Reflect.get(value, key);
  }
  return value;
}

/**
 * How the active sort must run in memory, or null when the database orders it.
 * - computed key (page-supplied accessor): its own kind;
 * - select key with `displayOrder`: rank of the raw value among labels in Vietnamese order;
 * - `"string"` key (text, fk relation field): the row value at the key's path, as text.
 * Number and date keys return null and stay in the database.
 */
function planDisplaySort<T>(
  state: TableQueryState,
  spec: ResourceSpec,
  computed?: ComputedSorts<T>,
): DisplaySortPlan<T> | null {
  const { col, dir } = resolveSort(state, spec);

  if (computed && Object.hasOwn(computed, col)) {
    return { accessor: computed[col].value, kind: computed[col].kind, dir };
  }

  if (spec.displayOrder && Object.hasOwn(spec.displayOrder, col)) {
    const rank = new Map(spec.displayOrder[col].map((value, index) => [value, index]));
    return {
      path: col,
      accessor: (row) => {
        const raw = readPath(row, col);
        return raw == null ? null : rank.get(String(raw)) ?? null;
      },
      kind: "number",
      dir,
    };
  }

  if (Object.hasOwn(spec.sortable, col) && spec.sortable[col] === "string") {
    return { path: col, accessor: (row) => readPath(row, col), kind: "text", dir };
  }

  return null;
}

/**
 * True when the active sort (explicit or `defaultSort`) runs in memory: text, select and
 * computed keys. Pass the same `computed` map given to `applyDisplayOrderPage`.
 */
export function hasDisplayOrderSort<T>(
  state: TableQueryState,
  spec: ResourceSpec,
  computed?: ComputedSorts<T>,
): boolean {
  return planDisplaySort(state, spec, computed) !== null;
}

/**
 * findMany args for one list page. Database-sorted keys page in the database
 * (`buildPrismaArgs`). Memory-sorted keys load every row matching `where` in the stable
 * tie-breaker order (`id asc` when the spec has none) with no skip/take; the caller then
 * cuts the page with `applyDisplayOrderPage`. `count` is unaffected.
 */
export function buildListArgs<T>(
  state: TableQueryState,
  spec: ResourceSpec,
  computed?: ComputedSorts<T>,
): PrismaListArgs {
  const args = buildPrismaArgs(state, spec);
  if (!hasDisplayOrderSort(state, spec, computed)) return args;
  const stable = spec.tieBreaker ?? { col: "id", dir: "asc" };
  return {
    where: args.where,
    orderBy: [buildOrderEntry(stable, false)],
    skip: undefined,
    take: undefined,
  };
}

/**
 * Sort every loaded row by `accessor` with the shared semantic comparator (Vietnamese natural
 * collation, empties last in both directions) and return one page. Ties keep load order, so
 * rows must be loaded in a deterministic order for pages to have no duplicates or gaps.
 */
export function sortRowsPage<T>(
  rows: readonly T[],
  accessor: (row: T) => unknown,
  dir: SortDir,
  kind: SemanticKind,
  page: number,
  pageSize: number,
): T[] {
  const start = (page - 1) * pageSize;
  return stableSemanticSort(rows, accessor, dir, kind).slice(start, start + pageSize);
}

/**
 * Apply the active sort in memory and cut the requested page, for rows loaded with
 * `buildListArgs`. Returns a copy of `rows` unchanged when the database already sorted and
 * paged them.
 */
export function applyDisplayOrderPage<T>(
  rows: readonly T[],
  state: TableQueryState,
  spec: ResourceSpec,
  computed?: ComputedSorts<T>,
): T[] {
  const plan = planDisplaySort(state, spec, computed);
  if (!plan) return [...rows];
  if (plan.path) warnUnloadedRelation(rows, plan.path);
  return sortRowsPage(rows, plan.accessor, plan.dir, plan.kind, state.page, state.pageSize);
}

/**
 * A relation sort key (`"entity.name"`) needs the relation loaded (`include`). Without it every
 * value reads as empty and the sort silently keeps load order, so say so in development.
 */
function warnUnloadedRelation<T>(rows: readonly T[], path: string): void {
  if (process.env.NODE_ENV === "production" || !path.includes(".") || rows.length === 0) return;
  const relation = path.slice(0, path.indexOf("."));
  const first = rows[0];
  if (first != null && typeof first === "object" && !Object.hasOwn(first, relation)) {
    console.warn(
      `[table] sort key "${path}" reads relation "${relation}", which is not loaded on the rows — ` +
        "include it in findMany or the sort keeps load order.",
    );
  }
}

function serializeFilter(
  params: URLSearchParams,
  col: string,
  filter: FilterValue
): void {
  switch (filter.kind) {
    case "text":
      params.set(`filter.${col}`, filter.value);
      break;

    case "equals":
      params.set(`filter.${col}`, filter.value);
      break;

    case "range":
      if (filter.gte !== undefined)
        params.set(`filter.${col}.gte`, String(filter.gte));
      if (filter.lte !== undefined)
        params.set(`filter.${col}.lte`, String(filter.lte));
      break;

    case "dateRange":
      if (filter.from) params.set(`filter.${col}.from`, filter.from);
      if (filter.to) params.set(`filter.${col}.to`, filter.to);
      break;
  }
}
