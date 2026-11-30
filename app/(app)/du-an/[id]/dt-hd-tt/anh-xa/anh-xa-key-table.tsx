"use client";

/**
 * Bảng khóa của một tab Ánh xạ: mỗi khóa tên|ĐVT một dòng; khóa đang mở (`key` của URL) có ô gán ngay
 * dưới, kèm dòng nguồn của khóa (hd / tt) khi trang đã đọc đúng khóa đó. Nút "Gán" / "Sửa" chỉ hiện khi
 * người dùng mở được khóa; mở / đóng / sang khóa kế do màn quyết định (`AnhXaClient`).
 * Móc kiểm thử: `data-open-key-button` (khóa của nút mở).
 *
 * Sort theo cột: màn (`AnhXaClient`) giữ trạng thái sort và sort khóa bằng `sortAnhXaRows` — cùng thứ tự đó
 * quyết định "Lưu và sang dòng kế" — rồi đưa vào đây khóa đã sort; ô gán đi kèm khóa của nó khi đổi thứ tự.
 * Bộ cột sort theo tab (`anhXaSortColumns`): tab DT có "Loại", tab HĐ / TT có "Dòng DT" và "Hệ số", nên một sort
 * trên cột không còn hiện ở tab mới không có tác dụng (bảng về thứ tự mặc định) thay vì sort theo cột bị ẩn.
 */

import { Fragment, useMemo } from "react";
import { SortableTableHead } from "@/components/sortable-table/sortable-table-head";
import type { SortableColumn } from "@/components/sortable-table/use-sortable-rows";
import { Button } from "@/components/ui/button";
import { vndFormatter } from "@/lib/format";
import type { AliasBoard, AliasKeyRow, EffectiveAliasStatus } from "@/lib/du-an/dt-hd-tt/alias-board";
// Chỉ kiểu: module loader đọc Prisma, không được vào bundle client.
import type { AliasSourceLines } from "@/lib/du-an/dt-hd-tt/alias-source-lines";
import { rowStatus } from "@/lib/du-an/dt-hd-tt/anh-xa-filter";
import { ALIAS_STATUS_LABEL, type AliasSource } from "@/lib/du-an/dt-hd-tt/register-ui";
import { stableSemanticSort } from "@/lib/table/semantic-compare";
import type { SortSelection } from "@/lib/table/sort-state";
import { AliasEditor } from "./anh-xa-editor";
import { AnhXaSourceLines } from "./anh-xa-source-lines";

const AMOUNT_TITLE: Record<AliasSource, string> = { dt: "Giá trị DT", hd: "Σ chưa VAT", tt: "Σ gồm VAT" };
const PARTY_TITLE: Record<AliasSource, string> = { dt: "NCC phụ trách", hd: "NCC", tt: "Đầu mối" };
const UNMAPPED_LABEL = "chưa gán";
const STALE_DT_LINE_LABEL = "(dòng DT không còn)";

const statusText = (status: EffectiveAliasStatus) => (status === "chua_gan" ? UNMAPPED_LABEL : ALIAS_STATUS_LABEL[status]);
/** Loại đang hiện: loại của alias khi có, không thì loại của dòng dự toán. */
const kindText = (row: AliasKeyRow) => row.alias?.kind ?? row.lineKind;
const groupCodeText = (row: AliasKeyRow, groupCode: ReadonlyMap<number, string>) => {
  const id = row.alias?.groupCodeId;
  return id ? groupCode.get(id) ?? `#${id}` : null;
};
const dtLineText = (row: AliasKeyRow, dtLabel: ReadonlyMap<string, string>) => {
  const dtKey = row.alias?.dtKey;
  return dtKey ? dtLabel.get(dtKey) ?? STALE_DT_LINE_LABEL : null;
};
const groupCodeMap = (groups: AliasBoard["groups"]): ReadonlyMap<number, string> => new Map(groups.map((g) => [g.id, g.code]));
const dtLabelMap = (dtLines: AliasBoard["dtLines"]): ReadonlyMap<string, string> => new Map(dtLines.map((l) => [l.key, l.label]));

