/**
 * Một việc của máy đọc (`scripts/ai-worker/worker-job.mjs`) trên thư mục spool thật (thư mục tạm), CLI giả lập.
 * Và: bộ cài chép đủ mọi module mà `ai-worker.mjs` nạp.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import signals from "@/scripts/ai-worker/cli-signals.json";
import { processJob } from "@/scripts/ai-worker/worker-job.mjs";

const NAME = "invoice-12-1764556800000";
const JOB = { name: NAME, kind: "invoice", rowId: 12, claimedAtMs: 1764556800000 };
const CONFIG = { timeoutSec: 300, maxBudgetUsd: 1, maxTurns: 8, useSafeMode: true, useRestricted: true };
const OK_STDOUT = JSON.stringify({ type: "result", subtype: "success", is_error: false, structured_output: { a: 1 } });
const AUTH_STDOUT = JSON.stringify({ type: "result", subtype: "success", is_error: true, api_error_status: 401 });

type Run = { exitCode: number | null; timedOut: boolean; stdout: string | null; durationMs: number };
type RunClaude = (args: string[], opts: { cwd: string; stdin: string; timeoutMs: number }) => Promise<Run>;

let root: string;
let state: { pauseLevel?: number; docPauses?: Record<string, string>; pausedUntil?: string };
let runClaude: Mock<RunClaude>;

const queueDir = () => path.join(root, "queue", NAME);
const doneDir = () => path.join(root, "done", NAME);
const exists = (p: string) => fs.stat(p).then(() => true, () => false);
const result = async () => JSON.parse(await fs.readFile(path.join(doneDir(), "result.json"), "utf8"));

async function queueJob(jobJson: Record<string, unknown> = {}) {
  await fs.mkdir(queueDir(), { recursive: true });
  await fs.writeFile(path.join(queueDir(), "job.json"), JSON.stringify({
    version: 1, kind: "invoice", job: NAME, model: "opus", promptVersion: "v1", prompt: "Đọc tệp", schema: { type: "object" },
    document: "hoa-don.pdf", maxBudgetUsd: 1, ...jobJson,
  }));
  await fs.writeFile(path.join(queueDir(), "hoa-don.pdf"), "%PDF-1.4 tổng hợp");
}

function ctx(over: Record<string, unknown> = {}) {
  return {
    spoolDir: root, jobsDir: path.join(root, "work"), config: CONFIG, signals, state, cliVersion: "2.1.333",
    runClaude, authStatusOk: vi.fn(async () => true), saveState: vi.fn(async () => {}), log: vi.fn(async () => {}),
    now: () => new Date("2026-12-01T03:00:00Z"), ...over,
  };
}

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "nq-worker-job-"));
  await fs.mkdir(path.join(root, "done"), { recursive: true });
  state = { pauseLevel: 0, docPauses: {} };
  runClaude = vi.fn<RunClaude>(async () => ({ exitCode: 0, timedOut: false, stdout: OK_STDOUT, durationMs: 10 }));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("processJob", () => {
  it("việc đúng: chạy CLI trong thư mục riêng chỉ có tài liệu, prompt qua stdin, publish ok rồi xóa queue", async () => {
    await queueJob();
    runClaude.mockImplementation(async (_args, opts) => {
      expect(await fs.readdir(opts.cwd)).toEqual(["hoa-don.pdf"]);
      expect(opts.stdin).toBe("Đọc tệp");
      return { exitCode: 0, timedOut: false, stdout: OK_STDOUT, durationMs: 10 };
    });
    expect(await processJob(JOB, ctx())).toEqual({ outcome: "published", cls: "ok" });
    expect(await result()).toMatchObject({ class: "ok", exitCode: 0, cliVersion: "2.1.333", promptVersion: "v1" });
    expect(await exists(queueDir())).toBe(false);
    expect(await fs.readdir(path.join(root, "work"))).toEqual([]);
  });

  it("việc sai luôn được publish rejected, không chạy CLI, không nằm lại trong queue", async () => {
    await queueJob({ model: "claude-opus-5-5" });
    expect(await processJob(JOB, ctx())).toEqual({ outcome: "published", cls: "rejected" });
    expect(await result()).toMatchObject({ class: "rejected", reason: "bad_model", stdout: null });
    expect(runClaude).not.toHaveBeenCalled();
    expect(await exists(queueDir())).toBe(false);
  });

  it(".tries đếm lần chạy đã bắt đầu: sập (CLI ném) thì việc ở lại với .tries=1; đến 2 thì cách ly", async () => {
    await queueJob();
    runClaude.mockRejectedValueOnce(new Error("sập"));
    await expect(processJob(JOB, ctx())).rejects.toThrow("sập");
    expect(await fs.readFile(path.join(queueDir(), ".tries"), "utf8")).toBe("1");
    runClaude.mockRejectedValueOnce(new Error("sập"));
    await expect(processJob(JOB, ctx())).rejects.toThrow("sập");
    expect(await processJob(JOB, ctx())).toEqual({ outcome: "published", cls: "quarantined" });
    expect(await result()).toMatchObject({ class: "quarantined", reason: "crashed_runs" });
    expect(runClaude).toHaveBeenCalledTimes(2);
  });

  it("kết quả đã ở done/ (lần trước không xóa được queue) → chỉ dọn queue, không chạy CLI lại", async () => {
    await queueJob();
    await fs.mkdir(doneDir());
    await fs.writeFile(path.join(doneDir(), "result.json"), JSON.stringify({ class: "ok" }));
    expect(await processJob(JOB, ctx())).toEqual({ outcome: "cleaned" });
    expect(runClaude).not.toHaveBeenCalled();
    expect(await exists(queueDir())).toBe(false);
    expect(await result()).toEqual({ class: "ok" });
  });

  it("việc đã bị ERP rút → bỏ qua", async () => {
    expect(await processJob(JOB, ctx())).toEqual({ outcome: "skipped" });
    expect(runClaude).not.toHaveBeenCalled();
  });

  it("lỗi hạ tầng: tạm dừng 30 phút và publish infra; tài liệu đó lỗi hạ tầng lần 2 trong 24 giờ thì cách ly", async () => {
    await queueJob();
    runClaude.mockResolvedValue({ exitCode: 1, timedOut: false, stdout: AUTH_STDOUT, durationMs: 5 });
    const c = ctx();
    expect(await processJob(JOB, c)).toEqual({ outcome: "published", cls: "infra" });
    expect(state).toMatchObject({ pauseLevel: 1, pauseKind: "auth", pausedUntil: "2026-12-01T03:30:00.000Z" });
    expect(c.saveState).toHaveBeenCalled();

    await fs.rm(doneDir(), { recursive: true });
    await queueJob();
    expect(await processJob(JOB, ctx())).toEqual({ outcome: "published", cls: "quarantined" });
    expect(state.pausedUntil).toBe("2026-12-01T04:00:00.000Z");
  });

  it("thoát lỗi không JSON: hỏi claude auth status — hỏng thì là lỗi hạ tầng, được thì là không rõ", async () => {
    await queueJob();
    runClaude.mockResolvedValue({ exitCode: 1, timedOut: false, stdout: "Not logged in", durationMs: 5 });
    expect(await processJob(JOB, ctx({ authStatusOk: vi.fn(async () => false) }))).toEqual({ outcome: "published", cls: "infra" });
    await fs.rm(doneDir(), { recursive: true });
    await queueJob();
    expect(await processJob({ ...JOB, rowId: 13 }, ctx({ authStatusOk: vi.fn(async () => true) }))).toEqual({ outcome: "published", cls: "unknown" });
  });
});

describe("install-ai-worker.ps1", () => {
  it("chép đủ mọi module ai-worker.mjs nạp (đệ quy) và cli-signals.json", () => {
    const dir = path.join(process.cwd(), "scripts", "ai-worker");
    const installer = readFileSync(path.join(dir, "install-ai-worker.ps1"), "utf8");
    const listed = new Set([...(/\$workerFiles = @\(([^)]*)\)/.exec(installer)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]));
    const needed = new Set<string>(["cli-signals.json", "run-ai-worker.ps1"]);
    const visit = (file: string) => {
      if (needed.has(file)) return;
      needed.add(file);
      const src = readFileSync(path.join(dir, file), "utf8");
      for (const m of src.matchAll(/from\s+["']\.\/([^"']+)["']/g)) visit(m[1]);
    };
    visit("ai-worker.mjs");
    expect([...needed].filter((f) => !listed.has(f))).toEqual([]);
    expect(needed.has("worker-spool.mjs") && needed.has("worker-job.mjs")).toBe(true);
  });
});
