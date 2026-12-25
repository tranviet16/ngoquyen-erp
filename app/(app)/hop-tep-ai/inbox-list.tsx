/**
 * Bảng tệp của Hộp tệp AI.
 *   - `UploaderInboxList`: nhân viên — chỉ tên tệp, thời gian, trạng thái tệp của mình (không có kết quả AI).
 *   - `OwnerInboxTable`: chủ — kèm người tải, gợi ý, loại AI đề xuất, ghi chú trùng nội dung, phiếu có ở nhiều tệp, link trang đích.
 */

import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import type { OwnerItemView, UploaderItemView } from "@/lib/hop-tep-ai/inbox-queries";
import { DOC_TYPE_LABELS, EXCEL_NO_TEMPLATE, HANDOFF_KIND_LABELS, MAX_READ_ATTEMPTS, UPLOADER_STATUS_LABELS, type InboxStatus } from "@/lib/hop-tep-ai/inbox-types";
import { formatDateTime } from "@/lib/utils/format";
import { DiscardButton } from "./discard-button";

const STATUS_TONE: Record<InboxStatus, StatusTone> = {
  uploaded: "neutral", reading: "info", proposed: "warning", extracting: "info", extracted: "warning", handed_off: "success", discarded: "neutral",
};

const fileHref = (id: number) => `/api/hop-tep-ai/${id}/file`;

export function UploaderInboxList({ items }: { items: UploaderItemView[] }) {
  if (items.length === 0) return <EmptyState title="Chưa có tệp nào" description="Tệp bạn tải lên sẽ hiện ở đây." />;
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-muted-foreground">
        <tr><th className="py-2">Tệp</th><th>Tải lên lúc</th><th>Trạng thái</th><th /></tr>
      </thead>
      <tbody>
        {items.map((it) => (
          <tr key={it.id} className="border-t">
            <td className="py-2">
              {it.status === "discarded"
                ? <span className="text-muted-foreground">{it.filename}</span>
                : <a href={fileHref(it.id)} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline">{it.filename}</a>}
            </td>
            <td>{formatDateTime(it.createdAt)}</td>
            <td><StatusBadge label={UPLOADER_STATUS_LABELS[it.status]} tone={STATUS_TONE[it.status]} /></td>
            <td className="text-right">{it.status === "uploaded" && <DiscardButton itemId={it.id} />}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ownerStatusLabel(it: OwnerItemView): string {
  // Excel đã nhận diện mà không khớp mẫu (kể cả lần AI đọc tóm tắt đã hỏng, readError khác) thì không về "Chờ nhận diện".
  if (it.isExcel && it.status === "uploaded") {
    return it.readError === EXCEL_NO_TEMPLATE || it.readAttempts > 0 ? "Không khớp mẫu — cho AI đọc bản tóm tắt được" : "Chờ nhận diện mẫu";
  }
  if (it.waitingWorker) return it.status === "extracting" ? "Đang chờ máy đọc chi tiết" : "Đang chờ máy đọc";
  if (it.stale) return "Kẹt — chọn để đọc lại";
  if (it.status === "uploaded" && it.readAttempts >= MAX_READ_ATTEMPTS) return "Hết lượt đọc";
  if (it.status === "handed_off" && it.handoffKind) return HANDOFF_KIND_LABELS[it.handoffKind];
  return UPLOADER_STATUS_LABELS[it.status];
}

interface OwnerTableProps {
  items: OwnerItemView[];
  /** Cột chọn (tab "Chờ cho AI đọc"). */
  selectable?: { selected: ReadonlySet<number>; toggle: (id: number) => void; canSelect: (it: OwnerItemView) => boolean };
}

export function OwnerInboxTable({ items, selectable }: OwnerTableProps) {
  if (items.length === 0) return <EmptyState title="Không có tệp nào" description="Tệp ở bước này sẽ hiện ở đây." />;
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-muted-foreground">
        <tr>
          {selectable && <th className="w-8" />}
          <th className="py-2">Tệp</th><th>Người tải</th><th>Gợi ý</th><th>AI đề xuất</th><th>Trạng thái</th><th />
        </tr>
      </thead>
      <tbody>
        {items.map((it) => (
          <tr key={it.id} className="border-t align-top">
            {selectable && (
              <td className="py-2">
                <input
                  type="checkbox"
                  aria-label={`Chọn ${it.filename}`}
                  checked={selectable.selected.has(it.id)}
                  disabled={!selectable.canSelect(it)}
                  onChange={() => selectable.toggle(it.id)}
                />
              </td>
            )}
            <td className="py-2">
              <Link href={`/hop-tep-ai/${it.id}`} className="font-medium hover:underline">{it.filename}</Link>
              <div className="text-xs text-muted-foreground">
                #{it.id} · {formatDateTime(it.createdAt)} · <a href={fileHref(it.id)} target="_blank" rel="noopener noreferrer" className="hover:underline">Mở tệp</a>
              </div>
              {it.duplicateOf.length > 0 && <div className="text-xs text-amber-800">Trùng nội dung với {it.duplicateOf.map((d) => `#${d}`).join(", ")}</div>}
              {it.repeatedSlips && <div className="max-w-prose text-xs text-amber-800 dark:text-amber-300">{it.repeatedSlips}</div>}
              {it.readError && <div className="text-xs text-destructive">{it.readError}</div>}
            </td>
            <td>{it.uploaderName}</td>
            <td className="max-w-56">
              {it.hintProject && <div>{it.hintProject}</div>}
              {it.note && <div className="text-xs text-muted-foreground">“{it.note}”</div>}
            </td>
            <td>{it.docType ? DOC_TYPE_LABELS[it.docType] : "—"}</td>
            <td>
              <StatusBadge label={ownerStatusLabel(it)} tone={STATUS_TONE[it.status]} />
              {it.checked && <div className="mt-1"><StatusBadge label="Đã kiểm tra và duyệt" tone="success" /></div>}
              {it.targetHref && <div><Link href={it.targetHref} className="text-xs hover:underline">Mở nơi đã chuyển</Link></div>}
            </td>
            <td className="text-right"><DiscardButton itemId={it.id} handedOff={it.status === "handed_off"} liveBankBatches={it.liveBankBatches} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
