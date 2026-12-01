/**
 * Trạng thái máy đọc từ `status.json` (máy đọc ghi 30 giây một lần khi đang chạy, và mỗi lượt Task Scheduler —
 * một phút — khi rảnh). Không bao giờ ném: tệp thiếu, hỏng hay không đọc được đều thành "không rõ".
 *
 * Quá 7 phút không có nhịp tim → máy đọc coi như không chạy. Mốc `at` nằm trước giờ app quá 2 phút (đồng hồ
 * lệch giữa container và Windows) → "không rõ", không tin trạng thái.
 */

import "server-only";
import { z } from "zod";
import { readStatusFile } from "./spool-store";

export const DEAD_AFTER_MS = 7 * 60 * 1000;
export const CLOCK_SKEW_MS = 2 * 60 * 1000;

const statusSchema = z.object({
  at: z.string().max(40),
  state: z.enum(["idle", "running", "paused_auth", "paused_limit", "paused_version", "stopped"]),
  pausedUntil: z.string().max(40).nullish(),
  queueLength: z.number().int().nonnegative().nullish(),
});

export interface WorkerStatusView {
  kind: "ok" | "paused" | "dead" | "unknown";
  /** Câu cho banner; `null` khi máy đọc chạy bình thường. */
  message: string | null;
  queueLength: number | null;
}

const hm = (d: Date) => d.toLocaleString("vi-VN", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });

const UNKNOWN: WorkerStatusView = { kind: "unknown", message: "Chưa rõ trạng thái máy đọc AI — việc vẫn nằm trong hàng đợi", queueLength: null };

/** Hàm thuần: nội dung `status.json` → trạng thái hiển thị. */
export function interpretWorkerStatus(raw: string | null, now: Date): WorkerStatusView {
  if (raw === null) return { ...UNKNOWN, message: "Máy đọc AI chưa báo trạng thái — kiểm tra tác vụ trên VIETPC" };
  let parsed;
  try {
    parsed = statusSchema.safeParse(JSON.parse(raw));
  } catch {
    return UNKNOWN;
  }
  if (!parsed.success) return UNKNOWN;
  const s = parsed.data;
  const at = new Date(s.at);
  if (Number.isNaN(at.getTime()) || at.getTime() > now.getTime() + CLOCK_SKEW_MS) return UNKNOWN;
  const queueLength = s.queueLength ?? null;
  if (now.getTime() - at.getTime() > DEAD_AFTER_MS) {
    return { kind: "dead", message: `Máy đọc AI không chạy (tín hiệu cuối lúc ${hm(at)}) — việc vẫn nằm trong hàng đợi`, queueLength };
  }
  const until = s.pausedUntil ? new Date(s.pausedUntil) : null;
  const untilText = until && !Number.isNaN(until.getTime()) ? ` — tự thử lại lúc ${hm(until)}` : "";
  switch (s.state) {
    case "paused_auth":
      return { kind: "paused", message: `AI tạm dừng: máy đọc mất đăng nhập Claude (chủ làm lại token theo runbook)${untilText}. Lượt đọc không bị trừ.`, queueLength };
    case "paused_limit":
      return { kind: "paused", message: `AI tạm dừng: đã chạm giới hạn sử dụng của ghế Claude${untilText}. Lượt đọc không bị trừ.`, queueLength };
    case "paused_version":
      return { kind: "paused", message: "AI tạm dừng: phiên bản Claude Code trên máy đọc không đúng bản ghim — xem runbook.", queueLength };
    case "stopped":
      return { kind: "dead", message: "Máy đọc AI đã tắt", queueLength };
    default:
      return { kind: "ok", message: null, queueLength };
  }
}

export async function readWorkerStatus(now = new Date()): Promise<WorkerStatusView> {
  try {
    return interpretWorkerStatus(await readStatusFile(), now);
  } catch (err) {
    console.error("[ai-spool] đọc status.json thất bại", err instanceof Error ? err.message : err);
    return UNKNOWN;
  }
}
