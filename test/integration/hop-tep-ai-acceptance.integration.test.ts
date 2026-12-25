/**
 * Integration test: biên bản nghiệm thu từ Hộp tệp AI vào tab Nghiệm thu của dự án (Postgres tạm, kho tệp và spool
 * thật, ACL thật, phiên giả lập):
 *  - xác nhận dự án → đọc chi tiết (opus) → trang duyệt có bản nháp, gợi ý hạng mục, giá trị nội bộ để trống;
 *  - ghi cả biên bản trong một transaction: có audit, ghi chú truy ngược, ngày / đợt / người nghiệm thu;
 *  - hạng mục của dự án khác / đã xóa bị chặn; dữ liệu sai bị chặn kèm số dòng; nhân viên bị từ chối;
 *  - hai lần ghi song song chỉ ra một bộ dòng; trùng với dòng nhập tay phải tick xác nhận;
 *  - không tự tạo hồ sơ; "Lưu vào hồ sơ dự án" sau đó tạo hồ sơ loại nghiệm thu và giữ loại bàn giao.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-acceptance-${process.pid}`;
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
import { commitAcceptances, confirmInboxItem, keepAsSummary, listInboxItems, saveToProjectRecords, syncInboxJobs } from "@/lib/hop-tep-ai/inbox-service";
import { ACCEPTANCE_DUPLICATES_CHANGED, PROJECT_MODULE_CLOSED } from "@/lib/hop-tep-ai/acceptance-commit";
import { getAcceptanceReview } from "@/lib/hop-tep-ai/acceptance-review-data";
import { HANDOFF_STALE } from "@/lib/hop-tep-ai/handoff-tx";
import type { AcceptanceExtraction } from "@/lib/hop-tep-ai/extract/acceptance-extract-schema";
import { ACCEPTANCE_PROMPT_VERSION } from "@/lib/hop-tep-ai/extract/acceptance-extract-prompt";
import {
  OK_STDOUT, OWNER, STAFF, as, classification, fileOf, inboxRow, jobOf, makeProposed, pdfBytes, readTokenFor, seedInboxWorld, upload, workerPublishes,
  type InboxWorld, waitForAdvisoryWaiter,
} from "@/test/helpers/hop-tep-ai-world";

function extraction(over: Partial<AcceptanceExtraction> = {}): AcceptanceExtraction {
  return {
    batch: "Đợt 3", date: "05/11/2026", inspector: "TVGS Lê", projectText: "Trường mầm non",
    lines: [
      { checkItem: "Bê tông móng M1", category: "Vật liệu", quantity: "12,5 m3", amountCdt: "125.500.000", amountInternal: null, result: "Đạt", defectCount: "2", note: "vá rỗ" },
      { checkItem: "Cốt thép dầm", category: null, quantity: null, amountCdt: "40.000.000", amountInternal: "35.000.000", result: "Không đạt", defectCount: null, note: null },
    ],
    totalAmountCdt: "165.500.000", warnings: [],
    ...over,
  };
}

/** Tệp đã qua phân loại, xác nhận biên bản nghiệm thu (P1, mặc định không có đội) và đọc chi tiết xong. */
async function extractedAcceptance(w: InboxWorld, x: AcceptanceExtraction = extraction(), crew: number | null = null): Promise<number> {
  as(STAFF);
  const { id } = await upload(fileOf(await pdfBytes(), "bien-ban-nghiem-thu.pdf", "application/pdf"));
  await makeProposed(id, w, classification({ docType: "acceptance" }));
  as(OWNER);
  const counterparty = crew === null ? { counterpartyRole: "none", counterpartyId: null } : { counterpartyRole: "contractor", counterpartyId: crew };
  expect(await confirmInboxItem(id, { docType: "acceptance", projectId: w.p1, ...counterparty }))
    .toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
  workerPublishes(h.spool, await jobOf(id), OK_STDOUT(x));
  expect(await syncInboxJobs()).toMatchObject({ ok: true });
  expect(await inboxRow(id)).toMatchObject({ status: "extracted" });
  return id;
}

