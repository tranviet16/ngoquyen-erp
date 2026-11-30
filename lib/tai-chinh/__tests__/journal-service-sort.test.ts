/**
 * Sorting of the expense classification list (`listJournalEntries`).
 *
 * Text columns (group, category, description, source) sort in memory on the text their cells
 * display, with the shared Vietnamese comparator and empties last; date and amount sort in the
 * database. Prisma is mocked: the test checks the query shape and the returned page order.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { Prisma } from "@prisma/client";

const mockFindMany = vi.fn();
const mockCount = vi.fn();
const mockAggregate = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    journalEntry: {
      findMany: (...args: unknown[]) => mockFindMany(...args),
      count: (...args: unknown[]) => mockCount(...args),
      aggregate: (...args: unknown[]) => mockAggregate(...args),
    },
  },
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("@/lib/acl/released-module-request", () => ({ requireReleasedModuleRequest: vi.fn() }));
vi.mock("@/lib/admin/require-active-admin", () => ({ requireActiveAdmin: vi.fn() }));

import { listJournalEntries, type JournalFilter } from "@/lib/tai-chinh/journal-service";

type Entry = {
  id: number;
  entryType: string;
  costBehavior: string;
  description: string;
  fromAccount: string | null;
  toAccount: string | null;
  fromAccountRef: { id: number; name: string } | null;
  toAccountRef: { id: number; name: string } | null;
  expenseCategory: { id: number; code: string; name: string } | null;
};

function entry(id: number, over: Partial<Entry>): Entry {
  return {
    id,
    entryType: "chi",
    costBehavior: "variable",
    description: "",
    fromAccount: null,
    toAccount: null,
    fromAccountRef: null,
    toAccountRef: null,
    expenseCategory: null,
    ...over,
  };
}

const ENTRIES: Entry[] = [
  entry(1, { entryType: "thu", costBehavior: "fixed", description: "Zebra", toAccount: "Vũ", expenseCategory: { id: 1, code: "CP10", name: "Điện" } }),
  entry(2, { entryType: "chi", costBehavior: "variable", description: "Đức", fromAccountRef: { id: 9, name: "Ánh" }, fromAccount: "stale" }),
  entry(3, { entryType: "chuyen_khoan", costBehavior: "transfer", description: "an", fromAccount: "Bình", toAccount: null, expenseCategory: { id: 2, code: "CP2", name: "Nước" } }),
  entry(4, { entryType: "chi", costBehavior: "fixed", description: "DA10", fromAccount: null }),
  entry(5, { entryType: "thu", costBehavior: "variable", description: "ânh", toAccount: "an", expenseCategory: { id: 3, code: "CP2", name: "Ăn ca" } }),
  entry(6, { entryType: "chi", costBehavior: "variable", description: "DA2", fromAccount: "Dung" }),
];

beforeEach(() => {
  mockFindMany.mockReset().mockResolvedValue(ENTRIES);
  mockCount.mockReset().mockResolvedValue(ENTRIES.length);
  mockAggregate.mockReset().mockResolvedValue({ _sum: { amountVnd: new Prisma.Decimal(0) }, _avg: { amountVnd: null } });
});

type JournalSort = NonNullable<JournalFilter["sort"]>;

async function ids(col: string, dir: string, page = 1, pageSize = 50): Promise<number[]> {
  // The page whitelists the key; the server action must still survive arbitrary client input,
  // so the test deliberately passes keys and directions outside the declared unions.
  const sort = { col, dir } as JournalSort;
  const result = await listJournalEntries({ sort, page, pageSize });
  return result.items.map((item) => item.id);
}

describe("listJournalEntries — text sorts run in memory on the displayed text", () => {
  it("loads every matching entry in id order without skip/take", async () => {
    await ids("description", "asc");
    const args = mockFindMany.mock.calls[0][0];
    expect(args.orderBy).toEqual([{ id: "asc" }]);
    expect(args.skip).toBeUndefined();
    expect(args.take).toBeUndefined();
  });

  it("description: Vietnamese natural order, desc is the reverse", async () => {
    // an(3) ânh(5) DA2(6) DA10(4) Đức(2) Zebra(1)
    expect(await ids("description", "asc")).toEqual([3, 5, 6, 4, 2, 1]);
    expect(await ids("description", "desc")).toEqual([1, 2, 4, 6, 5, 3]);
  });

  it("group: by the badge label, not the raw entryType/costBehavior codes", async () => {
    // Chi biến đổi(2,6) < Chi cố định(4) < Chuyển khoản(3) < Thu biến đổi(5) < Thu cố định(1)
    expect(await ids("group", "asc")).toEqual([2, 6, 4, 3, 5, 1]);
    expect(await ids("group", "desc")).toEqual([1, 5, 3, 4, 2, 6]);
  });

  it("category: by the shown `code - name`, entries without a category last both ways", async () => {
    // "CP2 - Ăn ca"(5) < "CP2 - Nước"(3) < "CP10 - Điện"(1); none: 2, 4, 6
    expect(await ids("category", "asc")).toEqual([5, 3, 1, 2, 4, 6]);
    expect(await ids("category", "desc")).toEqual([1, 3, 5, 2, 4, 6]);
  });

  it("source: account name as shown (ref name first, `?` for a missing transfer side), empties last", async () => {
    // an(5) Ánh(2, ref name wins over stale text) "Bình → ?"(3) Dung(6) Vũ(1); chi without account(4) last
    expect(await ids("source", "asc")).toEqual([5, 2, 3, 6, 1, 4]);
    expect(await ids("source", "desc")).toEqual([1, 6, 3, 2, 5, 4]);
  });

  it("cuts the requested page after sorting", async () => {
    expect(await ids("description", "asc", 2, 4)).toEqual([2, 1]);
  });
});

describe("listJournalEntries — date and amount stay in the database", () => {
  it.each([
    ["date", [{ date: "asc" }, { id: "asc" }]],
    ["amountVnd", [{ amountVnd: "asc" }, { id: "asc" }]],
  ])("%s pages in the database", async (col, orderBy) => {
    const result = await ids(col, "asc", 2, 10);
    const args = mockFindMany.mock.calls[0][0];
    expect(args.orderBy).toEqual(orderBy);
    expect(args.skip).toBe(10);
    expect(args.take).toBe(10);
    expect(result).toEqual(ENTRIES.map((item) => item.id));
  });

  it("an unexpected direction falls back to desc", async () => {
    await ids("date", "sideways");
    expect(mockFindMany.mock.calls[0][0].orderBy).toEqual([{ date: "desc" }, { id: "asc" }]);
  });

  it("an inherited key such as `constructor` uses the default database order", async () => {
    await ids("constructor", "asc");
    const args = mockFindMany.mock.calls[0][0];
    expect(args.orderBy).toEqual([{ date: "desc" }, { createdAt: "desc" }, { id: "asc" }]);
    expect(args.take).toBe(50);
  });
});