export type AnhXaSortColumns = Readonly<Record<string, SortableColumn<AliasKeyRow>>>;

/**
 * Cột sort của bảng khóa ở một tab; accessor đọc đúng chữ / số mà ô đang hiện (nhãn mã nhóm, nhãn Dòng DT,
 * nhãn trạng thái gồm "chưa gán"). Chỉ các cột đang hiện của tab: khóa sort của cột bị ẩn không có trong bộ
 * cột nên không được áp dụng.
 */
export function anhXaSortColumns(tab: AliasSource, board: Pick<AliasBoard, "groups" | "dtLines">, liveDtKeys: ReadonlySet<string>): AnhXaSortColumns {
  const groupCode = groupCodeMap(board.groups);
  const dtLabel = dtLabelMap(board.dtLines);
  const columns: Record<string, SortableColumn<AliasKeyRow>> = {
    itemName: { accessor: (r) => r.itemName, kind: "text" },
    unit: { accessor: (r) => r.unit, kind: "text" },
    lineCount: { accessor: (r) => r.lineCount, kind: "number" },
    amount: { accessor: (r) => r.amount, kind: "currency" },
    parties: { accessor: (r) => r.parties, kind: "text" },
    groupCode: { accessor: (r) => groupCodeText(r, groupCode), kind: "text" },
    status: { accessor: (r) => statusText(rowStatus(r, liveDtKeys)), kind: "text" },
  };
  if (tab === "dt") {
    columns.kind = { accessor: kindText, kind: "text" };
  } else {
    columns.dtLine = { accessor: (r) => dtLineText(r, dtLabel), kind: "text" };
    columns.factor = { accessor: (r) => r.alias?.factor ?? null, kind: "number" };
  }
  return columns;
}

/** Khóa theo thứ tự hiện của bảng. `default`, hoặc cột không có ở tab này, giữ nguyên thứ tự vào. */
export function sortAnhXaRows(rows: readonly AliasKeyRow[], columns: AnhXaSortColumns, sort: SortSelection): readonly AliasKeyRow[] {
  if (sort.mode === "default") return rows;
  const column = columns[sort.col];
  return column ? stableSemanticSort(rows, column.accessor, sort.mode, column.kind) : rows;
}

interface Props {
  projectId: number;
  tab: AliasSource;
  /** Khóa đang hiện: đã lọc và đã sort (`sortAnhXaRows`), đúng thứ tự vẽ. */
  rows: readonly AliasKeyRow[];
  /** Sort đang áp cho `rows` — chỉ để vẽ trạng thái đầu cột. */
  sort: SortSelection;
  /** Bấm đầu cột sort: màn chuyển trạng thái (`nextSortState`). */
  onToggleSort: (column: string) => void;
  board: Pick<AliasBoard, "groups" | "dtLines">;
  liveDtKeys: ReadonlySet<string>;
  openKey: string | null;
  canOpenRow: (row: AliasKeyRow) => boolean;
  /** Có quyền `edit` — bỏ gán alias đang có. */
  canEdit: boolean;
  /** Đang điều hướng để mở một khóa: khóa các nút mở và ô gán. */
  opening: boolean;
  sourceLines: AliasSourceLines | null;
  onOpen: (itemKey: string) => void;
  onClose: () => void;
  /** Ô gán xong (lưu / bỏ gán / đóng): đóng và tải lại. */
  onDone: () => void;
  /** "Lưu và sang dòng kế" đã lưu khóa này. */
  onAdvance: (itemKey: string) => void;
}

