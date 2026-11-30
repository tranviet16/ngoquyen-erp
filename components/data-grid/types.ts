import type { ZodTypeAny } from "zod";
import type { SemanticKind } from "@/lib/table/semantic-compare";

export type CellKind = "text" | "number" | "currency" | "date" | "select" | "boolean" | "fk";
export type FilterKind = "text" | "number" | "date" | "select" | "boolean";

export type SelectOption = { id: number | string; name: string };

/**
 * FK join config for columns that resolve their display name from a related object
 * on the row (e.g. `row.entity.name`). When the row carries the joined object,
 * `getCellSortValue` returns `row[relation]?.[sortField]`.
 * For ledger grids where rows carry only raw IDs (no joined object), use
 * `kind: "select"` with `options` instead — sorting uses option name lookup.
 */
export interface FkConfig {
  /** Relation field name on the row (e.g. "entity"). */
  relation: string;
  /** Field on the related object to use for display/sort (e.g. "name"). */
  sortField: string;
  /** Dropdown options for filter widget. */
  options?: SelectOption[];
}

export interface DataGridColumn<T> {
  id: keyof T & string;
  title: string;
  width?: number;
  kind: CellKind;
  readonly?: boolean | ((row: T, role?: string) => boolean);
  options?: SelectOption[];
  validator?: ZodTypeAny;
  format?: (value: unknown, row: T) => string;
  /** Override the semantic value used for sorting computed/display columns. */
  sortAccessor?: (row: T) => unknown;
  /**
   * Sort the column under this kind instead of the one implied by `kind`. Use it when the cell keeps a
   * display string of another type: a `kind: "text"` cell holding `dd/MM/yyyy` or `MM/yyyy` (from
   * `formatDate` / `isoToDmy`) needs `sortKind: "date"`, otherwise it sorts by day of month.
   */
  sortKind?: SemanticKind;
  /** Data columns are sortable by default; set false only for non-orderable columns. */
  sortable?: boolean;
  /**
   * Giá trị dùng để lọc `text` / `equals` thay cho giá trị ô (như `sortAccessor` cho sắp xếp). Dùng khi
   * giá trị lọc khác giá trị lưu, vd. ô trống ↔ lựa chọn "none" (`""` đã là "Tất cả" ở ô lọc).
   */
  filterAccessor?: (row: T) => string;
  /** Show a filter widget in the filter bar for this column. */
  filterable?: boolean;
  /** Widget kind to render in filter bar. Defaults to column `kind` if omitted. */
  filterKind?: FilterKind;
  /** Options for select-kind filter widget. Falls back to `options`. */
  filterOptions?: SelectOption[];
  /**
   * FK join config. When set, sort and filter use the joined relation name
   * rather than the raw ID. Use with `kind: "fk"`.
   */
  fk?: FkConfig;
  /**
   * Cột select: thêm mục "+ Tạo mới…" vào dropdown. Lưới gọi hàm này thay vì lưu sentinel, rồi ghi
   * id của lựa chọn trả về vào ô (null = người dùng huỷ, ô giữ nguyên). Lựa chọn mới phải có trong
   * `options` của lần render sau để ô hiện tên.
   */
  onCreateOption?: () => Promise<SelectOption | null>;
}

export interface DataGridHandlers<T> {
  onCellEdit?: (rowId: number, col: keyof T & string, value: unknown) => Promise<T | void>;
  onBulkPaste?: (rows: Partial<T>[]) => Promise<T[] | void>;
  onAddRow?: (template: Partial<T>) => Promise<T | void>;
  onDeleteRows?: (ids: number[]) => Promise<void>;
}

export interface RowWithId {
  id: number;
}
