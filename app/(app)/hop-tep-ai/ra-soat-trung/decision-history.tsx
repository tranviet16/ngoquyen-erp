"use client";

/** Các quyết định còn hiệu lực. «Xét lại» đưa các phiếu của quyết định về danh sách chờ xét. */

import { Button } from "@/components/ui/button";
import { slipNumberText } from "@/lib/hop-tep-ai/delivery-slip-number";
import type { DecisionSlip, DecisionView } from "@/lib/hop-tep-ai/duplicate-review-data";
import { reviewDecisionAgain } from "@/lib/hop-tep-ai/duplicate-review-service";
import { formatDateTime } from "@/lib/utils/format";
import { dateText } from "./slip-copy";
import { useReviewAction } from "./use-review-action";

const nameOf = (s: DecisionSlip) =>
  `phiếu ${s.no} của tệp #${s.fileId} (${s.state === null ? "đã bỏ, hoặc không còn trong sổ" : `${slipNumberText(s.slipNumber)}, ${dateText(s.date)}`})`;

function decisionText({ verdict, slip, other }: DecisionView): string {
  const [a, b] = [nameOf(slip), nameOf(other)];
  const first = `${a[0].toUpperCase()}${a.slice(1)}`;
  if (verdict === "listed") return `${first} đã có trong bảng kê ở ${b}.`;
  return `${first} và ${b} là ${verdict === "same" ? "cùng một tờ" : "hai phiếu khác nhau"}.`;
}

export function DecisionHistory({ decisions }: { decisions: readonly DecisionView[] }) {
  const { pending, message, run } = useReviewAction();
  if (decisions.length === 0) return null;
  const lost = decisions.filter((d) => d.lost).length;
  const again = (d: DecisionView) => run(() => reviewDecisionAgain(d.id), ({ reopened }) => ({
    ok: true,
    text: reopened.length === 0 ? "Đã đưa về danh sách chờ xét." : `Đã đưa về danh sách chờ xét; ${reopened.map((id) => `tệp #${id}`).join(", ")} mở lại ở tab «Chờ xác nhận».`,
  }));
  return (
    <section className="space-y-3">
      {message && <p role="status" className={message.ok ? "text-sm text-emerald-700 dark:text-emerald-300" : "text-sm text-destructive"}>{message.text}</p>}
      <details>
        <summary className="cursor-pointer text-lg font-semibold">
          Đã xử lý ({decisions.length}{lost > 0 && `, trong đó ${lost} phiếu không còn bản nào trong sổ`})
        </summary>
        <ul className="mt-2 divide-y rounded-lg border">
          {decisions.map((d) => (
            <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 p-3 text-sm">
              <div className="min-w-0">
                <p>{decisionText(d)}</p>
                {d.lost && <p className="text-amber-800 dark:text-amber-300">Phiếu đã bỏ qua vì trùng, nhưng nay không còn bản nào của nó trong sổ.</p>}
                <p className="text-xs text-muted-foreground">
                  {formatDateTime(d.decidedAt)}{!d.revocable && " · tệp đã ghi hoặc đã bỏ nên không xét lại được; nếu là phiếu khác thì nhập tay ở trang phiếu ngày của NCC"}
                </p>
              </div>
              {d.revocable && <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => again(d)}>Xét lại</Button>}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
