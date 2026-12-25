/**
 * Integration test: "Đọc lại" phiếu giao hàng chưa ghi sổ và "Mở lại" tệp chỉ tóm tắt (Postgres tạm, kho tệp và spool
 * thật, ACL thật, phiên giả lập).
 *  - đọc lại thay kết quả cũ, giữ lựa chọn đã xác nhận; mọi lần từ chối và lần xếp việc hỏng để kết quả cũ nguyên vẹn;
 *  - trang mở với kết quả cũ không ghi được dòng nào, kể cả khi lần đọc lại chen vào giữa lúc ghi;
 *  - mở lại chỉ với tệp chưa sinh ra gì; chen với "Lưu vào hồ sơ dự án" thì chỉ một bên thành công.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-reread-${process.pid}`;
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
// Chạy thật; test chỉ chen vào đúng một lần gọi (rename hỏng, đọc lại giữa lúc ghi).
vi.mock("@/lib/ai-spool/spool-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai-spool/spool-store")>();
  return { ...actual, publishTmpJob: vi.fn(actual.publishTmpJob) };
});
vi.mock("@/lib/hop-tep-ai/delivery-duplicates", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/hop-tep-ai/delivery-duplicates")>();
  return { ...actual, findDeliveryDuplicates: vi.fn(actual.findDeliveryDuplicates) };
});

import { NOT_OWNER_MESSAGE } from "@/lib/ai-spool/ai-read-mode";
import { QUEUE_FAILED_MESSAGE } from "@/lib/ai-spool/queue-job";
import { publishTmpJob } from "@/lib/ai-spool/spool-store";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { findDeliveryDuplicates } from "@/lib/hop-tep-ai/delivery-duplicates";
import { claimDeliveryReread, REREAD_UNAVAILABLE, type StoredRead } from "@/lib/hop-tep-ai/delivery-reread";
import { getDeliveryReview } from "@/lib/hop-tep-ai/delivery-review-data";
import { commitPayloadOf, reviewProblems } from "@/lib/hop-tep-ai/delivery-review-submit";
import { initialReview, reviewCatalogOf } from "@/lib/hop-tep-ai/delivery-slip-state";
import { DELIVERY_SLIPS_PROMPT_VERSION } from "@/lib/hop-tep-ai/extract/delivery-extract-prompt";
import { ITEM_GONE } from "@/lib/hop-tep-ai/handoff-tx";
import { getOwnerCard } from "@/lib/hop-tep-ai/inbox-queries";
import { NOT_REOPENABLE } from "@/lib/hop-tep-ai/inbox-reopen";
import {
  commitDeliverySlip, confirmInboxItem, discardInboxItem, keepAsSummary, reloadDeliveryReview, reopenSummaryItem, requestDetailRead, rereadDelivery,
  saveToProjectRecords, syncInboxJobs,
} from "@/lib/hop-tep-ai/inbox-service";
import { READ_REPLACED } from "@/lib/hop-tep-ai/inbox-store";
import { extractedFile, readResult, readSlip, seedItems } from "@/test/helpers/delivery-slip-world";
import {
  AUTH401_STDOUT, OK_STDOUT, OWNER, STAFF, as, classification, fileOf, inboxAudits, inboxRow, jobOf, makeProposed, pdfBytes, readTokenFor, seedInboxWorld,
  upload, workerPublishes, type InboxWorld,
} from "@/test/helpers/hop-tep-ai-world";

/** Kết quả của máy đọc cũ: một phiếu mỗi tệp, không có danh sách phiếu. */
const LEGACY = {
  slipNumber: "0071", date: "3/12/2026", supplierName: null, supplierTaxCode: null, projectText: "Trường mầm non", receiverName: null,
  lines: [{ name: "Cát vàng", unit: "m3", qty: "4", unitPrice: null, amount: null, note: null }], totalAmount: null, warnings: [],
};
const TWO_SLIPS = readResult([
  readSlip({ slipNumber: "0071", date: "3/12/2026" }),
  readSlip({ slipNumber: "0072", date: "4/12/2026", lines: [{ name: "Cát vàng", unit: "m3", qty: "6", unitPrice: null, amount: null, note: null, date: null }] }),
]);

