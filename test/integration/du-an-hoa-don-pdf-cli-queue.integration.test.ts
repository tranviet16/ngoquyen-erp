/**
 * Integration test: đọc hóa đơn PDF qua máy đọc Claude Code CLI (chế độ `cli`) trên Postgres tạm, kho tệp và
 * thư mục spool thật (thư mục tạm), ACL thật (phiên giả lập). Máy đọc được giả lập bằng cách ghi
 * `done/<job>/result.json` và xóa `queue/<job>` như worker thật.
 *  - phân quyền: chỉ chủ xếp việc / nhận kết quả; người có quyền `create` vẫn tải lên;
 *  - xếp việc: `.tmp` → giành quyền → rename; giành quyền hỏng không để lại thư mục; rename hỏng thì hoàn lượt;
 *    PDF quá 10 trang bị từ chối, không trừ lượt;
 *  - nhận kết quả: `ok` → `extracted`; `infra` → hoàn lượt (audit `ai_refund`); `doc_failure` → trừ lượt;
 *    hai lượt nhận song song chỉ ghi một lần; thiếu `result.json` thì bỏ qua;
 *  - việc còn sống: không "kẹt", không giành lại (cả chế độ `api`); "Bỏ" rút `queue/<job>` (kể cả khi kết quả đã ở
 *    `done/`); kết quả về muộn bị bỏ;
 *  - kết quả không bao giờ nhận được (tệp hỏng, liên kết, quá cỡ) thành lỗi đọc và được dọn; ký tự NUL bị bỏ;
 *    `.tmp` sót quá một giờ được dọn.
 */
