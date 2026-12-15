"use client";

/**
 * Thanh lọc của bảng gán theo cặp: công trình (tất cả / từng dự án / "Theo diễn giải" / "Chưa có"), NCC (tất cả /
 * từng NCC / "Không phải NCC" / "Chưa gán"), ô tìm chữ (mã, người nhận hoặc diễn giải UNC) và "Chỉ dòng còn phải gán". Lọc theo gán
 * đã lưu, chưa lưu thì theo gợi ý điền sẵn.
 */

import {
  BY_DESCRIPTION_LABEL, NO_PROJECT_LABEL, NO_SUPPLIER_LABEL, NOT_SUPPLIER_LABEL, type PairFilter,
} from "@/lib/hop-tep-ai/bank-reconcile/mapping-pair-view";

type Option = { id: number; label: string };

const SELECT = "rounded border bg-background px-1 py-0.5";

const projectValueOf = (p: PairFilter["project"]) => (p === "all" ? "all" : p === null ? "none" : p === "by_description" ? "desc" : String(p));
const projectFilterOf = (v: string): PairFilter["project"] => (v === "all" ? "all" : v === "none" ? null : v === "desc" ? "by_description" : Number(v));
const supplierValueOf = (s: PairFilter["supplier"]) => (s === "all" ? "all" : s === null ? "none" : s === "not_supplier" ? "not" : String(s));
const supplierFilterOf = (v: string): PairFilter["supplier"] => (v === "all" ? "all" : v === "none" ? null : v === "not" ? "not_supplier" : Number(v));

/** Giữ lựa chọn đang lọc trong danh sách kể cả khi không dòng nào còn mang nó (tránh ô lọc hiện sai "Tất cả"). */
function withCurrent(options: Option[], current: unknown, labelOf: (id: number) => string): Option[] {
  return typeof current === "number" && !options.some((o) => o.id === current) ? [...options, { id: current, label: labelOf(current) }] : options;
}

export function PairFilters({ filter, onChange, projects, suppliers, projectLabel, supplierLabel }: {
  filter: PairFilter;
  onChange: (next: PairFilter) => void;
  projects: Option[];
  suppliers: Option[];
  projectLabel: (id: number) => string;
  supplierLabel: (id: number) => string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <label className="flex items-center gap-1">
        Công trình
        <select className={SELECT} value={projectValueOf(filter.project)} onChange={(e) => onChange({ ...filter, project: projectFilterOf(e.target.value) })}>
          <option value="all">Tất cả</option>
          {withCurrent(projects, filter.project, projectLabel).map((p) => <option key={p.id} value={String(p.id)}>{p.label}</option>)}
          <option value="desc">{BY_DESCRIPTION_LABEL}</option>
          <option value="none">{NO_PROJECT_LABEL}</option>
        </select>
      </label>
      <label className="flex items-center gap-1">
        NCC
        <select className={SELECT} value={supplierValueOf(filter.supplier)} onChange={(e) => onChange({ ...filter, supplier: supplierFilterOf(e.target.value) })}>
          <option value="all">Tất cả</option>
          {withCurrent(suppliers, filter.supplier, supplierLabel).map((s) => <option key={s.id} value={String(s.id)}>{s.label}</option>)}
          <option value="not">{NOT_SUPPLIER_LABEL}</option>
          <option value="none">{NO_SUPPLIER_LABEL}</option>
        </select>
      </label>
      <input
        type="search" value={filter.text} onChange={(e) => onChange({ ...filter, text: e.target.value })}
        placeholder="Tìm mã, người nhận hoặc diễn giải" aria-label="Tìm mã, người nhận hoặc diễn giải" className={`${SELECT} min-w-56`}
      />
      <label className="flex items-center gap-1">
        <input type="checkbox" checked={filter.pendingOnly} onChange={(e) => onChange({ ...filter, pendingOnly: e.target.checked })} />
        Chỉ dòng còn phải gán
      </label>
    </div>
  );
}
