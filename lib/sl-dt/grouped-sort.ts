/**
 * Column sort for SL-DT reports. The reports follow the paper form, so the phase → group order never
 * moves: a column sort only reorders lots inside their own group, for every column kind.
 */

import type { GroupOrder } from "@/lib/table/group-sort";

interface SlDtGroupedRow {
  kind: string;
  phaseCode: string;
  groupCode: string;
}

/** Phase and group of the paper form keep their order (owner decision 30/11/2026). */
export const SL_DT_GROUP_ORDER: GroupOrder = "fixed";

/** Group path of a lot: phase, then group inside the phase. */
export function slDtGroupPath(row: Pick<SlDtGroupedRow, "phaseCode" | "groupCode">): readonly string[] {
  return [row.phaseCode, row.groupCode];
}

function groupKeyOf(row: Pick<SlDtGroupedRow, "phaseCode" | "groupCode">): string {
  return `${row.phaseCode}\u0000${row.groupCode}`;
}

/**
 * Puts sorted lots back into the report: every lot slot of a group is filled, in order, with that
 * group's sorted lots, so phase / group / grand subtotal rows keep their positions and identities.
 */
export function placeSortedLots<T extends SlDtGroupedRow>(rows: readonly T[], sortedLots: readonly T[]): T[] {
  const sortedByGroup = new Map<string, T[]>();
  for (const lot of sortedLots) {
    const key = groupKeyOf(lot);
    const groupLots = sortedByGroup.get(key);
    if (groupLots) groupLots.push(lot);
    else sortedByGroup.set(key, [lot]);
  }

  const offsets = new Map<string, number>();
  return rows.map((row) => {
    if (row.kind !== "lot") return row;
    const key = groupKeyOf(row);
    const offset = offsets.get(key) ?? 0;
    offsets.set(key, offset + 1);
    return sortedByGroup.get(key)?.[offset] ?? row;
  });
}
