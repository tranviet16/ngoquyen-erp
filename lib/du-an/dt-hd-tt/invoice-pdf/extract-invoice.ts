/**
 * Gọi Claude đọc MỘT PDF hóa đơn — nơi duy nhất import SDK. Mỗi lần gọi là đúng một request tạo nội dung
 * (`maxRetries: 0`, streaming để không vướng timeout HTTP), sau một lần đếm token (không sinh nội dung) để
 * chặn tệp quá dài trước khi tốn tiền. Câu báo trả về luôn là câu cố định; chi tiết lỗi chỉ ghi log phía
 * server, không bao giờ kèm nội dung tài liệu hay khóa.
 *
 * Bật refusal fallback phía server (`fallbacks: "default"`): nếu model từ chối vì bộ lọc an toàn, API chạy
 * lại trên model dự phòng trong cùng request; `response.model` cho biết model thực sự đã trả lời.
 *
 * Không phải file "use server"; chỉ chạy ở server.
 */

import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { EXTRACTION_PROMPT, PROMPT_VERSION, SYSTEM_PROMPT } from "./extraction-prompt";
import { invoiceExtractionSchema, type InvoiceExtraction } from "./extraction-schema";

export const AI_MODEL = "claude-opus-5-5";
/** Trần token đầu vào (PDF + lời nhắn). Hóa đơn 1–5 trang dùng vài nghìn token; vượt trần → tách tệp. */
export const MAX_INPUT_TOKENS = 60_000;
const MAX_OUTPUT_TOKENS = 32_000;
const TIMEOUT_MS = 300_000;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export const AI_MESSAGES = {
  notConfigured: "Chưa cấu hình khóa AI — liên hệ quản trị",
  tooLong: "Tệp quá dài — tách tệp hoặc nhập tay",
  refusal: "AI từ chối đọc tệp — nhập tay",
  maxTokens: "Tệp quá dài để đọc một lần — tách tệp hoặc nhập tay",
  badOutput: "AI trả kết quả không đúng mẫu — bấm Đọc lại",
  badKey: "Khóa AI không hợp lệ — liên hệ quản trị",
  badFile: "AI không mở được tệp (PDF hỏng hoặc có mật khẩu?)",
  timeout: "AI đọc quá lâu — tách tệp hoặc nhập tay",
  busy: "Dịch vụ AI bận hoặc mất kết nối — bấm Đọc lại",
} as const;

export interface AiCallMeta {
  model: string | null;
  promptVersion: string;
  requestId: string | null;
  stopReason: string | null;
  usage: Record<string, unknown> | null;
}

export type ExtractOutcome =
  | { ok: true; extraction: InvoiceExtraction; meta: AiCallMeta }
  | { ok: false; message: string; meta: AiCallMeta | null };

const LOG_TAG = "[du-an/hoa-don-pdf/ai]";

function messagesFor(pdf: Buffer): Anthropic.MessageParam[] {
  return [{
    role: "user",
    content: [
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } },
      { type: "text", text: EXTRACTION_PROMPT },
    ],
  }];
}

/** Lỗi SDK → câu báo cố định; ghi log chỉ loại lỗi, mã HTTP và request id. */
function messageForError(err: unknown): string {
  const status = err instanceof Anthropic.APIError ? err.status : undefined;
  const requestId = err instanceof Anthropic.APIError ? err.requestID : undefined;
  console.error(LOG_TAG, "gọi AI thất bại", { error: err instanceof Error ? err.name : typeof err, status, requestId });
  if (err instanceof Anthropic.APIConnectionTimeoutError) return AI_MESSAGES.timeout;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return AI_MESSAGES.badKey;
  if (err instanceof Anthropic.BadRequestError) return AI_MESSAGES.badFile;
  return AI_MESSAGES.busy; // RateLimit, 5xx, mất kết nối, lỗi khác
}

/**
 * Đọc một PDF. Không ném: mọi lỗi thành `{ ok: false, message }` với câu cố định. `meta` có khi request tạo
 * nội dung đã trả về (kể cả khi kết quả bị từ chối vì sai mẫu).
 */
export async function extractInvoice(pdf: Buffer, apiKey: string | undefined): Promise<ExtractOutcome> {
  if (!apiKey) return { ok: false, message: AI_MESSAGES.notConfigured, meta: null };
  const client = new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: 0 });
  const messages = messagesFor(pdf);

  try {
    const counted = await client.messages.countTokens({ model: AI_MODEL, system: SYSTEM_PROMPT, messages });
    if (counted.input_tokens > MAX_INPUT_TOKENS) return { ok: false, message: AI_MESSAGES.tooLong, meta: null };
  } catch (err) {
    return { ok: false, message: messageForError(err), meta: null };
  }

  let response: Anthropic.Beta.BetaMessage;
  let requestId: string | null = null;
  try {
    const stream = client.beta.messages.stream({
      model: AI_MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      betas: [FALLBACK_BETA],
      fallbacks: "default",
      system: SYSTEM_PROMPT,
      messages,
      output_config: { effort: "medium", format: zodOutputFormat(invoiceExtractionSchema) },
    });
    response = await stream.finalMessage();
    requestId = stream.request_id ?? null;
  } catch (err) {
    return { ok: false, message: messageForError(err), meta: null };
  }

  const meta: AiCallMeta = {
    model: response.model ?? null,
    promptVersion: PROMPT_VERSION,
    requestId,
    stopReason: response.stop_reason ?? null,
    usage: (response.usage as unknown as Record<string, unknown>) ?? null,
  };
  if (response.stop_reason === "refusal") return { ok: false, message: AI_MESSAGES.refusal, meta };
  if (response.stop_reason === "max_tokens") return { ok: false, message: AI_MESSAGES.maxTokens, meta };

  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    console.error(LOG_TAG, "kết quả không phải JSON", { requestId, length: text.length });
    return { ok: false, message: AI_MESSAGES.badOutput, meta };
  }
  const parsed = invoiceExtractionSchema.safeParse(json);
  if (!parsed.success) {
    console.error(LOG_TAG, "kết quả sai mẫu", { requestId, issues: parsed.error.issues.length });
    return { ok: false, message: AI_MESSAGES.badOutput, meta };
  }
  return { ok: true, extraction: parsed.data, meta };
}
