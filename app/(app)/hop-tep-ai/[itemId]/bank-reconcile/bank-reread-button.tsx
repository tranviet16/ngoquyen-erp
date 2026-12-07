"use client";

/** "Đọc lại tệp": đọc lại sổ ngân hàng đã mở bằng bộ đọc hiện tại (khi bản đọc đã cũ). */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { rereadBankLedgerAction } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";

export function BankRereadButton({ itemId }: { itemId: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const reread = () => start(async () => {
    const res = await rereadBankLedgerAction(itemId);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setError(null);
    router.refresh();
  });

  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={reread} disabled={pending}>{pending ? "Đang đọc lại…" : "Đọc lại tệp"}</Button>
      {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
    </span>
  );
}
