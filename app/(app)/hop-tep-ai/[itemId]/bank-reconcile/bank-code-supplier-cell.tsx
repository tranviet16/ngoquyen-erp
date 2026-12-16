"use client";

/**
 * Ô chọn NCC của bảng mã đối tượng: cho một người nhận, hoặc cho mọi cách viết người nhận của một mã (khi mã là của
 * một NCC). Gợi ý chỉ điền sẵn kèm mức khớp; chủ tự chọn một đích thì ô được tick.
 */

import { Button } from "@/components/ui/button";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import type { SupplierPrefill } from "@/lib/hop-tep-ai/bank-reconcile/code-supplier-rows";
import { HINT, TickBox } from "./bank-mapping-parts";
import { NOT_SUPPLIER } from "./bank-mapping-saved";
import type { Choice } from "./use-mapping-choices";

/** Mức khớp của gợi ý, chắc nhất đứng đầu. */
const TIERS = [
  { tier: "exact", label: "trùng tên" }, { tier: "high", label: "khớp cao" }, { tier: "medium", label: "khớp vừa" },
  { tier: "code", label: "theo cách viết khác của cùng mã" },
] as const;

export function SupplierCell({ name, label, choices, prefills, options, labelOf, onChange }: {
  name: string;
  /** Tên đọc cho trình đọc màn hình: người nhận, hoặc mã. */
  label: string;
  /** Lựa chọn và gợi ý của từng cách viết mà ô này áp cho. */
  choices: Choice[];
  prefills: (SupplierPrefill | undefined)[];
  options: readonly SearchableOption[];
  labelOf: (value: string) => string;
  onChange: (next: Partial<Choice>) => void;
}) {
  const values = new Set(choices.map((c) => c.value));
  const value = values.size === 1 ? choices[0].value : "";
  const checked = value !== "" && choices.every((c) => c.checked);
  // Nhiều cách viết thì nêu mức khớp yếu nhất.
  const suggested = value !== "" && prefills.every((p) => p?.supplierId != null && String(p.supplierId) === value);
  const weakest = suggested ? TIERS.findLast((x) => prefills.some((p) => p?.tier === x.tier)) : undefined;
  const alternatives = value === "" ? prefills.find((p) => p?.tier === "tie")?.alternatives ?? [] : [];
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <TickBox checked={checked} partial={choices.some((c) => c.checked)} disabled={value === ""} label={`Chọn gán NCC cho ${label}`} onChange={(next) => onChange({ checked: next && value !== "" })} />
        <SearchableSelect name={`bank-supplier-${name}`} options={options} value={value} onChange={(v) => onChange({ value: v, checked: v !== "" })}
          placeholder="Chọn NCC" className="min-w-64" aria-label={`NCC của ${label}`} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {value !== NOT_SUPPLIER && <Button type="button" size="xs" variant="outline" onClick={() => onChange({ value: NOT_SUPPLIER, checked: true })}>Không phải NCC</Button>}
        {values.size > 1 && <span className={HINT}>các cách viết đang chọn NCC khác nhau</span>}
        {weakest && (checked ? <span className="rounded border px-1 text-muted-foreground">{weakest.label}</span> : <span className={HINT}>{weakest.label} — kiểm rồi tick</span>)}
      </div>
      {alternatives.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className={HINT}>Gần giống — chọn:</span>
          {alternatives.map((id) => (
            <Button key={id} type="button" size="xs" variant="outline" onClick={() => onChange({ value: String(id), checked: true })}>{labelOf(String(id))}</Button>
          ))}
        </div>
      )}
    </div>
  );
}
