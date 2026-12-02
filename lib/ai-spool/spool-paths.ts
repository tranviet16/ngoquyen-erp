/**
 * Đường dẫn trong thư mục spool chung giữa app và máy đọc (Claude Code CLI trên Windows của VIETPC).
 *
 * Bố cục (gốc = `AI_SPOOL_DIR`, đọc một lần lúc nạp module; trong container là `/data/ai-spool`, một bind
 * mount riêng nằm NGOÀI `uploads` và ngoài phạm vi sao lưu):
 *   queue/.tmp-<job>/   app đang ghi việc (chưa hiện với máy đọc)
 *   queue/<job>/        việc chờ đọc: `job.json` + một tệp tài liệu
 *   done/.tmp-<job>/    máy đọc đang ghi kết quả
 *   done/<job>/         kết quả: `result.json`
 *   status.json         nhịp tim của máy đọc (30 giây một lần)
 *
 * Tên việc `<kind>-<rowId>-<claimedAtMs>` mang thời điểm giành quyền của dòng gốc, nên trạng thái việc nằm ở
 * chính dòng đó — không có bảng hàng đợi. Mọi tên đi vào đường dẫn đều phải khớp regex; không bao giờ ghép
 * chuỗi do người dùng hay AI cung cấp.
 */

import "server-only";
import path from "node:path";
import { env } from "@/lib/env";

export const JOB_KINDS = ["invoice", "inbox"] as const;
export type JobKind = (typeof JOB_KINDS)[number];

const JOB_RE = /^(invoice|inbox)-([1-9]\d{0,9})-(\d{13})$/;

export interface ParsedJob {
  name: string;
  kind: JobKind;
  rowId: number;
  claimedAtMs: number;
}

export function jobName(kind: JobKind, rowId: number, claimedAt: Date): string {
  const name = `${kind}-${rowId}-${String(claimedAt.getTime()).padStart(13, "0")}`;
  if (!JOB_RE.test(name)) throw new Error(`Tên việc không hợp lệ: ${kind} #${rowId}`);
  return name;
}

export function parseJobName(name: string): ParsedJob | null {
  const m = JOB_RE.exec(name);
  if (!m) return null;
  return { name, kind: m[1] as JobKind, rowId: Number(m[2]), claimedAtMs: Number(m[3]) };
}

/** Gốc spool tuyệt đối; `null` khi chưa cấu hình (chế độ `cli` khi đó không dùng được). */
export const SPOOL_ROOT: string | null = env.AI_SPOOL_DIR ? path.resolve(env.AI_SPOOL_DIR) : null;

export const NOT_CONFIGURED = "Chưa cấu hình thư mục máy đọc AI — liên hệ quản trị";

export function spoolRoot(): string {
  if (!SPOOL_ROOT) throw new Error(NOT_CONFIGURED);
  return SPOOL_ROOT;
}

const FILE_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * Đường dẫn dưới gốc spool. `area` cố định; `dir` là tên việc (có thể kèm tiền tố `.tmp-`); `file` là tên tệp
 * do app đặt. Mọi phần được kiểm bằng regex, và kết quả phải nằm trong gốc (chặn `..`).
 */
export function spoolPath(area: "queue" | "done", dir?: string, file?: string): string {
  const root = spoolRoot();
  const parts: string[] = [area];
  if (dir !== undefined) {
    const bare = dir.startsWith(".tmp-") ? dir.slice(5) : dir;
    if (!JOB_RE.test(bare)) throw new Error("Tên việc không hợp lệ");
    parts.push(dir);
    if (file !== undefined) {
      if (!FILE_NAME_RE.test(file) || file.includes("..")) throw new Error("Tên tệp việc không hợp lệ");
      parts.push(file);
    }
  }
  const full = path.join(root, ...parts);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error("Đường dẫn ngoài thư mục spool");
  return full;
}

export const statusFilePath = (): string => path.join(spoolRoot(), "status.json");
