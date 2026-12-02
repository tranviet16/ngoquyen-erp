"use client";

/** Nút "Bỏ" một tệp của Hộp tệp AI (hỏi lại trước khi bỏ). Tệp đã chuyển: dòng ở module đích giữ nguyên. */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { discardInboxItem } from "@/lib/hop-tep-ai/inbox-service";

export function DiscardButton({ itemId, handedOff = false }: { itemId: number; handedOff?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onClick() {
    const ask = handedOff
      ? "Bỏ tệp này khỏi Hộp tệp AI? Dữ liệu đã chuyển sang module đích giữ nguyên."
      : "Bỏ tệp này khỏi Hộp tệp AI?";
    if (!window.confirm(ask)) return;
    start(async () => {
      const res = await discardInboxItem(itemId);
      if (!res.ok) setError(res.message);
      else router.refresh();
    });
  }

  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="ghost" onClick={onClick} disabled={pending}>Bỏ</Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}
