/**
 * Integration test: dự toán từ Hộp tệp AI vào tab Dự toán của dự án (Postgres tạm, kho tệp và spool thật, ACL thật,
 * phiên giả lập):
 *  - xác nhận dự án → đọc chi tiết (opus) → trang duyệt có bản nháp, gợi ý hạng mục;
 *  - ghi cả dự toán trong một transaction: thành tiền do server tính, có audit, ghi chú truy ngược; rồi lưu vào hồ sơ;
 *  - dự án đã có dòng dự toán: chưa tick "thêm" thì không ghi, kể cả khi dòng xuất hiện sau lần kiểm trước;
 *  - 300 dòng ghi xong trong giới hạn transaction, 301 bị từ chối; hai lần ghi song song chỉ ra một bộ dòng;
 *  - hạng mục của dự án khác, module chưa mở, dữ liệu sai bị chặn; nhân viên bị từ chối;
 *  - `createEstimate` (nhập tay) vẫn tính thành tiền như cũ sau khi tách phần dựng dữ liệu.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-estimate-${process.pid}`;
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

import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { NOT_OWNER_MESSAGE } from "@/lib/ai-spool/ai-read-mode";
import { commitEstimates, confirmInboxItem, listInboxItems, saveToProjectRecords, syncInboxJobs } from "@/lib/hop-tep-ai/inbox-service";
import { getEstimateReview } from "@/lib/hop-tep-ai/estimate-review-data";
import { PROJECT_MODULE_CLOSED } from "@/lib/hop-tep-ai/acceptance-commit";
import { HANDOFF_STALE } from "@/lib/hop-tep-ai/handoff-tx";
import { LONG_ESTIMATE_MESSAGE, type EstimateExtraction } from "@/lib/hop-tep-ai/extract/estimate-extract-schema";
import { ESTIMATE_PROMPT_VERSION } from "@/lib/hop-tep-ai/extract/estimate-extract-prompt";
import { createEstimate } from "@/lib/du-an/estimate-service";
import {
  OK_STDOUT, OWNER, STAFF, as, classification, fileOf, inboxRow, jobOf, makeProposed, pdfBytes, seedInboxWorld, upload, workerPublishes,
  type InboxWorld, waitForAdvisoryWaiter,
} from "@/test/helpers/hop-tep-ai-world";

function extraction(over: Partial<EstimateExtraction> = {}): EstimateExtraction {
  return {
    title: "Dự toán phần móng", projectText: "Trường mầm non", truncated: false,
    groups: [
      { name: "Vật liệu", lines: [{ code: "AF.11111", name: "Bê tông lót móng", unit: "m3", qty: "12,345", unitPrice: "1.234.567", amount: "15.240.730", costKind: null }] },
      { name: null, lines: [{ code: null, name: "Cốt thép móng", unit: "kg", qty: "850", unitPrice: "18.500", amount: "15.725.000", costKind: null }] },
    ],
    totalAmount: "30.965.730", warnings: [],
    ...over,
  };
}

/** Tệp đã qua phân loại, xác nhận dự toán (P1) và đọc chi tiết xong. */
async function extractedEstimate(w: InboxWorld, x: EstimateExtraction = extraction()): Promise<number> {
  as(STAFF);
  const { id } = await upload(fileOf(await pdfBytes(), "du-toan-mong.pdf", "application/pdf"));
  await makeProposed(id, w, classification({ docType: "estimate" }));
  as(OWNER);
  expect(await confirmInboxItem(id, { docType: "estimate", projectId: w.p1, counterpartyRole: "none", counterpartyId: null }))
    .toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
  workerPublishes(h.spool, await jobOf(id), OK_STDOUT(x));
  expect(await syncInboxJobs()).toMatchObject({ ok: true });
  expect(await inboxRow(id)).toMatchObject({ status: "extracted" });
  return id;
}

