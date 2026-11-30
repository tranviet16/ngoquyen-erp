import { afterEach, describe, expect, it, vi } from "vitest";
import {
  semanticCompare,
  stableSemanticSort,
  toSortValue,
  type SemanticKind,
} from "../semantic-compare";

const sortAsc = (values: unknown[], kind: SemanticKind) =>
  stableSemanticSort(values, (value) => value, "asc", kind);
const sortDesc = (values: unknown[], kind: SemanticKind) =>
  stableSemanticSort(values, (value) => value, "desc", kind);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("date kind normalises every displayed date shape", () => {
  it("orders dd/MM/yyyy display strings by time, not by day of month", () => {
    expect(sortAsc(["01/10/2026", "15/02/2026", "31/12/2025"], "date")).toEqual([
      "31/12/2025",
      "15/02/2026",
      "01/10/2026",
    ]);
  });

  it("orders dd/MM/yyyy HH:mm and MM/yyyy by time", () => {
    expect(sortAsc(["02/01/2026 09:30", "02/01/2026 08:15"], "date")).toEqual([
      "02/01/2026 08:15",
      "02/01/2026 09:30",
    ]);
    expect(sortAsc(["11/2026", "12/2025", "01/2026"], "date")).toEqual(["12/2025", "01/2026", "11/2026"]);
  });

  it("orders formatDateTime output (time first) by time", () => {
    expect(sortAsc(["08:00 06/03/2026", "14:30 05/03/2026", "09:15 05/03/2026"], "date")).toEqual([
      "09:15 05/03/2026",
      "14:30 05/03/2026",
      "08:00 06/03/2026",
    ]);
  });

  it("orders ISO dates, ISO datetimes and yyyy-MM by time", () => {
    expect(sortAsc(["2026-10-01", "2026-02", "2025-12-31T23:00:00.000Z"], "date")).toEqual([
      "2025-12-31T23:00:00.000Z",
      "2026-02",
      "2026-10-01",
    ]);
  });

  it("keeps millisecond precision for Date objects", () => {
    const early = new Date("2026-03-01T10:00:00.100Z");
    const late = new Date("2026-03-01T10:00:00.900Z");
    expect(sortDesc([early, late], "date")).toEqual([late, early]);
  });

  it("treats impossible calendar dates as invalid", () => {
    expect(toSortValue("31/02/2026", "date").rank).toBe(1);
    expect(toSortValue("29/02/2028", "date").rank).toBe(0);
  });
});

describe("numeric kinds never fall back to text", () => {
  it("puts NaN, Infinity and unparseable strings after valid numbers in both directions", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const values = [10, Number.NaN, 5, "n/a", Number.POSITIVE_INFINITY, null, 7];
    expect(sortAsc(values, "number").slice(0, 3)).toEqual([5, 7, 10]);
    expect(sortDesc(values, "number").slice(0, 3)).toEqual([10, 7, 5]);
    expect(sortAsc(values, "number").at(-1)).toBeNull();
    expect(sortDesc(values, "number").at(-1)).toBeNull();
  });

  it("orders Decimal strings and negatives numerically", () => {
    expect(sortAsc(["1234.50", "-20", "999", "0"], "currency")).toEqual(["-20", "0", "999", "1234.50"]);
  });

  it("does not sort formatted money as text", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sorted = sortAsc([2_000, "1.234.567", 1_000], "currency");
    expect(sorted.slice(0, 2)).toEqual([1_000, 2_000]);
    expect(sorted[2]).toBe("1.234.567");
  });
});

describe("text kind gives a total Vietnamese order", () => {
  it("separates names that differ only by tone or case, and desc reverses asc", () => {
    const names = ["Hòa", "Hoa", "Hóa", "hoa"];
    const asc = sortAsc(names, "text");
    expect(new Set(asc).size).toBe(4);
    expect(sortDesc(names, "text")).toEqual([...asc].reverse());
  });

  it("keeps Vietnamese letter order and natural code order", () => {
    expect(sortAsc(["Đức", "Dung", "Vũ", "Ánh", "an", "Bình"], "text")).toEqual([
      "an",
      "Ánh",
      "Bình",
      "Dung",
      "Đức",
      "Vũ",
    ]);
    expect(sortAsc(["VT10", "VT2", "VT1"], "text")).toEqual(["VT1", "VT2", "VT10"]);
  });
});

describe("boolean kind", () => {
  it("orders false before true and treats other values as invalid", () => {
    expect(toSortValue("yes", "boolean").rank).toBe(1);
    expect(sortAsc([true, false, true], "boolean")).toEqual([false, true, true]);
  });
});

describe("development warning for values that do not match the declared kind", () => {
  it("warns once per sort call", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    sortAsc(["01/01/2026", "không rõ", "khác", "02/01/2026"], "date");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("stays silent when every value parses", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    sortAsc(["01/01/2026", null, "02/01/2026"], "date");
    expect(warn).not.toHaveBeenCalled();
  });
});

const sign = (value: number) => Math.sign(value) || 0;

// Deterministic pseudo-random generator so property failures are reproducible.
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const POOLS: Record<SemanticKind, unknown[]> = {
  text: ["Hòa", "hoa", "Đức", "an", "VT2", "VT10", "", null, "Zebra", "ánh", "1.5"],
  number: [0, -3, 2.5, "7", "1234.50", Number.NaN, "abc", null, undefined, 1e6],
  currency: [100, "100", -1, "x", null, 0, 999_999, "0.5"],
  date: ["01/12/2026", "2026-02-01", "12/2025", new Date("2026-05-05T00:00:00Z"), "lỗi", null, "", "31/02/2026"],
  boolean: [true, false, null, "true", undefined],
};

describe.each(Object.keys(POOLS) as SemanticKind[])("comparator properties for %s", (kind) => {
  const random = seededRandom(kind.length * 7919);
  const pool = POOLS[kind];
  const pick = () => pool[Math.floor(random() * pool.length)];

  it("is antisymmetric, transitive and keeps empties last in both directions", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let trial = 0; trial < 300; trial += 1) {
      const [a, b, c] = [pick(), pick(), pick()];
      for (const dir of ["asc", "desc"] as const) {
        expect(sign(semanticCompare(a, b, dir, kind))).toBe(sign(-semanticCompare(b, a, dir, kind)));
        if (semanticCompare(a, b, dir, kind) <= 0 && semanticCompare(b, c, dir, kind) <= 0) {
          expect(semanticCompare(a, c, dir, kind)).toBeLessThanOrEqual(0);
        }
        if (toSortValue(a, kind).rank === 2 && toSortValue(b, kind).rank !== 2) {
          expect(semanticCompare(a, b, dir, kind)).toBeGreaterThan(0);
        }
      }
    }
  });

  it("reverses asc exactly for values of the same validity rank", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let trial = 0; trial < 300; trial += 1) {
      const [a, b] = [pick(), pick()];
      if (toSortValue(a, kind).rank !== toSortValue(b, kind).rank) continue;
      expect(sign(semanticCompare(a, b, "desc", kind))).toBe(sign(-semanticCompare(a, b, "asc", kind)));
    }
  });
});
