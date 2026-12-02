/**
 * Phân lớp kết quả một lần chạy Claude Code CLI do máy đọc ghi vào `done/<job>/result.json`. Hàm thuần.
 *
 * Chỉ dựa vào trường có cấu trúc của JSON kết quả (`type`, `subtype`, `is_error`, `api_error_status`, nhóm
 * lỗi, `structured_output`) và mã thoát — KHÔNG BAO GIỜ đọc chữ trong `result`, vì chữ đó do model tạo và tài
 * liệu có thể điều khiển được. Nhãn `class` máy đọc tự ghi chỉ được tin ở hai trường hợp máy đọc tự quyết
 * (`rejected`, `quarantined`); mọi lớp khác được app tính lại từ chính dữ liệu thô bằng cùng bộ dấu hiệu
 * (`cli-signals.json`) với máy đọc.
 *
 * | Lớp | Tác dụng ở app |
 * | `ok` | ghi kết quả (sau khi qua zod) |
 * | `infra` | hoàn lượt đọc (đăng xuất, chạm giới hạn) |
 * | `doc_failure` | ghi lỗi, lượt đã trừ lúc giành quyền |
 * | `unknown` | như `doc_failure` |
 */

import { z } from "zod";
import { CLI_SIGNALS, type CliSignals, type InfraKind } from "./cli-signals";

export type CliClass = "ok" | "infra" | "doc_failure" | "unknown";

/** Trường của JSON kết quả CLI mà app dùng (phần còn lại bỏ qua). */
export interface CliResultJson {
  type?: unknown;
  subtype?: unknown;
  is_error?: unknown;
  api_error_status?: unknown;
  structured_output?: unknown;
  session_id?: unknown;
  usage?: unknown;
  total_cost_usd?: unknown;
  num_turns?: unknown;
  duration_ms?: unknown;
  modelUsage?: unknown;
  [key: string]: unknown;
}

export interface CliRunInput {
  exitCode: number | null;
  timedOut: boolean;
  stdout: string | null;
  /** Máy đọc chạy `claude auth status` sau một lần thoát lỗi không có JSON, và lệnh đó thất bại. */
  authCheckFailed: boolean;
}

export interface CliVerdict {
  cls: CliClass;
  /** Mã lý do ngắn, cố định (không chứa chữ của model). */
  reason: string;
  infraKind?: InfraKind;
  json: CliResultJson | null;
}

function parseStdout(stdout: string | null): CliResultJson | null {
  if (!stdout) return null;
  try {
    const value: unknown = JSON.parse(stdout.trim());
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as CliResultJson) : null;
  } catch {
    return null;
  }
}

function infraKindOf(json: CliResultJson, signals: CliSignals): InfraKind | null {
  if (json.is_error !== true) return null;
  const status = typeof json.api_error_status === "number" ? json.api_error_status : null;
  const categories = signals.errorCategoryFields.map((f) => json[f]).filter((v): v is string => typeof v === "string");
  for (const kind of ["auth", "limit"] as const) {
    const s = signals.infra[kind];
    if ((status !== null && s.apiErrorStatus.includes(status)) || categories.some((c) => s.errorCategories.includes(c))) return kind;
  }
  return null;
}

/** Phân lớp một lần chạy. Cùng quy tắc với `classifyRun` trong `scripts/ai-worker/worker-core.mjs`. */
export function classifyCliRun(input: CliRunInput, signals: CliSignals = CLI_SIGNALS): CliVerdict {
  const json = parseStdout(input.stdout);
  if (!json || json.type !== "result") {
    if (input.exitCode !== 0 && input.authCheckFailed) return { cls: "infra", reason: "auth_status_failed", infraKind: "auth", json };
    if (input.timedOut) return { cls: "doc_failure", reason: "timeout", json };
    return { cls: "unknown", reason: json ? "not_result" : "no_json", json };
  }
  const infra = infraKindOf(json, signals);
  if (infra) return { cls: "infra", reason: `infra_${infra}`, infraKind: infra, json };
  // Lỗi API khác (5xx, quá tải…): không do tài liệu, nhưng cũng không phải dấu hiệu tạm dừng đã biết.
  if (json.is_error === true && typeof json.api_error_status === "number") return { cls: "unknown", reason: "api_error", json };
  const subtype = typeof json.subtype === "string" ? json.subtype : "";
  const hasOutput = json.structured_output !== undefined && json.structured_output !== null;
  if (input.exitCode === 0 && !input.timedOut && subtype === "success" && json.is_error === false && hasOutput) {
    return { cls: "ok", reason: "success", json };
  }
  if (subtype.startsWith("error_")) return { cls: "doc_failure", reason: subtype, json };
  if (subtype === "success" && !hasOutput) return { cls: "doc_failure", reason: "no_structured_output", json };
  if (input.timedOut) return { cls: "doc_failure", reason: "timeout", json };
  return { cls: "unknown", reason: "unrecognised", json };
}

