"use client";

/**
 * Trang của chủ tự nhận kết quả máy đọc: khi còn việc chờ, gọi `sync` (server action nhận kết quả) 5 giây một
 * lần, làm mới trang khi có kết quả mới, và hiện trạng thái máy đọc (tạm dừng / không chạy). Tab ẩn thì không
 * gọi. Không có việc chờ thì chỉ hiện trạng thái lúc dựng trang.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AiStatusBanner } from "./ai-status-banner";

const INTERVAL_MS = 5_000;

type SyncResult = { ok: true; processed: number; worker: { message: string | null } } | { ok: false; message: string };

interface Props {
  /** Còn việc đang chờ máy đọc. */
  active: boolean;
  sync: () => Promise<SyncResult>;
  /** Trạng thái máy đọc lúc dựng trang (`null` khi không ở chế độ máy đọc). */
  initialMessage: string | null;
}

export function AiJobPoller({ active, sync, initialMessage }: Props) {
  const router = useRouter();
  // `undefined`: chưa nhận lần nào — dùng trạng thái lúc dựng trang.
  const [live, setMessage] = useState<string | null | undefined>(undefined);
  const message = live === undefined ? initialMessage : live;
  const busy = useRef(false);

  useEffect(() => {
    if (!active) return;
    const tick = async () => {
      if (busy.current || document.visibilityState !== "visible") return;
      busy.current = true;
      try {
        const res = await sync();
        if (!res.ok) {
          setMessage(res.message);
          return;
        }
        setMessage(res.worker.message);
        if (res.processed > 0) router.refresh();
      } catch {
        setMessage("Mất kết nối khi nhận kết quả máy đọc — đang thử lại");
      } finally {
        busy.current = false;
      }
    };
    const timer = window.setInterval(() => void tick(), INTERVAL_MS);
    void tick();
    return () => window.clearInterval(timer);
  }, [active, sync, router]);

  return <AiStatusBanner message={message} />;
}
