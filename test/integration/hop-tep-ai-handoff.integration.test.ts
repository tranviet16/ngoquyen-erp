/**
 * Integration test: bàn giao của Hộp tệp AI (Postgres tạm, kho tệp và spool thật, ACL thật, phiên giả lập).
 *  - hóa đơn: tạo PDF ở Sổ hóa đơn của dự án đã xác nhận và xếp việc đọc; PDF trùng đã đọc / đang đọc thì không xếp;
 *  - hai lần xác nhận song song chỉ bàn giao một lần (hóa đơn và chỉ tóm tắt);
 *  - "Lưu vào hồ sơ dự án": gắn tệp lỗi rồi thử lại không tạo hồ sơ thứ hai; bấm song song chỉ một hồ sơ, một bản scan;
 *  - kiểm lựa chọn của chủ với ERP; bước đọc chi tiết (stage extract) với một loại tài liệu đăng ký thử.
 */
import { describe, it, expect, beforeEach, afterAll, afterEach, vi } from "vitest";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-handoff-${process.pid}`;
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

import { z } from "zod";
import { extraction as invoiceExtraction } from "@/lib/du-an/dt-hd-tt/invoice-pdf/__tests__/invoice-fixture";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { claimDetailRead, DETAIL_READERS } from "@/lib/hop-tep-ai/detail-read";
import { confirmInboxItem, discardInboxItem, listInboxItems, requestDetailRead, saveToProjectRecords, syncInboxJobs } from "@/lib/hop-tep-ai/inbox-service";
import {
  AUTH401_STDOUT, OK_STDOUT, OWNER, STAFF, STAFF2, as, classification, fileOf, inboxRow, jobOf, makeProposed, pdfBytes, pngBytes,
  seedInboxWorld, upload, workerPublishes, type InboxWorld,
} from "@/test/helpers/hop-tep-ai-world";

const queueJobs = () => readdirSync(join(h.spool, "queue")).filter((n) => !n.startsWith("."));

async function proposedItem(w: InboxWorld, opts: { buf?: Buffer; uploader?: string; ai?: Parameters<typeof makeProposed>[2]; file?: File } = {}): Promise<number> {
  as(opts.uploader ?? STAFF);
  const file = opts.file ?? fileOf(opts.buf ?? await pdfBytes(), "hoa-don.pdf", "application/pdf");
  const { id } = await upload(file);
  await makeProposed(id, w, opts.ai);
  as(OWNER);
  return id;
}

describe("Hộp tệp AI — bàn giao (integration)", () => {
  let w: InboxWorld;
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(join(h.spool, "queue"), { recursive: true });
    await truncateAll();
    w = await seedInboxWorld();
  });
  // Test đọc chi tiết thay tạm bộ đọc phiếu giao hàng bằng schema nhỏ; trả lại bộ đọc thật sau mỗi test.
  const realDeliveryReader = DETAIL_READERS.delivery_slip;
  afterEach(() => {
    DETAIL_READERS.delivery_slip = realDeliveryReader;
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  it("hóa đơn: tạo PDF ở Sổ hóa đơn của dự án đã chọn, xếp việc đọc, lưu lựa chọn và link trang đích", async () => {
    const id = await proposedItem(w);
    const res = await confirmInboxItem(id, { docType: "invoice", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 });
    expect(res).toMatchObject({ ok: true, outcome: { kind: "invoice", projectId: w.p1, queued: true, message: null } });
    const pdfs = await prisma.projectInvoicePdf.findMany();
    expect(pdfs).toHaveLength(1);
    expect(pdfs[0]).toMatchObject({ projectId: w.p1, uploaderId: STAFF, status: "extracting", extractAttempts: 1 });
    expect(queueJobs()).toEqual([expect.stringMatching(new RegExp(`^invoice-${pdfs[0].id}-\\d{13}$`))]);

    const row = await inboxRow(id);
    expect(row).toMatchObject({ status: "handed_off", handoffKind: "invoice_pdf", confirmedById: OWNER });
    expect(row.handoff).toEqual({ kind: "invoice_pdf", invoicePdfId: pdfs[0].id, projectId: w.p1, duplicate: false });
    expect(row.confirmed).toEqual({ docType: "invoice", projectId: w.p1, entityId: w.e1, counterparty: { role: "supplier", id: w.s1, aiRole: "supplier" }, entityWarning: false });
    const listing = await listInboxItems();
    expect(listing.items[0]).toMatchObject({ tab: "handed_off", targetHref: `/du-an/${w.p1}/dt-hd-tt/hoa-don/nhap-pdf/${pdfs[0].id}` });
  });

  it("hóa đơn trùng PDF đã có ở Sổ hóa đơn (đang đọc) → nối tới PDF đó, không xếp việc đọc lần nữa", async () => {
    const buf = await pdfBytes();
    const first = await proposedItem(w, { buf });
    await confirmInboxItem(first, { docType: "invoice", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null });
    const second = await proposedItem(w, { buf, uploader: STAFF2 });
    const res = await confirmInboxItem(second, { docType: "invoice", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null });
    expect(res).toMatchObject({ ok: true, outcome: { kind: "invoice", queued: false, message: expect.stringContaining("đã có ở Sổ hóa đơn") } });
    expect(await prisma.projectInvoicePdf.count()).toBe(1);
    expect(queueJobs()).toHaveLength(1);
    expect((await inboxRow(second)).handoff).toMatchObject({ duplicate: true });
  });

  it("hai lần xác nhận song song chỉ bàn giao một lần (hóa đơn và chỉ tóm tắt)", async () => {
    const inv = await proposedItem(w);
    const results = await Promise.all([1, 2].map(() => confirmInboxItem(inv, { docType: "invoice", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ ok: false, message: expect.stringMatching(/vừa được xử lý ở nơi khác|không còn trong Hộp tệp AI/) });
    expect(await prisma.projectInvoicePdf.count()).toBe(1);
    expect(queueJobs()).toHaveLength(1);

    const other = await proposedItem(w, { ai: classification({ docType: "other", counterparty: { role: "none", printedName: null, printedTaxCode: null, evidence: [] } }) });
    const updates = () => prisma.auditLog.count({ where: { tableName: "AiInboxFile", recordId: String(other), action: "update" } });
    const before = await updates();
    const res2 = await Promise.all([1, 2, 3].map(() => confirmInboxItem(other, { docType: "other", projectId: w.p2, counterpartyRole: "none", counterpartyId: null })));
    expect(res2.filter((r) => r.ok)).toHaveLength(1);
    // Một lần bàn giao = hai lệnh ghi (đổi handed_off, ghi id) — lần thua không ghi gì.
    expect((await updates()) - before).toBe(2);
  });

  it("hai tab xác nhận cùng tệp vào hai dự án khác nhau: một lần bàn giao, PDF của lần thua bị bỏ (không mồ côi)", async () => {
    const id = await proposedItem(w);
    const results = await Promise.all([w.p1, w.p2].map((projectId) =>
      confirmInboxItem(id, { docType: "invoice", projectId, counterpartyRole: "supplier", counterpartyId: null })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const live = await prisma.projectInvoicePdf.findMany({ where: { status: { not: "discarded" } } });
    expect(live).toHaveLength(1);
    expect((await inboxRow(id)).handoff).toMatchObject({ invoicePdfId: live[0].id, projectId: live[0].projectId });
    const dropped = await prisma.projectInvoicePdf.findMany({ where: { status: "discarded" } });
    for (const pdf of dropped) {
      const audit = await prisma.auditLog.findFirst({ where: { tableName: "ProjectInvoicePdf", recordId: String(pdf.id), action: "discard" } });
      expect(audit?.afterJson).toEqual({ reason: "inbox_handoff_failed" });
    }
  });

  it("tệp bị bỏ khi đang xác nhận: bàn giao bị từ chối và PDF vừa tạo ở Sổ hóa đơn bị bỏ theo (audit discard)", async () => {
    const id = await proposedItem(w);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    // Giữ khóa dòng hộp tệp: lần xác nhận lưu được PDF rồi dừng ở khung bàn giao; trong lúc đó tệp bị bỏ.
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM ai_inbox_files WHERE id = ${id} FOR UPDATE`;
      await gate;
      await tx.$executeRaw`UPDATE ai_inbox_files SET status = 'discarded', "discardedAt" = now() WHERE id = ${id}`;
    }, { timeout: 30_000 });
    const confirming = confirmInboxItem(id, { docType: "invoice", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null });
    for (let i = 0; i < 200 && (await prisma.projectInvoicePdf.count()) === 0; i++) await new Promise((r) => setTimeout(r, 25));
    release();
    await holder;
    expect(await confirming).toMatchObject({ ok: false });
    const pdf = await prisma.projectInvoicePdf.findFirstOrThrow();
    expect(pdf.status).toBe("discarded");
    const audit = await prisma.auditLog.findFirst({ where: { tableName: "ProjectInvoicePdf", recordId: String(pdf.id), action: "discard" } });
    expect(audit?.afterJson).toEqual({ reason: "inbox_handoff_failed" });
    expect(queueJobs()).toEqual([]);
  });

  it("chủ sửa vai trò đối tác: AI đọc NCC nhưng chủ chọn đội", async () => {
    const id = await proposedItem(w, { ai: classification({ docType: "other" }) });
    expect(await confirmInboxItem(id, { docType: "other", projectId: w.p1, counterpartyRole: "contractor", counterpartyId: w.c1 })).toMatchObject({ ok: true });
    expect((await inboxRow(id)).confirmed).toMatchObject({ counterparty: { role: "contractor", id: w.c1, aiRole: "supplier" } });
  });

  it("nhận kết quả ở Hộp tệp AI nhận luôn kết quả hóa đơn vừa chuyển (không cần mở trang Nhập từ PDF)", async () => {
    const id = await proposedItem(w);
    await confirmInboxItem(id, { docType: "invoice", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 });
    const pdf = await prisma.projectInvoicePdf.findFirstOrThrow();
    const job = queueJobs()[0];
    expect(job).toMatch(new RegExp(`^invoice-${pdf.id}-`));
    workerPublishes(h.spool, job, OK_STDOUT(invoiceExtraction()));
    expect(await syncInboxJobs()).toMatchObject({ ok: true, processed: 1 });
    expect(await prisma.projectInvoicePdf.findFirstOrThrow()).toMatchObject({ id: pdf.id, status: "extracted" });
  });

  it("kiểm lựa chọn với ERP: hóa đơn cần dự án và PDF; dự án phải đang hoạt động; đối tác phải hợp lệ", async () => {
    const id = await proposedItem(w);
    expect(await confirmInboxItem(id, { docType: "invoice", projectId: null, counterpartyRole: "supplier", counterpartyId: null })).toEqual({ ok: false, message: "Hóa đơn cần chọn dự án" });
    await prisma.project.update({ where: { id: w.p2 }, data: { status: "completed" } });
    expect(await confirmInboxItem(id, { docType: "other", projectId: w.p2, counterpartyRole: "supplier", counterpartyId: null })).toEqual({ ok: false, message: "Dự án đã chọn không còn hoạt động — chọn lại" });
    expect(await confirmInboxItem(id, { docType: "other", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: 999999 })).toEqual({ ok: false, message: "Đối tác đã chọn không còn trong danh mục — chọn lại" });
    expect(await confirmInboxItem(id, { docType: "other", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null, extra: 1 } as never)).toMatchObject({ ok: false });
    expect(await confirmInboxItem(id, { docType: "other", projectId: w.p1, counterpartyRole: "none", counterpartyId: w.s1 }))
      .toEqual({ ok: false, message: "Chủ đầu tư / không có đối tác thì không chọn NCC hay đội" });
    // Đội không phải NCC: id của NCC dưới vai trò đội bị từ chối.
    expect(await confirmInboxItem(id, { docType: "other", projectId: w.p1, counterpartyRole: "contractor", counterpartyId: 999999 }))
      .toEqual({ ok: false, message: "Đối tác đã chọn không còn trong danh mục — chọn lại" });

    const png = await proposedItem(w, { file: fileOf(pngBytes(), "hd.png", "image/png") });
    expect(await confirmInboxItem(png, { docType: "invoice", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null })).toEqual({ ok: false, message: "Chỉ chuyển được hóa đơn dạng PDF sang Sổ hóa đơn" });
    expect(await inboxRow(id)).toMatchObject({ status: "proposed", handoff: null });
  });

  it("chỉ tóm tắt → Lưu vào hồ sơ dự án: gắn tệp lỗi rồi thử lại không tạo hồ sơ thứ hai; gọi lại trả cùng hồ sơ", async () => {
    const id = await proposedItem(w, { ai: classification({ docType: "other" }) });
    expect(await confirmInboxItem(id, { docType: "other", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null })).toMatchObject({ ok: true, outcome: { kind: "summary_only" } });
    const stored = join(h.uploads, (await inboxRow(id)).storedPath);
    const bytes = readFileSync(stored);
    rmSync(stored);

    const failed = await saveToProjectRecords(id);
    expect(failed).toMatchObject({ ok: false, message: expect.stringContaining("Không tìm thấy tệp") });
    const contracts = await prisma.projectContract.findMany();
    expect(contracts).toHaveLength(1);
    expect(contracts[0]).toMatchObject({ projectId: w.p1, docType: "other", status: "active", docName: "hoa-don", note: `Từ Hộp tệp AI #${id}` });
    expect(await inboxRow(id)).toMatchObject({ handoffKind: "summary_only", handoff: { contractId: contracts[0].id } });

    writeFileSync(stored, bytes);
    const ok = await saveToProjectRecords(id);
    expect(ok).toMatchObject({ ok: true, projectId: w.p1, contractId: contracts[0].id });
    expect(await prisma.projectContract.count()).toBe(1);
    const scans = await prisma.projectContractAttachment.findMany();
    expect(scans).toHaveLength(1);
    expect(await inboxRow(id)).toMatchObject({ handoffKind: "project_record", handoff: { contractId: contracts[0].id, scanId: scans[0].id } });
    expect(await saveToProjectRecords(id)).toEqual(ok);
    expect((await listInboxItems()).items[0]).toMatchObject({ targetHref: `/du-an/${w.p1}/hop-dong/${contracts[0].id}` });
  });

  it("gắn bản scan thử lại: bản scan lần trước đã tạo (cùng tên, cùng cỡ) được dùng lại, không gắn bản thứ hai", async () => {
    const id = await proposedItem(w, { ai: classification({ docType: "other" }) });
    await confirmInboxItem(id, { docType: "other", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null });
    const row = await inboxRow(id);
    const stored = join(h.uploads, row.storedPath);
    const bytes = readFileSync(stored);
    rmSync(stored);
    expect((await saveToProjectRecords(id)).ok).toBe(false);
    const contract = await prisma.projectContract.findFirstOrThrow();
    // Như lần trước đã lưu được bản scan nhưng chưa kịp ghi lại vào hộp tệp.
    const earlier = await prisma.projectContractAttachment.create({
      data: { contractId: contract.id, uploaderId: OWNER, filename: row.filename, storedPath: "contract-scans/x/earlier.pdf", mimeType: "application/pdf", sizeBytes: row.sizeBytes },
    });
    writeFileSync(stored, bytes);
    expect(await saveToProjectRecords(id)).toMatchObject({ ok: true, contractId: contract.id, scanId: earlier.id });
    expect(await prisma.projectContractAttachment.count()).toBe(1);
  });

  it("đọc chi tiết: lần giành quyền gắn với đúng lựa chọn đã lưu — lựa chọn đổi giữa chừng thì không giành được", async () => {
    const id = await proposedItem(w);
    const chosen = { docType: "delivery_slip", projectId: w.p1 };
    await prisma.aiInboxFile.update({ where: { id }, data: { confirmed: chosen } });
    expect(await claimDetailRead(id, new Date(), { docType: "delivery_slip", projectId: w.p2 })).toBe(false);
    expect(await claimDetailRead(id, new Date(), chosen)).toBe(true);
    expect(await inboxRow(id)).toMatchObject({ status: "extracting", stage: "extract", readAttempts: 1 });
  });

  it("Lưu vào hồ sơ dự án bấm song song: một hồ sơ, một bản scan; tệp chưa gắn dự án thì từ chối", async () => {
    const id = await proposedItem(w, { ai: classification({ docType: "other" }) });
    await confirmInboxItem(id, { docType: "other", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null });
    const results = await Promise.all([1, 2, 3].map(() => saveToProjectRecords(id)));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await prisma.projectContract.count()).toBe(1);
    expect(await prisma.projectContractAttachment.count()).toBe(1);

    const noProject = await proposedItem(w, { ai: classification({ docType: "other" }) });
    await confirmInboxItem(noProject, { docType: "other", projectId: null, counterpartyRole: "supplier", counterpartyId: null });
    expect(await saveToProjectRecords(noProject)).toEqual({ ok: false, message: "Tệp chưa gắn dự án — không lưu vào hồ sơ dự án được" });
    as(STAFF);
    expect(await saveToProjectRecords(id)).toMatchObject({ ok: false });
  });

  it("bỏ tệp đã chuyển: tệp về discarded, PDF ở Sổ hóa đơn giữ nguyên", async () => {
    const id = await proposedItem(w);
    await confirmInboxItem(id, { docType: "invoice", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null });
    expect(await discardInboxItem(id)).toEqual({ ok: true });
    expect(await inboxRow(id)).toMatchObject({ status: "discarded" });
    expect(await prisma.projectInvoicePdf.findFirst()).toMatchObject({ status: "extracting" });
  });

  it("đọc chi tiết (stage extract): chuyển giai đoạn đặt lại lượt, model opus; ok → extracted; hạ tầng → hoàn lượt rồi đọc lại", async () => {
    const schema = z.object({ total: z.number() }).strict();
    DETAIL_READERS.delivery_slip = {
      docType: "delivery_slip", schema, jsonSchema: z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>,
      prompt: (f) => `Đọc ${f}`, promptVersion: "phieu-test-v1", maxPdfPages: 10,
    };
    const id = await proposedItem(w, { ai: classification({ docType: "delivery_slip" }) });
    expect(await confirmInboxItem(id, { docType: "delivery_slip", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 })).toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
    expect(await inboxRow(id)).toMatchObject({ status: "extracting", stage: "extract", readAttempts: 1, handoff: null, confirmed: { docType: "delivery_slip" } });
    const job = await jobOf(id);
    expect(JSON.parse(readFileSync(join(h.spool, "queue", job, "job.json"), "utf8"))).toMatchObject({ kind: "inbox", model: "opus", promptVersion: "phieu-test-v1" });

    workerPublishes(h.spool, job, AUTH401_STDOUT, { exitCode: 1, cls: "infra" });
    await syncInboxJobs();
    expect(await inboxRow(id)).toMatchObject({ status: "proposed", stage: "extract", readAttempts: 0, extraction: null });

    expect(await requestDetailRead(id)).toEqual({ ok: true });
    const job2 = await jobOf(id);
    workerPublishes(h.spool, job2, OK_STDOUT({ total: 5 }));
    expect(await syncInboxJobs()).toMatchObject({ ok: true, processed: 1 });
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", stage: "extract", readAttempts: 1, extraction: { total: 5 } });
  });
});
