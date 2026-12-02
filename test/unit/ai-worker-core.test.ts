import { mkdtempSync, rmSync } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import signals from "@/scripts/ai-worker/cli-signals.json";
import {
  APPEND_SYSTEM_PROMPT, buildClaudeArgs, buildHealthArgs, childEnv, infraDecision, MAX_STDOUT_BYTES, MAX_TRIES, nextPause,
  parseCliVersion, resultPayload, validateJob,
} from "@/scripts/ai-worker/worker-core.mjs";
import { listQueue, publishResult } from "@/scripts/ai-worker/worker-spool.mjs";

const NAME = "invoice-12-1764556800000";
const CONFIG = { maxBudgetUsd: 1, maxTurns: 8, useSafeMode: true, useRestricted: true };
const jobJson = (over: Record<string, unknown> = {}) => ({
  version: 1, kind: "invoice", job: NAME, model: "opus", promptVersion: "v1", prompt: "Đọc tệp", schema: { type: "object" },
  document: "hoa-don.pdf", maxBudgetUsd: 1, ...over,
});
const entries = (extra: { name: string; size: number; isFile: boolean }[] = []) => [
  { name: "job.json", size: 500, isFile: true }, { name: "hoa-don.pdf", size: 1000, isFile: true }, ...extra,
];

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

describe("buildClaudeArgs — cờ cô lập cố định", () => {
  const checked = validateJob({ name: NAME, entries: entries(), jobJson: jobJson() });
  if (!checked.ok) throw new Error("fixture job invalid");
  const args = buildClaudeArgs(checked.job, CONFIG);

  it("có đủ mọi cờ", () => {
    for (const f of ["-p", "--safe-mode", "--restricted", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]) expect(args).toContain(f);
    expect(flag(args, "--output-format")).toBe("json");
    expect(flag(args, "--tools")).toBe("Read");
    expect(flag(args, "--disallowedTools")).toBe("mcp__*");
    expect(flag(args, "--setting-sources")).toBe("user");
    expect(flag(args, "--permission-mode")).toBe("dontAsk");
    expect(flag(args, "--max-turns")).toBe("8");
    expect(flag(args, "--max-budget-usd")).toBe("1");
    expect(flag(args, "--model")).toBe("opus");
    expect(JSON.parse(flag(args, "--json-schema")!)).toEqual({ type: "object" });
    expect(JSON.parse(flag(args, "--settings")!)).toEqual({ disableAllHooks: true, permissions: { blockReadsOutsideWorkingDirectories: true } });
    expect(flag(args, "--append-system-prompt")).toBe(APPEND_SYSTEM_PROMPT);
  });

  it("không bao giờ có --allowedTools hay --bare, kể cả ở lệnh thử sức khỏe", () => {
    for (const a of [args, buildHealthArgs(CONFIG)]) {
      expect(a).not.toContain("--allowedTools");
      expect(a).not.toContain("--bare");
      expect(a.join(" ")).not.toMatch(/(^| )--allowedTools( |$)|--bare/);
    }
  });

  it("ngân sách của việc chỉ hạ được trần của máy đọc; tắt được --restricted / --safe-mode theo probe", () => {
    const cheap = validateJob({ name: NAME, entries: entries(), jobJson: jobJson({ maxBudgetUsd: 0.3 }) });
    const greedy = validateJob({ name: NAME, entries: entries(), jobJson: jobJson({ maxBudgetUsd: 50 }) });
    if (!cheap.ok || !greedy.ok) throw new Error("invalid");
    expect(flag(buildClaudeArgs(cheap.job, CONFIG), "--max-budget-usd")).toBe("0.3");
    expect(flag(buildClaudeArgs(greedy.job, CONFIG), "--max-budget-usd")).toBe("1");
    const relaxed = buildClaudeArgs(cheap.job, { ...CONFIG, useRestricted: false, useSafeMode: false });
    expect(relaxed).not.toContain("--restricted");
    expect(relaxed).not.toContain("--safe-mode");
    expect(flag(relaxed, "--tools")).toBe("Read");
  });
});