const payload = (cat: number, over: Record<string, unknown> = {}) => ({
  acceptedAt: "2026-11-05", batch: "Đợt 3", inspector: "TVGS Lê",
  lines: [
    { categoryId: cat, checkItem: "Bê tông móng M1", result: "pass", defectCount: 2, amountCdtVnd: 125_500_000, amountInternalVnd: 110_000_000, note: "KL: 12,5 m3 · vá rỗ" },
    { categoryId: cat, checkItem: "Cốt thép dầm", result: "fail", defectCount: 0, amountCdtVnd: 40_000_000, amountInternalVnd: 35_000_000, note: null },
  ],
  acks: [] as string[],
  ...over,
});

const acceptances = (projectId: number) =>
  prisma.projectAcceptance.findMany({ where: { projectId, deletedAt: null }, orderBy: { id: "asc" } });

describe("Hộp tệp AI — biên bản nghiệm thu (integration)", () => {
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

  it("xác nhận cần dự án; đọc chi tiết bằng opus; trang duyệt gợi ý hạng mục, giá trị nội bộ để trống", async () => {
    as(STAFF);
    const { id } = await upload(fileOf(await pdfBytes(), "nt.pdf", "application/pdf"));
    await makeProposed(id, w, classification({ docType: "acceptance" }));
    as(OWNER);
    expect(await confirmInboxItem(id, { docType: "acceptance", projectId: null, counterpartyRole: "none", counterpartyId: null }))
      .toMatchObject({ ok: false });
    expect(await confirmInboxItem(id, { docType: "acceptance", projectId: w.p1, counterpartyRole: "none", counterpartyId: null }))
      .toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
    const job = await jobOf(id);
    expect(JSON.parse(readFileSync(join(h.spool, "queue", job, "job.json"), "utf8")))
      .toMatchObject({ kind: "inbox", model: "opus", promptVersion: ACCEPTANCE_PROMPT_VERSION });

    const id2 = await extractedAcceptance(w);
    const review = await getAcceptanceReview(id2);
    expect(review).toMatchObject({ project: { id: w.p1 }, draft: { batch: "Đợt 3", date: "2026-11-05", inspector: "TVGS Lê", printedTotalCdt: 165_500_000 } });
    expect(review!.categories.map((c) => c.id)).toEqual([cat]);
    expect(review!.draft.lines[0]).toMatchObject({ categoryId: cat, result: "pass", amountInternalText: "", note: "KL: 12,5 m3 · vá rỗ" });
    expect(review!.draft.lines[1]).toMatchObject({ categoryId: null, result: "fail", amountInternalText: "35.000.000" });
  });

  it("ghi cả biên bản: một transaction, audit, ghi chú truy ngược, không tự tạo hồ sơ; rồi Lưu vào hồ sơ dự án", async () => {
    const id = await extractedAcceptance(w);
    const res = await commitAcceptances(id, payload(cat));
    expect(res).toMatchObject({ ok: true, committed: true, projectId: w.p1 });
    const rows = await acceptances(w.p1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      categoryId: cat, checkItem: "Bê tông móng M1", result: "pass", defectCount: 2, inspector: "TVGS Lê", acceptanceBatch: "Đợt 3",
      note: `Hộp tệp AI #${id} · KL: 12,5 m3 · vá rỗ`,
    });
    expect(rows[0].amountCdtVnd.toString()).toBe("125500000");
    expect(rows[0].amountInternalVnd.toString()).toBe("110000000");
    expect(rows[0].acceptedAt?.toISOString()).toBe(new Date("2026-11-05").toISOString());
    expect(rows[1]).toMatchObject({ result: "fail", note: `Hộp tệp AI #${id}` });
    expect(await prisma.auditLog.count({ where: { tableName: "ProjectAcceptance", action: "create" } })).toBe(2);
    expect(await inboxRow(id)).toMatchObject({
      status: "handed_off", handoffKind: "acceptances", handoff: { kind: "acceptances", projectId: w.p1, acceptanceIds: rows.map((r) => r.id) },
    });
    expect(await prisma.projectContract.count()).toBe(0);
    const listing = await listInboxItems();
    expect(listing.items.find((i) => i.id === id)).toMatchObject({ targetHref: `/du-an/${w.p1}/nghiem-thu` });
    expect(await commitAcceptances(id, payload(cat))).toEqual({ ok: false, message: HANDOFF_STALE });

    // Chủ chủ động lưu thêm vào hồ sơ: hồ sơ loại nghiệm thu, có bản scan, loại bàn giao giữ nguyên.
    expect(await saveToProjectRecords(id)).toMatchObject({ ok: true, projectId: w.p1 });
    expect(await prisma.projectContract.findFirst()).toMatchObject({ projectId: w.p1, docType: "acceptance", docName: "bien-ban-nghiem-thu" });
    expect(await prisma.projectContractAttachment.count()).toBe(1);
    expect(await inboxRow(id)).toMatchObject({ handoffKind: "acceptances", handoff: { acceptanceIds: rows.map((r) => r.id) } });
    expect(await saveToProjectRecords(id)).toMatchObject({ ok: true });
    expect(await prisma.projectContract.count()).toBe(1);
  });

  it("hạng mục của dự án khác bị chặn; dữ liệu sai báo số dòng; nhân viên bị từ chối", async () => {
    const id = await extractedAcceptance(w);
    const foreign = (await prisma.projectCategory.findFirstOrThrow({ where: { projectId: w.p2 } })).id;
    expect(await commitAcceptances(id, payload(foreign)))
      .toEqual({ ok: false, message: "Có hạng mục không thuộc dự án hoặc đã bị xóa — tải lại trang rồi chọn lại" });
    const bad = payload(cat, { lines: [{ ...payload(cat).lines[0], checkItem: " " }] });
    expect(await commitAcceptances(id, bad)).toEqual({ ok: false, message: "Dòng 1: Thiếu nội dung nghiệm thu" });
    expect(await commitAcceptances(id, payload(cat, { lines: [{ ...payload(cat).lines[0], result: "ok" }] }))).toMatchObject({ ok: false });
    as(STAFF);
    expect(await commitAcceptances(id, payload(cat))).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(await acceptances(w.p1)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  });

  it("hai lần ghi song song chỉ ra một bộ dòng", async () => {
    const id = await extractedAcceptance(w);
    const results = await Promise.all([commitAcceptances(id, payload(cat)), commitAcceptances(id, payload(cat))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, message: HANDOFF_STALE });
    expect(await acceptances(w.p1)).toHaveLength(2);
  });

  it("trùng dòng nhập tay (nội dung so sau chuẩn hóa, cùng giá trị CĐT): chưa tick thì không ghi; tick rồi thì ghi", async () => {
    const manual = await prisma.projectAcceptance.create({
      data: { projectId: w.p1, categoryId: cat, checkItem: "BÊ TÔNG  móng m1", amountCdtVnd: 125_500_000, amountInternalVnd: 1 },
    });
    const id = await extractedAcceptance(w);
    const first = await commitAcceptances(id, payload(cat));
    expect(first).toMatchObject({
      ok: true, committed: false,
      duplicates: [{ key: `row:${manual.id}`, lineIndexes: [0], acceptanceId: manual.id, amountCdt: "125500000", source: "nhập tay" }],
    });
    expect(await acceptances(w.p1)).toHaveLength(1);
    expect(await commitAcceptances(id, payload(cat, { acks: [`row:${manual.id}`] }))).toMatchObject({ ok: true, committed: true });
    expect(await acceptances(w.p1)).toHaveLength(3);
  });

  it("trùng ở hạng mục khác của cùng dự án vẫn bị cảnh báo", async () => {
    const other = await prisma.projectCategory.create({ data: { projectId: w.p1, code: "HM2", name: "Phần thân" } });
    const manual = await prisma.projectAcceptance.create({
      data: { projectId: w.p1, categoryId: other.id, checkItem: "Bê tông móng M1", amountCdtVnd: 125_500_000, amountInternalVnd: 1 },
    });
    const id = await extractedAcceptance(w);
    expect(await commitAcceptances(id, payload(cat))).toMatchObject({ ok: true, committed: false, duplicates: [{ key: `row:${manual.id}` }] });
  });

  it("trùng xuất hiện sau lần kiểm trước (ghi chen dưới khóa dự án): bị từ chối, không ghi gì", async () => {
    const id = await extractedAcceptance(w);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let holding!: () => void;
    const held = new Promise<void>((r) => { holding = r; });
    // Một lần ghi khác giữ khóa nghiệm thu của dự án và ghi dòng trùng (chưa commit) trong lúc hộp tệp đang ghi.
    const other = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hop-tep-ai:acceptance:${w.p1}`}))`;
      await tx.projectAcceptance.create({
        data: { projectId: w.p1, categoryId: cat, checkItem: "Cốt thép dầm", amountCdtVnd: 40_000_000, amountInternalVnd: 1 },
      });
      holding();
      await gate;
    }, { timeout: 30_000 });
    await held;
    const commit = commitAcceptances(id, payload(cat));
    await waitForAdvisoryWaiter();
    release();
    await other;
    expect(await commit).toEqual({ ok: false, message: ACCEPTANCE_DUPLICATES_CHANGED });
    expect(await acceptances(w.p1)).toHaveLength(1);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  }, 60_000);

  it("hạng mục đã xóa, dự án đã xóa, ngày không có thật, module Dự án chưa mở đều bị chặn; 101 dòng bị từ chối, 100 dòng ghi được", async () => {
    const id = await extractedAcceptance(w);
    expect(await commitAcceptances(id, payload(cat, { acceptedAt: "2026-02-30" }))).toEqual({ ok: false, message: "Ngày nghiệm thu không hợp lệ" });
    await prisma.moduleAvailability.update({ where: { moduleKey: "du-an" }, data: { status: "development" } });
    expect(await commitAcceptances(id, payload(cat))).toEqual({ ok: false, message: PROJECT_MODULE_CLOSED });
    await prisma.moduleAvailability.update({ where: { moduleKey: "du-an" }, data: { status: "ready" } });
    await prisma.projectCategory.update({ where: { id: cat }, data: { deletedAt: new Date() } });
    expect(await commitAcceptances(id, payload(cat)))
      .toEqual({ ok: false, message: "Có hạng mục không thuộc dự án hoặc đã bị xóa — tải lại trang rồi chọn lại" });
    await prisma.projectCategory.update({ where: { id: cat }, data: { deletedAt: null } });
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({
      categoryId: cat, checkItem: `Công việc ${i + 1}`, result: null, defectCount: 0, amountCdtVnd: 1000 + i, amountInternalVnd: 900 + i, note: null,
    }));
    expect(await commitAcceptances(id, payload(cat, { lines: many(101) }))).toEqual({ ok: false, message: "Tối đa 100 dòng" });
    await prisma.project.update({ where: { id: w.p1 }, data: { deletedAt: new Date() } });
    expect(await commitAcceptances(id, payload(cat))).toEqual({ ok: false, message: "Dự án đã chọn không còn — bỏ tệp rồi tải lại" });
    expect(await getAcceptanceReview(id)).toBeNull();
    await prisma.project.update({ where: { id: w.p1 }, data: { deletedAt: null } });
    expect(await commitAcceptances(id, payload(cat, { lines: many(100) }))).toMatchObject({ ok: true, committed: true });
    expect(await acceptances(w.p1)).toHaveLength(100);
  }, 90_000);

  it("biên bản với đội: trang duyệt điền giá trị in vào giá trị nội bộ, giá trị CĐT để trống", async () => {
    const id = await extractedAcceptance(w, extraction(), w.c1);
    const review = await getAcceptanceReview(id);
    expect(review).toMatchObject({ side: "crew", counterparty: { role: "contractor", name: "Đội anh Hải" }, draft: { printedTotalCdt: null } });
    expect(review!.draft.lines[0]).toMatchObject({ amountCdtText: "", amountInternalText: "125.500.000" });
  });

  it("không ghi dòng nào — chỉ giữ tóm tắt, rồi lưu vào hồ sơ dự án", async () => {
    const id = await extractedAcceptance(w);
    expect(await keepAsSummary(id, await readTokenFor(id))).toEqual({ ok: true });
    expect(await inboxRow(id)).toMatchObject({ status: "handed_off", handoffKind: "summary_only" });
    expect(await saveToProjectRecords(id)).toMatchObject({ ok: true, projectId: w.p1 });
    expect(await prisma.projectContract.findFirst()).toMatchObject({ docType: "other" });
    expect(await acceptances(w.p1)).toHaveLength(0);
    expect(await keepAsSummary(id, await readTokenFor(id))).toEqual({ ok: false, message: HANDOFF_STALE });
  });
});
