import { describe, it, expect, vi } from "vitest";
import {
  parseTableQuery,
  buildPrismaArgs,
  buildQueryString,
  buildListArgs,
  hasDisplayOrderSort,
  applyDisplayOrderPage,
  sortRowsPage,
  type ComputedSorts,
} from "../query-params";
import type { ResourceSpec, TableQueryState } from "../types";

// Spec with FK / nested sort keys for nested orderBy tests
const SPEC_WITH_FK: ResourceSpec = {
  searchableColumns: ["name"],
  sortable: {
    name: "string",
    "entity.name": "string",
    "a.b.c": "string",
    createdAt: "date",
  },
  filterable: {
    name: { kind: "text" },
    entityId: { kind: "equals" },
  },
  defaultSort: { col: "createdAt", dir: "desc" },
  defaultPageSize: 20,
};

// ---------------------------------------------------------------------------
// Shared test fixture
// ---------------------------------------------------------------------------

const SPEC: ResourceSpec = {
  searchableColumns: ["name", "code"],
  sortable: { name: "string", createdAt: "date", balance: "number" },
  filterable: {
    name: { kind: "text" },
    status: { kind: "equals", options: ["active", "inactive"] },
    balance: { kind: "range" },
    createdAt: { kind: "dateRange" },
    entityId: { kind: "equals" },
  },
  defaultSort: { col: "createdAt", dir: "desc" },
  defaultPageSize: 20,
};

function sp(obj: Record<string, string>): URLSearchParams {
  return new URLSearchParams(obj);
}

// ---------------------------------------------------------------------------
// parseTableQuery
// ---------------------------------------------------------------------------

describe("parseTableQuery", () => {
  it("empty URL → returns all defaults", () => {
    const state = parseTableQuery(new URLSearchParams(), SPEC);
    expect(state.search).toBeUndefined();
    expect(state.sort).toBeUndefined();
    expect(state.filters).toEqual({});
    expect(state.page).toBe(1);
    expect(state.pageSize).toBe(20);
  });

  it("parses search string", () => {
    const state = parseTableQuery(sp({ search: "hello" }), SPEC);
    expect(state.search).toBe("hello");
  });

  it("parses page + pageSize", () => {
    const state = parseTableQuery(sp({ page: "3", pageSize: "50" }), SPEC);
    expect(state.page).toBe(3);
    expect(state.pageSize).toBe(50);
  });

  it("invalid page values fall back to defaults", () => {
    const state = parseTableQuery(sp({ page: "-1", pageSize: "abc" }), SPEC);
    expect(state.page).toBe(1);
    expect(state.pageSize).toBe(20);
  });

  it("parses valid sort param", () => {
    const state = parseTableQuery(sp({ sort: "name:asc" }), SPEC);
    expect(state.sort).toEqual({ col: "name", dir: "asc" });
  });

  it("unknown sort direction defaults to desc", () => {
    const state = parseTableQuery(sp({ sort: "name:sideways" }), SPEC);
    expect(state.sort).toEqual({ col: "name", dir: "desc" });
  });

  it("non-whitelisted sort column is rejected silently", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const state = parseTableQuery(sp({ sort: "secret_col:asc" }), SPEC);
    expect(state.sort).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("secret_col")
    );
    warn.mockRestore();
  });

  it("parses text filter", () => {
    const state = parseTableQuery(sp({ "filter.name": "Acme" }), SPEC);
    expect(state.filters.name).toEqual({ kind: "text", value: "Acme" });
  });

  it("parses equals filter", () => {
    const state = parseTableQuery(sp({ "filter.status": "active" }), SPEC);
    expect(state.filters.status).toEqual({ kind: "equals", value: "active" });
  });

  it("parses range filter (gte + lte)", () => {
    const state = parseTableQuery(
      sp({ "filter.balance.gte": "100", "filter.balance.lte": "500" }),
      SPEC
    );
    expect(state.filters.balance).toEqual({ kind: "range", gte: "100", lte: "500" });
  });

  it("parses dateRange filter", () => {
    const state = parseTableQuery(
      sp({ "filter.createdAt.from": "2024-01-01", "filter.createdAt.to": "2024-12-31" }),
      SPEC
    );
    expect(state.filters.createdAt).toEqual({
      kind: "dateRange",
      from: "2024-01-01",
      to: "2024-12-31",
    });
  });

  it("non-whitelisted filter column is rejected silently", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const state = parseTableQuery(sp({ "filter.injected": "bad" }), SPEC);
    expect(state.filters.injected).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("injected"));
    warn.mockRestore();
  });

  it("parses full URL with all fields", () => {
    const params = sp({
      search: "test",
      sort: "name:asc",
      page: "2",
      pageSize: "10",
      "filter.name": "Acme",
      "filter.status": "active",
      "filter.balance.gte": "50",
      "filter.createdAt.from": "2024-01-01",
    });
    const state = parseTableQuery(params, SPEC);
    expect(state.search).toBe("test");
    expect(state.sort).toEqual({ col: "name", dir: "asc" });
    expect(state.page).toBe(2);
    expect(state.pageSize).toBe(10);
    expect(state.filters.name).toEqual({ kind: "text", value: "Acme" });
    expect(state.filters.status).toEqual({ kind: "equals", value: "active" });
    expect((state.filters.balance as { kind: "range"; gte: string }).gte).toBe("50");
    expect((state.filters.createdAt as { kind: "dateRange"; from: string }).from).toBe("2024-01-01");
  });
});