describe("validateJob — việc sai luôn bị từ chối", () => {
  it.each([
    ["tên sai", { name: "invoice-12-abc" }, "bad_job_name"],
    ["tên tệp có ..", { entries: entries([{ name: "..evil", size: 1, isFile: true }]) }, "bad_entry_name"],
    ["thư mục / liên kết bên trong", { entries: entries([{ name: "sub", size: 0, isFile: false }]) }, "non_file_entry"],
    ["quá 25 MB", { entries: [{ name: "job.json", size: 100, isFile: true }, { name: "hoa-don.pdf", size: 26 * 1024 * 1024, isFile: true }] }, "too_large"],
    ["thiếu job.json", { jobJson: null }, "bad_job_json"],
    ["job.json của việc khác", { jobJson: jobJson({ job: "invoice-13-1764556800000" }) }, "job_mismatch"],
    ["loại việc khác tên", { jobJson: jobJson({ kind: "inbox" }) }, "job_mismatch"],
    ["model lạ", { jobJson: jobJson({ model: "claude-opus-5-5" }) }, "bad_model"],
    ["prompt rỗng", { jobJson: jobJson({ prompt: "" }) }, "bad_prompt"],
    ["schema không phải object", { jobJson: jobJson({ schema: "x" }) }, "bad_schema"],
    ["tên tài liệu có đường dẫn", { jobJson: jobJson({ document: "../x.pdf" }) }, "bad_document_name"],
    ["tệp lạ trong thư mục việc", { entries: entries([{ name: "other.pdf", size: 1, isFile: true }]) }, "unexpected_entry"],
    ["thiếu tài liệu", { entries: [{ name: "job.json", size: 100, isFile: true }] }, "missing_document"],
  ])("%s", (_label, over, reason) => {
    const res = validateJob({ name: NAME, entries: entries(), jobJson: jobJson(), ...over });
    expect(res).toEqual({ ok: false, reason });
  });

  it("việc đúng (kể cả còn bộ đếm .tries) được nhận", () => {
    const res = validateJob({ name: NAME, entries: entries([{ name: ".tries", size: 1, isFile: true }]), jobJson: jobJson() });
    expect(res).toMatchObject({ ok: true, job: { kind: "invoice", rowId: 12, model: "opus", document: "hoa-don.pdf" } });
  });
});

describe("tạm dừng và bộ đếm", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  it("30 phút, gấp đôi khi lỗi tiếp, không quá 5 giờ", () => {
    let state: { pauseLevel?: number } = {};
    const minutes: number[] = [];
    for (let i = 0; i < 7; i++) {
      const p = nextPause(state, "limit", now, signals);
      minutes.push((Date.parse(p.pausedUntil) - now.getTime()) / 60_000);
      state = p;
    }
    expect(minutes).toEqual([30, 60, 120, 240, 300, 300, 300]);
  });

  it("tài liệu gặp lỗi hạ tầng lần 2 trong 24 giờ thì bị cách ly; quá 24 giờ thì tính lại", () => {
    const first = infraDecision({}, "invoice-12", now);
    expect(first.quarantine).toBe(false);
    const second = infraDecision(first.docPauses, "invoice-12", new Date(now.getTime() + 3600_000));
    expect(second.quarantine).toBe(true);
    const other = infraDecision(first.docPauses, "invoice-13", now);
    expect(other.quarantine).toBe(false);
    const later = infraDecision(first.docPauses, "invoice-12", new Date(now.getTime() + 25 * 3600_000));
    expect(later.quarantine).toBe(false);
    expect(Object.keys(later.docPauses)).toEqual(["invoice-12"]);
  });

  it("việc làm sập máy đọc 2 lần thì cách ly", () => {
    expect(MAX_TRIES).toBe(2);
  });
});

