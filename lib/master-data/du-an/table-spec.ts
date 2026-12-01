/**
 * ResourceSpec + ColumnDef for Du An (project view) list table.
 * Searchable: code, name, ownerInvestor.
 * Sortable + filterable derived from ColumnDef kinds.
 *
 * Note: ownerInvestor is a plain String field in schema (not a FK relation).
 * The du-an-list-client.tsx defines its own column array with JSX renders; this
 * COLUMNS export is canonical for deriveResourceSpec derivation.
 */
import { deriveResourceSpec } from "@/lib/table/derive-spec";
import type { ResourceSpec } from "@/lib/table/types";
import type { ColumnDef } from "@/components/data-table/types";

export const DU_AN_COLUMNS: ColumnDef<Record<string, unknown>>[] = [
  {
    key: "code",
    header: "Mã DA",
    kind: "text",
    className: "w-[100px] font-mono",
    editable: true,
    editKind: "text",
  },
  {
    key: "name",
    header: "Tên dự án",
    kind: "text",
    editable: true,
    editKind: "text",
  },
  {
    key: "ownerInvestor",
    header: "Chủ đầu tư",
    kind: "text",
    // Plain String field in schema — text sort + filter only.
  },
  {
    key: "startDate",
    header: "Khởi công",
    kind: "date",
    className: "w-[120px]",
    // Business date — not inline editable
  },
  {
    key: "endDate",
    header: "Hoàn thành",
    kind: "date",
    className: "w-[120px]",
    // Business date — not inline editable
  },
  {
    key: "status",
    header: "Trạng thái",
    kind: "select",
    className: "w-[160px]",
    filterOptions: [
      { id: "active", name: "Đang thi công" },
      { id: "completed", name: "Hoàn thành" },
      { id: "paused", name: "Tạm dừng" },
    ],
    editable: true,
    editKind: "select",
    editOptions: [
      { id: "active", name: "Đang thi công" },
      { id: "completed", name: "Hoàn thành" },
      { id: "paused", name: "Tạm dừng" },
    ],
  },
];

export const DU_AN_SPEC: ResourceSpec = deriveResourceSpec(DU_AN_COLUMNS, {
  searchableColumns: ["code", "name", "ownerInvestor"],
  sortable: {},
  filterable: {},
  defaultSort: { col: "createdAt", dir: "desc" },
  tieBreaker: { col: "id", dir: "asc" },
  // Nullable DateTime columns: projects without a start/end date stay last in both directions.
  nullableSortKeys: ["startDate", "endDate"],
  defaultPageSize: 20,
});

export type DuAnRow = {
  id: number;
  code: string;
  name: string;
  ownerInvestor: string | null;
  contractValue: number | null;
  status: string;
  startDate: Date | null;
  endDate: Date | null;
  /** Chủ thể — form "Sửa" dự án gửi lại nguyên giá trị này. */
  entityId: number | null;
  _count: { categories: number };
};