const payload = (cat: number, over: Record<string, unknown> = {}) => ({
  lines: [
    { categoryId: cat, itemCode: "AF.11111", itemName: "Bê tông lót móng", unit: "m3", qty: 12.345, unitPrice: 1_234_567 },
    { categoryId: cat, itemCode: "CT-01", itemName: "Cốt thép móng", unit: "kg", qty: 850, unitPrice: 18_500 },
  ],
  appendConfirmed: false,
  acks: [] as string[],
  ...over,
});

const estimates = (projectId: number) =>
  prisma.projectEstimate.findMany({ where: { projectId, deletedAt: null }, orderBy: { id: "asc" } });

describe("Hộp tệp AI — dự toán (integration)", () => {
  let w: InboxWorld;
  let cat: number;
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(join(h.spool, "queue"), { recursive: true });
    await truncateAll();
    w = await seedInboxWorld();
    // seedInboxWorld tạo hạng mục "HM1-VL — Vật liệu" cho mỗi dự án.
    cat = (await prisma.projectCategory.findFirstOrThrow({ where: { projectId: w.p1 } })).id;
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  it("đọc chi tiết bằng opus; trang duyệt gợi ý hạng mục theo nhóm in, mã in làm mã gợi ý", async () => {
    const id = await extractedEstimate(w);
    const review = await getEstimateReview(id);
    expect(review).toMatchObject({
      project: { id: w.p1 }, existingCount: 0,
      draft: { title: "Dự toán phần móng", printedProject: "Trường mầm non", truncated: false, printedTotal: 30_965_730 },
    });
    expect(review!.draft.lines[0]).toMatchObject({ categoryId: cat, itemCode: "AF.11111", qtyText: "12,345" });
    expect(review!.draft.lines[1]).toMatchObject({ categoryId: null, itemCode: "" });
    as(STAFF);
    const { id: other } = await upload(fileOf(await pdfBytes(), "dt2.pdf", "application/pdf"));
    await makeProposed(other, w, classification({ docType: "estimate" }));
    as(OWNER);
    await confirmInboxItem(other, { docType: "estimate", projectId: w.p1, counterpartyRole: "none", counterpartyId: null });
    expect(JSON.parse(readFileSync(join(h.spool, "queue", await jobOf(other), "job.json"), "utf8")))
      .toMatchObject({ kind: "inbox", model: "opus", promptVersion: ESTIMATE_PROMPT_VERSION });
  });

  it("ghi cả dự toán: thành tiền do server tính, audit, ghi chú; link tab Dự toán; rồi lưu vào hồ sơ dự án", async () => {
    const id = await extractedEstimate(w);
    expect(await commitEstimates(id, payload(cat))).toMatchObject({ ok: true, committed: true, projectId: w.p1 });
    const rows = await estimates(w.p1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ categoryId: cat, itemCode: "AF.11111", itemName: "Bê tông lót móng", unit: "m3", note: `Hộp tệp AI #${id}` });
    expect(rows[0].qty.toString()).toBe("12.345");
    expect(rows[0].totalVnd.toString()).toBe("15240729.62"); // 12,345 × 1.234.567 = 15.240.729,615 → làm tròn theo cột
    expect(rows[1].totalVnd.toString()).toBe("15725000");
    expect(await prisma.auditLog.count({ where: { tableName: "ProjectEstimate", action: "create" } })).toBe(2);
    expect(await inboxRow(id)).toMatchObject({ status: "handed_off", handoffKind: "estimates", handoff: { projectId: w.p1, estimateIds: rows.map((r) => r.id) } });
    const listing = await listInboxItems();
    expect(listing.items.find((i) => i.id === id)).toMatchObject({ targetHref: `/du-an/${w.p1}/du-toan` });
    expect(await commitEstimates(id, payload(cat))).toEqual({ ok: false, message: HANDOFF_STALE });

    expect(await saveToProjectRecords(id)).toMatchObject({ ok: true, projectId: w.p1 });
    expect(await prisma.projectContract.findFirst()).toMatchObject({ docType: "other", docName: "du-toan-mong" });
    expect(await inboxRow(id)).toMatchObject({ handoffKind: "estimates" });
  });

  it("dự án đã có dòng dự toán: chưa tick thì không ghi; tick rồi thì thêm, không thay dòng có sẵn", async () => {
    await prisma.projectEstimate.create({
      data: { projectId: w.p1, categoryId: cat, itemCode: "OLD", itemName: "Dòng cũ", unit: "m3", qty: 1, unitPrice: 1, totalVnd: 1 },
    });
    const id = await extractedEstimate(w);
    expect(await commitEstimates(id, payload(cat))).toEqual({ ok: true, committed: false, existingCount: 1, duplicates: [] });
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    expect(await commitEstimates(id, payload(cat, { appendConfirmed: true }))).toMatchObject({ ok: true, committed: true });
    expect((await estimates(w.p1)).map((r) => r.itemCode)).toEqual(["OLD", "AF.11111", "CT-01"]);
  });

  it("cặp (hạng mục, mã) lặp trong lô hoặc trùng dòng đang có: phải tick từng trường hợp", async () => {
    const old = await prisma.projectEstimate.create({
      data: { projectId: w.p1, categoryId: cat, itemCode: "AF.11111", itemName: "Bê tông cũ", unit: "m3", qty: 1, unitPrice: 1, totalVnd: 1 },
    });
    const id = await extractedEstimate(w);
    const lines = [...payload(cat).lines, { categoryId: cat, itemCode: " CT-01 ", itemName: "Cốt thép tầng 2", unit: "kg", qty: 100, unitPrice: 18_500 }];
    const first = await commitEstimates(id, payload(cat, { lines, appendConfirmed: true }));
    expect(first).toMatchObject({ ok: true, committed: false, existingCount: 1 });
    if (!first.ok || first.committed) return;
    expect(first.duplicates.map((d) => d.key).sort()).toEqual([`batch:${cat}:CT-01`, `row:${old.id}`].sort());
    expect(first.duplicates.find((d) => d.kind === "batch")).toMatchObject({ lineIndexes: [1, 2], itemCode: "CT-01" });
    expect(first.duplicates.find((d) => d.kind === "row")).toMatchObject({ lineIndexes: [0], estimateId: old.id, itemName: "Bê tông cũ" });
    expect(await commitEstimates(id, payload(cat, { lines, appendConfirmed: true, acks: [`row:${old.id}`] }))).toMatchObject({ ok: true, committed: false });
    expect(await commitEstimates(id, payload(cat, { lines, appendConfirmed: true, acks: first.duplicates.map((d) => d.key) })))
      .toMatchObject({ ok: true, committed: true });
    expect(await estimates(w.p1)).toHaveLength(4);
  });

  it("dự toán bị cắt (dài hơn 300 dòng) không ghi được, kể cả gửi thẳng lên server", async () => {
    const id = await extractedEstimate(w, extraction({ truncated: true }));
    expect((await getEstimateReview(id))!.draft.truncated).toBe(true);
    expect(await commitEstimates(id, payload(cat))).toEqual({ ok: false, message: LONG_ESTIMATE_MESSAGE });
    expect(await estimates(w.p1)).toHaveLength(0);
  });

  it("hạng mục đã xóa, dự án đã xóa, thành tiền quá lớn bị chặn, không ghi gì", async () => {
    const id = await extractedEstimate(w);
    expect(await commitEstimates(id, payload(cat, { lines: [{ ...payload(cat).lines[0], qty: 9e12, unitPrice: 9e14 }] })))
      .toEqual({ ok: false, message: "Dòng 1: Thành tiền quá lớn" });
    await prisma.projectCategory.update({ where: { id: cat }, data: { deletedAt: new Date() } });
    expect(await commitEstimates(id, payload(cat)))
      .toEqual({ ok: false, message: "Có hạng mục không thuộc dự án hoặc đã bị xóa — tải lại trang rồi chọn lại" });
    await prisma.projectCategory.update({ where: { id: cat }, data: { deletedAt: null } });
    await prisma.project.update({ where: { id: w.p1 }, data: { deletedAt: new Date() } });
    expect(await getEstimateReview(id)).toBeNull();
    expect(await commitEstimates(id, payload(cat))).toEqual({ ok: false, message: "Dự án đã chọn không còn — bỏ tệp rồi tải lại" });
    expect(await estimates(w.p1)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  });

  it("dòng dự toán xuất hiện sau lần kiểm trước (ghi chen dưới khóa dự án): không ghi gì, trả lại để tick", async () => {
    const id = await extractedEstimate(w);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let holding!: () => void;
    const held = new Promise<void>((r) => { holding = r; });
    const other = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hop-tep-ai:estimate:${w.p1}`}))`;
      await tx.projectEstimate.create({
        data: { projectId: w.p1, categoryId: cat, itemCode: "X", itemName: "Chen", unit: "m3", qty: 1, unitPrice: 1, totalVnd: 1 },
      });
      holding();
      await gate;
    }, { timeout: 30_000 });
    await held;
    const commit = commitEstimates(id, payload(cat));
    await waitForAdvisoryWaiter();
    release();
    await other;
    expect(await commit).toEqual({ ok: true, committed: false, existingCount: 1, duplicates: [] });
    expect(await estimates(w.p1)).toHaveLength(1);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  }, 60_000);

  it("300 dòng ghi xong trong một transaction; 301 dòng bị từ chối", async () => {
    const id = await extractedEstimate(w);
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({
      categoryId: cat, itemCode: `M${i + 1}`, itemName: `Công việc ${i + 1}`, unit: "m3", qty: i + 1, unitPrice: 1000 + i,
    }));
    expect(await commitEstimates(id, payload(cat, { lines: many(301) }))).toEqual({ ok: false, message: "Tối đa 300 dòng" });
    const started = Date.now();
    expect(await commitEstimates(id, payload(cat, { lines: many(300) }))).toMatchObject({ ok: true, committed: true });
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(await estimates(w.p1)).toHaveLength(300);
  }, 120_000);

  it("hai lần ghi song song chỉ ra một bộ dòng", async () => {
    const id = await extractedEstimate(w);
    const results = await Promise.all([commitEstimates(id, payload(cat)), commitEstimates(id, payload(cat))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, message: HANDOFF_STALE });
    expect(await estimates(w.p1)).toHaveLength(2);
  });

  it("hạng mục của dự án khác, module Dự án chưa mở, dữ liệu sai bị chặn; nhân viên bị từ chối", async () => {
    const id = await extractedEstimate(w);
    const foreign = (await prisma.projectCategory.findFirstOrThrow({ where: { projectId: w.p2 } })).id;
    expect(await commitEstimates(id, payload(foreign)))
      .toEqual({ ok: false, message: "Có hạng mục không thuộc dự án hoặc đã bị xóa — tải lại trang rồi chọn lại" });
    expect(await commitEstimates(id, payload(cat, { lines: [{ ...payload(cat).lines[0], qty: 0 }] })))
      .toEqual({ ok: false, message: "Dòng 1: Khối lượng phải > 0" });
    expect(await commitEstimates(id, payload(cat, { lines: [{ ...payload(cat).lines[0], unitPrice: 1.234 }] })))
      .toEqual({ ok: false, message: "Dòng 1: Đơn giá tối đa 2 chữ số thập phân" });
    await prisma.moduleAvailability.update({ where: { moduleKey: "du-an" }, data: { status: "development" } });
    expect(await commitEstimates(id, payload(cat))).toEqual({ ok: false, message: PROJECT_MODULE_CLOSED });
    await prisma.moduleAvailability.update({ where: { moduleKey: "du-an" }, data: { status: "ready" } });
    as(STAFF);
    expect(await commitEstimates(id, payload(cat))).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(await estimates(w.p1)).toHaveLength(0);
  });

  it("nhập tay (createEstimate) vẫn tính thành tiền = SL × đơn giá sau khi tách phần dựng dữ liệu", async () => {
    as(OWNER);
    const row = await createEstimate({ projectId: w.p1, categoryId: cat, itemCode: "T1", itemName: "Thử", unit: "m2", qty: 2.5, unitPrice: 100_000 });
    expect(row.totalVnd.toString()).toBe("250000");
    expect(row.note).toBeNull();
  });
});