import { describe, it, expect, beforeEach, afterAll, afterEach, vi } from "vitest";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  // Chỉ chạy trên Postgres tạm ở localhost (CI dùng 5432) — không bao giờ 5433 (production) hay 5434 (bản sao dev).
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hoa-don-pdf-cli-${process.pid}`;
  process.env.UPLOAD_DIR = `${base}/uploads`;
  process.env.AI_SPOOL_DIR = `${base}/spool`;
  return { base, spool: `${base}/spool` };
});

import { authMock, clearSession } from "@/test/helpers/session-mock";
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T extends (...args: unknown[]) => unknown>(fn: T): T => fn,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));

import { PDFDocument } from "pdf-lib";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { ADMIN, as, CREATOR, extraction, seedWorld, type World } from "@/test/helpers/hoa-don-pdf-world";
import { NOT_OWNER_MESSAGE } from "@/lib/ai-spool/ai-read-mode";
import { discardInvoicePdf, extractInvoicePdf, listInvoicePdfs, syncInvoiceAiJobs, uploadInvoicePdf } from "@/lib/du-an/dt-hd-tt/invoice-pdf-service";
import { AI_MESSAGES } from "@/lib/du-an/dt-hd-tt/invoice-pdf/ai-messages";
import { INFRA_REFUND_MESSAGE, invoiceJobName, queueInvoiceRead } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-cli-queue";

const queueDir = (job: string) => join(h.spool, "queue", job);
const doneDir = (job: string) => join(h.spool, "done", job);
const pdfRow = (id: number) => prisma.projectInvoicePdf.findUniqueOrThrow({ where: { id } });
const audits = (id: number, action: string) => prisma.auditLog.findMany({ where: { tableName: "ProjectInvoicePdf", recordId: String(id), action }, orderBy: { id: "asc" } });

async function pdfBytes(pages = 1, tag = String(Math.random())): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(tag);
  for (let i = 0; i < pages; i++) doc.addPage([200, 200]);
  return Buffer.from(await doc.save());
}

async function uploaded(projectId: number, pages = 1): Promise<number> {
  const fd = new FormData();
  fd.set("projectId", String(projectId));
  fd.set("file", new File([new Uint8Array(await pdfBytes(pages))], "hoa-don.pdf", { type: "application/pdf" }));
  const res = await uploadInvoicePdf(fd);
  if (!res.ok) throw new Error(res.message);
  return res.id;
}

/** Việc đang chờ của một dòng (tên lấy từ mốc giành quyền trên DB). */
async function jobOf(id: number): Promise<string> {
  const row = await pdfRow(id);
  if (!row.extractStartedAt) throw new Error("chưa giành quyền");
  return invoiceJobName(id, row.extractStartedAt);
}

const OK_STDOUT = (structured: unknown = extraction()) => JSON.stringify({
  type: "result", subtype: "success", is_error: false, result: "xong", structured_output: structured, session_id: "sess-1",
  usage: { input_tokens: 10 }, total_cost_usd: 0.1, num_turns: 2, duration_ms: 1000, modelUsage: { "claude-opus-5-5": {} },
});
const STDOUT = {
  ok: OK_STDOUT(),
  auth401: JSON.stringify({ type: "result", subtype: "success", is_error: true, api_error_status: 401, result: "Failed to authenticate" }),
  maxTurns: JSON.stringify({ type: "result", subtype: "error_max_turns", is_error: true, errors: ["x"] }),
};

/** Giả lập máy đọc: publish kết quả rồi xóa việc khỏi hàng đợi. */
function workerPublishes(job: string, stdout: string | null, exitCode = 0, cls = "ok") {
  mkdirSync(doneDir(job), { recursive: true });
  writeFileSync(join(doneDir(job), "result.json"), JSON.stringify({
    class: cls, reason: null, exitCode, timedOut: false, durationMs: 1000, cliVersion: "2.1.333", authCheckFailed: false,
    promptVersion: "hd-dau-vao-v1+cli-1", stdout,
  }));
  rmSync(queueDir(job), { recursive: true, force: true });
}

async function queuedByOwner(projectId: number): Promise<{ id: number; job: string }> {
  as(CREATOR);
  const id = await uploaded(projectId);
  as(ADMIN);
  const res = await extractInvoicePdf(id, projectId);
  expect(res).toEqual({ ok: true, extracted: false, queued: true });
  return { id, job: await jobOf(id) };
}

describe("đọc hóa đơn PDF qua máy đọc CLI (integration)", () => {
  let w: World;
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = ADMIN;
    env.ANTHROPIC_API_KEY = "test-key";
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(h.spool, { recursive: true });
    await truncateAll();
    w = await seedWorld();
  });
  afterEach(() => vi.useRealTimers());
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  it("phân quyền: người tải lên không xếp việc / nhận kết quả; chủ xếp việc đủ tệp, audit extract", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1);
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(await syncInvoiceAiJobs(w.p1)).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(existsSync(join(h.spool, "queue")) ? readdirSync(join(h.spool, "queue")) : []).toEqual([]);

    as(ADMIN);
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: true, extracted: false, queued: true });
    const job = await jobOf(id);
    expect(readdirSync(join(h.spool, "queue"))).toEqual([job]);
    expect(readdirSync(queueDir(job)).sort()).toEqual(["hoa-don.pdf", "job.json"]);
    const jobJson = JSON.parse(readFileSync(join(queueDir(job), "job.json"), "utf8"));
    expect(jobJson).toMatchObject({ version: 1, kind: "invoice", job, model: "opus", document: "hoa-don.pdf", maxBudgetUsd: 1, promptVersion: "hd-dau-vao-v1+cli-1" });
    expect(jobJson.schema).toMatchObject({ type: "object" });
    expect(await pdfRow(id)).toMatchObject({ status: "extracting", extractAttempts: 1 });
    const ex = await audits(id, "extract");
    expect(ex.map((a) => [a.userId, a.afterJson])).toEqual([[ADMIN, { job, attemptsBefore: 0, attemptsAfter: 1 }]]);
  });

  it("PDF quá 10 trang bị từ chối trước khi giành quyền — không trừ lượt, không có việc", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1, 11);
    as(ADMIN);
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: AI_MESSAGES.tooManyPages });
    expect(await pdfRow(id)).toMatchObject({ status: "pending", extractAttempts: 0 });
    expect(existsSync(join(h.spool, "queue")) ? readdirSync(join(h.spool, "queue")) : []).toEqual([]);
  });

  it("giành quyền thất bại thì không để lại thư mục việc", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1);
    const row = await pdfRow(id);
    await prisma.projectInvoicePdf.update({ where: { id }, data: { extractAttempts: 3 } });
    await expect(queueInvoiceRead({ id, storedPath: row.storedPath, extractAttempts: 0 }, ADMIN)).rejects.toThrow("PDF vừa đổi trạng thái");
    expect(readdirSync(join(h.spool, "queue"))).toEqual([]);
    expect((await pdfRow(id)).status).toBe("pending");
  });

  it("rename thất bại thì hoàn lượt (audit ai_refund) và dọn .tmp", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T03:00:00.000Z"));
    const job = invoiceJobName(id, new Date());
    mkdirSync(join(queueDir(job), "chan"), { recursive: true }); // thư mục đích đã có và không rỗng → rename hỏng
    as(ADMIN);
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: "Không xếp được việc cho máy đọc — thử lại" });
    vi.useRealTimers();
    expect(await pdfRow(id)).toMatchObject({ status: "pending", extractAttempts: 0 });
    expect((await audits(id, "ai_refund")).map((a) => a.afterJson)).toEqual([{ job, reason: "queue_failed" }]);
    expect(await audits(id, "extract")).toHaveLength(1);
    expect(readdirSync(join(h.spool, "queue"))).toEqual([job]); // chỉ còn thư mục chặn của test, không còn .tmp
  });

  it("nhận kết quả ok → extracted, lưu thông tin lần gọi, audit ai_result, dọn done/", async () => {
    const { id, job } = await queuedByOwner(w.p1);
    workerPublishes(job, STDOUT.ok);
    const res = await syncInvoiceAiJobs(w.p1);
    expect(res).toMatchObject({ ok: true, processed: 1 });
    const row = await pdfRow(id);
    expect(row).toMatchObject({
      status: "extracted", extractAttempts: 1, aiModel: "claude-opus-5-5", aiPromptVersion: "hd-dau-vao-v1+cli-1", aiRequestId: "sess-1", aiStopReason: "success",
    });
    expect(row.extraction).toEqual(extraction());
    const results = await audits(id, "ai_result");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ userId: ADMIN, afterJson: { job, class: "ok", reason: "success" } });
    expect((results[0].afterJson as { resultSha256: string }).resultSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(doneDir(job))).toBe(false);
  });

  it("nhận kết quả infra → hoàn lượt, audit ai_refund; doc_failure → trừ lượt; kết quả sai mẫu → doc_failure", async () => {
    const a = await queuedByOwner(w.p1);
    workerPublishes(a.job, STDOUT.auth401, 1, "infra");
    const b = await queuedByOwner(w.p1);
    workerPublishes(b.job, STDOUT.maxTurns, 1, "doc_failure");
    const c = await queuedByOwner(w.p1);
    workerPublishes(c.job, OK_STDOUT({ isInvoice: true }));
    expect(await syncInvoiceAiJobs(w.p1)).toMatchObject({ ok: true, processed: 3 });

    expect(await pdfRow(a.id)).toMatchObject({ status: "pending", extractAttempts: 0, extractError: INFRA_REFUND_MESSAGE });
    expect((await audits(a.id, "ai_refund")).map((x) => x.afterJson)).toEqual([{ job: a.job, reason: "infra_auth" }]);
    expect((await audits(a.id, "ai_result"))[0].afterJson).toMatchObject({ class: "infra" });

    expect(await pdfRow(b.id)).toMatchObject({ status: "pending", extractAttempts: 1, extractError: "Tệp tốn quá nhiều lượt đọc — tách tệp hoặc nhập tay" });
    expect(await audits(b.id, "ai_refund")).toHaveLength(0);

    expect(await pdfRow(c.id)).toMatchObject({ status: "pending", extractAttempts: 1, extraction: null, extractError: AI_MESSAGES.badOutput });
    expect((await audits(c.id, "ai_result"))[0].afterJson).toMatchObject({ class: "doc_failure", reason: "bad_output" });
  });

  it("hai lượt nhận song song (Promise.all) chỉ ghi một lần", async () => {
    const { id, job } = await queuedByOwner(w.p1);
    workerPublishes(job, STDOUT.ok);
    const [r1, r2] = await Promise.all([syncInvoiceAiJobs(w.p1), syncInvoiceAiJobs(w.p1)]);
    const processed = [r1, r2].map((r) => (r.ok ? r.processed : -1)).sort();
    expect(processed).toEqual([0, 1]);
    expect(await audits(id, "ai_result")).toHaveLength(1);
    expect((await pdfRow(id)).status).toBe("extracted");
  });

  it("thiếu result.json (máy đọc chưa publish xong) thì bỏ qua, giữ nguyên", async () => {
    const { id, job } = await queuedByOwner(w.p1);
    mkdirSync(doneDir(job), { recursive: true });
    expect(await syncInvoiceAiJobs(w.p1)).toMatchObject({ ok: true, processed: 0 });
    expect(await pdfRow(id)).toMatchObject({ status: "extracting", extractAttempts: 1 });
    expect(existsSync(doneDir(job))).toBe(true);
    expect(await audits(id, "ai_result")).toHaveLength(0);
  });

  it("việc còn sống: không 'kẹt', không giành lại (kể cả chế độ api); quá 10 phút không còn việc thì kẹt", async () => {
    const { id, job } = await queuedByOwner(w.p1);
    const claimedAt = (await pdfRow(id)).extractStartedAt!;
    // Đẩy "bây giờ" lên 30 phút: việc vẫn còn trong queue/ → vẫn đang chờ máy đọc.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(claimedAt.getTime() + 30 * 60_000));
    let rows = await listInvoicePdfs(w.p1);
    expect(rows[0]).toMatchObject({ id, status: "extracting", waitingWorker: true, stale: false });
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: "PDF đang chờ máy đọc — chờ kết quả" });
    env.AI_READ_MODE = "api";
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: "PDF đang chờ máy đọc — chờ kết quả" });
    expect((await pdfRow(id)).extractAttempts).toBe(1);

    rmSync(queueDir(job), { recursive: true }); // việc biến mất (máy đọc sập / bị xóa tay)
    rows = await listInvoicePdfs(w.p1);
    expect(rows[0]).toMatchObject({ waitingWorker: false, stale: true });
  });

  it("'Bỏ' rút queue/<job>; kết quả về muộn bị bỏ qua; kết quả đã ở done/ không chặn việc bỏ", async () => {
    const first = await queuedByOwner(w.p1);
    as(CREATOR);
    expect(await discardInvoicePdf(first.id, w.p1)).toEqual({ ok: true });
    expect(existsSync(queueDir(first.job))).toBe(false);
    expect((await pdfRow(first.id)).status).toBe("discarded");
    // Máy đọc đã chạy xong việc trước khi bị rút: kết quả được nhận rồi bỏ qua.
    workerPublishes(first.job, STDOUT.ok);
    as(ADMIN);
    expect(await syncInvoiceAiJobs(w.p1)).toMatchObject({ ok: true, processed: 0 });
    expect(existsSync(doneDir(first.job))).toBe(false);
    expect(await pdfRow(first.id)).toMatchObject({ status: "discarded", extraction: null });
    expect(await audits(first.id, "ai_result")).toHaveLength(0);

    const second = await queuedByOwner(w.p1);
    workerPublishes(second.job, STDOUT.ok);
    as(CREATOR);
    expect(await discardInvoicePdf(second.id, w.p1)).toEqual({ ok: true });
    as(ADMIN);
    expect(await syncInvoiceAiJobs(w.p1)).toMatchObject({ ok: true, processed: 0 });
    expect(await pdfRow(second.id)).toMatchObject({ status: "discarded", extraction: null });
    expect(existsSync(doneDir(second.job))).toBe(false);
  });

  it("kết quả không đọc được (result.json là thư mục, tệp quá cỡ) thành lỗi đọc và được dọn — dòng không bị giữ", async () => {
    const a = await queuedByOwner(w.p1);
    rmSync(queueDir(a.job), { recursive: true, force: true });
    mkdirSync(join(doneDir(a.job), "result.json"), { recursive: true });
    const b = await queuedByOwner(w.p1);
    rmSync(queueDir(b.job), { recursive: true, force: true });
    mkdirSync(doneDir(b.job), { recursive: true });
    writeFileSync(join(doneDir(b.job), "result.json"), "x".repeat(3 * 1024 * 1024));
    expect(await syncInvoiceAiJobs(w.p1)).toMatchObject({ ok: true, processed: 2 });
    for (const x of [a, b]) {
      expect(await pdfRow(x.id)).toMatchObject({ status: "pending", extractAttempts: 1, extractError: "Máy đọc trả kết quả không rõ — bấm Đọc lại" });
      expect((await audits(x.id, "ai_result"))[0].afterJson).toMatchObject({ class: "unknown", reason: "bad_result_file", resultSha256: null });
      expect(existsSync(doneDir(x.job))).toBe(false);
    }
  });

  it("ký tự NUL trong kết quả AI bị bỏ trước khi ghi (jsonb không nhận)", async () => {
    const { id, job } = await queuedByOwner(w.p1);
    workerPublishes(job, OK_STDOUT(extraction({ sellerName: "CONG TY\u0000 MAU" })));
    expect(await syncInvoiceAiJobs(w.p1)).toMatchObject({ ok: true, processed: 1 });
    const row = await pdfRow(id);
    expect(row.status).toBe("extracted");
    expect((row.extraction as { sellerName: string }).sellerName).toBe("CONG TY MAU");
  });

  it("thư mục .tmp sót quá một giờ được dọn khi nhận kết quả; .tmp mới thì giữ", async () => {
    await queuedByOwner(w.p1);
    const old = `.tmp-invoice-77-${String(Date.now() - 2 * 3600_000).padStart(13, "0")}`;
    const fresh = `.tmp-invoice-78-${String(Date.now()).padStart(13, "0")}`;
    for (const d of [old, fresh]) mkdirSync(join(h.spool, "queue", d, "x"), { recursive: true });
    await syncInvoiceAiJobs(w.p1);
    const names = readdirSync(join(h.spool, "queue"));
    expect(names).not.toContain(old);
    expect(names).toContain(fresh);
  });

  it("trạng thái máy đọc đi kèm kết quả nhận: tạm dừng → banner", async () => {
    await queuedByOwner(w.p1);
    writeFileSync(join(h.spool, "status.json"), JSON.stringify({ at: new Date().toISOString(), state: "paused_limit", pausedUntil: new Date(Date.now() + 1800_000).toISOString(), queueLength: 1 }));
    const res = await syncInvoiceAiJobs(w.p1);
    expect(res.ok && res.worker).toMatchObject({ kind: "paused", queueLength: 1 });
    expect(res.ok && res.worker.message).toMatch(/^AI tạm dừng/);
  });
});