describe("resultPayload, phiên bản CLI, môi trường tiến trình con", () => {
  it("cắt stdout ở 2 MB, giữ các trường máy đọc ghi", () => {
    const big = "x".repeat(MAX_STDOUT_BYTES + 10);
    const p = resultPayload({ cls: "unknown", reason: "no_json", run: { exitCode: 1, timedOut: false, stdout: big, durationMs: 5 }, authCheckFailed: false, cliVersion: "2.1.333", promptVersion: "v1" });
    expect(p.stdout?.length).toBe(MAX_STDOUT_BYTES);
    expect(p).toMatchObject({ class: "unknown", exitCode: 1, timedOut: false, durationMs: 5, cliVersion: "2.1.333", promptVersion: "v1" });
    expect(resultPayload({ cls: "rejected", reason: "bad_model" })).toMatchObject({ class: "rejected", stdout: null, exitCode: null });
  });

  it("đọc phiên bản CLI", () => {
    expect(parseCliVersion("2.1.333 (Claude Code)\n")).toBe("2.1.333");
    expect(parseCliVersion("")).toBeNull();
  });

  it("môi trường lấy từ danh sách cho phép: không bao giờ có khóa API", () => {
    const env = childEnv(
      { SystemRoot: "C:\\Windows", ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "t", DATABASE_URL: "postgres://x", PATH: "C:\\evil" },
      { token: "oat", configDir: "C:\\cfg", tempDir: "C:\\tmp", pathDirs: ["C:\\bin"] },
    );
    expect(env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(env).not.toHaveProperty("ANTHROPIC_AUTH_TOKEN");
    expect(env).not.toHaveProperty("DATABASE_URL");
    expect(env).toMatchObject({
      SystemRoot: "C:\\Windows", PATH: "C:\\bin", TEMP: "C:\\tmp", CLAUDE_CONFIG_DIR: "C:\\cfg", CLAUDE_CODE_OAUTH_TOKEN: "oat",
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      DISABLE_UPDATES: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    });
  });
});

describe("publishResult — thứ tự publish", () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  async function setup() {
    root = mkdtempSync(path.join(tmpdir(), "nq-worker-spool-"));
    await fs.mkdir(path.join(root, "queue", NAME), { recursive: true });
    await fs.writeFile(path.join(root, "queue", NAME, "job.json"), "{}");
    await fs.mkdir(path.join(root, "done"));
  }

  it("ghi .tmp → rename thành done/<job> → rồi mới xóa queue/<job>", async () => {
    await setup();
    const calls: string[] = [];
    const spy = new Proxy(fs, {
      get(target, prop: string) {
        const fn = (target as unknown as Record<string, unknown>)[prop];
        if (typeof fn !== "function") return fn;
        return async (...args: unknown[]) => {
          const rel = (p: unknown) => (typeof p === "string" ? path.relative(root, p).split(path.sep).join("/") : "");
          if (["mkdir", "writeFile", "rename", "rm"].includes(prop)) calls.push(`${prop} ${rel(args[0])}${prop === "rename" ? ` -> ${rel(args[1])}` : ""}`);
          return (fn as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    await publishResult(root, NAME, { class: "ok" }, spy);
    expect(calls).toEqual([
      `rm done/.tmp-${NAME}`,
      `mkdir done/.tmp-${NAME}`,
      `writeFile done/.tmp-${NAME}/result.json`,
      `rename done/.tmp-${NAME} -> done/${NAME}`,
      `rm queue/${NAME}`,
    ]);
    expect(JSON.parse(await fs.readFile(path.join(root, "done", NAME, "result.json"), "utf8"))).toEqual({ class: "ok" });
    await expect(fs.stat(path.join(root, "queue", NAME))).rejects.toThrow();
  });

  it("kết quả đã publish (sập giữa rename và xóa queue) thì không ghi đè, chỉ dọn queue", async () => {
    await setup();
    await fs.mkdir(path.join(root, "done", NAME));
    await fs.writeFile(path.join(root, "done", NAME, "result.json"), JSON.stringify({ class: "first" }));
    await publishResult(root, NAME, { class: "second" });
    expect(JSON.parse(await fs.readFile(path.join(root, "done", NAME, "result.json"), "utf8"))).toEqual({ class: "first" });
    await expect(fs.stat(path.join(root, "queue", NAME))).rejects.toThrow();
  });

  it("listQueue: cũ nhất trước, bỏ qua .tmp- và tên lạ", async () => {
    root = mkdtempSync(path.join(tmpdir(), "nq-worker-spool-"));
    for (const n of ["inbox-3-1764556800300", "invoice-12-1764556800000", ".tmp-invoice-9-1764556800100", "random", "invoice-0-1764556800000"]) {
      await fs.mkdir(path.join(root, "queue", n), { recursive: true });
    }
    expect((await listQueue(root)).map((j: { name: string }) => j.name)).toEqual(["invoice-12-1764556800000", "inbox-3-1764556800300"]);
  });
});
