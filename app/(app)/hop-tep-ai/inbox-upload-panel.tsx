"use client";

/**
 * Tải tệp lên Hộp tệp AI: chọn dự án gợi ý (chỉ dự án mình xem được) và ghi chú (≤ 200 ký tự), rồi chọn nhiều
 * tệp — tải LẦN LƯỢT từng tệp (mỗi tệp ≤ 20 MB). Nhắc không rời trang khi còn tệp đang tải.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { uploadInboxFiles } from "@/lib/hop-tep-ai/inbox-service";
import { MAX_NOTE_CHARS } from "@/lib/hop-tep-ai/inbox-types";

type ItemState = "waiting" | "uploading" | "done" | "duplicate" | "failed";

interface QueueItem {
  key: string;
  name: string;
  state: ItemState;
  message?: string;
}

const STATE_LABEL: Record<ItemState, [string, StatusTone]> = {
  waiting: ["Chờ", "neutral"],
  uploading: ["Đang tải lên", "info"],
  done: ["Đã tải lên", "success"],
  duplicate: ["Đã có", "warning"],
  failed: ["Lỗi", "danger"],
};

interface Props {
  hintProjects: { id: number; code: string; name: string }[];
}

export function InboxUploadPanel({ hintProjects }: Props) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [hint, setHint] = useState("");
  const [note, setNote] = useState("");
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
        fd.set("file", file);
        if (hint) fd.set("hintProjectId", hint);
        if (note.trim()) fd.set("note", note.trim());
        const res = await uploadInboxFiles(fd);
        const out = res.ok ? res.results[0] : null;
        if (!res.ok) patch(key, { state: "failed", message: res.message });
        else if (!out || out.error) patch(key, { state: "failed", message: out?.error ?? "Không lưu được tệp" });
        else if (out.duplicate) patch(key, { state: "duplicate", message: `Bạn đã tải tệp này lên trước đó (#${out.id})` });
        else patch(key, { state: "done" });
      }
    } finally {
      setRunning(false);
      router.refresh();
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="font-medium">Dự án (nếu biết)</span>
          <SearchableSelect
            name="hintProjectId"
            aria-label="Dự án gợi ý"
            options={hintProjects.map((p) => ({ value: String(p.id), label: `${p.code} — ${p.name}` }))}
            value={hint}
            onChange={setHint}
            emptyLabel="(không chọn)"
            placeholder="Tìm dự án…"
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Ghi chú</span>
          <Input value={note} maxLength={MAX_NOTE_CHARS} onChange={(e) => setNote(e.target.value)} placeholder="Ví dụ: hóa đơn xi măng tháng 11" />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf,image/jpeg,.jpg,.jpeg,image/png,.png,.xlsx"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            if (files.length > 0) void run(files);
          }}
        />
        <Button type="button" onClick={() => inputRef.current?.click()} disabled={running}>
          <Upload aria-hidden /> Chọn tệp để tải lên
        </Button>
        <span className="text-sm text-muted-foreground">PDF, JPG, PNG hoặc Excel (.xlsx), mỗi tệp tối đa 20 MB. Dự án và ghi chú áp cho cả đợt tải.</span>
      </div>
      {running && <p className="text-sm text-amber-800">Đừng rời trang khi còn tệp đang tải lên.</p>}
      {queue.length > 0 && (
        <ul className="space-y-1 text-sm">
          {queue.map((it) => {
            const [label, tone] = STATE_LABEL[it.state];
            return (
              <li key={it.key} className="flex flex-wrap items-center gap-2">
                <StatusBadge label={label} tone={tone} />
                <span className="font-medium">{it.name}</span>
                {it.message && <span className="text-muted-foreground">{it.message}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
