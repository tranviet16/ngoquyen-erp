"use client";

/**
 * Ô của bảng gán theo cặp: tiêu đề sắp được, lớp mã, ô chọn công trình của MÃ, ô chọn NCC của NGƯỜI NHẬN. Ô chọn giữ
 * theo mã / người nhận nên đổi ở một dòng thì mọi dòng cùng mã / cùng người nhận đổi theo ("áp cho N dòng").
 * Gợi ý chỉ điền sẵn (không tick); chủ tự chọn một đích thì dòng được tick.
 */

import { Button } from "@/components/ui/button";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import type { PairSortKey } from "@/lib/hop-tep-ai/bank-reconcile/mapping-pair-view";
import type { MatchTier, SupplierSuggestion } from "@/lib/hop-tep-ai/bank-reconcile/name-similarity";
import type { CodeClass } from "@/lib/hop-tep-ai/bank-reconcile/object-code-classify";
import { nextSortState, type SortSelection } from "@/lib/table/sort-state";
import { NOT_SUPPLIER } from "./bank-mapping-saved";

/** Lựa chọn chưa lưu của một mã / một người nhận. */
export interface Choice {
  value: string;
  checked: boolean;
}

const CLASS_LABELS: Record<CodeClass["cls"], string> = { supplier: "Mã của NCC", project: "Mã công trình", unclear: "Chưa rõ" };
/** Nhãn mức khớp của gợi ý NCC: đã tick thì nhãn ngắn, chưa tick thì nhắc kiểm. */
const TIER_LABELS: Partial<Record<MatchTier, { short: string; hint: string }>> = {
  exact: { short: "Trùng tên", hint: "trùng tên — kiểm rồi lưu" },
  high: { short: "Khớp cao", hint: "khớp cao — kiểm rồi lưu" },
  medium: { short: "Khớp vừa", hint: "khớp vừa — kiểm rồi lưu" },
};
const HINT = "text-amber-800";

function SavedTargetText({ label }: { label: string }) {
  return <span>{label} <span className="text-muted-foreground">(đã lưu)</span></span>;
}

function SharedNote({ rows }: { rows: number }) {
  return rows > 1 ? <span className="text-muted-foreground">áp cho {rows} dòng</span> : null;
}

/** Nút chọn nhanh một đích (anh em của dự án, NCC gần giống). */
function QuickPicks({ title, items, onPick }: { title: string; items: { value: string; label: string }[]; onPick: (value: string) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className={HINT}>{title}</span>
      {items.map((i) => <Button key={i.value} type="button" size="xs" variant="outline" onClick={() => onPick(i.value)}>{i.label}</Button>)}
    </div>
  );
}

/** Tiêu đề cột sắp được: bấm lần lượt tăng → giảm → thứ tự mặc định. */
export function SortTh({ col, label, sort, onSort, className }: {
  col: PairSortKey; label: string; sort: SortSelection; onSort: (s: SortSelection) => void; className: string;
}) {
  const dir = sort.mode !== "default" && sort.col === col ? sort.mode : null;
  return (
    <th className={className} aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"}>
      <button type="button" className="font-medium hover:underline" onClick={() => onSort(nextSortState(col, sort))} title="Bấm để sắp: tăng → giảm → mặc định">
        {label}{dir === "asc" ? " ↑" : dir === "desc" ? " ↓" : ""}
      </button>
    </th>
  );
}

export function ClassCell({ cls }: { cls: CodeClass | undefined }) {
  if (!cls) return <span className="text-muted-foreground">—</span>;
  return (
    <div>
      <div className="whitespace-nowrap">{CLASS_LABELS[cls.cls]}</div>
      {cls.note && <div className="text-muted-foreground">{cls.note}</div>}
    </div>
  );
}

export function ProjectCell({ code, saved, choice, prefill, cls, rows, options, labelOf, onChange }: {
  code: string; saved: string | null; choice: Choice; prefill: string; cls: CodeClass | undefined; rows: number;
  options: readonly SearchableOption[]; labelOf: (value: string) => string; onChange: (next: Partial<Choice>) => void;
}) {
  if (saved !== null) return <SavedTargetText label={saved} />;
  const siblings = cls?.siblings ?? [];
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <input type="checkbox" checked={choice.checked} disabled={choice.value === ""} onChange={(e) => onChange({ checked: e.target.checked })} aria-label={`Chọn gán mã ${code}`} />
        <SearchableSelect name={`bank-code-${code}`} options={options} value={choice.value} onChange={(v) => onChange({ value: v, checked: v !== "" })} placeholder="Chọn công trình (mọi trạng thái)" className="min-w-56" aria-label={`Công trình của mã ${code}`} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {choice.value !== "" && choice.value === prefill && !choice.checked && <span className={HINT}>gợi ý theo lớp mã — kiểm rồi lưu</span>}
        <SharedNote rows={rows} />
      </div>
      {siblings.length > 0 && choice.value === "" && (
        <QuickPicks
          title="Mã có thể phủ nhiều giai đoạn — chọn:"
          items={siblings.map((id) => ({ value: String(id), label: labelOf(String(id)) }))}
          onPick={(v) => onChange({ value: v, checked: true })}
        />
      )}
    </div>
  );
}

export function SupplierCell({ payeeKey, label, saved, choice, suggestion, rows, options, labelOf, onChange }: {
  payeeKey: string; label: string; saved: string | null; choice: Choice; suggestion: SupplierSuggestion | undefined; rows: number;
  options: readonly SearchableOption[]; labelOf: (value: string) => string; onChange: (next: Partial<Choice>) => void;
}) {
  if (saved !== null) return <SavedTargetText label={saved} />;
  const suggested = suggestion?.supplierId == null ? "" : String(suggestion.supplierId);
  const tier = suggestion && suggested !== "" && choice.value === suggested ? TIER_LABELS[suggestion.tier] : undefined;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <input type="checkbox" checked={choice.checked} disabled={choice.value === ""} onChange={(e) => onChange({ checked: e.target.checked })} aria-label={`Chọn gán ${label}`} />
        <SearchableSelect name={`bank-payee-${payeeKey}`} options={options} value={choice.value} onChange={(v) => onChange({ value: v, checked: v !== "" })} placeholder="Chọn NCC" className="min-w-56" aria-label={`NCC của ${label}`} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="xs" variant="outline" onClick={() => onChange({ value: NOT_SUPPLIER, checked: true })}>Không phải NCC</Button>
        {tier && (choice.checked
          ? <span className="rounded border px-1 text-muted-foreground">{tier.short}</span>
          : <span className={HINT}>{tier.hint}</span>)}
        <SharedNote rows={rows} />
      </div>
      {suggestion?.tier === "tie" && choice.value === "" && (
        <QuickPicks
          title="Gần giống — chọn:"
          items={suggestion.alternatives.map((id) => ({ value: String(id), label: labelOf(String(id)) }))}
          onPick={(v) => onChange({ value: v, checked: true })}
        />
      )}
    </div>
  );
}
