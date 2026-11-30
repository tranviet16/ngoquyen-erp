/**
 * Shared types for table query-params helper.
 * Pure TypeScript — no React/Next deps.
 */

// ---------------------------------------------------------------------------
// FilterValue discriminated union
// ---------------------------------------------------------------------------

export type TextFilter = {
  kind: "text";
  value: string;
};

export type RangeFilter = {
  kind: "range";
  gte?: string | number;
  lte?: string | number;
};

/** ISO-8601 strings; parsing uses UTC via `new Date()`. */
export type DateRangeFilter = {
  kind: "dateRange";
  from?: string;
  to?: string;
};

export type EqualsFilter = {
  kind: "equals";
  value: string;
};

export type FilterValue =
  | TextFilter
  | RangeFilter
  | DateRangeFilter
  | EqualsFilter;

// ---------------------------------------------------------------------------
// TableQueryState
// ---------------------------------------------------------------------------

export type SortDir = "asc" | "desc";

export type SortState = {
  col: string;
  dir: SortDir;
};

export type TableQueryState = {
  /** Full-text search string across searchableColumns. */
  search?: string;
  /** Active sort column + direction. Falls back to spec.defaultSort when absent. */
  sort?: SortState;
  /** Keyed by column name; only allowed columns survive parsing. */
  filters: Record<string, FilterValue>;
  page: number;
  pageSize: number;
};

// ---------------------------------------------------------------------------
// ResourceSpec — per-resource configuration passed to all helpers
// ---------------------------------------------------------------------------

/** Option shape for select/FK filter dropdowns. */
export type FilterOption = { id: string; name: string };

export type FilterSpec =
  | { kind: "text" }
  | { kind: "equals"; options?: string[] | FilterOption[] }
  | { kind: "range" }
  | { kind: "dateRange" };

/**
 * Sort type hint per sortable key. `"string"` keys are sorted in memory with the Vietnamese
 * natural collator (the database's code-point order disagrees with client tables); `"number"`
 * and `"date"` keys are ordered by the database.
 */
export type SortType = "string" | "number" | "date";

export type ResourceSpec = {
  /** Columns whose text is searched via OR-contains when `search` is set. */
  searchableColumns: string[];
  /** Map of column → type hint; only keys here are accepted for sorting. */
  sortable: Record<string, SortType>;
  /** Map of column → filter configuration; only keys here are accepted for filtering. */
  filterable: Record<string, FilterSpec>;
  defaultSort: SortState;
  /** Trusted deterministic fallback appended to server orderBy. */
  tieBreaker?: SortState;
  /** Raw values ordered by their displayed labels for semantic server sorting. */
  displayOrder?: Record<string, string[]>;
  /**
   * Database-sorted keys backed by a nullable column. Their orderBy puts NULL last in both
   * directions, like client tables. Prisma rejects a null policy on NOT NULL columns
   * (`Expected SortOrder, provided Object`), so list only columns that are nullable in the schema.
   */
  nullableSortKeys?: string[];
  defaultPageSize: number;
};

// ---------------------------------------------------------------------------
// Prisma-compatible output shape
// ---------------------------------------------------------------------------

export type PrismaWhere = Record<string, unknown>;

/**
 * Prisma orderBy entry. Can be a flat `{ col: "asc" }` or nested
 * `{ relation: { col: "asc" } }` for FK sorts. The recursive unknown
 * allows arbitrary nesting while keeping type safety at the boundary.
 */
export type PrismaOrderBy = Record<string, SortDir | Record<string, unknown>>;

export type PrismaArgs = {
  where: PrismaWhere;
  orderBy: PrismaOrderBy[];
  skip: number;
  take: number;
};

/**
 * findMany args for one list page. When the active sort runs in memory, `skip`/`take` are
 * undefined and `orderBy` is the stable tie-breaker: every matching row is loaded and
 * `applyDisplayOrderPage` cuts the page after sorting.
 */
export type PrismaListArgs = {
  where: PrismaWhere;
  orderBy: PrismaOrderBy[];
  skip: number | undefined;
  take: number | undefined;
};
