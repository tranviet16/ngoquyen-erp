import type { SortDir } from "./types";
import type { SortMode } from "./sort-state";

export type SemanticKind = "text" | "number" | "currency" | "date" | "boolean";

/**
 * A cell value normalised for sorting under its declared kind.
 * - rank 0: valid value of the declared kind (number for numeric/date/boolean, string for text)
 * - rank 1: non-empty value that does not parse under the declared kind
 * - rank 2: empty (null, undefined, blank string)
 *
 * Rank is compared before value and is never reversed by the sort direction, so invalid
 * values stay after valid ones and empties stay last in both directions. The comparator never
 * falls back to comparing a numeric or date column as text: a wrong accessor shows up as
 * rank-1 values (and a development warning) instead of a plausible-looking wrong order.
 */
export type SortValue =
  | { rank: 0; value: number | string }
  | { rank: 1; value: string }
  | { rank: 2; value: null };

const EMPTY: SortValue = { rank: 2, value: null };

// `variant` makes the order total: names differing only by tone or case no longer tie, so
// descending is the exact reverse of ascending. `numeric` keeps codes natural (VT2 < VT10).
const viCollator = new Intl.Collator("vi", { numeric: true, sensitivity: "variant" });

const DECIMAL_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/;
const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const DMY_PATTERN = /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const MONTH_YEAR_PATTERN = /^(\d{2})\/(\d{4})$/;
// `formatDateTime` (vi-VN Intl) puts the time first: "14:30 05/03/2026".
const TIME_FIRST_DMY_PATTERN = /^(\d{2}):(\d{2})(?::(\d{2}))?,? (\d{2})\/(\d{2})\/(\d{4})$/;

function isEmpty(value: unknown): boolean {
  return value == null || (typeof value === "string" && value.trim() === "");
}

function invalid(raw: unknown): SortValue {
  return { rank: 1, value: String(raw) };
}

/** UTC timestamp for a calendar date, or null when the date does not exist (31/02). */
function utcTime(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number | null {
  const time = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  if (hour > 23 || minute > 59 || second > 59) return null;
  return time;
}

function parseDateString(text: string): number | null {
  const iso = ISO_DATE_PATTERN.exec(text);
  if (iso) return utcTime(Number(iso[1]), Number(iso[2]), iso[3] ? Number(iso[3]) : 1);

  if (ISO_DATETIME_PATTERN.test(text)) {
    const time = Date.parse(text);
    return Number.isFinite(time) ? time : null;
  }

  const dmy = DMY_PATTERN.exec(text);
  if (dmy) {
    return utcTime(
      Number(dmy[3]),
      Number(dmy[2]),
      Number(dmy[1]),
      dmy[4] ? Number(dmy[4]) : 0,
      dmy[5] ? Number(dmy[5]) : 0,
      dmy[6] ? Number(dmy[6]) : 0,
    );
  }

  const monthYear = MONTH_YEAR_PATTERN.exec(text);
  if (monthYear) return utcTime(Number(monthYear[2]), Number(monthYear[1]), 1);

  const timeFirst = TIME_FIRST_DMY_PATTERN.exec(text);
  if (timeFirst) {
    return utcTime(
      Number(timeFirst[6]),
      Number(timeFirst[5]),
      Number(timeFirst[4]),
      Number(timeFirst[1]),
      Number(timeFirst[2]),
      timeFirst[3] ? Number(timeFirst[3]) : 0,
    );
  }

  return null;
}

function toNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "boolean") return null;
  // Strings and Decimal-like objects (Prisma Decimal serialises to a plain decimal string).
  const text = String(raw).trim();
  if (!DECIMAL_PATTERN.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function toDateTime(raw: unknown): number | null {
  if (raw instanceof Date) {
    const time = raw.getTime();
    return Number.isFinite(time) ? time : null;
  }
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string") return parseDateString(raw.trim());
  return null;
}

/** Normalise one raw cell value for sorting under `kind`. */
export function toSortValue(raw: unknown, kind: SemanticKind): SortValue {
  if (isEmpty(raw)) return EMPTY;

  switch (kind) {
    case "text":
      return { rank: 0, value: String(raw) };
    case "number":
    case "currency": {
      const number = toNumber(raw);
      return number === null ? invalid(raw) : { rank: 0, value: number };
    }
    case "date": {
      const time = toDateTime(raw);
      return time === null ? invalid(raw) : { rank: 0, value: time };
    }
    case "boolean":
      return typeof raw === "boolean" ? { rank: 0, value: Number(raw) } : invalid(raw);
  }
}

function compareSortValues(a: SortValue, b: SortValue, dir: SortDir): number {
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.rank === 2) return 0;

  const result =
    typeof a.value === "number" && typeof b.value === "number"
      ? a.value - b.value
      : viCollator.compare(String(a.value), String(b.value));
  return dir === "asc" ? result : -result;
}

export function semanticCompare(a: unknown, b: unknown, dir: SortDir, kind: SemanticKind): number {
  return compareSortValues(toSortValue(a, kind), toSortValue(b, kind), dir);
}

function warnInvalidValues(kind: SemanticKind, sample: string, count: number): void {
  if (process.env.NODE_ENV === "production") return;
  console.warn(
    `[table-sort] ${count} giá trị không khớp kiểu "${kind}" (ví dụ: ${JSON.stringify(sample)}). ` +
      "Chúng được xếp sau các giá trị hợp lệ. Kiểm tra accessor hoặc kind của cột.",
  );
}

/**
 * Stable sort by the semantic value of `accessor(row)`. `default` mode returns a copy in source
 * order. Each value is normalised once, so the comparator stays cheap on large tables.
 */
export function stableSemanticSort<T>(
  rows: readonly T[],
  accessor: (row: T) => unknown,
  mode: SortMode,
  kind: SemanticKind,
): T[] {
  if (mode === "default") return [...rows];

  let invalidCount = 0;
  let invalidSample = "";
  const decorated = rows.map((row, sourceIndex) => {
    const key = toSortValue(accessor(row), kind);
    if (key.rank === 1) {
      invalidCount += 1;
      if (invalidCount === 1) invalidSample = key.value;
    }
    return { row, sourceIndex, key };
  });
  if (invalidCount > 0) warnInvalidValues(kind, invalidSample, invalidCount);

  return decorated
    .sort((a, b) => compareSortValues(a.key, b.key, mode) || a.sourceIndex - b.sourceIndex)
    .map(({ row }) => row);
}
