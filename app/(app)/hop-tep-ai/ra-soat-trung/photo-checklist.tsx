"use client";

/** Các ảnh phiếu giao hàng đã ghi: đánh dấu «Đã kiểm tra và duyệt» cả đợt với ảnh đã đủ, từng ảnh với ảnh cần đọc lý do. */

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { markChecked, unmarkChecked } from "@/lib/hop-tep-ai/duplicate-review-service";
import type { PhotoCheck } from "@/lib/hop-tep-ai/photo-check";
import { formatDateTime } from "@/lib/utils/format";
import { useReviewAction } from "./use-review-action";

export function PhotoChecklist({ photos }: { photos: readonly PhotoCheck[] }) {
  const { pending, message, run } = useReviewAction();
  const waiting = photos.filter((p) => p.checkedAt === null);
  const ready = waiting.filter((p) => p.status === "ready");
  const checked = photos.filter((p) => p.checkedAt !== null);
  if (photos.length === 0) return null;

  const mark = (list: readonly PhotoCheck[], acknowledged: boolean) => run(
    () => markChecked(list.map((p) => p.fileId), acknowledged),
    (result) => ({
      ok: result.refused.length === 0,
      text: `Đã đánh dấu ${result.checked.length} ảnh.${result.refused.length > 0 ? ` Chưa đánh dấu được ${result.refused.map((id) => `#${id}`).join(", ")}: ảnh vừa có thay đổi.` : ""}`,
    }),
  );
  const markOne = (p: PhotoCheck) => {
    if (p.status === "attention" && !window.confirm(`${p.reasons.join("\n")}\n\nVẫn đánh dấu ảnh này là đã kiểm tra và duyệt?`)) return;
    mark([p], p.status === "attention");
  };

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Đánh dấu ảnh đã kiểm tra ({waiting.length} ảnh chưa đánh dấu)</h2>
        <p className="text-sm text-muted-foreground">Ảnh đánh dấu được khi mọi phiếu của nó đã có trong sổ, hoặc là bản chụp lại của phiếu đã có trong sổ.</p>
      </div>
      {message && <p role="status" className={message.ok ? "text-sm text-emerald-700 dark:text-emerald-300" : "text-sm text-destructive"}>{message.text}</p>}
      {waiting.length > 0 && (
        <Button type="button" disabled={pending || ready.length === 0} onClick={() => mark(ready, false)}>Đã kiểm tra và duyệt {ready.length} ảnh đã đủ</Button>
      )}
      {waiting.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {waiting.map((p) => (
            <PhotoRow key={p.fileId} photo={p}>
              {p.status === "blocked"
                ? <StatusBadge label="Còn phiếu chờ xét" tone="warning" />
                : <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => markOne(p)}>Đã kiểm tra và duyệt</Button>}
            </PhotoRow>
          ))}
        </ul>
      )}
      {checked.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">Đã kiểm tra và duyệt ({checked.length})</summary>
          <ul className="mt-2 divide-y rounded-lg border">
            {checked.map((p) => (
              <PhotoRow key={p.fileId} photo={p}>
                {p.status === "blocked" && <StatusBadge label="Có thay đổi, cần xem lại" tone="warning" />}
                <span className="text-xs text-muted-foreground">{formatDateTime(p.checkedAt)}</span>
                <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => run(() => unmarkChecked(p.fileId), () => ({ ok: true, text: `Đã bỏ dấu ảnh #${p.fileId}.` }))}>Bỏ dấu</Button>
              </PhotoRow>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function PhotoRow({ photo, children }: { photo: PhotoCheck; children: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 p-3 text-sm">
      <div className="min-w-0 break-words">
        <p>
          <Link href={`/hop-tep-ai/${photo.fileId}`} className="font-medium hover:underline">{photo.filename}</Link>
          <span className="text-muted-foreground"> · #{photo.fileId} · {photo.recorded}/{photo.slipCount} phiếu trong sổ</span>
        </p>
        {photo.reasons.map((r) => <p key={r} className="text-xs text-muted-foreground">{r}</p>)}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </li>
  );
}
