/**
 * Phần dùng chung của các action Hộp tệp AI: bọc kết quả (`{ ok, … } | { ok: false, message }` — bản production
 * ẩn lỗi ném từ server action), câu từ chối quyền theo module này, và điều kiện cho AI đọc.
 *
 * Hộp tệp AI chỉ đọc bằng máy đọc Claude Code CLI (chế độ `cli`); chế độ `api` là đường dự phòng của riêng hóa đơn.
 * Không "use server".
 */

import "server-only";
import { ModuleRequestError } from "@/lib/acl/released-module-request";
import { AI_OFF_MESSAGE, aiReadMode } from "@/lib/ai-spool/ai-read-mode";
import { NOT_CONFIGURED, SPOOL_ROOT } from "@/lib/ai-spool/spool-paths";
import { runAction, type ActionResult } from "@/lib/vat-tu-ncc/action-result";

export type { ActionResult };

const ACL_MESSAGE: Record<string, string> = {
  unauthorized: "Phiên đăng nhập đã hết — đăng nhập lại rồi thử lại.",
  forbidden: "Bạn không có quyền dùng Hộp tệp AI.",
  development: "Hộp tệp AI đang phát triển — chưa mở cho tài khoản này.",
};

/** Lỗi hệ thống của Node (có `code` như ENOENT, EACCES): thông điệp có thể chứa đường dẫn trên máy chủ. */
const isSystemError = (err: unknown) => err instanceof Error && typeof (err as NodeJS.ErrnoException).code === "string";

/** Câu báo cho một tệp trong danh sách kết quả: lỗi nghiệp vụ trả nguyên văn, lỗi khác (DB, hệ thống tệp) trả câu chung. */
export function itemErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.constructor === Error && !isSystemError(err) && err.message) return err.message;
  console.error("[hop-tep-ai]", fallback, err instanceof Error ? err.message : err);
  return fallback;
}

export function runInboxAction<T extends object>(logTag: string, action: () => Promise<T>): Promise<ActionResult<T>> {
  return runAction(logTag, async () => {
    try {
      return await action();
    } catch (err) {
      if (err instanceof ModuleRequestError) throw new Error(ACL_MESSAGE[err.reason] ?? err.message);
      if (isSystemError(err)) {
        console.error(`[${logTag}] lỗi hệ thống`, err);
        throw new Error("Lỗi hệ thống khi xử lý tệp — thử lại hoặc liên hệ quản trị");
      }
      throw err;
    }
  });
}

export const API_MODE_MESSAGE = "Hộp tệp AI chỉ đọc bằng máy đọc (chế độ cli) — chế độ api chỉ dành cho hóa đơn";

/** Lý do chưa cho AI đọc tệp của hộp; `null` khi đọc được. */
export function inboxReadDisabledReason(): string | null {
  const mode = aiReadMode();
  if (mode === "off") return AI_OFF_MESSAGE;
  if (mode === "api") return API_MODE_MESSAGE;
  return SPOOL_ROOT ? null : NOT_CONFIGURED;
}

export function toItemId(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0 || n > 2_147_483_647) throw new Error("Tệp không còn trong Hộp tệp AI — tải lại trang");
  return n;
}
