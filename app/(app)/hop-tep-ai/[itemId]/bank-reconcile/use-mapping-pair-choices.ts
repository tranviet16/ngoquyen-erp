"use client";

/**
 * Lựa chọn chưa lưu của bảng gán theo cặp, giữ theo MÃ và theo NGƯỜI NHẬN (không theo dòng), nên mọi dòng cùng mã /
 * cùng người nhận luôn cùng một đích. Chỉ giữ những ô chủ đã đụng; ô chưa đụng lấy giá trị điền sẵn từ gợi ý và
 * KHÔNG tick — chỉ tay chủ hay hai nút tick hàng loạt mới tick.
 */

import { useState } from "react";
import type { SupplierSuggestion } from "@/lib/hop-tep-ai/bank-reconcile/name-similarity";
import type { CodeClass } from "@/lib/hop-tep-ai/bank-reconcile/object-code-classify";
import type { Choice } from "./bank-mapping-pair-cells";
import { NO_PROJECT } from "./bank-mapping-saved";

type Choices = ReadonlyMap<string, Choice>;

/** NCC điền sẵn: chỉ gợi ý bậc trùng tên / cao / vừa (bậc khác không có `supplierId`). */
export function payeePrefillOf(suggestions: ReadonlyMap<string, SupplierSuggestion>, key: string): string {
  const id = suggestions.get(key)?.supplierId;
  return id == null ? "" : String(id);
}

/** Mã của NCC → "Không mang công trình"; mã công trình không có anh em → dự án đó; còn lại để trống. */
export function codePrefillOf(classes: ReadonlyMap<string, CodeClass>, code: string): string {
  const c = classes.get(code);
  if (c?.cls === "supplier") return NO_PROJECT;
  return c?.cls === "project" && c.projectId !== null ? String(c.projectId) : "";
}

/** Đặt `next` cho các khóa; khóa chưa có lựa chọn thì bắt đầu từ giá trị điền sẵn. */
function updated(m: Choices, keys: readonly string[], prefill: (key: string) => string, next: Partial<Choice>): Choices {
  const out = new Map(m);
  for (const k of keys) out.set(k, { ...(m.get(k) ?? { value: prefill(k), checked: false }), ...next });
  return out;
}

/** Chỉ giữ lựa chọn của các khóa còn chưa lưu gán. */
function keptFor(m: Choices, keys: readonly string[]): Choices {
  const live = new Set(keys);
  return [...m.keys()].every((k) => live.has(k)) ? m : new Map([...m].filter(([k]) => live.has(k)));
}

const ready = (c: Choice) => c.checked && c.value !== "";

export function useMappingPairChoices({ payeeKeys, codes, suggestions, classes }: {
  /** Người nhận / mã chưa lưu gán của tệp. */
  payeeKeys: readonly string[];
  codes: readonly string[];
  suggestions: ReadonlyMap<string, SupplierSuggestion>;
  classes: ReadonlyMap<string, CodeClass>;
}) {
  const [payeeChoices, setPayeeChoices] = useState<Choices>(() => new Map());
  const [codeChoices, setCodeChoices] = useState<Choices>(() => new Map());
  // Khi trang tải lại sau khi lưu, khóa vừa lưu rời danh sách chưa lưu: bỏ lựa chọn cũ của chúng ngay lúc đó (bỏ sớm
  // hơn thì ô nháy về gợi ý trong lúc chờ), để gán bị xóa sau này không hiện lại với dấu tick cũ.
  const [seen, setSeen] = useState({ payeeKeys, codes });
  if (seen.payeeKeys !== payeeKeys || seen.codes !== codes) {
    setSeen({ payeeKeys, codes });
    setPayeeChoices((m) => keptFor(m, payeeKeys));
    setCodeChoices((m) => keptFor(m, codes));
  }

  const payeePrefill = (key: string) => payeePrefillOf(suggestions, key);
  const codePrefill = (code: string) => codePrefillOf(classes, code);
  const payeeChoice = (key: string): Choice => payeeChoices.get(key) ?? { value: payeePrefill(key), checked: false };
  const codeChoice = (code: string): Choice => codeChoices.get(code) ?? { value: codePrefill(code), checked: false };
  const pickedPayees = payeeKeys.filter((k) => ready(payeeChoice(k)));
  const pickedCodes = codes.filter((c) => ready(codeChoice(c)));

  return {
    payeeChoice, codeChoice, codePrefill, pickedPayees, pickedCodes,
    setPayee: (keys: readonly string[], next: Partial<Choice>) => setPayeeChoices((m) => updated(m, keys, payeePrefill, next)),
    setCode: (keys: readonly string[], next: Partial<Choice>) => setCodeChoices((m) => updated(m, keys, codePrefill, next)),
    /** Bỏ tick mọi ô đang tick (giữ đích đã chọn). */
    uncheckAll: () => {
      setPayeeChoices((m) => updated(m, pickedPayees, payeePrefill, { checked: false }));
      setCodeChoices((m) => updated(m, pickedCodes, codePrefill, { checked: false }));
    },
    // Tick hàng loạt chỉ những ô còn đúng giá trị điền sẵn: không tick đè lên lựa chọn chủ đã đổi.
    strongPayees: payeeKeys.filter((k) => {
      const tier = suggestions.get(k)?.tier;
      const c = payeeChoice(k);
      return (tier === "exact" || tier === "high") && !c.checked && c.value !== "" && c.value === payeePrefill(k);
    }),
    supplierCodes: codes.filter((code) => {
      const c = codeChoice(code);
      return classes.get(code)?.cls === "supplier" && !c.checked && c.value === NO_PROJECT;
    }),
  };
}
