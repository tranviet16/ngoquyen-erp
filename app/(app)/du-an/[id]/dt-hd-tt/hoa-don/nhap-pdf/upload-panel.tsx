"use client";

/**
 * Chọn nhiều PDF, tải lên LẦN LƯỢT từng tệp. Chỉ chủ doanh nghiệp (`readMode` khác null) mới cho AI đọc ngay
 * sau khi tải: chế độ máy đọc (`cli`) chỉ xếp việc, kết quả tự hiện ở danh sách; chế độ `api` đọc ngay (trang
 * duyệt mở ở tab khác nên không phải chờ). Người khác chỉ tải lên. Nhắc không rời trang khi còn tệp đang xử lý.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { extractInvoicePdf, uploadInvoicePdf } from "@/lib/du-an/dt-hd-tt/invoice-pdf-service";
import { invoicePdfReviewHref } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-links";

type ItemState = "waiting" | "uploading" | "uploaded" | "reading" | "queued" | "done" | "failed" | "duplicate";

interface QueueItem {
  key: string;
  name: string;
  state: ItemState;
  message?: string;
  pdfId?: number;
}

const STATE_LABEL: Record<ItemState, [string, StatusTone]> = {
  waiting: ["Chờ", "neutral"],
  uploading: ["Đang tải lên", "info"],
  uploaded: ["Đã tải lên — chờ chủ cho AI đọc", "neutral"],
  reading: ["AI đang đọc", "info"],
  queued: ["Đã xếp cho máy đọc", "info"],
  done: ["Đọc xong — chờ duyệt", "success"],
  failed: ["Lỗi", "danger"],
  duplicate: ["Đã có", "warning"],
};

interface Props {
  projectId: number;
  /** Công trình chưa nhận được hóa đơn — tắt ô tải lên. */
  disabledReason: string | null;
  /** Chế độ đọc khi người đang xem là chủ và AI đang bật; `null` → chỉ tải lên. */
  readMode: "cli" | "api" | "off" | null;
}

const HINT: Record<"cli" | "api" | "upload", string> = {
  cli: "Mỗi tệp tối đa 10 MB và 10 trang, một hóa đơn. Tệp được xếp cho máy đọc; kết quả tự hiện ở danh sách.",
  api: "Mỗi tệp tối đa 10 MB, một hóa đơn. Chọn được nhiều tệp — tệp được đọc lần lượt.",
  upload: "Mỗi tệp tối đa 10 MB, một hóa đơn. Tệp tải lên chờ chủ doanh nghiệp cho AI đọc; vẫn nhập tay được.",
};

export function UploadPanel({ projectId, disabledReason, readMode }: Props) {
  const mode = readMode === "cli" || readMode === "api" ? readMode : null;
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  const patch = (key: string, next: Partial<QueueItem>) => setQueue((q) => q.map((it) => (it.key === key ? { ...it, ...next } : it)));

  async function run(files: File[]) {
    const items = files.map((f, i) => ({ key: `${Date.now()}-${i}`, name: f.name, state: "waiting" as const }));
    setQueue(items);
    setRunning(true);
    try {
      for (const [i, file] of files.entries()) {
        const key = items[i].key;
        patch(key, { state: "uploading" });
        const fd = new FormData();
        fd.set("projectId", String(projectId));
        fd.set("file", file);
        const up = await uploadInvoicePdf(fd);
        if (!up.ok) { patch(key, { state: "failed", message: up.message }); continue; }
        if (up.duplicate) { patch(key, { state: "duplicate", pdfId: up.id, message: `Tệp này đã có (PDF #${up.id})` }); continue; }
        if (!mode) { patch(key, { state: "uploaded", pdfId: up.id }); continue; }
        patch(key, { state: "reading", pdfId: up.id });
        const ex = await extractInvoicePdf(up.id, projectId);
        if (!ex.ok) patch(key, { state: "failed", message: ex.message });
        else if (ex.queued) patch(key, { state: "queued" });
        else if (!ex.extracted) patch(key, { state: "failed", message: ex.message ?? "AI chưa đọc được — bấm Đọc lại ở danh sách" });
        else patch(key, { state: "done" });
      }
    } finally {
      setRunning(false);
      router.refresh();
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            if (files.length > 0) void run(files);
          }}
        />
        <Button type="button" onClick={() => inputRef.current?.click()} disabled={running || disabledReason !== null}>
          <Upload aria-hidden /> Tải PDF hóa đơn lên
        </Button>
        <span className="text-sm text-muted-foreground">
          {disabledReason ?? HINT[mode ?? "upload"]}
        </span>
      </div>
      {running && (
        <p className="text-sm text-amber-800">Đừng rời trang khi còn tệp đang xử lý; tệp đã tải lên vẫn đọc lại được từ danh sách.</p>
      )}
      {queue.length > 0 && (
        <ul className="space-y-1 text-sm">
          {queue.map((it) => {
            const [label, tone] = STATE_LABEL[it.state];
            return (
              <li key={it.key} className="flex flex-wrap items-center gap-2">
                <StatusBadge label={label} tone={tone} />
                <span className="font-medium">{it.name}</span>
                {it.message && <span className="text-muted-foreground">{it.message}</span>}
                {it.pdfId && (it.state === "done" || it.state === "duplicate") && (
                  <a href={invoicePdfReviewHref(projectId, it.pdfId)} target="_blank" rel="noopener" className="underline-offset-2 hover:underline">
                    Mở trang duyệt
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