/** `result.json` do máy đọc ghi. `stdout` đã bị cắt ở 2 MB. */
export const workerResultSchema = z.object({
  class: z.string().max(40),
  reason: z.string().max(80).nullish(),
  exitCode: z.number().int().nullable(),
  timedOut: z.boolean(),
  durationMs: z.number().nonnegative().nullish(),
  cliVersion: z.string().max(40).nullish(),
  authCheckFailed: z.boolean().default(false),
  promptVersion: z.string().max(80).nullish(),
  stdout: z.string().nullable(),
});

export type WorkerResult = z.infer<typeof workerResultSchema>;

/**
 * Diễn giải nội dung `result.json` (chuỗi đã đọc có giới hạn cỡ). Tệp hỏng → `unknown`. Việc máy đọc từ
 * chối (`rejected`) hoặc cách ly sau nhiều lần sập / tạm dừng (`quarantined`) → `doc_failure`.
 */
export function interpretWorkerResult(rawText: string): { verdict: CliVerdict; result: WorkerResult | null } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { verdict: { cls: "unknown", reason: "bad_result_file", json: null }, result: null };
  }
  const result = workerResultSchema.safeParse(parsed);
  if (!result.success) return { verdict: { cls: "unknown", reason: "bad_result_file", json: null }, result: null };
  const r = result.data;
  if (r.class === "rejected" || r.class === "quarantined") return { verdict: { cls: "doc_failure", reason: r.class, json: null }, result: r };
  return { verdict: classifyCliRun({ exitCode: r.exitCode, timedOut: r.timedOut, stdout: r.stdout, authCheckFailed: r.authCheckFailed }), result: r };
}

/** Câu báo cố định cho lần đọc không thành (hiện ở danh sách). */
export function failureMessage(verdict: CliVerdict): string {
  switch (verdict.reason) {
    case "rejected": return "Máy đọc từ chối việc này (tệp không hợp lệ) — nhập tay";
    case "quarantined": return "Máy đọc không xử lý được tệp này — nhập tay";
    case "timeout": return "AI đọc quá lâu — tách tệp hoặc nhập tay";
    case "error_max_budget_usd":
    case "error_max_turns": return "Tệp tốn quá nhiều lượt đọc — tách tệp hoặc nhập tay";
    case "no_structured_output": return "AI không trả kết quả theo mẫu (có thể đã từ chối) — bấm Đọc lại hoặc nhập tay";
    case "error_max_structured_output_retries":
    case "bad_output": return "AI trả kết quả không đúng mẫu — bấm Đọc lại";
    default: return "Máy đọc trả kết quả không rõ — bấm Đọc lại";
  }
}

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v ? v.slice(0, max) : null);

/** Thông tin lần gọi để lưu cùng dòng nguồn. */
export function cliCallMeta(json: CliResultJson | null): { aiModel: string | null; aiRequestId: string | null; aiStopReason: string | null; aiUsage: Record<string, unknown> | null } {
  if (!json) return { aiModel: null, aiRequestId: null, aiStopReason: null, aiUsage: null };
  const models = json.modelUsage && typeof json.modelUsage === "object" ? Object.keys(json.modelUsage as object) : [];
  return {
    aiModel: models.length ? models.join(",").slice(0, 120) : null,
    aiRequestId: str(json.session_id, 120),
    aiStopReason: str(json.subtype, 60),
    aiUsage: { usage: json.usage ?? null, total_cost_usd: json.total_cost_usd ?? null, num_turns: json.num_turns ?? null, duration_ms: json.duration_ms ?? null },
  };
}
