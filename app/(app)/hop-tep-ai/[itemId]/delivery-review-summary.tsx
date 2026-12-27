"use client";

/**
 * Phần tóm tắt của trang duyệt phiếu giao hàng: dải các phiếu trong tệp, nút đổi NCC cho mọi phiếu in tên một NCC khác,
 * và những việc còn thiếu cạnh nút ghi.
 */

import { Button } from "@/components/ui/button";
import type { CrossFileHint, OtherSlipState } from "@/lib/hop-tep-ai/delivery-cross-file-match";
import { isoToDmy } from "@/lib/hop-tep-ai/delivery-draft";
import { slipStatus, type OpenTasks } from "@/lib/hop-tep-ai/delivery-review-submit";
import { slipNumberText } from "@/lib/hop-tep-ai/delivery-slip-number";
import type { PrintedSupplierMismatch } from "@/lib/hop-tep-ai/delivery-slip-set";
import type { ReviewCatalog, ReviewState, ReviewSupplier } from "@/lib/hop-tep-ai/delivery-slip-state";

const ELSEWHERE_TEXT: Record<OtherSlipState, string> = {
  recorded: "Có thể đã ghi ở tệp khác", held: "Có thể có ở tệp khác, đang giữ lại", skipped: "Có thể đã bỏ qua ở tệp khác", waiting: "Có thể có ở tệp khác đang chờ",
};

/** Dải tóm tắt của tệp nhiều phiếu: mỗi phiếu một dòng, bấm thì nhảy tới thẻ. */
export function SlipSummary({ state, catalog, recordedNos, otherFiles, summedNos }: {
  state: ReviewState; catalog: ReviewCatalog;
  /** Các phiếu có thể đã được ghi ở tệp khác. */
  recordedNos: ReadonlySet<number>;
  /** Báo theo kết quả đọc cho các phiếu còn lại; phiếu đã ghi đứng trước. */
  otherFiles: readonly CrossFileHint[];
  /** Các phiếu có thể đã nằm trong một dòng nhập tay. */
  summedNos: ReadonlySet<number>;
}) {
  return (
    <ol className="divide-y rounded-lg border text-sm" aria-label="Các phiếu trong tệp">
      {state.slips.map((slip) => {
        const status = slipStatus(slip, catalog);
        const state = recordedNos.has(slip.read.no) ? "recorded" : otherFiles.find((h) => h.no === slip.read.no)?.state;
        // Bản kia bị bỏ qua thường chính là vì dòng nhập tay này, nên nêu dòng nhập tay trước.
        const inHandRow = summedNos.has(slip.read.no) && (!state || state === "skipped");
        const elsewhere = inHandRow ? "Có thể đã nhập tay vào sổ" : state ? ELSEWHERE_TEXT[state] : null;
        const facts = [
          slip.read.position, slipNumberText(slip.slipNumber.trim()),
          slip.date ? isoToDmy(slip.date) : "chưa có ngày",
          (slip.supplierId !== null && catalog.suppliers.get(slip.supplierId)?.name) || "chưa chọn NCC",
        ].filter(Boolean);
        const tone = status === "Bỏ qua" || status === "Giữ lại" ? "text-muted-foreground"
          : status === "Đủ" && !elsewhere ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300";
        return (
          <li key={slip.read.no}>
            <a href={`#phieu-${slip.read.no}`} className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-1.5 hover:bg-muted/50">
              <span><span className="font-medium">Phiếu {slip.read.no}</span> · {facts.join(" · ")}</span>
              <span className={tone}>{status === "Giữ lại" ? "Trùng phiếu đã ghi · Giữ lại" : elsewhere ? `${elsewhere} · ${status}` : status}</span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}

/** Mỗi NCC được in tên mà chưa được chọn: một nút đổi hết các phiếu đó. */
export function SupplierSwitches({ mismatches, manySlips, onSwitch }: {
  mismatches: readonly PrintedSupplierMismatch<ReviewSupplier>[]; manySlips: boolean; onSwitch: (nos: readonly number[], supplier: ReviewSupplier) => void;
}) {
  if (mismatches.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {mismatches.map(({ supplier, nos }) => (
        <Button
          key={supplier.id} type="button" variant="outline" size="sm"
          onClick={(e) => {
            // Nút mất sau khi đổi: giữ con trỏ bàn phím ở trang duyệt thay vì rơi về đầu trang.
            e.currentTarget.closest("fieldset")?.focus({ preventScroll: true });
            onSwitch(nos, supplier);
          }}
          className="h-auto min-h-7 max-w-full py-1 whitespace-normal"
        >
          Đổi {manySlips && `phiếu ${nos.join(", ")} `}sang «{supplier.name}»
        </Button>
      ))}
    </div>
  );
}

/** Việc còn thiếu trước khi ghi được. Tệp một phiếu là một câu; tệp nhiều phiếu là danh sách, bấm số phiếu thì nhảy tới thẻ. */
export function RemainingTasks({ tasks, manySlips }: { tasks: readonly OpenTasks[]; manySlips: boolean }) {
  if (tasks.length === 0) return null;
  if (!manySlips) return <p className="text-sm text-muted-foreground">Cần {tasks.flatMap((t) => t.problems).join("; ")}.</p>;
  const count = tasks.reduce((sum, t) => sum + t.problems.length, 0);
  return (
    <section className="text-sm text-muted-foreground" aria-label="Việc còn thiếu">
      <p className="font-medium">Còn {count} việc trước khi ghi được:</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {tasks.map(({ no, problems }) => (
          <li key={no ?? "file"}>
            {no === null ? "Cả tệp" : <a href={`#phieu-${no}`} className="underline hover:text-foreground">Phiếu {no}</a>}: {problems.join("; ")}
          </li>
        ))}
      </ul>
    </section>
  );
}
