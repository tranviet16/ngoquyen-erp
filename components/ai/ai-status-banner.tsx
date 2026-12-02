/**
 * Dải báo trạng thái AI đọc tệp (tạm dừng, máy đọc không chạy, AI tắt). Không hiện gì khi `message` rỗng.
 * Dùng chung cho các trang có AI đọc tệp.
 */

import { AlertTriangle } from "lucide-react";

export function AiStatusBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="status" className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{message}</span>
    </div>
  );
}
