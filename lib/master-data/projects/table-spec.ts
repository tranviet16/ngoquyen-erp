/**
 * ResourceSpec + ColumnDef for Project list table.
 * Searchable: code, name, ownerInvestor.
 * Sortable + filterable derived from ColumnDef kinds.
 *
 * Note: ownerInvestor is a plain String field in schema (not a FK relation).
 * The projects-client.tsx defines its own column array with JSX renders; this
 * COLUMNS export is canonical for deriveResourceSpec derivation.
 */
import { deriveResourceSpec } from "@/lib/table/derive-spec";
import type { ComputedSorts } from "@/lib/table/query-params";
import type { ResourceSpec } from "@/lib/table/types";
import type { ColumnDef } from "@/components/data-table/types";

export const PROJECT_COLUMNS: ColumnDef<Record<string, unknown>>[] = [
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
  // Category count shown in the cell counts live categories only (`deletedAt: null`), which a
  // Prisma relation-count orderBy cannot express. The page sorts this key in memory from the
  // displayed count (`PROJECT_COMPUTED_SORTS`), never in the database.
  {
    key: "_count",
    kind: "number",
    sortKey: "categories._count",
    filterable: false,
    header: "Hạng mục",
    className: "w-[100px]",
    align: "right",
  },
];

const DERIVED_PROJECT_SPEC: ResourceSpec = deriveResourceSpec(PROJECT_COLUMNS, {
  searchableColumns: ["code", "name", "ownerInvestor"],
  sortable: {},
  filterable: {},
  defaultSort: { col: "createdAt", dir: "desc" },
  tieBreaker: { col: "id", dir: "asc" },
  defaultPageSize: 20,
});

// "Chủ thể" is injected by projects-client.tsx (inline select), not derived from PROJECT_COLUMNS, so
// its sort key is added after derivation (derived maps replace `base.sortable`). It sorts in memory
// by the displayed entity name (`PROJECT_COMPUTED_SORTS`).
export const PROJECT_SPEC: ResourceSpec = {
  ...DERIVED_PROJECT_SPEC,
  sortable: { ...DERIVED_PROJECT_SPEC.sortable, "entity.name": "string" },
};

export type ProjectRow = {
  id: number;
  code: string;
  name: string;
  ownerInvestor: string | null;
  status: string;
  _count: { categories: number };
  entity: { name: string } | null;
};

/**
 * Sort keys computed from loaded rows: the live-category count the "Hạng mục" cell shows, and the
 * entity name the "Chủ thể" cell shows (unassigned projects sort last in both directions).
 */
export const PROJECT_COMPUTED_SORTS: ComputedSorts<Pick<ProjectRow, "_count" | "entity">> = {
  "categories._count": { kind: "number", value: (row) => row._count.categories },
  "entity.name": { kind: "text", value: (row) => row.entity?.name ?? null },
};
