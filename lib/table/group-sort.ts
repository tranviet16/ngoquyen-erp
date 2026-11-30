import { semanticCompare, stableSemanticSort, toSortValue, type SemanticKind } from "./semantic-compare";
import type { SortMode } from "./sort-state";

/**
 * How sibling groups at one level react to a sort on a numeric column.
 * - `by-aggregate`: groups move by the sum of the column over their leaf rows.
 * - `fixed`: groups keep their source (business / paper-form) order.
 * Text, date and boolean columns never move groups; they only sort leaf rows.
 */
export type GroupOrder = "by-aggregate" | "fixed";

export interface GroupSortColumn<T> {
  accessor: (row: T) => unknown;
  kind: SemanticKind;
  /**
   * 1-based level of the group whose label this column shows (for example the supplier column of a
   * report grouped by entity → supplier). Sorting it orders those groups by label and keeps every
   * row inside them in source order.
   */
  groupLevel?: number;
  /**
   * How a column turns a group's rows into the value that orders the group.
   * - `sum` (default, numeric columns only): additive amounts such as money totals. Text, date and
   *   boolean columns without `extreme` never move groups.
   * - `extreme` (any kind): the group sorts by the member that comes first under the current sort
   *   (smallest ascending, largest descending), so the group holding the top row comes first. Use it
   *   for non-additive values (ratios, unit prices, quantities in mixed units) and for groups that
   *   are display units without a label of their own (material-group blocks).
   */
  groupAggregate?: "sum" | "extreme";
}

export interface SortGroupedRowsOptions<T> {
  /** Group keys from the outermost level inwards; rows sharing a prefix belong to the same group. */
  groupPath: (row: T) => readonly string[];
  column: GroupSortColumn<T>;
  mode: SortMode;
  /** One order for every level, or one per level (missing levels default to `by-aggregate`). */
  groupOrder?: GroupOrder | readonly GroupOrder[];
}

interface Bucket<T> {
  rows: T[];
}

/** Buckets rows by key in first-appearance order, so a group is never split into several runs. */
function bucketBy<T>(rows: readonly T[], key: (row: T) => string): Bucket<T>[] {
  const buckets = new Map<string, Bucket<T>>();
  for (const row of rows) {
    const k = key(row);
    const bucket = buckets.get(k);
    if (bucket) bucket.rows.push(row);
    else buckets.set(k, { rows: [row] });
  }
  return [...buckets.values()];
}

function groupOrderAt(groupOrder: SortGroupedRowsOptions<unknown>["groupOrder"], level: number): GroupOrder {
  if (groupOrder === undefined) return "by-aggregate";
  if (typeof groupOrder === "string") return groupOrder;
  return groupOrder[level] ?? "by-aggregate";
}

/** Sum of a group's valid numeric leaf values; null when it has none, so it sorts like an empty cell. */
function groupSum<T>(rows: readonly T[], column: GroupSortColumn<T>): number | null {
  let result: number | null = null;
  for (const row of rows) {
    const value = toSortValue(column.accessor(row), column.kind);
    if (value.rank === 0 && typeof value.value === "number") result = (result ?? 0) + value.value;
  }
  return result;
}

/** Raw value of the member that sorts first under `mode` (the group's min ascending, max descending). */
function groupExtreme<T>(rows: readonly T[], column: GroupSortColumn<T>, mode: "asc" | "desc"): unknown {
  let best: { raw: unknown } | null = null;
  for (const row of rows) {
    const raw = column.accessor(row);
    if (best === null || semanticCompare(raw, best.raw, mode, column.kind) < 0) best = { raw };
  }
  return best?.raw ?? null;
}

/**
 * Sorts rows of a grouped report without breaking its groups.
 *
 * Leaf rows are sorted inside their innermost group. For numeric columns, sibling groups at each
 * level also move by their total unless that level's order is `fixed`. A `groupLevel` column orders
 * the groups at that level by label instead. `default` mode returns the source order.
 */
export function sortGroupedRows<T>(rows: readonly T[], options: SortGroupedRowsOptions<T>): T[] {
  const { groupPath, column, mode, groupOrder } = options;
  if (mode === "default") return [...rows];

  const numeric = column.kind === "number" || column.kind === "currency";
  const labelLevel = column.groupLevel === undefined ? undefined : column.groupLevel - 1;

  const sortLevel = (levelRows: readonly T[], level: number): T[] => {
    const hasLevel = levelRows.some((row) => groupPath(row).length > level);
    if (!hasLevel) {
      // Leaf rows: a group-label column leaves them in source order.
      return labelLevel === undefined ? stableSemanticSort(levelRows, column.accessor, mode, column.kind) : [...levelRows];
    }

    let buckets = bucketBy(levelRows, (row) => groupPath(row)[level] ?? "");
    if (labelLevel === level) {
      buckets = stableSemanticSort(buckets, (bucket) => column.accessor(bucket.rows[0]), mode, column.kind);
    } else if (labelLevel === undefined && groupOrderAt(groupOrder, level) === "by-aggregate") {
      if (column.groupAggregate === "extreme") {
        buckets = stableSemanticSort(buckets, (bucket) => groupExtreme(bucket.rows, column, mode), mode, column.kind);
      } else if (numeric) {
        buckets = stableSemanticSort(buckets, (bucket) => groupSum(bucket.rows, column), mode, "number");
      }
    }

    return buckets.flatMap((bucket) => sortLevel(bucket.rows, level + 1));
  };

  return sortLevel(rows, 0);
}
