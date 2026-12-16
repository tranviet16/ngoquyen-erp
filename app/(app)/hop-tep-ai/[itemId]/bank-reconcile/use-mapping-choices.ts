"use client";

/**
 * Lựa chọn chưa lưu của một bảng gán, giữ theo khóa (nhóm nội dung, hay người nhận) chứ không theo dòng. Chỉ giữ những
 * ô chủ đã đụng; ô chưa đụng lấy giá trị điền sẵn và KHÔNG tick: gợi ý không bao giờ tự được lưu.
 */

import { useState } from "react";

export interface Choice {
  value: string;
  checked: boolean;
}

type Choices = ReadonlyMap<string, Choice>;

const ready = (c: Choice) => c.checked && c.value !== "";

/**
 * @param keys các khóa còn chưa lưu; phải giữ nguyên mảng giữa các lần vẽ (useMemo), đổi mảng nghĩa là trang vừa tải lại.
 * @param prefill giá trị điền sẵn của một khóa ("" khi không có gợi ý).
 */
export function useMappingChoices(keys: readonly string[], prefill: (key: string) => string) {
  const [choices, setChoices] = useState<Choices>(() => new Map());
  // Trang tải lại sau khi lưu thì khóa vừa lưu rời danh sách: bỏ lựa chọn cũ của chúng ngay lúc đó (bỏ sớm hơn thì ô
  // nháy về gợi ý trong lúc chờ), để gán bị xóa sau này không hiện lại với dấu tick cũ.
  const [seen, setSeen] = useState(keys);
  if (seen !== keys) {
    setSeen(keys);
    const live = new Set(keys);
    setChoices((m) => new Map([...m].filter(([k]) => live.has(k))));
  }

  const choice = (key: string): Choice => choices.get(key) ?? { value: prefill(key), checked: false };
  const set = (targets: readonly string[], next: Partial<Choice>) => setChoices((m) => {
    const out = new Map(m);
    for (const k of targets) out.set(k, { ...(m.get(k) ?? { value: prefill(k), checked: false }), ...next });
    return out;
  });
  const picked = keys.filter((k) => ready(choice(k)));
  return { choice, set, picked, uncheckAll: () => set(picked, { checked: false }) };
}
