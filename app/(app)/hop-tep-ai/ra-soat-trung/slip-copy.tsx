"use client";

/** Một bản chụp của tờ phiếu trên thẻ nhóm: ở ảnh nào, chỗ nào, đang ở đâu trong quy trình, và số liệu; chỗ khác bản được giữ thì tô nổi. */

import Link from "next/link";
import type { ReactNode } from "react";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { formatPlain, isoToDmy } from "@/lib/hop-tep-ai/delivery-draft";
import type { OtherSlipState } from "@/lib/hop-tep-ai/delivery-cross-file-match";
import { slipNumberText } from "@/lib/hop-tep-ai/delivery-slip-number";
import { printedNameBeside, type SlipDifferences } from "@/lib/hop-tep-ai/duplicate-review-choice";
import type { SlipView } from "@/lib/hop-tep-ai/duplicate-review-data";

export const STATE_LABEL: Record<OtherSlipState, string> = { recorded: "Đã ghi sổ", held: "Giữ lại, chưa ghi", waiting: "Chờ duyệt", skipped: "Đã bỏ qua" };
const STATE_TONE: Record<OtherSlipState, StatusTone> = { recorded: "success", held: "warning", waiting: "info", skipped: "neutral" };

export const dateText = (date: string | null): string => (!date ? "không rõ ngày" : /^\d{4}-\d{2}-\d{2}$/.test(date) ? isoToDmy(date) : `ngày in «${date}»`);

const DIFFERENT = "rounded bg-amber-100 px-1 dark:bg-amber-500/20";

function Fact({ label, different, children }: { label: string; different: boolean; children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>
      <dd className={different ? DIFFERENT : undefined}>{children}{different && <span className="sr-only"> (khác bản được giữ)</span>}</dd>
    </div>
  );
}

export function SlipCopy({ slip, differences, children }: { slip: SlipView; differences: SlipDifferences; children?: ReactNode }) {
  const printedSupplier = printedNameBeside(slip);
  return (
    <div className="min-w-0 space-y-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          Tệp {slip.openable ? <Link href={`/hop-tep-ai/${slip.fileId}`} className="hover:underline">#{slip.fileId}</Link> : `#${slip.fileId} (đã bỏ)`}
          {slip.slipCount > 1 && ` · phiếu ${slip.no}/${slip.slipCount}`}
        </p>
        <StatusBadge label={STATE_LABEL[slip.state]} tone={STATE_TONE[slip.state]} />
      </div>
      <p className="break-words text-xs text-muted-foreground">
        {slip.filename}{slip.position && ` · ${slip.position}`}
        {slip.openable && <> · <a href={`/api/hop-tep-ai/${slip.fileId}/file`} target="_blank" rel="noopener noreferrer" className="hover:underline">Mở ảnh ↗</a></>}
      </p>
      <dl className="space-y-0.5">
        <Fact label="Số phiếu" different={differences.number}>{slip.slipNumber ?? "không có số"}{slip.numberDoubted && " (AI đọc chưa chắc)"}</Fact>
        <Fact label="Ngày" different={differences.date}>{dateText(slip.date)}</Fact>
        <Fact label="NCC" different={differences.supplier}>
          {slip.supplier ?? "—"}{printedSupplier && <span className="text-muted-foreground"> (in trên phiếu: {printedSupplier})</span>}
        </Fact>
        <Fact label="Công trình" different={differences.project}>{slip.project ?? "—"}</Fact>
      </dl>
      <ul className="space-y-0.5 border-t pt-2" aria-label={`Các dòng của phiếu ${slipNumberText(slip.slipNumber)}`}>
        {slip.lines.map((line, i) => (
          <li key={i} className="flex justify-between gap-3">
            <span className="min-w-0 break-words">{line.name || "—"}{line.date !== slip.date && line.date && <span className="text-muted-foreground"> · {dateText(line.date)}</span>}</span>
            <span className={`shrink-0 tabular-nums ${differences.lines[i] ? DIFFERENT : ""}`}>
              {Number.isFinite(line.qty) ? formatPlain(line.qty) : "?"}{differences.lines[i] && <span className="sr-only"> (bản được giữ không có dòng này)</span>}
            </span>
          </li>
        ))}
      </ul>
      {(slip.pricedLines > 0 || slip.withVat) && (
        <p className="text-xs text-muted-foreground">
          {[slip.pricedLines > 0 ? `Có đơn giá ở ${slip.pricedLines}/${slip.lines.length} dòng` : null, slip.withVat ? "có thuế GTGT" : null].filter(Boolean).join(", ")}
        </p>
      )}
      {children}
    </div>
  );
}

/** Các ảnh cạnh nhau. Chỉ dựng khi chủ bấm xem: mỗi lần mở ảnh ghi một dòng nhật ký. */
export function SlipPhotos({ slips }: { slips: readonly SlipView[] }) {
  const files = [...new Map(slips.map((s) => [s.fileId, s])).values()];
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {files.map((s) => (
        <figure key={s.fileId} className="min-w-0 space-y-1">
          <figcaption className="text-xs text-muted-foreground">
            Tệp #{s.fileId}: {slips.filter((x) => x.fileId === s.fileId).map((x) => `phiếu ${x.no}${x.position ? ` (${x.position})` : ""}`).join(", ")}
          </figcaption>
          {s.openable && s.image
            ? (
              <div className="max-h-[70vh] overflow-auto rounded-md border">
                {/* Ảnh cần quyền và không được lưu đệm, nên không qua bộ tối ưu ảnh. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/hop-tep-ai/${s.fileId}/file`} alt={`Ảnh của tệp #${s.fileId}`} className="w-full" />
              </div>
            )
            : <p className="rounded-md border p-3 text-sm text-muted-foreground">{s.openable ? "Tệp này không phải ảnh, bấm «Mở ảnh» để xem ở tab mới." : "Tệp đã bỏ nên không mở được nữa."}</p>}
        </figure>
      ))}
    </div>
  );
}
