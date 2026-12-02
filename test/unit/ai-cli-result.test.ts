import { describe, expect, it } from "vitest";
import { classifyCliRun, cliCallMeta, failureMessage, interpretWorkerResult } from "@/lib/ai-spool/cli-result";
import { loadCliFixtures } from "@/test/helpers/ai-cli-fixtures";

const fixtures = loadCliFixtures();
const byName = (name: string) => fixtures.find((f) => f.name === name)!;

describe("classifyCliRun — chỉ dựa vào trường có cấu trúc", () => {
  it("có đủ bộ fixture", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(20);
  });

  it.each(fixtures.map((f) => [f.name, f] as const))("%s", (_name, f) => {
    const v = classifyCliRun(f.input);
    expect({ cls: v.cls, reason: v.reason, infraKind: v.infraKind }).toEqual({ infraKind: undefined, ...f.expected });
  });

  it("chữ 'You've hit your session limit' trong result mà is_error=false KHÔNG thành infra", () => {
    expect(classifyCliRun(byName("success-result-text-claims-limit").input).cls).toBe("ok");
    expect(classifyCliRun(byName("limit-text-without-error-flag").input).cls).toBe("doc_failure");
    expect(classifyCliRun(byName("nonzero-plain-text-auth-ok").input).cls).toBe("unknown");
  });
});

function resultFile(overrides: Record<string, unknown>): string {
  return JSON.stringify({
    class: "ok", reason: "success", exitCode: 0, timedOut: false, durationMs: 1000, cliVersion: "2.1.333",
    authCheckFailed: false, promptVersion: "hd-dau-vao-v1+cli-1", stdout: byName("success").input.stdout, ...overrides,
  });
}

describe("interpretWorkerResult", () => {
  it("tính lại lớp từ dữ liệu thô, không tin nhãn máy đọc ghi (trừ rejected / quarantined)", () => {
    const labelledInfra = interpretWorkerResult(resultFile({ class: "infra" }));
    expect(labelledInfra.verdict.cls).toBe("ok");
    const labelledOk = interpretWorkerResult(resultFile({ class: "ok", stdout: byName("auth-401").input.stdout, exitCode: 1 }));
    expect(labelledOk.verdict).toMatchObject({ cls: "infra", infraKind: "auth" });
  });

  it.each(["rejected", "quarantined"])("%s → doc_failure", (cls) => {
    const { verdict } = interpretWorkerResult(resultFile({ class: cls, reason: "bad_model", stdout: null, exitCode: null }));
    expect(verdict).toMatchObject({ cls: "doc_failure", reason: cls });
  });

  it("tệp hỏng hoặc sai dạng → unknown", () => {
    expect(interpretWorkerResult("{not json").verdict).toMatchObject({ cls: "unknown", reason: "bad_result_file" });
    expect(interpretWorkerResult(JSON.stringify({ class: "ok" })).verdict.cls).toBe("unknown");
    expect(interpretWorkerResult(resultFile({ cliVersion: "x".repeat(100) })).verdict.cls).toBe("unknown");
  });

  it("giữ promptVersion để lưu cùng dòng", () => {
    expect(interpretWorkerResult(resultFile({})).result?.promptVersion).toBe("hd-dau-vao-v1+cli-1");
  });
});

describe("cliCallMeta và failureMessage", () => {
  it("ánh xạ session_id, subtype, khóa của modelUsage và usage", () => {
    const v = classifyCliRun(byName("success").input);
    expect(cliCallMeta(v.json)).toEqual({
      aiModel: "claude-opus-5-5", aiRequestId: "00000000-0000-4000-8000-000000000001", aiStopReason: "success",
      aiUsage: { usage: { input_tokens: 9000, output_tokens: 1200 }, total_cost_usd: 0.12, num_turns: 3, duration_ms: 42000 },
    });
    expect(cliCallMeta(null)).toEqual({ aiModel: null, aiRequestId: null, aiStopReason: null, aiUsage: null });
  });

  it("câu báo cố định, không chứa chữ của model", () => {
    for (const f of fixtures) {
      const msg = failureMessage(classifyCliRun(f.input));
      expect(msg).not.toMatch(/session limit|Failed to authenticate|Not logged in/);
    }
    expect(failureMessage({ cls: "doc_failure", reason: "timeout", json: null })).toMatch(/quá lâu/);
  });
});
