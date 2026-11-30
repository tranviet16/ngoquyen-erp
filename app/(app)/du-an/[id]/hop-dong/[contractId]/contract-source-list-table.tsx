"use client";

/**
 * Bảng của một danh sách nguồn ở màn chi tiết hợp đồng. Mỗi ô nhận giá trị gốc (chuỗi thập phân cho tiền /
 * số, `YYYY-MM-DD` cho ngày) cùng kiểu của cột; sort ba trạng thái chạy trên giá trị gốc, còn chữ hiện trên
 * ô được format theo kiểu cột lúc render. Dòng tổng là số của server, đứng yên ở cuối.
 *
 * Kiểu cột (không phải hàm format) đi qua ranh giới server → client: Server Component dựng danh sách chỉ
 * truyền được dữ liệu tuần tự hóa được, nên hàm format của từng cột được chọn theo `kind` ở đây.
 */

import { useMemo, type ReactNode } from "react";
import { SortableTableHead } from "@/components/sortable-table/sortable-table-head";
import { useSortableRows, type SortableColumn } from "@/components/sortable-table/use-sortable-rows";
import { Table, TableBody, TableCell, TableFooter, TableHeader, TableRow } from "@/components/ui/table";
import type { SemanticKind } from "@/lib/table/semantic-compare";
import { formatDate, formatNumber } from "@/lib/utils/format";

/** Giá trị gốc của một ô; null = ô trống (luôn xếp cuối khi sort). */
export type SourceCellValue = string | number | null;

export interface SourceColumn {
  head: string;
  kind: Exclude<SemanticKind, "boolean">;
  /** Chữ hiện khi ô trống. Mặc định "—" cho số / ngày, "" cho chữ. */
  empty?: string;
}

export interface SourceRow {
  /** Khóa ổn định của dòng (id dòng sổ hoặc khóa nhóm hóa đơn) để sort không làm React tái dùng nhầm dòng. */
  key: string | number;
  /** Một giá trị gốc cho mỗi cột, cùng thứ tự với `columns`. */
  cells: readonly SourceCellValue[];
}

const SORT_HEAD = "h-10 align-middle text-xs font-semibold uppercase tracking-wider";

export const isNumericColumn = (column: SourceColumn): boolean =>
  column.kind === "number" || column.kind === "currency";

/** Chữ hiện trên ô: ngày `dd/MM/yyyy`, số / tiền có dấu chấm ngăn nghìn, chữ giữ nguyên. */
export function formatSourceCell(value: SourceCellValue, column: SourceColumn): string {
  const empty = column.empty ?? (column.kind === "text" ? "" : "—");
  if (value == null || (typeof value === "string" && value.trim() === "")) return empty;
  switch (column.kind) {
    case "date":
      return formatDate(value, empty);
    case "number":
    case "currency":
      return formatNumber(value, empty);
    case "text":
      return String(value);
  }
}

/** Cột sort cho `useSortableRows`, khóa theo vị trí cột; accessor trả giá trị gốc của ô, không trả chữ đã format. */
export function sourceSortColumns(columns: readonly SourceColumn[]): Record<string, SortableColumn<SourceRow>> {
  return Object.fromEntries(
    columns.map((column, index) => [String(index), { accessor: (row: SourceRow) => row.cells[index] ?? null, kind: column.kind }]),
  );
}

interface Props {
  columns: readonly SourceColumn[];
  rows: readonly SourceRow[];
  /** Dòng tổng, một ô cho mỗi cột. */
  total: readonly ReactNode[];
  emptyText: string;
}

export function SourceListTable({ columns, rows, total, emptyText }: Props) {
  const sortColumns = useMemo(() => sourceSortColumns(columns), [columns]);
  const { sort, sortedRows, toggleSort } = useSortableRows(rows, sortColumns);
  const numericClass = (index: number) => (columns[index] && isNumericColumn(columns[index]) ? "text-right tabular-nums" : "");

  return (
    <Table className="min-w-0">
      <TableHeader>
        <TableRow>
          {columns.map((column, index) => (
            <SortableTableHead
              key={index}
              column={String(index)}
              label={column.head}
              sort={sort}
              onToggle={toggleSort}
              align={isNumericColumn(column) ? "right" : "left"}
              className={SORT_HEAD}
            />
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {sortedRows.length === 0 ? (
          <TableRow><TableCell colSpan={columns.length} className="text-center text-muted-foreground">{emptyText}</TableCell></TableRow>
        ) : (
          sortedRows.map((row) => (
            <TableRow key={row.key}>
              {columns.map((column, index) => (
                <TableCell key={index} className={numericClass(index)}>{formatSourceCell(row.cells[index] ?? null, column)}</TableCell>
              ))}
            </TableRow>
          ))
        )}
      </TableBody>
      <TableFooter>
        <TableRow className="font-semibold">
          {total.map((cell, index) => <TableCell key={index} className={numericClass(index)}>{cell}</TableCell>)}
        </TableRow>
      </TableFooter>
    </Table>
  );
}
