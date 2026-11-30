"use client";

import { useMemo } from "react";
import { SortableTableHead } from "@/components/sortable-table/sortable-table-head";
import { useGroupedSortableRows } from "@/components/grouped-table/use-grouped-sortable-rows";
import { formatVND } from "@/lib/utils/format";
import type { ObligationReportRow } from "@/lib/tai-chinh/state-obligation-report";
import type { GroupOrder } from "@/lib/table/group-sort";

interface Props {
  rows: ObligationReportRow[];
}

const CATEGORY_LABELS: Record<string, string> = {
  thue: "Thuế",
  bao_hiem: "Bảo hiểm",
  khac: "Khác",
};
const CATEGORY_ORDER = ["thue", "bao_hiem", "khac"];

const n = (v: string) => Number(v);

export interface Totals {
  opening: number;
  increase: number;
  decrease: number;
  closing: number;
}

const ZERO: Totals = { opening: 0, increase: 0, decrease: 0, closing: 0 };

export const obligationSortColumns = {
  name: { accessor: (row: ObligationReportRow) => row.name, kind: "text" as const },
  opening: { accessor: (row: ObligationReportRow) => row.opening, kind: "currency" as const },
  increase: { accessor: (row: ObligationReportRow) => row.increase, kind: "currency" as const },
  decrease: { accessor: (row: ObligationReportRow) => row.decrease, kind: "currency" as const },
  closing: { accessor: (row: ObligationReportRow) => row.closing, kind: "currency" as const },
};

export const obligationGroupKey = (row: ObligationReportRow) => row.category;

/** Blocks move by their total when a money column is sorted (owner decision 30/11/2026). */
export const OBLIGATION_GROUP_ORDER: GroupOrder = "by-aggregate";

/**
 * Rows in the default block order (Thuế, Bảo hiểm, Khác). The server orders by category code, so
 * the blocks are reordered here; a sort then moves whole blocks only on money columns, by total.
 */
export function orderByCategoryBlock(rows: readonly ObligationReportRow[]): ObligationReportRow[] {
  return CATEGORY_ORDER.flatMap((cat) => rows.filter((row) => row.category === cat));
}

/** Category blocks in the order their rows appear (already sorted), each with its rows. */
export function categoryBlocks(
  sortedRows: readonly ObligationReportRow[],
): { category: string; rows: ObligationReportRow[] }[] {
  const blocks = new Map<string, ObligationReportRow[]>();
  for (const row of sortedRows) {
    const block = blocks.get(row.category);
    if (block) block.push(row);
    else blocks.set(row.category, [row]);
  }
  return [...blocks].map(([category, blockRows]) => ({ category, rows: blockRows }));
}

export function obligationTotals(rows: readonly ObligationReportRow[]): Totals {
  return rows.reduce(
    (acc, r) => ({
      opening: acc.opening + n(r.opening),
      increase: acc.increase + n(r.increase),
      decrease: acc.decrease + n(r.decrease),
      closing: acc.closing + n(r.closing),
    }),
    { ...ZERO },
  );
}

export function ObligationReportTable({ rows }: Props) {
  const blockRows = useMemo(() => orderByCategoryBlock(rows), [rows]);
  const { sort, sortedRows, toggleSort } = useGroupedSortableRows(blockRows, obligationSortColumns, obligationGroupKey, {
    groupOrder: OBLIGATION_GROUP_ORDER,
  });
  const blocks = useMemo(() => categoryBlocks(sortedRows), [sortedRows]);

  if (rows.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        Chưa có danh mục nghĩa vụ nào.
      </p>
    );
  }

  const grand = obligationTotals(rows);

  return (
    <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-muted/40">
          <tr>
            <SortableTableHead column="name" label="Nghĩa vụ" sort={sort} onToggle={toggleSort}
              className="border-b text-xs font-semibold uppercase tracking-wider" />
            <SortableTableHead column="opening" label="Đầu kỳ" sort={sort} onToggle={toggleSort}
              align="right" className="border-b text-xs font-semibold uppercase tracking-wider" />
            <SortableTableHead column="increase" label="PS phải trả" sort={sort} onToggle={toggleSort}
              align="right" className="border-b text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300" />
            <SortableTableHead column="decrease" label="Đã nộp" sort={sort} onToggle={toggleSort}
              align="right" className="border-b text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300" />
            <SortableTableHead column="closing" label="Cuối kỳ" sort={sort} onToggle={toggleSort}
              align="right" className="border-b text-xs font-semibold uppercase tracking-wider" />
          </tr>
        </thead>
        <tbody>
          {blocks.map(({ category, rows: catRows }) => (
            <GroupBlock
              key={category}
              label={CATEGORY_LABELS[category] ?? category}
              rows={catRows}
              totals={obligationTotals(catRows)}
            />
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-[3px] border-indigo-500 bg-indigo-50 font-bold dark:border-indigo-400 dark:bg-indigo-950/60">
            <td className="px-4 py-2.5">TỔNG CỘNG</td>
            <td className="px-4 py-2.5 text-right tabular-nums">{formatVND(grand.opening)}</td>
            <td className="px-4 py-2.5 text-right tabular-nums">{formatVND(grand.increase)}</td>
            <td className="px-4 py-2.5 text-right tabular-nums">{formatVND(grand.decrease)}</td>
            <td className="px-4 py-2.5 text-right tabular-nums">{formatVND(grand.closing)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function GroupBlock({
  label,
  rows,
  totals,
}: {
  label: string;
  rows: ObligationReportRow[];
  totals: Totals;
}) {
  return (
    <>
      <tr className="bg-muted/60">
        <td colSpan={5} className="px-4 py-1.5 text-xs font-semibold uppercase tracking-wider">
          Nhóm {label}
        </td>
      </tr>
      {rows.map((r) => (
        <tr key={r.typeId} className="even:bg-muted/20 hover:bg-muted/40">
          <td className="border-b px-4 py-2 font-medium">
            {r.name}
            {r.code ? <span className="ml-1 text-xs text-muted-foreground">({r.code})</span> : null}
          </td>
          <td className="border-b px-4 py-2 text-right tabular-nums">{formatVND(n(r.opening))}</td>
          <td className="border-b px-4 py-2 text-right tabular-nums text-amber-700 dark:text-amber-300">
            {formatVND(n(r.increase))}
          </td>
          <td className="border-b px-4 py-2 text-right tabular-nums text-emerald-700 dark:text-emerald-300">
            {formatVND(n(r.decrease))}
          </td>
          <td className="border-b px-4 py-2 text-right font-semibold tabular-nums">
            {formatVND(n(r.closing))}
          </td>
        </tr>
      ))}
      <tr className="bg-muted/30 font-semibold">
        <td className="px-4 py-2">Cộng nhóm {label}</td>
        <td className="px-4 py-2 text-right tabular-nums">{formatVND(totals.opening)}</td>
        <td className="px-4 py-2 text-right tabular-nums">{formatVND(totals.increase)}</td>
        <td className="px-4 py-2 text-right tabular-nums">{formatVND(totals.decrease)}</td>
        <td className="px-4 py-2 text-right tabular-nums">{formatVND(totals.closing)}</td>
      </tr>
    </>
  );
}
