"use client";

import { useMemo, useState } from "react";
import { sortGroupedRows, type GroupOrder, type GroupSortColumn } from "@/lib/table/group-sort";
import { nextSortState, type SortSelection } from "@/lib/table/sort-state";

export type GroupedSortColumn<T> = GroupSortColumn<T>;

export interface GroupedSortOptions {
  /**
   * How groups react to a numeric-column sort: one order for every level or one per level.
   * Defaults to `by-aggregate` (groups move by their total). Use `fixed` for groups that follow a
   * paper form or the team workbook.
   */
  groupOrder?: GroupOrder | readonly GroupOrder[];
}

/**
 * Three-state column sort for grouped reports. `groupKey` returns one key (single level) or the
 * group path from the outermost level inwards. Rows of a group do not need to be contiguous.
 */
export function useGroupedSortableRows<T>(
  rows: readonly T[],
  columns: Readonly<Record<string, GroupedSortColumn<T>>>,
  groupKey: (row: T) => string | readonly string[],
  options: GroupedSortOptions = {},
) {
  const [sort, setSort] = useState<SortSelection>({ mode: "default" });
  const { groupOrder } = options;
  const sortedRows = useMemo(() => {
    if (sort.mode === "default") return [...rows];
    const column = columns[sort.col];
    if (!column) return [...rows];
    return sortGroupedRows(rows, {
      groupPath: (row) => {
        const key = groupKey(row);
        return typeof key === "string" ? [key] : key;
      },
      column,
      mode: sort.mode,
      groupOrder,
    });
  }, [columns, groupKey, groupOrder, rows, sort]);

  return {
    sort,
    sortedRows,
    toggleSort: (column: string) => setSort((current) => nextSortState(column, current)),
  };
}
