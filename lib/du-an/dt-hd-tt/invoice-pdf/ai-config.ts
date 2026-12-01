/**
 * Cấu hình AI của "Nhập hóa đơn từ PDF". Đọc `env` lúc gọi (không chốt lúc nạp module) để test đổi được.
 * Chỉ chạy ở server; khóa không bao giờ ra client.
 *
 *   - `off`: không ai đọc được; tải PDF lên và nhập tay vẫn chạy.
 *   - `cli`: chủ xếp việc cho máy đọc Claude Code CLI qua thư mục spool (cần `AI_SPOOL_DIR`).
 *   - `api`: chủ đọc ngay bằng SDK và khóa `ANTHROPIC_API_KEY` (đường dự phòng, chỉ cho hóa đơn).
 */

import "server-only";
import { env } from "@/lib/env";
import { AI_OFF_MESSAGE, aiReadMode, type AiReadMode } from "@/lib/ai-spool/ai-read-mode";
import { NOT_CONFIGURED as SPOOL_NOT_CONFIGURED, SPOOL_ROOT } from "@/lib/ai-spool/spool-paths";
import { AI_MESSAGES } from "./ai-messages";

export const invoiceAiApiKey = (): string | undefined => env.ANTHROPIC_API_KEY;

export interface InvoiceReadMode {
  mode: AiReadMode;
  /** Khác `null`: không đọc được ở chế độ hiện tại (câu báo cho người dùng). */
  disabledReason: string | null;
}

export function invoiceReadMode(): InvoiceReadMode {
  const mode = aiReadMode();
  if (mode === "off") return { mode, disabledReason: AI_OFF_MESSAGE };
  if (mode === "api" && !invoiceAiApiKey()) return { mode, disabledReason: AI_MESSAGES.notConfigured };
  if (mode === "cli" && !SPOOL_ROOT) return { mode, disabledReason: SPOOL_NOT_CONFIGURED };
  return { mode, disabledReason: null };
}
