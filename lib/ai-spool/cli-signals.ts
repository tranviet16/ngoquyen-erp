/**
 * Dấu hiệu lỗi hạ tầng của Claude Code CLI — nạp từ `scripts/ai-worker/cli-signals.json`, tệp mà máy đọc cũng
 * dùng. Hai bên phân lớp kết quả bằng cùng một bộ dấu hiệu; `test/unit/ai-cli-signals-parity.test.ts` giữ hai
 * bộ phân lớp khớp nhau. Module thuần.
 */

import raw from "@/scripts/ai-worker/cli-signals.json";

export type InfraKind = "auth" | "limit";

export interface CliSignals {
  version: number;
  infra: Record<InfraKind, { apiErrorStatus: number[]; errorCategories: string[] }>;
  errorCategoryFields: string[];
  pause: { firstMinutes: number; maxMinutes: number };
}

export const CLI_SIGNALS: CliSignals = raw;