// ---------------------------------------------------------------------------
// buildPrismaArgs
// ---------------------------------------------------------------------------

describe("buildPrismaArgs", () => {
  it("builds Prisma relation-count ordering in relation._count order", () => {
    const spec = { ...SPEC, sortable: { ...SPEC.sortable, "categories._count": "number" as const } };
    const args = buildPrismaArgs(
      { search: undefined, sort: { col: "categories._count", dir: "asc" }, filters: {}, page: 1, pageSize: 20 },
      spec,
    );
    expect(args.orderBy).toEqual([{ categories: { _count: "asc" } }]);
  });
  it("appends a deterministic tie-breaker for paginated ordering", () => {
    const args = buildPrismaArgs(baseState, {
      ...SPEC,
      tieBreaker: { col: "id", dir: "asc" },
    });
    expect(args.orderBy).toEqual([{ createdAt: "desc" }, { id: "asc" }]);
  });
  const baseState: TableQueryState = {
    search: undefined,
    sort: undefined,
    filters: {},
    page: 1,
    pageSize: 20,
  };

  it("empty state → empty where, default sort, skip=0, take=20", () => {
    const args = buildPrismaArgs(baseState, SPEC);
    expect(args.where).toEqual({});
    expect(args.orderBy).toEqual([{ createdAt: "desc" }]);
    expect(args.skip).toBe(0);
    expect(args.take).toBe(20);
  });

  it("pagination math: page=3, pageSize=10 → skip=20, take=10", () => {
    const args = buildPrismaArgs({ ...baseState, page: 3, pageSize: 10 }, SPEC);
    expect(args.skip).toBe(20);
    expect(args.take).toBe(10);
  });

  it("sort fallback uses spec.defaultSort when state.sort is absent", () => {
    const args = buildPrismaArgs(baseState, SPEC);
    expect(args.orderBy).toEqual([{ createdAt: "desc" }]);
  });

  it("explicit sort overrides default", () => {
    const args = buildPrismaArgs({ ...baseState, sort: { col: "name", dir: "asc" } }, SPEC);
    expect(args.orderBy).toEqual([{ name: "asc" }]);
  });

  it("search → OR contains insensitive across searchableColumns", () => {
    const args = buildPrismaArgs({ ...baseState, search: "acme" }, SPEC);
    expect(args.where).toEqual({
      OR: [
        { name: { contains: "acme", mode: "insensitive" } },
        { code: { contains: "acme", mode: "insensitive" } },
      ],
    });
  });

  it("text filter → contains insensitive", () => {
    const args = buildPrismaArgs(
      { ...baseState, filters: { name: { kind: "text", value: "Corp" } } },
      SPEC
    );
    expect(args.where).toEqual({
      name: { contains: "Corp", mode: "insensitive" },
    });
  });

  it("equals filter → equals", () => {
    const args = buildPrismaArgs(
      { ...baseState, filters: { status: { kind: "equals", value: "active" } } },
      SPEC
    );
    expect(args.where).toEqual({ status: { equals: "active" } });
  });

  it("range filter → gte/lte", () => {
    const args = buildPrismaArgs(
      { ...baseState, filters: { balance: { kind: "range", gte: 100, lte: 500 } } },
      SPEC
    );
    expect(args.where).toEqual({ balance: { gte: 100, lte: 500 } });
  });

  it("range filter with only gte → only gte in output", () => {
    const args = buildPrismaArgs(
      { ...baseState, filters: { balance: { kind: "range", gte: 100 } } },
      SPEC
    );
    expect(args.where).toEqual({ balance: { gte: 100 } });
  });

  it("dateRange filter → Date gte/lte", () => {
    const args = buildPrismaArgs(
      {
        ...baseState,
        filters: { createdAt: { kind: "dateRange", from: "2024-01-01", to: "2024-12-31" } },
      },
      SPEC
    );
    const where = args.where as { createdAt: { gte: Date; lte: Date } };
    expect(where.createdAt.gte).toBeInstanceOf(Date);
    expect(where.createdAt.lte).toBeInstanceOf(Date);
    expect(where.createdAt.gte.toISOString()).toContain("2024-01-01");
    expect(where.createdAt.lte.toISOString()).toContain("2024-12-31");
  });

  it("multiple filters combine with AND", () => {
    const args = buildPrismaArgs(
      {
        ...baseState,
        filters: {
          name: { kind: "text", value: "Corp" },
          status: { kind: "equals", value: "active" },
        },
      },
      SPEC
    );
    const where = args.where as { AND: unknown[] };
    expect(where.AND).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// buildQueryString
// ---------------------------------------------------------------------------

describe("buildQueryString", () => {
  const baseState: TableQueryState = {
    search: undefined,
    sort: undefined,
    filters: {},
    page: 1,
    pageSize: 20,
  };

  it("default state → empty string (all stripped)", () => {
    expect(buildQueryString(baseState, SPEC)).toBe("");
  });

  it("non-default page is serialized", () => {
    const qs = buildQueryString({ ...baseState, page: 3 }, SPEC);
    expect(qs).toContain("page=3");
  });

  it("preserves an explicit sort that matches the default order", () => {
    const qs = buildQueryString(
      { ...baseState, sort: { col: "createdAt", dir: "desc" } },
      SPEC
    );
    expect(qs).toContain("sort=createdAt%3Adesc");
  });

  it("non-default sort is serialized", () => {
    const qs = buildQueryString({ ...baseState, sort: { col: "name", dir: "asc" } }, SPEC);
    expect(qs).toContain("sort=name%3Aasc");
  });

  it("search is serialized", () => {
    const qs = buildQueryString({ ...baseState, search: "test" }, SPEC);
    expect(qs).toContain("search=test");
  });

  it("round-trip: parse → build → parse yields same state", () => {
    const original: TableQueryState = {
      search: "acme",
      sort: { col: "name", dir: "asc" },
      filters: {
        status: { kind: "equals", value: "active" },
        balance: { kind: "range", gte: "100", lte: "500" },
        createdAt: { kind: "dateRange", from: "2024-01-01", to: "2024-12-31" },
      },
      page: 2,
      pageSize: 10,
    };
    const qs = buildQueryString(original, SPEC);
    const reparsed = parseTableQuery(new URLSearchParams(qs), SPEC);
    expect(reparsed.search).toBe(original.search);
    expect(reparsed.sort).toEqual(original.sort);
    expect(reparsed.page).toBe(original.page);
    expect(reparsed.pageSize).toBe(original.pageSize);
    expect(reparsed.filters.status).toEqual(original.filters.status);
    expect(reparsed.filters.balance).toEqual(original.filters.balance);
    expect(reparsed.filters.createdAt).toEqual(original.filters.createdAt);
  });

  it("text filter serializes to filter.col=value", () => {
    const qs = buildQueryString(
      { ...baseState, filters: { name: { kind: "text", value: "Corp" } } },
      SPEC
    );
    expect(new URLSearchParams(qs).get("filter.name")).toBe("Corp");
  });

  it("dateRange filter serializes to filter.col.from + filter.col.to", () => {
    const qs = buildQueryString(
      {
        ...baseState,
        filters: { createdAt: { kind: "dateRange", from: "2024-01-01", to: "2024-06-30" } },
      },
      SPEC
    );
    const p = new URLSearchParams(qs);
    expect(p.get("filter.createdAt.from")).toBe("2024-01-01");
    expect(p.get("filter.createdAt.to")).toBe("2024-06-30");
  });
});

// ---------------------------------------------------------------------------
// buildOrderBy — nested dot-notation (new cases)
// ---------------------------------------------------------------------------

describe("buildOrderBy — nested dot-notation", () => {
  const baseState: TableQueryState = {
    search: undefined,
    sort: undefined,
    filters: {},
    page: 1,
    pageSize: 20,
  };

  it("plain single-level col still works (backward compat)", () => {
    const args = buildPrismaArgs(
      { ...baseState, sort: { col: "name", dir: "asc" } },
      SPEC_WITH_FK
    );
    expect(args.orderBy).toEqual([{ name: "asc" }]);
  });

  it("two-level FK col: entity.name:asc → { entity: { name: 'asc' } }", () => {
    const args = buildPrismaArgs(
      { ...baseState, sort: { col: "entity.name", dir: "asc" } },
      SPEC_WITH_FK
    );
    expect(args.orderBy).toEqual([{ entity: { name: "asc" } }]);
  });

  it("two-level FK col: entity.name:desc → { entity: { name: 'desc' } }", () => {
    const args = buildPrismaArgs(
      { ...baseState, sort: { col: "entity.name", dir: "desc" } },
      SPEC_WITH_FK
    );
    expect(args.orderBy).toEqual([{ entity: { name: "desc" } }]);
  });

  it("three-level col: a.b.c:asc → { a: { b: { c: 'asc' } } }", () => {
    const args = buildPrismaArgs(
      { ...baseState, sort: { col: "a.b.c", dir: "asc" } },
      SPEC_WITH_FK
    );
    expect(args.orderBy).toEqual([{ a: { b: { c: "asc" } } }]);
  });

  it("invalid (non-whitelisted) col falls back to spec.defaultSort", () => {
    const args = buildPrismaArgs(
      { ...baseState, sort: { col: "injected.col", dir: "asc" } },
      SPEC_WITH_FK
    );
    // defaultSort is { col: "createdAt", dir: "desc" }
    expect(args.orderBy).toEqual([{ createdAt: "desc" }]);
  });

  it("undefined sort falls back to spec.defaultSort", () => {
    const args = buildPrismaArgs(baseState, SPEC_WITH_FK);
    expect(args.orderBy).toEqual([{ createdAt: "desc" }]);
  });

  it("whitelist enforced: only whitelisted dot-notation cols are accepted", () => {
    // "entity.other" is NOT in SPEC_WITH_FK.sortable — must fall back to default
    const args = buildPrismaArgs(
      { ...baseState, sort: { col: "entity.other", dir: "asc" } },
      SPEC_WITH_FK
    );
    expect(args.orderBy).toEqual([{ createdAt: "desc" }]);
  });

  it("parseTableQuery accepts whitelisted dot-notation sort param", () => {
    const params = new URLSearchParams({ sort: "entity.name:asc" });
    const state = parseTableQuery(params, SPEC_WITH_FK);
    expect(state.sort).toEqual({ col: "entity.name", dir: "asc" });
  });

  it("parseTableQuery rejects non-whitelisted dot-notation sort param", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const params = new URLSearchParams({ sort: "entity.other:asc" });
    const state = parseTableQuery(params, SPEC_WITH_FK);
    expect(state.sort).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("entity.other"));
    warn.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Whitelist: inherited Object members never pass
// ---------------------------------------------------------------------------

describe("whitelist ignores inherited Object members", () => {
  const SPEC_WITH_TIE: ResourceSpec = { ...SPEC, tieBreaker: { col: "id", dir: "asc" } };

  it.each(["constructor:asc", "__proto__:desc", "toString:asc", "hasOwnProperty:desc"])(
    "?sort=%s falls back to the default sort",
    (raw) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const state = parseTableQuery(sp({ sort: raw }), SPEC_WITH_TIE);
      expect(state.sort).toBeUndefined();
      expect(buildPrismaArgs(state, SPEC_WITH_TIE).orderBy).toEqual([{ createdAt: "desc" }, { id: "asc" }]);
      expect(buildListArgs(state, SPEC_WITH_TIE).orderBy).toEqual([{ createdAt: "desc" }, { id: "asc" }]);
      warn.mockRestore();
    },
  );

  it("a hand-built state with an inherited sort key still orders by the default", () => {
    const args = buildPrismaArgs(
      { search: undefined, sort: { col: "constructor", dir: "asc" }, filters: {}, page: 1, pageSize: 20 },
      SPEC,
    );
    expect(args.orderBy).toEqual([{ createdAt: "desc" }]);
  });

  it("?filter.constructor and ?filter.__proto__ are ignored", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const state = parseTableQuery(sp({ "filter.constructor": "x", "filter.__proto__": "y" }), SPEC);
    expect(state.filters).toEqual({});
    expect(buildPrismaArgs(state, SPEC).where).toEqual({});
    warn.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// buildOrderBy — NULL last on nullable keys
// ---------------------------------------------------------------------------

describe("buildOrderBy — nulls last", () => {
  const NULLABLE_SPEC: ResourceSpec = {
    ...SPEC,
    sortable: { ...SPEC.sortable, endDate: "date", "entity.closedAt": "date" },
    tieBreaker: { col: "id", dir: "asc" },
    nullableSortKeys: ["endDate", "entity.closedAt"],
  };
  const state = (col: string | undefined, dir: "asc" | "desc"): TableQueryState => ({
    search: undefined,
    sort: col ? { col, dir } : undefined,
    filters: {},
    page: 1,
    pageSize: 20,
  });

  it.each(["asc", "desc"] as const)("nullable key %s → { sort, nulls: 'last' }", (dir) => {
    expect(buildPrismaArgs(state("endDate", dir), NULLABLE_SPEC).orderBy).toEqual([
      { endDate: { sort: dir, nulls: "last" } },
      { id: "asc" },
    ]);
  });

  it("nested nullable key nests the null policy at the leaf", () => {
    expect(buildPrismaArgs(state("entity.closedAt", "desc"), NULLABLE_SPEC).orderBy).toEqual([
      { entity: { closedAt: { sort: "desc", nulls: "last" } } },
      { id: "asc" },
    ]);
  });

  it("NOT NULL keys keep a plain direction (Prisma rejects a null policy there)", () => {
    expect(buildPrismaArgs(state("balance", "desc"), NULLABLE_SPEC).orderBy).toEqual([
      { balance: "desc" },
      { id: "asc" },
    ]);
    expect(buildPrismaArgs(state(undefined, "asc"), NULLABLE_SPEC).orderBy).toEqual([
      { createdAt: "desc" },
      { id: "asc" },
    ]);
  });
});

// ---------------------------------------------------------------------------
// In-memory display-order sorting
// ---------------------------------------------------------------------------

describe("in-memory display-order sort", () => {
  const VI_ORDER = ["an", "Ánh", "ânh", "Bình", "DA2", "DA10", "Dung", "Đức", "Vũ", "Zebra"];
  // Scrambled on purpose; ids follow this load order so tie order is visible.
  const SCRAMBLED = ["Zebra", "DA10", "ânh", null, "Vũ", "an", "Đức", "", "Bình", "DA2", "Ánh", "Dung"];
  const STATUSES = ["paused", "active", "completed", "archived"];
  type Row = { id: number; name: string | null; status: string; amount: number; entity: { name: string } | null };
  const ROWS: Row[] = SCRAMBLED.map((name, index) => ({
    id: index + 1,
    name,
    status: STATUSES[index % STATUSES.length],
    amount: index,
    entity: name ? { name } : null,
  }));

  const TEXT_SPEC: ResourceSpec = {
    searchableColumns: ["name"],
    sortable: { name: "string", status: "string", amount: "number", "entity.name": "string", "items._count": "number" },
    filterable: {},
    defaultSort: { col: "name", dir: "asc" },
    tieBreaker: { col: "id", dir: "asc" },
    // Label order: active "Đang thi công" < completed "Hoàn thành" < paused "Tạm dừng"; "archived" unknown.
    displayOrder: { status: ["active", "completed", "paused"] },
    defaultPageSize: 20,
  };
  const state = (col: string | undefined, dir: "asc" | "desc", page = 1, pageSize = 20): TableQueryState => ({
    search: undefined,
    sort: col ? { col, dir } : undefined,
    filters: {},
    page,
    pageSize,
  });
  const names = (rows: readonly Row[]) => rows.map((row) => row.name);

  it("orders text in Vietnamese natural order with empties last", () => {
    expect(names(applyDisplayOrderPage(ROWS, state("name", "asc"), TEXT_SPEC))).toEqual([...VI_ORDER, null, ""]);
  });

  it("descending is the exact reverse for values and keeps empties last", () => {
    expect(names(applyDisplayOrderPage(ROWS, state("name", "desc"), TEXT_SPEC))).toEqual([
      ...[...VI_ORDER].reverse(),
      null,
      "",
    ]);
  });

  it.each(["asc", "desc"] as const)("text pages (%s) are seamless: no duplicates, no gaps", (dir) => {
    const full = applyDisplayOrderPage(ROWS, state("name", dir), TEXT_SPEC);
    const pages = [1, 2, 3].map((page) => applyDisplayOrderPage(ROWS, state("name", dir, page, 5), TEXT_SPEC));
    expect(pages.map((rows) => rows.length)).toEqual([5, 5, 2]);
    expect(pages.flat()).toEqual(full);
    expect(new Set(pages.flat().map((row) => row.id)).size).toBe(ROWS.length);
    expect(applyDisplayOrderPage(ROWS, state("name", dir, 4, 5), TEXT_SPEC)).toEqual([]);
  });

  it("select pages with many ties stay seamless (ties keep load order)", () => {
    const full = applyDisplayOrderPage(ROWS, state("status", "asc"), TEXT_SPEC);
    const pages = [1, 2, 3, 4].map((page) => applyDisplayOrderPage(ROWS, state("status", "asc", page, 3), TEXT_SPEC));
    expect(pages.flat()).toEqual(full);
    expect(new Set(pages.flat().map((row) => row.id)).size).toBe(ROWS.length);
  });

  it("select keys order by label rank; unknown values last in both directions", () => {
    const asc = applyDisplayOrderPage(ROWS, state("status", "asc"), TEXT_SPEC);
    expect(asc.map((row) => `${row.status}#${row.id}`)).toEqual([
      "active#2", "active#6", "active#10",
      "completed#3", "completed#7", "completed#11",
      "paused#1", "paused#5", "paused#9",
      "archived#4", "archived#8", "archived#12",
    ]);
    const desc = applyDisplayOrderPage(ROWS, state("status", "desc"), TEXT_SPEC);
    expect(desc.map((row) => row.status)).toEqual([
      "paused", "paused", "paused", "completed", "completed", "completed",
      "active", "active", "active", "archived", "archived", "archived",
    ]);
  });

  it("relation keys read the nested path from the loaded row (fk sort)", () => {
    const asc = applyDisplayOrderPage(ROWS, state("entity.name", "asc"), TEXT_SPEC);
    expect(asc.map((row) => row.entity?.name ?? null)).toEqual([...VI_ORDER, null, null]);
  });

  it("warns in development when a relation key's relation was not loaded", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const flat = ROWS.map(({ id, name }) => ({ id, name }));
    applyDisplayOrderPage(flat, state("entity.name", "asc"), TEXT_SPEC);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('relation "entity"'));
    warn.mockRestore();
  });

  it("the default sort runs in memory when it is a text key", () => {
    expect(hasDisplayOrderSort(state(undefined, "asc"), TEXT_SPEC)).toBe(true);
    expect(names(applyDisplayOrderPage(ROWS, state(undefined, "asc"), TEXT_SPEC))).toEqual([...VI_ORDER, null, ""]);
  });

  it("number/date keys stay in the database: rows come back untouched", () => {
    expect(hasDisplayOrderSort(state("amount", "desc"), TEXT_SPEC)).toBe(false);
    const result = applyDisplayOrderPage(ROWS, state("amount", "desc"), TEXT_SPEC);
    expect(result).toEqual(ROWS);
    expect(result).not.toBe(ROWS);
  });

  it("computed keys sort by the page-supplied displayed value, not the database", () => {
    type Counted = { id: number; _count: { items: number } };
    const rows: Counted[] = [
      { id: 1, _count: { items: 3 } },
      { id: 2, _count: { items: 4 } },
      { id: 3, _count: { items: 0 } },
    ];
    const computed: ComputedSorts<Counted> = { "items._count": { kind: "number", value: (row) => row._count.items } };
    expect(hasDisplayOrderSort(state("items._count", "asc"), TEXT_SPEC)).toBe(false);
    expect(hasDisplayOrderSort(state("items._count", "asc"), TEXT_SPEC, computed)).toBe(true);
    const ids = (dir: "asc" | "desc") =>
      applyDisplayOrderPage(rows, state("items._count", dir), TEXT_SPEC, computed).map((row) => row.id);
    expect(ids("asc")).toEqual([3, 1, 2]);
    expect(ids("desc")).toEqual([2, 1, 3]);
  });

  it("an inherited sort key resolves to the default sort, not a memory plan", () => {
    const spec: ResourceSpec = { ...TEXT_SPEC, defaultSort: { col: "amount", dir: "asc" } };
    expect(hasDisplayOrderSort(state("constructor", "asc"), spec)).toBe(false);
    expect(applyDisplayOrderPage(ROWS, state("__proto__", "desc"), spec)).toEqual(ROWS);
    expect(buildListArgs(state("constructor", "asc"), spec).orderBy).toEqual([{ amount: "asc" }, { id: "asc" }]);
  });

  it("buildListArgs loads every row in tie-breaker order for memory sorts", () => {
    expect(buildListArgs(state("name", "asc", 3, 5), TEXT_SPEC)).toEqual({
      where: {},
      orderBy: [{ id: "asc" }],
      skip: undefined,
      take: undefined,
    });
  });

  it("buildListArgs pages in the database for number/date sorts", () => {
    expect(buildListArgs(state("amount", "desc", 3, 5), TEXT_SPEC)).toEqual({
      where: {},
      orderBy: [{ amount: "desc" }, { id: "asc" }],
      skip: 10,
      take: 5,
    });
  });

  it("buildListArgs falls back to id asc when the spec has no tie-breaker", () => {
    const noTie: ResourceSpec = { ...TEXT_SPEC, tieBreaker: undefined };
    expect(buildListArgs(state("name", "asc"), noTie).orderBy).toEqual([{ id: "asc" }]);
  });

  it("sortRowsPage sorts with the shared comparator then slices", () => {
    const rows = ["b", "a", "c", "đ", "d"].map((name, index) => ({ id: index, name }));
    expect(sortRowsPage(rows, (row) => row.name, "asc", "text", 2, 2).map((row) => row.name)).toEqual(["c", "d"]);
    expect(sortRowsPage(rows, (row) => row.name, "desc", "text", 1, 2).map((row) => row.name)).toEqual(["đ", "d"]);
  });
});
