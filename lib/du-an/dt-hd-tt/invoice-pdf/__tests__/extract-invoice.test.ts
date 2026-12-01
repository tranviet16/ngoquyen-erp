/**
 * `extractInvoice` với SDK giả (không gọi API thật): hình dạng request, mỗi trường hợp lỗi → câu báo cố định,
 * trần token chặn trước khi tạo nội dung, thiếu khóa, và log không chứa nội dung tài liệu.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { extraction } from "./invoice-fixture";

const sdk = vi.hoisted(() => {
  class APIError extends Error {
    status?: number;
    requestID?: string;
    constructor(status?: number, message = "api error") {
      super(message);
      this.status = status;
      this.requestID = "req_err";
    }
  }
  class APIConnectionError extends APIError {}
  class APIConnectionTimeoutError extends APIConnectionError {}
  class AuthenticationError extends APIError {}
  class PermissionDeniedError extends APIError {}
  class BadRequestError extends APIError {}
  class RateLimitError extends APIError {}
  class InternalServerError extends APIError {}
  return {
    countTokens: vi.fn(), stream: vi.fn(), ctor: vi.fn(),
    errors: { APIError, APIConnectionError, APIConnectionTimeoutError, AuthenticationError, PermissionDeniedError, BadRequestError, RateLimitError, InternalServerError },
  };
});

vi.mock("@anthropic-ai/sdk", () => {
  class Anthropic {
    static APIError = sdk.errors.APIError;
    static APIConnectionError = sdk.errors.APIConnectionError;
    static APIConnectionTimeoutError = sdk.errors.APIConnectionTimeoutError;
    static AuthenticationError = sdk.errors.AuthenticationError;
    static PermissionDeniedError = sdk.errors.PermissionDeniedError;
    static BadRequestError = sdk.errors.BadRequestError;
    static RateLimitError = sdk.errors.RateLimitError;
    static InternalServerError = sdk.errors.InternalServerError;
    messages = { countTokens: sdk.countTokens };
    beta = { messages: { stream: sdk.stream } };
    constructor(opts: unknown) {
      sdk.ctor(opts);
    }
  }
  return { default: Anthropic };
});

import { AI_MESSAGES, AI_MODEL, extractInvoice, MAX_INPUT_TOKENS } from "../extract-invoice";
import { PROMPT_VERSION } from "../extraction-prompt";

const SECRET_MARKER = "NOI-DUNG-HOA-DON-BI-MAT";
const PDF = Buffer.from(`%PDF-1.4\n${SECRET_MARKER}\n`);
const KEY = "test-key-value";

function message(over: Record<string, unknown> = {}) {
  return {
    model: "claude-opus-5-5", stop_reason: "end_turn", usage: { input_tokens: 1200, output_tokens: 800 },
    content: [{ type: "text", text: JSON.stringify(extraction()) }], ...over,
  };
}

function streamReturning(msg: unknown) {
  sdk.stream.mockReturnValue({ finalMessage: async () => msg, request_id: "req_123" });
}

beforeEach(() => {
  sdk.countTokens.mockReset().mockResolvedValue({ input_tokens: 1500 });
  sdk.stream.mockReset();
  sdk.ctor.mockReset();
  streamReturning(message());
});

describe("extractInvoice", () => {
  it("một request tạo nội dung: model đúng, khối document trước lời nhắn, maxRetries 0, có refusal fallback", async () => {
    const out = await extractInvoice(PDF, KEY);
    expect(out.ok).toBe(true);
    expect(sdk.ctor).toHaveBeenCalledWith(expect.objectContaining({ apiKey: KEY, maxRetries: 0, timeout: 300_000 }));
    expect(sdk.stream).toHaveBeenCalledTimes(1);
    const req = sdk.stream.mock.calls[0][0];
    expect(req).toMatchObject({ model: AI_MODEL, max_tokens: 32_000, fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] });
    expect(req.output_config.effort).toBe("medium");
    expect(req.output_config.format.type).toBe("json_schema");
    const content = req.messages[0].content;
    expect(content[0]).toMatchObject({ type: "document", source: { type: "base64", media_type: "application/pdf", data: PDF.toString("base64") } });
    expect(content[1].type).toBe("text");
    expect(req.tools).toBeUndefined();
  });

  it("lưu kèm model thực sự đã trả lời, phiên bản lời nhắn, request id, stop_reason, usage", async () => {
    streamReturning(message({ model: "claude-opus-4-8" }));
    const out = await extractInvoice(PDF, KEY);
    expect(out).toMatchObject({
      ok: true,
      meta: { model: "claude-opus-4-8", promptVersion: PROMPT_VERSION, requestId: "req_123", stopReason: "end_turn", usage: { input_tokens: 1200 } },
    });
  });

  it("thiếu khóa: không tạo client, trả câu báo cấu hình", async () => {
    expect(await extractInvoice(PDF, undefined)).toEqual({ ok: false, message: AI_MESSAGES.notConfigured, meta: null });
    expect(sdk.ctor).not.toHaveBeenCalled();
  });

  it("đếm token vượt trần: không gọi tạo nội dung", async () => {
    sdk.countTokens.mockResolvedValue({ input_tokens: MAX_INPUT_TOKENS + 1 });
    expect(await extractInvoice(PDF, KEY)).toMatchObject({ ok: false, message: AI_MESSAGES.tooLong });
    expect(sdk.stream).not.toHaveBeenCalled();
  });

  it.each([
    ["refusal", AI_MESSAGES.refusal],
    ["max_tokens", AI_MESSAGES.maxTokens],
  ])("stop_reason %s → câu báo cố định, vẫn giữ thông tin lần gọi", async (stop, msg) => {
    streamReturning(message({ stop_reason: stop }));
    const out = await extractInvoice(PDF, KEY);
    expect(out).toMatchObject({ ok: false, message: msg, meta: { stopReason: stop } });
  });

  it.each([
    ["không phải JSON", "xin lỗi"],
    ["sai mẫu", JSON.stringify({ isInvoice: true })],
  ])("kết quả %s → bấm Đọc lại", async (_label, text) => {
    streamReturning(message({ content: [{ type: "text", text }] }));
    expect(await extractInvoice(PDF, KEY)).toMatchObject({ ok: false, message: AI_MESSAGES.badOutput });
  });

  it.each([
    ["AuthenticationError", () => new sdk.errors.AuthenticationError(401), AI_MESSAGES.badKey],
    ["PermissionDeniedError", () => new sdk.errors.PermissionDeniedError(403), AI_MESSAGES.badKey],
    ["BadRequestError", () => new sdk.errors.BadRequestError(400), AI_MESSAGES.badFile],
    ["timeout", () => new sdk.errors.APIConnectionTimeoutError(undefined), AI_MESSAGES.timeout],
    ["RateLimitError", () => new sdk.errors.RateLimitError(429), AI_MESSAGES.busy],
    ["lỗi 5xx", () => new sdk.errors.InternalServerError(529), AI_MESSAGES.busy],
    ["mất kết nối", () => new sdk.errors.APIConnectionError(undefined), AI_MESSAGES.busy],
  ])("%s → câu báo cố định", async (_label, makeError, msg) => {
    sdk.stream.mockImplementation(() => {
      throw makeError();
    });
    expect(await extractInvoice(PDF, KEY)).toEqual({ ok: false, message: msg, meta: null });
  });

  it("lỗi ở bước đếm token cũng thành câu báo cố định", async () => {
    sdk.countTokens.mockRejectedValue(new sdk.errors.AuthenticationError(401));
    expect(await extractInvoice(PDF, KEY)).toEqual({ ok: false, message: AI_MESSAGES.badKey, meta: null });
    expect(sdk.stream).not.toHaveBeenCalled();
  });

  it("log lỗi không chứa nội dung tài liệu hay khóa", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    sdk.stream.mockImplementation(() => {
      throw new sdk.errors.BadRequestError(400, `bad ${SECRET_MARKER}`);
    });
    await extractInvoice(PDF, KEY);
    streamReturning(message({ content: [{ type: "text", text: `{"lạ": "${SECRET_MARKER}"}` }] }));
    await extractInvoice(PDF, KEY);
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).not.toContain(SECRET_MARKER);
    expect(logged).not.toContain(PDF.toString("base64"));
    expect(logged).not.toContain(KEY);
    spy.mockRestore();
  });
});
