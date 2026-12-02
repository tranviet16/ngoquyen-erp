/**
 * Integration test: tải PDF hóa đơn và đọc bằng AI ở chế độ `api` (AI giả lập — không gọi API thật), route GET
 * mở PDF, trên Postgres tạm, kho tệp thật (thư mục tạm), ACL thật (phiên giả lập). Chủ (`AI_OWNER_USER_ID`) là
 * ADMIN — chỉ chủ cho AI đọc; người có quyền `create` chỉ tải lên.
 *  - allow: tải lên, chủ đọc, lưu nguyên văn kết quả và thông tin lần gọi; người đọc mở được PDF (audit "view");
 *  - deny: tệp sai loại / quá cỡ / rỗng; người đọc không tải; người không phải chủ không đọc; thiếu khóa AI
 *    hoặc AI tắt thì không đọc được nhưng vẫn tải lên được; công trình còn giao dịch HĐ cũ bị từ chối TRƯỚC
 *    khi gọi AI;
 *  - cross-scope: trùng nội dung chỉ xét trong công trình; PDF công trình khác → 404;
 *  - compare-and-set: hai lần đọc đồng thời chỉ gọi AI một lần; giành lại sau 10 phút; kết quả của lần đọc bị
 *    thu hồi bị bỏ; không ghi lại kết quả đã có; tối đa 3 lượt.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { rmSync } from "node:fs";

const h = vi.hoisted(() => {
  // Chỉ chạy trên Postgres tạm ở localhost (CI dùng 5432) — không bao giờ 5433 (production) hay 5434 (bản sao dev).
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const dir = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hoa-don-pdf-up-${process.pid}`;
  process.env.UPLOAD_DIR = dir;
  return { dir, extract: vi.fn() };
});

import { authMock, clearSession } from "@/test/helpers/session-mock";
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T extends (...args: unknown[]) => unknown>(fn: T): T => fn,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/du-an/dt-hd-tt/invoice-pdf/extract-invoice", async (orig) => ({ ...(await orig<object>()), extractInvoice: h.extract }));

import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { AI_OFF_MESSAGE, NOT_OWNER_MESSAGE } from "@/lib/ai-spool/ai-read-mode";
import { store } from "@/lib/storage";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { ADMIN, as, CREATOR, EDITOR, extraction, OUTSIDER, READER, seedWorld, type World } from "@/test/helpers/hoa-don-pdf-world";
import { extractInvoicePdf, uploadInvoicePdf } from "@/lib/du-an/dt-hd-tt/invoice-pdf-service";
import { claimExtraction } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-store";
import { GET } from "@/app/api/du-an/[id]/hoa-don-pdf/[pdfId]/route";

const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(300, 0x20)]);
const META = { model: "claude-opus-5-5", promptVersion: "hd-dau-vao-v1", requestId: "req_1", stopReason: "end_turn", usage: { input_tokens: 10 } };
const OK = { ok: true, extraction: extraction(), meta: META };
const NO_PERMISSION = "Bạn không có quyền thao tác này trên công trình.";

function upload(projectId: number, buf: Buffer = PDF, name = "hoa-don.pdf", type = "application/pdf") {
  const fd = new FormData();
  fd.set("projectId", String(projectId));
  fd.set("file", new File([new Uint8Array(buf)], name, { type }));
  return uploadInvoicePdf(fd);
}

async function uploaded(projectId: number, buf: Buffer = PDF): Promise<number> {
  const res = await upload(projectId, buf);
  if (!res.ok) throw new Error(res.message);
  return res.id;
}

const variant = (n: number) => Buffer.concat([PDF, Buffer.from(`%${n}`)]);
const pdfRow = (id: number) => prisma.projectInvoicePdf.findUniqueOrThrow({ where: { id } });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function get(projectId: number, pdfId: number) {
  return GET(new Request(`http://localhost/api/du-an/${projectId}/hoa-don-pdf/${pdfId}`), { params: Promise.resolve({ id: String(projectId), pdfId: String(pdfId) }) });
}

describe("tải PDF hóa đơn và đọc bằng AI (integration)", () => {
  let w: World;
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "api";
    env.AI_OWNER_USER_ID = ADMIN;
    env.ANTHROPIC_API_KEY = "test-key";
    h.extract.mockReset().mockResolvedValue(OK);
    rmSync(h.dir, { recursive: true, force: true });
    await truncateAll();
    w = await seedWorld();
  });
  afterAll(async () => {
    rmSync(h.dir, { recursive: true, force: true });
    await closeTestDb();
  });

  it("allow: tải lên, đọc, lưu nguyên văn kết quả và thông tin lần gọi", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1);
    const before = await pdfRow(id);
    expect(before).toMatchObject({ status: "pending", extractAttempts: 0, sizeBytes: PDF.length, uploaderId: CREATOR });
    expect(await store.exists(before.storedPath)).toBe(true);

    as(ADMIN);
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: true, extracted: true });
    expect(h.extract).toHaveBeenCalledTimes(1);
    expect(h.extract.mock.calls[0][0].equals(PDF)).toBe(true);
    const after = await pdfRow(id);
    expect(after).toMatchObject({
      status: "extracted", extractAttempts: 1, aiModel: "claude-opus-5-5", aiPromptVersion: "hd-dau-vao-v1", aiRequestId: "req_1", aiStopReason: "end_turn",
    });
    expect(after.extraction).toEqual(extraction());
    const reads = await prisma.auditLog.findMany({ where: { tableName: "ProjectInvoicePdf", recordId: String(id), action: "extract" } });
    expect(reads.map((r) => r.userId)).toEqual([ADMIN]);
  });

  it("deny: tệp không phải PDF, quá 10 MB, rỗng, sai đuôi bị chặn bằng câu tiếng Việt", async () => {
    as(CREATOR);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    expect(await upload(w.p1, png, "gia.pdf")).toEqual({ ok: false, message: "«gia.pdf»: nội dung không phải PDF" });
    const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]);
    expect(await upload(w.p1, big)).toEqual({ ok: false, message: "«hoa-don.pdf» lớn hơn 10 MB — tách tệp" });
    expect(await upload(w.p1, Buffer.alloc(0))).toEqual({ ok: false, message: "«hoa-don.pdf»: tệp rỗng" });
    expect(await upload(w.p1, PDF, "a.txt", "text/plain")).toEqual({ ok: false, message: "«a.txt»: chỉ nhận tệp PDF" });
    expect(await prisma.projectInvoicePdf.count()).toBe(0);
  });

  it("trùng nội dung chỉ xét trong một công trình: cùng công trình trả dòng đã có, công trình khác nhận", async () => {
    as(EDITOR);
    const first = await uploaded(w.p1);
    expect(await upload(w.p1)).toEqual({ ok: true, id: first, duplicate: true });
    const other = await upload(w.p2);
    expect(other).toMatchObject({ ok: true, duplicate: false });
    expect(await prisma.projectInvoicePdf.count()).toBe(2);
  });

  it("deny: người đọc không tải / đọc; người có quyền tải lên nhưng không phải chủ thì không đọc", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1);
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    as(READER);
    expect(await upload(w.p1, variant(1))).toEqual({ ok: false, message: NO_PERMISSION });
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: NO_PERMISSION });
    as(ADMIN);
    env.AI_OWNER_USER_ID = undefined;
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(h.extract).not.toHaveBeenCalled();
    expect((await pdfRow(id)).extractAttempts).toBe(0);
  });

  it("thiếu khóa AI hoặc AI tắt: chủ không đọc được, nhưng tải lên vẫn chạy", async () => {
    env.ANTHROPIC_API_KEY = undefined;
    as(CREATOR);
    const id = await uploaded(w.p1);
    as(ADMIN);
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: "Chưa cấu hình khóa AI — liên hệ quản trị" });
    env.AI_READ_MODE = "off";
    as(CREATOR);
    await uploaded(w.p1, variant(2));
    as(ADMIN);
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: AI_OFF_MESSAGE });
    expect(h.extract).not.toHaveBeenCalled();
    expect(await prisma.projectInvoicePdf.count()).toBe(2);
    expect((await pdfRow(id)).extractAttempts).toBe(0);
  });

  it("công trình còn giao dịch HĐ cũ bị từ chối trước khi gọi AI", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1);
    const cat = await prisma.projectCategory.findFirstOrThrow({ where: { projectId: w.p1 } });
    await prisma.projectTransaction.create({
      data: { projectId: w.p1, date: new Date("2026-01-01"), transactionType: "lay_hang", categoryId: cat.id, itemCode: "VL-1", itemName: "Cát", qty: 1, unit: "m3", amountHd: 1000 },
    });
    const up = await upload(w.p1, variant(3));
    expect(up.ok).toBe(false);
    expect(!up.ok && up.message).toMatch(/giao dịch HĐ cũ/);
    as(ADMIN);
    const ex = await extractInvoicePdf(id, w.p1);
    expect(!ex.ok && ex.message).toMatch(/giao dịch HĐ cũ/);
    expect(h.extract).not.toHaveBeenCalled();
    expect(await prisma.projectInvoicePdf.count()).toBe(1);
  });

  it("hai lần đọc đồng thời: AI chỉ được gọi một lần", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1);
    as(ADMIN);
    const gate = deferred<typeof OK>();
    h.extract.mockImplementation(() => gate.promise);
    const a = extractInvoicePdf(id, w.p1);
    await vi.waitFor(() => expect(h.extract).toHaveBeenCalledTimes(1));
    const b = await extractInvoicePdf(id, w.p1);
    expect(b).toEqual({ ok: false, message: "PDF đang được đọc ở nơi khác — chờ đọc xong" });
    gate.resolve(OK);
    expect(await a).toEqual({ ok: true, extracted: true });
    expect(h.extract).toHaveBeenCalledTimes(1);
    expect((await pdfRow(id)).extractAttempts).toBe(1);
  });

  it("lần đọc kẹt quá 10 phút giành lại được; chưa quá 10 phút thì không", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1);
    as(ADMIN);
    await prisma.projectInvoicePdf.update({ where: { id }, data: { status: "extracting", extractAttempts: 1, extractStartedAt: new Date(Date.now() - 60_000) } });
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: "PDF đang được đọc ở nơi khác — chờ đọc xong" });
    await prisma.projectInvoicePdf.update({ where: { id }, data: { extractStartedAt: new Date(Date.now() - 11 * 60_000) } });
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: true, extracted: true });
    expect(await pdfRow(id)).toMatchObject({ status: "extracted", extractAttempts: 2 });
  });

  it("kết quả của lần đọc bị thu hồi bị bỏ, không đè lên lần đọc sau", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1);
    as(ADMIN);
    const slow = deferred<typeof OK>();
    h.extract.mockImplementationOnce(() => slow.promise);
    const a = extractInvoicePdf(id, w.p1);
    await vi.waitFor(() => expect(h.extract).toHaveBeenCalledTimes(1));
    // Lần đọc A coi như đã kẹt: lùi mốc giành quyền quá 10 phút, lần đọc B giành lại và xong trước.
    await prisma.projectInvoicePdf.update({ where: { id }, data: { extractStartedAt: new Date(Date.now() - 11 * 60_000) } });
    const later = { ...OK, extraction: extraction({ number: "00000999" }) };
    h.extract.mockResolvedValueOnce(later);
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: true, extracted: true });
    slow.resolve(OK);
    const resA = await a;
    expect(resA.ok && resA.extracted).toBe(false);
    const row = await pdfRow(id);
    expect((row.extraction as { number: string }).number).toBe("00000999");
  });

  it("không ghi lại kết quả đã có; tối đa 3 lượt đọc", async () => {
    as(CREATOR);
    const done = await uploaded(w.p1);
    const id = await uploaded(w.p1, variant(4));
    as(ADMIN);
    await extractInvoicePdf(done, w.p1);
    expect(await extractInvoicePdf(done, w.p1)).toEqual({ ok: false, message: "PDF này đã đọc xong — mở trang duyệt" });
    expect(await claimExtraction(done, new Date())).toBe(false);
    expect(h.extract).toHaveBeenCalledTimes(1);

    h.extract.mockResolvedValue({ ok: false, message: "Dịch vụ AI bận hoặc mất kết nối — bấm Đọc lại", meta: null });
    for (let i = 0; i < 3; i++) {
      expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: true, extracted: false, message: "Dịch vụ AI bận hoặc mất kết nối — bấm Đọc lại" });
    }
    expect(await pdfRow(id)).toMatchObject({ status: "pending", extractAttempts: 3, extractError: "Dịch vụ AI bận hoặc mất kết nối — bấm Đọc lại" });
    expect(await extractInvoicePdf(id, w.p1)).toEqual({ ok: false, message: "Đã dùng hết 3 lượt đọc — bỏ PDF này hoặc nhập tay" });
    expect(h.extract).toHaveBeenCalledTimes(4);
  });

  it("route: người đọc mở được PDF (audit view); không có quyền 403; khác công trình 404; thiếu tệp 404", async () => {
    as(CREATOR);
    const id = await uploaded(w.p1);
    as(READER);
    const res = await get(w.p1, id);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(PDF)).toBe(true);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const views = await prisma.auditLog.findMany({ where: { tableName: "ProjectInvoicePdf", recordId: String(id), action: "view" } });
    expect(views).toHaveLength(1);
    expect(views[0].userId).toBe(READER);

    as(OUTSIDER);
    expect((await get(w.p1, id)).status).toBe(403);
    expect((await get(w.p2, id)).status).toBe(404); // đọc được P2 nhưng PDF thuộc P1

    as(ADMIN);
    await store.deleteFile((await pdfRow(id)).storedPath);
    expect((await get(w.p1, id)).status).toBe(404);
  });
});
