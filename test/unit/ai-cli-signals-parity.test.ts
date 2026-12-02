/**
 * Máy đọc (`scripts/ai-worker/worker-core.mjs`) và app (`lib/ai-spool/cli-result.ts`) phân lớp giống hệt nhau
 * trên cùng bộ fixture và cùng tệp `cli-signals.json`. Sửa dấu hiệu ở một nơi duy nhất là tệp JSON đó.
 */
import { describe, expect, it } from "vitest";
import { classifyCliRun } from "@/lib/ai-spool/cli-result";
import { CLI_SIGNALS } from "@/lib/ai-spool/cli-signals";
import signalsJson from "@/scripts/ai-worker/cli-signals.json";
import { classifyRun } from "@/scripts/ai-worker/worker-core.mjs";
import { loadCliFixtures } from "@/test/helpers/ai-cli-fixtures";

describe("parity phân lớp máy đọc ↔ app", () => {
  it("hai bên nạp cùng một tệp dấu hiệu", () => {
    expect(CLI_SIGNALS).toEqual(signalsJson);
  });

  it.each(loadCliFixtures().map((f) => [f.name, f] as const))("%s", (_name, f) => {
    const app = classifyCliRun(f.input);
    const worker = classifyRun(f.input, signalsJson);
    expect({ cls: worker.cls, reason: worker.reason, infraKind: worker.infraKind }).toEqual({ cls: app.cls, reason: app.reason, infraKind: app.infraKind });
  });

  it("đổi dấu hiệu (ví dụ thêm mã 529 vào limit) thì cả hai cùng đổi", () => {
    const signals = { ...signalsJson, infra: { ...signalsJson.infra, limit: { ...signalsJson.infra.limit, apiErrorStatus: [429, 529] } } };
    const input = { exitCode: 1, timedOut: false, authCheckFailed: false, stdout: JSON.stringify({ type: "result", subtype: "success", is_error: true, api_error_status: 529 }) };
    expect(classifyRun(input, signals).cls).toBe("infra");
    expect(classifyCliRun(input, signals).cls).toBe("infra");
    expect(classifyCliRun(input).cls).toBe("unknown");
  });
});
