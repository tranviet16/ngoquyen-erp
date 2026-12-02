"use client";

/**
 * Một câu hỏi trên thẻ xác nhận: tối đa 3 lựa chọn lấy từ ERP, "Khác…" (chọn trong cả danh sách) và "Không có
 * trong danh sách". Giá trị: id đã chọn, `null` = không có, `undefined` = chưa trả lời.
 */

import { useId } from "react";
import { SearchableSelect } from "@/components/ui/searchable-select";

export type ChoiceAnswer = { mode: "option" | "other"; id: number | null } | { mode: "none" } | undefined;

export const answerValue = (a: ChoiceAnswer): number | null | undefined =>
  a === undefined ? undefined : a.mode === "none" ? null : a.id ?? undefined;

interface Props {
  label: string;
  question: boolean;
  optionIds: number[];
  /** Mọi lựa chọn hợp lệ (cho "Khác…"), kèm nhãn hiện ra. */
  all: { id: number; label: string }[];
  value: ChoiceAnswer;
  onChange: (next: ChoiceAnswer) => void;
}

export function ChoiceQuestion({ label, question, optionIds, all, value, onChange }: Props) {
  const name = useId();
  const labelOf = new Map(all.map((o) => [o.id, o.label]));
  const options = optionIds.filter((id) => labelOf.has(id));
  return (
    <fieldset className="space-y-1 text-sm">
      <legend className="font-medium">
        {label} {question && <span className="text-amber-800">— cần chọn</span>}
      </legend>
      {options.map((id) => (
        <label key={id} className="flex items-center gap-2">
          <input type="radio" name={name} checked={value?.mode === "option" && value.id === id} onChange={() => onChange({ mode: "option", id })} />
          {labelOf.get(id)}
        </label>
      ))}
      <label className="flex items-center gap-2">
        <input type="radio" name={name} checked={value?.mode === "other"} onChange={() => onChange({ mode: "other", id: null })} />
        Khác…
      </label>
      {value?.mode === "other" && (
        <SearchableSelect
          name={`${name}-other`}
          aria-label={`${label}: chọn khác`}
          options={all.map((o) => ({ value: String(o.id), label: o.label }))}
          value={value.id ? String(value.id) : ""}
          onChange={(v) => onChange({ mode: "other", id: v ? Number(v) : null })}
          placeholder="Tìm…"
        />
      )}
      <label className="flex items-center gap-2">
        <input type="radio" name={name} checked={value?.mode === "none"} onChange={() => onChange({ mode: "none" })} />
        Không có trong danh sách
      </label>
    </fieldset>
  );
}
