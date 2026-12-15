"use client";

/** Nút "Bỏ" một tệp của Hộp tệp AI (hỏi lại trước khi bỏ). Tệp đã chuyển: dòng ở module đích giữ nguyên. */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { discardInboxItem } from "@/lib/hop-tep-ai/inbox-service";

export function DiscardButton({ itemId, handedOff = false, liveBankBatches = 0 }: { itemId: number; handedOff?: boolean; liveBankBatches?: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onClick() {
    const batches = liveBankBatches > 0
      ? ` Tệp có ${liveBankBatches} lô đã ghi vào sổ công nợ — các dòng đó giữ nguyên; hoàn tác vẫn làm được ở danh sách lô.`
      : "";
    const ask = handedOff
      ? `Bỏ tệp này khỏi Hộp tệp AI? Dữ liệu đã chuyển sang module đích giữ nguyên.${batches}`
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
