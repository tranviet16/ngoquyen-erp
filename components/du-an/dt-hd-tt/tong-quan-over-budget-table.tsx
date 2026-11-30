"use client";

/**
 * Bảng "Đầu mối vượt dự toán" của Tổng quan (client nhỏ trong trang Server Component tong-quan-view.tsx): sort
 * phẳng ba trạng thái theo từng cột. Server dựng sẵn dòng (nhãn loại, href) nên client không kéo mô hình
 * Tổng quan vào bundle. Cả danh sách sort một lần rồi mới cắt thành phần hiện sẵn và phần "Xem thêm" (hai
 * bảng chung một trạng thái sort). Ô định dạng bằng đúng hàm của Phần II trên bản in.
 * Hook đo giữ nguyên: `data-over-budget`, `data-cell`.
 */

import Link from "next/link";
import { SortableTableHead } from "@/components/sortable-table/sortable-table-head";
import { useSortableRows, type SortableColumn } from "@/components/sortable-table/use-sortable-rows";
import { StatusBadge } from "@/components/ui/status-badge";
import type { SortSelection } from "@/lib/table/sort-state";
import { CollapsibleSection, INLINE_LINK, money, moneyOrZero, TD, TD_NUM, TH_SORT } from "./report-bits";

/** Một dòng đầu mối vượt, đã dựng ở server (chỉ dữ liệu tuần tự hóa được). */
export interface OverBudgetTableRow {
  counterpartyId: number;
  name: string;
  /** Nhãn loại đầu mối đang hiện (NCC, Tổ nhân công, Khác). */
  kindLabel: string;
  dtInclVat: number;
  actual: number;
  diff: number;
  href: string;
}

/** Cột theo thứ tự hiện; khóa là khóa sort. */
const COLUMNS: readonly { id: string; label: string; sort: SortableColumn<OverBudgetTableRow> }[] = [
  { id: "name", label: "Đầu mối", sort: { accessor: (r) => r.name, kind: "text" } },
  { id: "kind", label: "Loại", sort: { accessor: (r) => r.kindLabel, kind: "text" } },
  { id: "dtInclVat", label: "Dự toán gồm VAT", sort: { accessor: (r) => r.dtInclVat, kind: "currency" } },
  { id: "actual", label: "Thực tế gồm VAT", sort: { accessor: (r) => r.actual, kind: "currency" } },
  { id: "diff", label: "Chênh DT − TT", sort: { accessor: (r) => r.diff, kind: "currency" } },
];

export const OVER_BUDGET_SORT_COLUMNS: Readonly<Record<string, SortableColumn<OverBudgetTableRow>>> = Object.fromEntries(COLUMNS.map((c) => [c.id, c.sort]));

/**
 * The whole list is sorted once, then cut: the first `shown` rows stay visible and the rest go under
 * "Xem thêm", both tables sharing one sort state. In the default order (most over budget first, as the
 * server builds it) the visible rows are the `shown` most over-budget đầu mối.
 */
export function OverBudgetSortableTable({ rows, shown }: { rows: readonly OverBudgetTableRow[]; shown: number }) {
  const { sort, sortedRows, toggleSort } = useSortableRows(rows, OVER_BUDGET_SORT_COLUMNS);
  const head = { sort, toggleSort };
  return (
    <>
      <OverBudgetRowsTable rows={sortedRows.slice(0, shown)} {...head} />
      {sortedRows.length > shown && (
        <CollapsibleSection title={`Xem thêm ${sortedRows.length - shown} đầu mối`}>
          <OverBudgetRowsTable rows={sortedRows.slice(shown)} {...head} />
        </CollapsibleSection>
      )}
    </>
  );
}

function OverBudgetRowsTable({ rows: sortedRows, sort, toggleSort }: {
  rows: readonly OverBudgetTableRow[];
  sort: SortSelection;
  toggleSort: (column: string) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <SortableTableHead key={c.id} column={c.id} label={c.label} sort={sort} onToggle={toggleSort} className={TH_SORT} />
            ))}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((r) => (
            <tr key={r.counterpartyId} data-over-budget={r.counterpartyId} className="bg-red-50/40 dark:bg-red-500/5">
              <td className={TD}>
                <Link href={r.href} className={INLINE_LINK}>{r.name}</Link>
              </td>
              <td className={TD}>{r.kindLabel}</td>
              {/* Cùng hàm định dạng với ô tương ứng của Phần II trên bản in. */}
              <td className={TD_NUM} data-cell="dtInclVat">{money(r.dtInclVat)}</td>
              <td className={TD_NUM} data-cell="actual">{moneyOrZero(r.actual)}</td>
              <td className={TD_NUM}>
                <span className="inline-flex items-center gap-2">
                  <StatusBadge label="Vượt" tone="danger" />
                  <span data-cell="diff">{moneyOrZero(r.diff)}</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
