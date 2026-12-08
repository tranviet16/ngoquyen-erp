/** Mục "Cách đọc" cuối trang đối chiếu chi NCC (chữ dùng chung với sheet "Cách đọc" của bản Excel). */

import { HOW_TO_READ } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-explain";

export function HowToRead() {
  return (
    <details className="rounded-lg border">
      <summary className="cursor-pointer select-none px-4 py-2 font-semibold">Cách đọc</summary>
      <dl className="grid gap-x-4 gap-y-1 px-4 pb-4 pt-1 text-sm sm:grid-cols-[12rem_1fr]">
        {HOW_TO_READ.map(([term, text]) => (
          <div key={term} className="contents">
            <dt className="font-medium">{term}</dt>
            <dd className="text-muted-foreground">{text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
