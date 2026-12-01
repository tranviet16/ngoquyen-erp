"use client";

/** Nút của chủ trên trang một tệp: "Lưu vào hồ sơ dự án" (tệp chỉ tóm tắt) và "Cho AI đọc chi tiết lại". */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requestDetailRead, saveToProjectRecords } from "@/lib/hop-tep-ai/inbox-service";

function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, okText: string) =>
    start(async () => {
      const res = await fn();
      setMessage(res.ok ? { ok: true, text: okText } : { ok: false, text: res.message });
      if (res.ok) router.refresh();
    });
  return { pending, message, run };
}

function Message({ message }: { message: { ok: boolean; text: string } | null }) {
  if (!message) return null;
  return <span role="status" className={message.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>{message.text}</span>;
}

export function SaveRecordButton({ itemId }: { itemId: number }) {
  const { pending, message, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button type="button" onClick={() => run(() => saveToProjectRecords(itemId), "Đã lưu vào hồ sơ dự án.")} disabled={pending}>
        Lưu vào hồ sơ dự án
      </Button>
      <Message message={message} />
    </span>
  );
}

export function RetryDetailReadButton({ itemId }: { itemId: number }) {
  const { pending, message, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={() => run(() => requestDetailRead(itemId), "Đã xếp cho máy đọc chi tiết.")} disabled={pending}>
        Cho AI đọc chi tiết lại
      </Button>
      <Message message={message} />
    </span>
  );
}
