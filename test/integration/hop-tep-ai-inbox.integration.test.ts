/**
 * Integration test: Hộp tệp AI trên Postgres tạm, kho tệp và spool thật (thư mục tạm), ACL thật (phiên giả lập).
 *  - tải lên: chống trùng theo từng người tải, loại / cỡ / chữ ký tệp, Excel chỉ lưu; dự án gợi ý phải xem được;
 *  - phân quyền: nhân viên không cho AI đọc, không xác nhận, không nhận kết quả, không thấy đề xuất;
 *  - đọc: chủ xếp việc (PDF cắt 5 trang, `sonnet`, audit `ai_read_request`); `ok` → `proposed`; `infra` → hoàn lượt;
 *    chế độ tắt / api thì không đọc; bỏ tệp đang chờ thì rút việc, kết quả về muộn bị bỏ;
 *  - route xem tệp: chủ và người tải mở được (audit `view`), người khác 404;
 *  - thông báo cho chủ: mỗi đợt tải một thông báo.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  // Chỉ chạy trên Postgres tạm ở localhost (CI dùng 5432) — không bao giờ 5433 (production) hay 5434 (bản sao dev).
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-inbox-${process.pid}`;
  process.env.UPLOAD_DIR = `${base}/uploads`;
  process.env.AI_SPOOL_DIR = `${base}/spool`;
  return { base, spool: `${base}/spool`, uploads: `${base}/uploads` };
});

import { authMock, clearSession } from "@/test/helpers/session-mock";
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T extends (...args: unknown[]) => unknown>(fn: T): T => fn,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/notification/sse-emitter", () => ({ broadcastToUser: vi.fn() }));

import { PDFDocument } from "pdf-lib";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { NOT_OWNER_MESSAGE } from "@/lib/ai-spool/ai-read-mode";
import { confirmInboxItem, discardInboxItem, listInboxItems, requestInboxRead, syncInboxJobs } from "@/lib/hop-tep-ai/inbox-service";
import { INFRA_REFUND_MESSAGE } from "@/lib/hop-tep-ai/inbox-store";
import { GET as openFile } from "@/app/api/hop-tep-ai/[itemId]/file/route";
import {
  AUTH401_STDOUT, OK_STDOUT, OUTSIDER, OWNER, STAFF, STAFF2, as, classification, fileOf, inboxAudits, inboxRow, jobOf,
  pdfBytes, pngBytes, seedInboxWorld, upload, workerPublishes, xlsxBytes, type InboxWorld,
} from "@/test/helpers/hop-tep-ai-world";

const queueDir = (job: string) => join(h.spool, "queue", job);
const pdfFile = async (pages = 1, name = "tai-lieu.pdf") => fileOf(await pdfBytes(pages), name, "application/pdf");
const open = (id: number) => openFile(new Request(`http://local/api/hop-tep-ai/${id}/file`), { params: Promise.resolve({ itemId: String(id) }) });

async function queued(w: InboxWorld, pages = 1): Promise<{ id: number; job: string }> {
  as(STAFF);
  const { id } = await upload(await pdfFile(pages), { hintProjectId: w.p1, note: "hóa đơn xi măng" });
  as(OWNER);
  const res = await requestInboxRead([id]);
  expect(res).toEqual({ ok: true, results: [{ id, queued: true }] });
  return { id, job: await jobOf(id) };
}

describe("Hộp tệp AI — tải lên, phân quyền, đọc (integration)", () => {
  let w: InboxWorld;
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(h.spool, { recursive: true });
    await truncateAll();
    w = await seedInboxWorld();
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  it("tải lên: trùng nội dung của chính mình báo lại tệp cũ; người khác tải cùng tệp thì chủ thấy ghi chú trùng", async () => {
    const buf = await pdfBytes();
    as(STAFF);
    const first = await upload(fileOf(buf, "hd.pdf", "application/pdf"), { hintProjectId: w.p1, note: "  ghi\nchú  " });
    expect(first.duplicate).toBe(false);
    expect(await upload(fileOf(buf, "hd-lan-2.pdf", "application/pdf"))).toEqual({ id: first.id, duplicate: true });
    expect(await inboxRow(first.id)).toMatchObject({ status: "uploaded", mimeType: "application/pdf", note: "ghi chú", hintProjectId: w.p1, uploaderId: STAFF });

    as(STAFF2);
    const other = await upload(fileOf(buf, "hd.pdf", "application/pdf"));
    expect(other.id).not.toBe(first.id);

    as(OWNER);
    const listing = await listInboxItems();
    expect(listing.view).toBe("owner");
    const byId = new Map(listing.items.map((i) => [i.id, i]));
    expect(byId.get(first.id)).toMatchObject({ duplicateOf: [other.id], tab: "to_read", hintProject: "HT-1 — Trường mầm non" });
  });

  it.each([
    ["loại không nhận", () => fileOf(Buffer.from("xin chao"), "ghi-chu.txt", "text/plain"), "chỉ nhận PDF, JPG, PNG hoặc Excel"],
    ["đuôi PDF mà nội dung không phải PDF", () => fileOf(Buffer.from("not a pdf"), "gia.pdf", "application/pdf"), "nội dung không đúng định dạng"],
    ["lớn hơn 20 MB", () => fileOf(Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(20 * 1024 * 1024)]), "to.pdf", "application/pdf"), "lớn hơn 20 MB"],
  ])("tải lên từ chối: %s", async (_name, make, message) => {
    as(STAFF);
    await expect(upload(make())).rejects.toThrow(message);
    expect(await prisma.aiInboxFile.count()).toBe(0);
  });

  it("tải lên: dự án gợi ý phải là dự án người tải xem được; người không có quyền module không tải được", async () => {
    as(STAFF2);
    await expect(upload(await pdfFile(), { hintProjectId: w.p1 })).rejects.toThrow("Dự án gợi ý không có trong danh sách");
    as(OUTSIDER);
    await expect(upload(await pdfFile())).rejects.toThrow("Bạn không có quyền dùng Hộp tệp AI");
  });

  it("Excel và ảnh: lưu được; Excel hỏng (không qua kiểm tra zip) không cho AI đọc, không trừ lượt; ảnh gửi nguyên", async () => {
    as(STAFF);
    const xlsx = await upload(fileOf(xlsxBytes(), "bang.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
    const png = await upload(fileOf(pngBytes(), "phieu.png", "image/png"));
    as(OWNER);
    const res = await requestInboxRead([xlsx.id, png.id]);
    expect(res).toEqual({ ok: true, results: [{ id: xlsx.id, queued: false, message: expect.stringMatching(/Tệp quá nhỏ|zip hỏng/) }, { id: png.id, queued: true }] });
    expect(await inboxRow(xlsx.id)).toMatchObject({ status: "uploaded", readAttempts: 0 });
    expect(readdirSync(queueDir(await jobOf(png.id))).sort()).toEqual(["job.json", "tai-lieu.png"]);
  });

  it("phân quyền: nhân viên không cho AI đọc / xác nhận / nhận kết quả, và không thấy đề xuất của AI", async () => {
    as(STAFF);
    const { id } = await upload(await pdfFile());
    expect(await requestInboxRead([id])).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(await syncInboxJobs()).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(await confirmInboxItem(id, { docType: "other", projectId: null, counterpartyRole: "supplier", counterpartyId: null })).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });

    await prisma.aiInboxFile.update({ where: { id }, data: { status: "proposed", proposal: { docType: "invoice", summary: "bí mật" } } });
    const listing = await listInboxItems();
    expect(listing.view).toBe("uploader");
    expect(listing.items).toEqual([{ id, filename: "tai-lieu.pdf", createdAt: expect.any(String), status: "proposed" }]);
    as(STAFF2);
    expect((await listInboxItems()).items).toEqual([]);
  });

  it("chủ cho AI đọc: PDF 7 trang được cắt còn 5, việc `inbox` dùng sonnet, prompt có gợi ý trong khối trích dẫn, audit ai_read_request", async () => {
    const { id, job } = await queued(w, 7);
    expect(readdirSync(queueDir(job)).sort()).toEqual(["job.json", "tai-lieu.pdf"]);
    const sent = await PDFDocument.load(readFileSync(join(queueDir(job), "tai-lieu.pdf")));
    expect(sent.getPageCount()).toBe(5);
    const jobJson = JSON.parse(readFileSync(join(queueDir(job), "job.json"), "utf8"));
    expect(jobJson).toMatchObject({ version: 1, kind: "inbox", job, model: "sonnet", document: "tai-lieu.pdf", promptVersion: "hop-tep-ai-classify-v3" });
    expect(jobJson.prompt).toContain("> Dự án người tải chọn: ");
    expect(jobJson.prompt).toContain("> Ghi chú: hóa đơn xi măng");
    expect(await inboxRow(id)).toMatchObject({ status: "reading", readAttempts: 1, stage: "classify" });
    const audits = await inboxAudits(id, "ai_read_request");
    expect(audits.map((a) => [a.userId, a.afterJson])).toEqual([[OWNER, { job, stage: "classify", attemptsBefore: 0, attemptsAfter: 1, trimmed: true }]]);

    const again = await requestInboxRead([id]);
    expect(again).toEqual({ ok: true, results: [{ id, queued: false, message: "Tệp đang chờ máy đọc — chờ kết quả" }] });
    expect(await inboxRow(id)).toMatchObject({ readAttempts: 1 });
  });

  it("nhận kết quả ok → proposed: id ngoài ứng viên bị loại, dự án vẫn là câu hỏi dù AI báo độ tin cao; audit ai_result", async () => {
    const { id, job } = await queued(w);
    workerPublishes(h.spool, job, OK_STDOUT(classification({ project: { id: w.p1, confidence: "high", evidence: ["Công trình: Trường mầm non"], alternatives: [99999] } })));
    expect(await syncInboxJobs()).toMatchObject({ ok: true, processed: 1 });
    const row = await inboxRow(id);
    expect(row).toMatchObject({ status: "proposed", aiModel: "claude-sonnet-5-5", aiPromptVersion: "hop-tep-ai-classify-v1", readError: null });
    expect(row.proposal).toMatchObject({
      docType: "invoice",
      project: { suggestedId: w.p1, question: false, optionIds: [w.p1] },
      counterparty: { role: "supplier", suggestedId: w.s1, question: false, matchedBy: "mst" },
      dropped: [{ field: "project.alternatives[0]", id: 99999, reason: "not_candidate" }],
    });
    expect((await inboxAudits(id, "ai_result")).map((a) => a.afterJson)).toEqual([expect.objectContaining({ job, stage: "classify", class: "ok" })]);
    expect(existsSync(join(h.spool, "done", job))).toBe(false);
  });

  it("gợi ý không trùng lựa chọn của AI → dự án là câu hỏi", async () => {
    const { id, job } = await queued(w);
    workerPublishes(h.spool, job, OK_STDOUT(classification({ project: { id: w.p2, confidence: "high", evidence: [], alternatives: [] } })));
    await syncInboxJobs();
    expect((await inboxRow(id)).proposal).toMatchObject({ project: { suggestedId: null, question: true, optionIds: [w.p2, w.p1] } });
  });

  it("lỗi hạ tầng → hoàn lượt (về uploaded, câu báo AI tạm dừng), audit ai_refund; kết quả hỏng → lỗi đọc có trừ lượt", async () => {
    const { id, job } = await queued(w);
    workerPublishes(h.spool, job, AUTH401_STDOUT, { exitCode: 1, cls: "infra" });
    await syncInboxJobs();
    expect(await inboxRow(id)).toMatchObject({ status: "uploaded", readAttempts: 0, readError: INFRA_REFUND_MESSAGE });
    expect((await inboxAudits(id, "ai_refund")).map((a) => a.afterJson)).toEqual([expect.objectContaining({ job, stage: "classify" })]);

    await requestInboxRead([id]);
    const job2 = await jobOf(id);
    workerPublishes(h.spool, job2, OK_STDOUT({ docType: "invoice" }));
    await syncInboxJobs();
    expect(await inboxRow(id)).toMatchObject({ status: "uploaded", readAttempts: 1, proposal: null });
  });

  it("tệp kẹt ở đang đọc (việc mất khỏi spool, quá 10 phút): hiện kẹt, chọn được và đọc lại (thêm một lượt)", async () => {
    const { id, job } = await queued(w);
    rmSync(queueDir(job), { recursive: true, force: true });
    await prisma.aiInboxFile.update({ where: { id }, data: { readStartedAt: new Date(Date.now() - 11 * 60 * 1000) } });
    const listing = await listInboxItems();
    expect(listing.items.find((i) => i.id === id)).toMatchObject({ status: "reading", stale: true, waitingWorker: false, tab: "to_read" });
    expect(await requestInboxRead([id])).toEqual({ ok: true, results: [{ id, queued: true }] });
    expect(await inboxRow(id)).toMatchObject({ status: "reading", readAttempts: 2 });
  });

  it("nhân viên thấy tệp mình đã bỏ với trạng thái Đã bỏ (không tự biến mất)", async () => {
    as(STAFF);
    const { id } = await upload(await pdfFile());
    await discardInboxItem(id);
    expect((await listInboxItems()).items).toEqual([{ id, filename: "tai-lieu.pdf", createdAt: expect.any(String), status: "discarded" }]);
  });

  it("chế độ tắt / api: không cho AI đọc; tải lên vẫn được", async () => {
    env.AI_READ_MODE = "off";
    as(STAFF);
    const { id } = await upload(await pdfFile());
    as(OWNER);
    expect(await requestInboxRead([id])).toMatchObject({ ok: false, message: expect.stringContaining("AI đọc tệp đang tắt") });
    env.AI_READ_MODE = "api";
    expect(await requestInboxRead([id])).toMatchObject({ ok: false, message: expect.stringContaining("chế độ cli") });
  });

  it("tối đa 20 tệp mỗi lần", async () => {
    as(OWNER);
    expect(await requestInboxRead(Array.from({ length: 21 }, (_, i) => i + 1))).toMatchObject({ ok: false, message: "Mỗi lần cho AI đọc tối đa 20 tệp" });
  });

  it("bỏ: chủ bỏ tệp đang chờ máy đọc thì rút việc, kết quả về muộn bị bỏ; nhân viên chỉ bỏ tệp mình khi chưa xử lý", async () => {
    const { id, job } = await queued(w);
    as(STAFF);
    expect(await discardInboxItem(id)).toEqual({ ok: false, message: "Chỉ bỏ được tệp của mình khi tệp chưa được xử lý" });
    as(OWNER);
    expect(await discardInboxItem(id)).toEqual({ ok: true });
    expect(existsSync(queueDir(job))).toBe(false);
    workerPublishes(h.spool, job, OK_STDOUT(classification()));
    expect(await syncInboxJobs()).toMatchObject({ ok: true, processed: 0 });
    expect(await inboxRow(id)).toMatchObject({ status: "discarded", proposal: null });

    as(STAFF);
    const own = await upload(await pdfFile());
    expect(await discardInboxItem(own.id)).toEqual({ ok: true });
    as(STAFF2);
    const theirs = await upload(await pdfFile());
    as(STAFF);
    expect(await discardInboxItem(theirs.id)).toEqual({ ok: false, message: "Chỉ bỏ được tệp của mình khi tệp chưa được xử lý" });
  });

  it("route xem tệp: chủ và người tải mở được (audit view); nhân viên khác 404; không có quyền module 403; tệp mất 404", async () => {
    as(STAFF);
    const { id } = await upload(await pdfFile(1, "hóa đơn.pdf"));
    const mine = await open(id);
    expect(mine.status).toBe(200);
    expect(mine.headers.get("content-type")).toBe("application/pdf");
    expect(mine.headers.get("content-disposition")).toContain("inline;");
    expect(mine.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    await mine.arrayBuffer();
    as(OWNER);
    expect((await open(id)).status).toBe(200);
    expect((await inboxAudits(id, "view")).map((a) => a.userId)).toEqual([STAFF, OWNER]);

    as(STAFF2);
    expect((await open(id)).status).toBe(404);
    as(OUTSIDER);
    expect((await open(id)).status).toBe(403);
    expect((await open(0)).status).toBe(400);

    const row = await inboxRow(id);
    rmSync(join(h.uploads, row.storedPath), { force: true });
    as(OWNER);
    expect((await open(id)).status).toBe(404);
  });

  it("thông báo cho chủ: tệp đầu của đợt tải báo một lần; tệp sau trong 10 phút không báo; chủ tự tải không báo", async () => {
    as(STAFF);
    await upload(await pdfFile());
    await upload(await pdfFile());
    as(OWNER);
    await upload(await pdfFile());
    const notes = await prisma.notification.findMany({ where: { type: "hop_tep_ai_upload" } });
    expect(notes.map((n) => [n.userId, n.link])).toEqual([[OWNER, "/hop-tep-ai"]]);
  });
});
