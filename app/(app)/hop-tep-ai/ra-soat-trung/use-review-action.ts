"use client";

import { useState, useTransition } from "react";
import { unstable_isUnrecognizedActionError as isOutdatedPage, useRouter } from "next/navigation";
import { orFailure } from "@/lib/hop-tep-ai/delivery-review-submit";
import type { ActionResult } from "@/lib/vat-tu-ncc/action-result";

// Bấm lại an toàn: việc đã xong thì nhóm đã đổi và server từ chối lần thứ hai.
const LOST = "Chưa nhận được kết quả — tải lại trang để xem đã xử lý tới đâu.";

export interface ActionMessage {
  ok: boolean;
  text: string;
}

/** Chạy một lệnh của trang rồi tải lại dữ liệu; `onDone` trả câu báo khi thành công. */
export function useReviewAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<ActionMessage | null>(null);
  const run = <T extends object>(fn: () => Promise<ActionResult<T>>, onDone: (result: T) => ActionMessage) =>
    start(async () => {
      const result = await orFailure(fn, isOutdatedPage, LOST);
      setMessage(result.ok ? onDone(result) : { ok: false, text: result.message });
      router.refresh();
    });
  return { pending, message, run };
}