export function AnhXaKeyTable({ projectId, tab, rows, sort, onToggleSort: toggleSort, board, liveDtKeys, openKey, canOpenRow, canEdit, opening, sourceLines, onOpen, onClose, onDone, onAdvance }: Props) {
  const isDt = tab === "dt";
  const colSpan = isDt ? 9 : 10;
  const groupCode = useMemo(() => groupCodeMap(board.groups), [board.groups]);
  const dtLabel = useMemo(() => dtLabelMap(board.dtLines), [board.dtLines]);
  const sortHead = (column: string, label: string, align?: "right") => (
    <SortableTableHead column={column} label={label} sort={sort} onToggle={toggleSort} align={align} />
  );

  return (
    <div className="max-h-[640px] overflow-auto rounded border">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
          <tr>
            {sortHead("itemName", "Tên hàng")}
            {sortHead("unit", "ĐVT")}
            {isDt && sortHead("kind", "Loại")}
            {sortHead("lineCount", "Số dòng", "right")}
            {sortHead("amount", AMOUNT_TITLE[tab], "right")}
            {sortHead("parties", PARTY_TITLE[tab])}
            {sortHead("groupCode", "Mã nhóm")}
            {!isDt && sortHead("dtLine", "Dòng DT")}
            {!isDt && sortHead("factor", "Hệ số", "right")}
            {sortHead("status", "Trạng thái")}
            <th className="px-2 py-1" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const a = r.alias;
            const canOpen = canOpenRow(r);
            const open = canOpen && openKey === r.itemKey;
            const status = rowStatus(r, liveDtKeys);
            const lines = sourceLines && sourceLines.source === r.source && sourceLines.itemKey === r.itemKey ? sourceLines.lines : null;
            return (
              <Fragment key={r.itemKey}>
                <tr className={`border-t ${status === "chua_gan" ? "bg-amber-50/60" : ""}`}>
                  <td className="px-2 py-1">{r.itemName}</td>
                  <td className="px-2 py-1">{r.unit}</td>
                  {isDt && <td className="px-2 py-1">{a?.kind && a.kind !== r.lineKind ? <strong>{a.kind}</strong> : r.lineKind}</td>}
                  <td className="px-2 py-1 text-right">{r.lineCount}</td>
                  <td className="px-2 py-1 text-right">{vndFormatter(r.amount)}</td>
                  <td className="px-2 py-1 text-xs">{r.parties}</td>
                  <td className="px-2 py-1">{groupCodeText(r, groupCode) ?? ""}</td>
                  {!isDt && <td className="max-w-72 truncate px-2 py-1 text-xs" title={a?.dtKey ? dtLabel.get(a.dtKey) : undefined}>{dtLineText(r, dtLabel) ?? ""}</td>}
                  {!isDt && <td className="px-2 py-1 text-right">{a?.factor ?? ""}</td>}
                  <td className="px-2 py-1">{status === "chua_gan" ? <span className="text-amber-700">{UNMAPPED_LABEL}</span> : ALIAS_STATUS_LABEL[status]}</td>
                  <td className="px-2 py-1 text-right">
                    {canOpen && (
                      <Button
                        size="sm"
                        variant={open ? "secondary" : "outline"}
                        disabled={opening}
                        onClick={() => (open ? onClose() : onOpen(r.itemKey))}
                        data-open-key-button={r.itemKey}
                      >
                        {a ? "Sửa" : "Gán"}
                      </Button>
                    )}
                  </td>
                </tr>
                {open && (
                  <tr>
                    <td colSpan={colSpan} className="p-0">
                      <AliasEditor
                        projectId={projectId}
                        row={r}
                        groups={board.groups}
                        dtLines={board.dtLines}
                        canDelete={canEdit}
                        pending={opening}
                        onDone={onDone}
                        onAdvance={() => onAdvance(r.itemKey)}
                      />
                      {r.source !== "dt" && lines && (
                        <AnhXaSourceLines projectId={projectId} source={r.source} itemKey={r.itemKey} lines={lines} lineCount={r.lineCount} />
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
          {rows.length === 0 && (
            <tr><td colSpan={colSpan} className="px-2 py-6 text-center text-muted-foreground">Không có khóa nào.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