describe("Hộp tệp AI — đọc lại và mở lại tệp (integration)", () => {
  let w: InboxWorld;
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(join(h.spool, "queue"), { recursive: true });
    await truncateAll();
    w = await seedInboxWorld();
    await seedItems();
    as(OWNER);
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  /** Tệp hai phiếu mà máy đọc cũ chỉ chép một. */
  const oldRead = () => extractedFile(h.spool, w, LEGACY, { proposal: { containsSeveralDocuments: true } });
  /** Dòng của tệp, bỏ mốc cập nhật. */
  const snapshot = async (id: number) => ({ ...(await inboxRow(id)), updatedAt: null });
  const queued = () => readdirSync(join(h.spool, "queue"));
  const ledgerRows = () => prisma.supplierDeliveryDaily.count({ where: { deletedAt: null } });
  /** Máy đọc trả kết quả cho lần đọc đang chờ. */
  async function workerReads(id: number, result: unknown = TWO_SLIPS) {
    workerPublishes(h.spool, await jobOf(id), OK_STDOUT(result));
    expect(await syncInboxJobs()).toMatchObject({ ok: true, processed: 1 });
  }
  /** Trang duyệt vừa mở và payload của nó khi bấm ghi. */
  async function openedPage(id: number, confirmCount = false) {
    const model = (await getDeliveryReview(id))!;
    const state = { ...initialReview(model), countConfirmed: confirmCount };
    expect(reviewProblems(state, model, reviewCatalogOf(model))).toEqual([]);
    return { model, payload: commitPayloadOf(state, model) };
  }

  describe("đọc lại", () => {
    it("tệp máy đọc cũ chỉ chép một phiếu: đọc lại ra đủ hai phiếu, giữ NCC và công trình, rồi ghi được cả hai", async () => {
      const id = await oldRead();
      await prisma.aiInboxFile.update({ where: { id }, data: { readAttempts: 3, aiPromptVersion: "phieu-cu" } });
      const model = (await getDeliveryReview(id))!;
      expect(model.set.slips).toHaveLength(1);
      expect(model.set.countWarning).toContain("bấm «Đọc lại»");
      const before = await inboxRow(id);

      expect(await rereadDelivery(id, model.readToken)).toEqual({ ok: true });
      expect(await inboxRow(id)).toMatchObject({
        status: "extracting", stage: "extract", extraction: null, readAttempts: 1, readError: null, handoff: null,
        confirmed: before.confirmed, confirmedAt: before.confirmedAt, proposal: before.proposal,
      });
      expect(JSON.parse(readFileSync(join(h.spool, "queue", await jobOf(id), "job.json"), "utf8")))
        .toMatchObject({ kind: "inbox", model: "opus", promptVersion: DELIVERY_SLIPS_PROMPT_VERSION });
      // Kết quả cũ không còn ở dòng, nhưng còn nguyên ở audit.
      expect((await inboxAudits(id, "ai_read_request")).at(-1)).toMatchObject({
        userId: OWNER, beforeJson: { extraction: before.extraction, promptVersion: "phieu-cu", readStartedAt: model.readToken },
        afterJson: { stage: "extract", docType: "delivery_slip", reread: true, attemptsBefore: 3, attemptsAfter: 1 },
      });

      await workerReads(id);
      const { model: fresh, payload } = await openedPage(id);
      expect(fresh.readToken).not.toBe(model.readToken);
      expect(fresh.set).toMatchObject({ countWarning: null, slips: [{ slipNumber: "0071" }, { slipNumber: "0072" }] });
      expect(fresh.defaults).toEqual({ supplierId: w.s1, projectId: w.p1 });
      expect(await commitDeliverySlip(id, payload)).toMatchObject({ ok: true, committed: true, slips: [{ no: 1 }, { no: 2 }] });
      expect(await ledgerRows()).toBe(2);
    });

    it("mọi lần từ chối đều để dòng và hàng đợi nguyên như cũ", async () => {
      const id = await oldRead();
      const token = await readTokenFor(id);
      const before = await snapshot(id);
      const refused = async (message: unknown, readToken = token) => {
        expect(await rereadDelivery(id, readToken)).toEqual({ ok: false, message });
        expect(await snapshot(id)).toEqual(before);
        expect(queued()).toEqual([]);
      };
      as(STAFF);
      await refused(NOT_OWNER_MESSAGE);
      as(OWNER);
      env.AI_READ_MODE = "off";
      await refused(expect.any(String));
      env.AI_READ_MODE = "cli";
      await refused(READ_REPLACED, new Date(0).toISOString());
      await refused(READ_REPLACED, null as never);
      rmSync(join(h.uploads, before.storedPath));
      await refused(expect.any(String)); // tệp gốc không còn trên ổ
    });

    it("chỉ đọc lại phiếu giao hàng đang chờ duyệt: tệp đang đọc, đã ghi sổ, đã bỏ hay loại khác bị từ chối", async () => {
      const id = await oldRead();
      const token = await readTokenFor(id);
      expect(await rereadDelivery(id, token)).toEqual({ ok: true });
      expect(await rereadDelivery(id, token)).toEqual({ ok: false, message: REREAD_UNAVAILABLE }); // bấm hai lần
      expect(queued()).toHaveLength(1);
      await workerReads(id);
      const { payload } = await openedPage(id);
      expect(await commitDeliverySlip(id, payload)).toMatchObject({ ok: true, committed: true });
      expect(await rereadDelivery(id, await readTokenFor(id))).toEqual({ ok: false, message: REREAD_UNAVAILABLE });
      expect(await inboxRow(id)).toMatchObject({ status: "handed_off", handoffKind: "deliveries" });

      const other = await oldRead();
      const { confirmed } = await inboxRow(other);
      await prisma.aiInboxFile.update({ where: { id: other }, data: { confirmed: { ...(confirmed as object), docType: "acceptance" } } });
      expect(await rereadDelivery(other, await readTokenFor(other))).toEqual({ ok: false, message: REREAD_UNAVAILABLE });
      expect(await discardInboxItem(other)).toEqual({ ok: true });
      expect(await rereadDelivery(other, await readTokenFor(other))).toEqual({ ok: false, message: ITEM_GONE });
    });

    it("giành quyền gắn với đúng lần đọc và lựa chọn đã thấy; dòng đổi giữa chừng thì không xóa kết quả", async () => {
      const id = await oldRead();
      const row = await inboxRow(id);
      const old = { confirmed: row.confirmed, extraction: row.extraction, readAttempts: row.readAttempts, readStartedAt: row.readStartedAt } as StoredRead;
      const now = new Date();
      expect(await claimDeliveryReread(prisma, id, now, { ...old, readStartedAt: new Date(0) })).toBe(false);
      expect(await claimDeliveryReread(prisma, id, now, { ...old, confirmed: { docType: "delivery_slip", projectId: w.p2 } })).toBe(false);
      expect(await inboxRow(id)).toMatchObject({ status: "extracted", extraction: row.extraction });
      expect(await claimDeliveryReread(prisma, id, now, old)).toBe(true);
      expect(await claimDeliveryReread(prisma, id, now, old)).toBe(false);
    });

    it("xếp việc hỏng sau khi giành quyền: kết quả cũ được trả lại nguyên vẹn, đọc lại lần nữa được", async () => {
      const id = await oldRead();
      const before = await snapshot(id);
      vi.mocked(publishTmpJob).mockImplementationOnce(async () => {
        // Ứng dụng dừng ngay lúc này thì kết quả cũ đã rời dòng, nhưng còn nguyên ở audit.
        expect(await inboxRow(id)).toMatchObject({ status: "extracting", extraction: null });
        expect((await inboxAudits(id, "ai_read_request")).at(-1)?.beforeJson).toMatchObject({ extraction: before.extraction });
        throw new Error("đĩa đầy");
      });
      expect(await rereadDelivery(id, await readTokenFor(id))).toEqual({ ok: false, message: QUEUE_FAILED_MESSAGE });
      expect(await snapshot(id)).toEqual(before);
      expect(queued()).toEqual([]);
      expect((await inboxAudits(id, "ai_refund")).at(-1)?.afterJson).toMatchObject({ stage: "extract", reason: "queue_failed", restored: true });
      expect(await rereadDelivery(id, await readTokenFor(id))).toEqual({ ok: true });
    });

    it("không ghi được audit thì không giành quyền: kết quả cũ chưa rời dòng", async () => {
      const id = await oldRead();
      const before = await snapshot(id);
      await prisma.$executeRawUnsafe(`ALTER TABLE audit_logs ADD CONSTRAINT test_no_read_request CHECK (action <> 'ai_read_request') NOT VALID`);
      try {
        expect(await rereadDelivery(id, await readTokenFor(id))).toMatchObject({ ok: false });
      } finally {
        await prisma.$executeRawUnsafe("ALTER TABLE audit_logs DROP CONSTRAINT test_no_read_request");
      }
      expect(await snapshot(id)).toEqual(before);
      expect(queued()).toEqual([]);
      expect(await inboxAudits(id, "ai_refund")).toEqual([]);
    });

    it("việc đọc lại biến mất khỏi máy đọc: quá 10 phút thì trang cho đọc tiếp", async () => {
      const id = await oldRead();
      const stuck = async () => (await getOwnerCard(id))?.detailReadStuck;
      expect(await stuck()).toBe(false);
      expect(await rereadDelivery(id, await readTokenFor(id))).toEqual({ ok: true });
      expect(await stuck()).toBe(false);
      rmSync(join(h.spool, "queue", await jobOf(id)), { recursive: true });
      expect(await stuck()).toBe(false); // vừa xếp: chưa gọi là kẹt
      await prisma.aiInboxFile.update({ where: { id }, data: { readStartedAt: new Date(Date.now() - 11 * 60_000) } });
      expect(await stuck()).toBe(true);
      expect(await requestDetailRead(id)).toEqual({ ok: true });
      await workerReads(id);
      expect((await getDeliveryReview(id))!.set.slips).toHaveLength(2);
    });

    it("lần đọc mới hỏng: tệp về chờ và cho đọc tiếp được; kết quả muộn của lần đọc trước không ghi đè", async () => {
      const id = await oldRead();
      const oldJob = await jobOf(id);
      expect(await rereadDelivery(id, await readTokenFor(id))).toEqual({ ok: true });
      workerPublishes(h.spool, oldJob, OK_STDOUT(LEGACY));
      expect(await syncInboxJobs()).toMatchObject({ ok: true, processed: 0 });
      expect(await inboxRow(id)).toMatchObject({ status: "extracting", extraction: null });

      workerPublishes(h.spool, await jobOf(id), OK_STDOUT({ slipsSeen: 2, slips: [], warnings: [] }));
      await syncInboxJobs();
      expect(await inboxRow(id)).toMatchObject({ status: "proposed", stage: "extract", extraction: null, readAttempts: 1, readError: expect.any(String) });
      expect(await requestDetailRead(id)).toEqual({ ok: true });
      // Máy đọc tạm dừng: hoàn lượt, vẫn cho đọc tiếp được.
      workerPublishes(h.spool, await jobOf(id), AUTH401_STDOUT, { exitCode: 1, cls: "infra" });
      await syncInboxJobs();
      expect(await inboxRow(id)).toMatchObject({ status: "proposed", readAttempts: 1 });
      expect(await requestDetailRead(id)).toEqual({ ok: true });
      await workerReads(id);
      expect((await getDeliveryReview(id))!.set.slips).toHaveLength(2);
    });
  });

  describe("trang mở với kết quả cũ", () => {
    it("không ghi, không tải lại danh mục, không đọc lại, không đóng thành tóm tắt được; tải lại trang rồi thì ghi được", async () => {
      const id = await oldRead();
      const tab = await openedPage(id, true);
      expect(await rereadDelivery(id, tab.model.readToken)).toEqual({ ok: true });
      expect(await commitDeliverySlip(id, tab.payload)).toMatchObject({ ok: false });
      await workerReads(id);

      expect(await commitDeliverySlip(id, tab.payload)).toEqual({ ok: false, message: READ_REPLACED });
      expect(await reloadDeliveryReview(id, tab.model.readToken)).toEqual({ ok: false, message: READ_REPLACED });
      expect(await rereadDelivery(id, tab.model.readToken)).toEqual({ ok: false, message: READ_REPLACED });
      expect(await keepAsSummary(id, tab.model.readToken)).toEqual({ ok: false, message: READ_REPLACED });
      expect(await ledgerRows()).toBe(0);
      expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });

      const fresh = await openedPage(id);
      expect(await commitDeliverySlip(id, fresh.payload)).toMatchObject({ ok: true, committed: true });
      expect(await ledgerRows()).toBe(2);
    });

    it("đọc lại xong ngay giữa lúc đang ghi: lần ghi bị hủy dưới khóa, không dòng nào vào sổ", async () => {
      const id = await oldRead();
      const tab = await openedPage(id, true);
      const real = vi.mocked(findDeliveryDuplicates).getMockImplementation()!;
      vi.mocked(findDeliveryDuplicates).mockImplementationOnce(async (...args) => {
        expect(await rereadDelivery(id, tab.model.readToken)).toEqual({ ok: true });
        await workerReads(id);
        return real(...args);
      });
      expect(await commitDeliverySlip(id, tab.payload)).toEqual({ ok: false, message: READ_REPLACED });
      expect(await ledgerRows()).toBe(0);
      expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    });

    it("bấm ghi và bấm đọc lại cùng lúc: chỉ một bên thành công", async () => {
      const id = await oldRead();
      const tab = await openedPage(id, true);
      const [committed, reread] = await Promise.all([commitDeliverySlip(id, tab.payload), rereadDelivery(id, tab.model.readToken)]);
      expect([committed.ok, reread.ok].filter(Boolean)).toHaveLength(1);
      expect(await ledgerRows()).toBe(committed.ok ? 1 : 0);
      expect((await inboxRow(id)).status).toBe(committed.ok ? "handed_off" : "extracting");
    });
  });

  describe("mở lại", () => {
    /** Tệp bị xác nhận thành văn bản khác. */
    async function summaryOnly(): Promise<number> {
      as(STAFF);
      const { id } = await upload(fileOf(await pdfBytes(), "bien-nhan.pdf", "application/pdf"));
      await makeProposed(id, w, classification({ docType: "other" }));
      as(OWNER);
      expect(await confirmInboxItem(id, { docType: "other", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 }))
        .toMatchObject({ ok: true, outcome: { kind: "summary_only" } });
      return id;
    }
    const canReopen = async (id: number) => (await getOwnerCard(id))?.canReopen;
    /** Từ chối: dòng nguyên như cũ, trang không có nút. */
    async function refused(id: number, message: string) {
      const before = await snapshot(id);
      expect(await reopenSummaryItem(id)).toEqual({ ok: false, message });
      expect(await snapshot(id)).toEqual(before);
    }

    it("tệp xác nhận nhầm loại: về bước xác nhận với đề xuất cũ (cả khi AI tắt), chọn phiếu giao hàng thì được đọc chi tiết", async () => {
      const id = await summaryOnly();
      const closed = await inboxRow(id);
      expect(await canReopen(id)).toBe(true);
      env.AI_READ_MODE = "off";
      expect(await reopenSummaryItem(id)).toEqual({ ok: true });
      env.AI_READ_MODE = "cli";
      expect(await inboxRow(id)).toMatchObject({
        status: "proposed", stage: "classify", handoff: null, handoffKind: null, confirmed: null, confirmedById: null, confirmedAt: null,
        proposal: closed.proposal, readAttempts: 0, readError: null,
      });
      expect((await saveToProjectRecords(id)).ok).toBe(false);
      expect(await canReopen(id)).toBe(false);
      expect(await inboxAudits(id, "reopen")).toMatchObject([{
        userId: OWNER, beforeJson: { status: "handed_off", handoff: { kind: "summary_only" }, confirmed: closed.confirmed }, afterJson: { status: "proposed" },
      }]);

      expect(await confirmInboxItem(id, { docType: "delivery_slip", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 }))
        .toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
      expect(await inboxRow(id)).toMatchObject({ status: "extracting", stage: "extract", readAttempts: 1 });
      await workerReads(id);
      const { payload } = await openedPage(id);
      expect(await commitDeliverySlip(id, payload)).toMatchObject({ ok: true, committed: true });
      expect(await ledgerRows()).toBe(2);
    });

    it("tệp đã dùng hết lượt đọc chi tiết rồi đóng thành văn bản khác: mở lại thì được đọc lại từ đầu", async () => {
      const id = await summaryOnly();
      await prisma.aiInboxFile.update({ where: { id }, data: { stage: "extract", readAttempts: 3, readError: "lỗi của lần đọc cũ" } });
      expect(await reopenSummaryItem(id)).toEqual({ ok: true });
      expect(await inboxRow(id)).toMatchObject({ status: "proposed", stage: "classify", readAttempts: 0, readError: null });
      expect(await confirmInboxItem(id, { docType: "delivery_slip", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 }))
        .toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
      expect(await inboxRow(id)).toMatchObject({ status: "extracting", stage: "extract", readAttempts: 1 });
    });

    it("tệp đã sinh ra hồ sơ, đã đọc chi tiết, đã ghi sổ hay đã bỏ thì không mở lại; nhân viên không mở lại được", async () => {
      const recorded = await summaryOnly();
      as(STAFF);
      await refused(recorded, NOT_OWNER_MESSAGE);
      as(OWNER);
      // Hồ sơ đã tạo mà chưa gắn được tệp: vẫn là "chỉ tóm tắt" nhưng dự án đã có hồ sơ của tệp này.
      const { storedPath } = await inboxRow(recorded);
      const bytes = readFileSync(join(h.uploads, storedPath));
      rmSync(join(h.uploads, storedPath));
      expect((await saveToProjectRecords(recorded)).ok).toBe(false);
      expect(await inboxRow(recorded)).toMatchObject({ handoffKind: "summary_only", handoff: { contractId: expect.any(Number) } });
      expect(await canReopen(recorded)).toBe(false);
      await refused(recorded, NOT_REOPENABLE);
      writeFileSync(join(h.uploads, storedPath), bytes);
      expect(await saveToProjectRecords(recorded)).toMatchObject({ ok: true });
      expect(await canReopen(recorded)).toBe(false);
      await refused(recorded, NOT_REOPENABLE);

      const detailRead = await oldRead();
      expect(await keepAsSummary(detailRead, await readTokenFor(detailRead))).toEqual({ ok: true });
      expect(await canReopen(detailRead)).toBe(false);
      await refused(detailRead, NOT_REOPENABLE);

      const delivered = await oldRead();
      expect(await commitDeliverySlip(delivered, (await openedPage(delivered, true)).payload)).toMatchObject({ ok: true, committed: true });
      await refused(delivered, NOT_REOPENABLE);

      const discarded = await summaryOnly();
      expect(await discardInboxItem(discarded)).toEqual({ ok: true });
      await refused(discarded, ITEM_GONE);
    });

    it("bấm mở lại và lưu vào hồ sơ dự án cùng lúc: chỉ một bên thành công, không có hồ sơ mồ côi", async () => {
      for (let i = 0; i < 4; i++) { // bên thắng tùy lần; hai thứ tự nối tiếp nhau đã có ở hai test trên
        const id = await summaryOnly();
        const contractsBefore = await prisma.projectContract.count();
        const [reopened, saved] = await Promise.all([reopenSummaryItem(id), saveToProjectRecords(id)]);
        expect([reopened.ok, saved.ok].filter(Boolean)).toHaveLength(1);
        expect(await prisma.projectContract.count()).toBe(contractsBefore + (saved.ok ? 1 : 0));
        expect((await inboxRow(id)).status).toBe(saved.ok ? "handed_off" : "proposed");
      }
    });
  });
});
