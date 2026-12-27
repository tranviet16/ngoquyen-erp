/**
 * Integration test: phiếu giao hàng từ Hộp tệp AI vào sổ phiếu ngày của NCC (Postgres tạm, kho tệp và spool thật,
 * ACL thật, phiên giả lập):
 *  - xác nhận dự án + NCC → đọc chi tiết (opus) → kết quả hợp schema → trang duyệt có bản nháp, gợi ý vật tư;
 *  - ghi cả phiếu trong một transaction: có audit, ĐVT theo danh mục, ghi chú truy ngược, sổ công nợ đồng bộ;
 *  - kỳ đã ký: báo lỗi, không có dòng nào; vật tư không còn: bị chặn; nhân viên bị từ chối;
 *  - hai lần ghi song song chỉ ra một bộ dòng; trùng với dòng nhập tay / phiếu cùng số phải tick xác nhận;
 *  - phiếu 50 dòng ghi xong trong giới hạn transaction;
 *  - biên bản đối chiếu nhiều ngày: mỗi dòng vào ngày của nó, kỳ đã ký ở bất kỳ ngày nào chặn cả phiếu, trùng so theo
 *    ngày của dòng; thuế GTGT thành một dòng Thuế HĐ ở ngày của chứng từ, cùng transaction với các dòng.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-delivery-${process.pid}`;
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
import { confirmInboxItem, listInboxItems, requestDetailRead, syncInboxJobs } from "@/lib/hop-tep-ai/inbox-service";
import { getDeliveryReview } from "@/lib/hop-tep-ai/delivery-review-data";
import { HANDOFF_STALE } from "@/lib/hop-tep-ai/handoff-tx";
import { DELIVERY_MODULE_CLOSED, DUPLICATES_CHANGED, VAT_MODULE_CLOSED } from "@/lib/hop-tep-ai/delivery-commit";
import { LedgerService } from "@/lib/ledger/ledger-service";
import { lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import {
  commitReviewed, extractedFile, filePayload, payloadSlip, seedItems, type Catalog, type PayloadSlip,
} from "@/test/helpers/delivery-slip-world";
import type { DeliveryExtraction } from "@/lib/hop-tep-ai/extract/delivery-extract-schema";
import { DELIVERY_SLIPS_PROMPT_VERSION } from "@/lib/hop-tep-ai/extract/delivery-extract-prompt";
import {
  OK_STDOUT, OWNER, STAFF, as, classification, fileOf, inboxAudits, inboxRow, jobOf, makeProposed, pngBytes,
  seedInboxWorld, upload, workerPublishes, type InboxWorld, waitForAdvisoryWaiter,
} from "@/test/helpers/hop-tep-ai-world";

const DATE = "2026-11-20";

function extraction(over: Partial<DeliveryExtraction> = {}): DeliveryExtraction {
  return {
    slipNumber: "PX-0158", date: "20/11/2026", supplierName: "Xi măng Phương Minh", supplierTaxCode: "0100000001",
    projectText: "Trường mầm non", receiverName: "Nguyễn Văn Kho",
    lines: [
      { name: "Xi măng PCB40", unit: "tấn", qty: "12,5", unitPrice: "1.450.000", amount: "18.125.000", note: null },
      { name: "Cát vàng", unit: "m3", qty: "8", unitPrice: null, amount: null, note: "giao 2 chuyến" },
    ],
    totalAmount: "18.125.000", warnings: [],
    ...over,
  };
}

const extractedSlip = (w: InboxWorld, x: DeliveryExtraction = extraction()) => extractedFile(h.spool, w, x);

/** Payload của tệp một phiếu; `over` sửa phiếu, riêng `acks` là của cả tệp. */
const payload = (w: InboxWorld, c: Catalog, { acks = [], ...over }: Partial<PayloadSlip> & { acks?: string[] } = {}) => filePayload([payloadSlip({
  no: 1, supplierId: w.s1, projectId: w.p1, date: DATE, slipNumber: "PX-0158", receiverName: "Nguyễn Văn Kho",
  lines: [
    { date: DATE, itemId: c.cement, qty: 12.5, unitPrice: 1_450_000, totalAmount: 18_125_000, note: null },
    { date: DATE, itemId: c.sand, qty: 8, unitPrice: null, totalAmount: null, note: "giao 2 chuyến" },
  ],
  ...over,
})], { acks });

/** Biên bản đối chiếu công nợ 15/11–23/11: ngày chỉ in ở dòng đầu của mỗi ngày; tổng tiền hàng, thuế 8 %, tổng cộng. */
const DOC_DATE = "2026-11-23";
const multiDay = extraction({
  slipNumber: null, date: "23/11/2026",
  lines: [
    { name: "Xi măng PCB40", unit: "tấn", qty: "10", unitPrice: "1.450.000", amount: "14.500.000", note: null, date: "15/11" },
    { name: "Cát vàng", unit: "m3", qty: "8", unitPrice: "250.000", amount: "2.000.000", note: null, date: null },
    { name: "Xi măng PCB40", unit: "tấn", qty: "5", unitPrice: "1.450.000", amount: "7.250.000", note: null, date: "17/11" },
    { name: "Gạch đặc", unit: "viên", qty: "1000", unitPrice: "1.200", amount: "1.200.000", note: null, date: "20/11" },
    { name: "Cát vàng", unit: "m3", qty: "4", unitPrice: "250.000", amount: "1.000.000", note: null, date: "23/11/2026" },
  ],
  subtotal: "25.950.000", vatRate: "8%", vatAmount: "2.076.000", totalAmount: "28.026.000",
  warnings: ["Ngày 14/11/2026 chuyển khoản 10.000.000"],
});
const multiDayPayload = (w: InboxWorld, c: Catalog, { acks = [], ...over }: Partial<PayloadSlip> & { acks?: string[] } = {}) => filePayload([payloadSlip({
  no: 1, supplierId: w.s1, projectId: w.p1, date: DOC_DATE,
  lines: [
    { date: "2026-11-15", itemId: c.cement, qty: 10, unitPrice: 1_450_000, totalAmount: 14_500_000, note: null },
    { date: "2026-11-15", itemId: c.sand, qty: 8, unitPrice: 250_000, totalAmount: 2_000_000, note: null },
    { date: "2026-11-17", itemId: c.cement, qty: 5, unitPrice: 1_450_000, totalAmount: 7_250_000, note: null },
    { date: "2026-11-20", itemId: c.brick, qty: 1000, unitPrice: 1200, totalAmount: 1_200_000, note: null },
    { date: DOC_DATE, itemId: c.sand, qty: 4, unitPrice: 250_000, totalAmount: 1_000_000, note: null },
  ],
  vat: { amount: 2_076_000, invoiceNo: "BBĐC 23/11/2026" },
  ...over,
})], { acks });

const deliveries = (w: InboxWorld) =>
  prisma.supplierDeliveryDaily.findMany({ where: { supplierId: w.s1, deletedAt: null }, orderBy: { id: "asc" } });
const isoDates = (rows: { date: Date }[]) => rows.map((r) => r.date.toISOString().slice(0, 10));
const taxRows = (w: InboxWorld) =>
  prisma.ledgerTransaction.findMany({ where: { partyId: w.s1, transactionType: "thue_hd", deletedAt: null }, orderBy: { id: "asc" } });

describe("Hộp tệp AI — phiếu giao hàng (integration)", () => {
  let w: InboxWorld;
  let c: Catalog;
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(join(h.spool, "queue"), { recursive: true });
    await truncateAll();
    w = await seedInboxWorld();
    c = await seedItems();
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  it("không chép được phiếu nào: lần đọc lỗi có câu báo riêng, tệp về chờ và đọc lại được", async () => {
    as(STAFF);
    const { id } = await upload(fileOf(pngBytes(), "anh-mo.png", "image/png"));
    await makeProposed(id, w, classification({ docType: "delivery_slip" }));
    as(OWNER);
    const target = { docType: "delivery_slip", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 } as const;
    expect(await confirmInboxItem(id, target)).toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
    workerPublishes(h.spool, await jobOf(id), OK_STDOUT({ slipsSeen: 2, slips: [], warnings: ["ảnh quá mờ"] }));
    await syncInboxJobs();
    expect(await inboxRow(id)).toMatchObject({
      status: "proposed", extraction: null, readAttempts: 1,
      readError: "AI không chép được phiếu nào trong tệp — bấm «Cho AI đọc chi tiết lại», chụp lại rõ hơn, hoặc nhập tay",
    });
    expect((await inboxAudits(id, "ai_result")).at(-1)?.afterJson).toMatchObject({ class: "doc_failure", reason: "empty_result" });
    expect(await requestDetailRead(id)).toMatchObject({ ok: true });
    expect(await inboxRow(id)).toMatchObject({ status: "extracting", readAttempts: 2, readError: null });
  });

  it("xác nhận cần NCC; đọc chi tiết bằng opus; trang duyệt có bản nháp và gợi ý vật tư", async () => {
    as(STAFF);
    const { id } = await upload(fileOf(pngBytes(), "phieu.png", "image/png"));
    await makeProposed(id, w, classification({ docType: "delivery_slip" }));
    as(OWNER);
    expect(await confirmInboxItem(id, { docType: "delivery_slip", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null }))
      .toEqual({ ok: false, message: "Phiếu giao hàng cần chọn nhà cung cấp trong danh mục" });
    expect(await confirmInboxItem(id, { docType: "delivery_slip", projectId: w.p1, counterpartyRole: "contractor", counterpartyId: w.c1 }))
      .toMatchObject({ ok: false });
    expect(await confirmInboxItem(id, { docType: "delivery_slip", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 }))
      .toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
    const job = await jobOf(id);
    expect(JSON.parse(readFileSync(join(h.spool, "queue", job, "job.json"), "utf8")))
      .toMatchObject({ kind: "inbox", model: "opus", promptVersion: DELIVERY_SLIPS_PROMPT_VERSION });

    // Kết quả sai schema (thiếu dòng) không được nhận.
    workerPublishes(h.spool, job, OK_STDOUT({ slipNumber: "x" }));
    await syncInboxJobs();
    expect(await inboxRow(id)).toMatchObject({ extraction: null });

    const id2 = await extractedSlip(w);
    const review = await getDeliveryReview(id2);
    expect(review).toMatchObject({
      defaults: { supplierId: w.s1, projectId: w.p1 }, comparisonRows: [],
      set: { countWarning: null, slips: [{ no: 1, slipNumber: "PX-0158", date: DATE, receiverName: "Nguyễn Văn Kho", printedTotal: 18_125_000 }] },
    });
    expect(review!.set.slips).toHaveLength(1);
    expect(review!.set.slips[0].lines.map((l) => l.itemId)).toEqual([c.cement, c.sand]);
    // Danh mục để đổi NCC, công trình của phiếu.
    expect(review!.suppliers.map((s) => s.id)).toContain(w.s1);
    expect(review!.projects.map((p) => p.id)).toEqual(expect.arrayContaining([w.p1, w.p2]));
  });

  it("trang duyệt điền sẵn giá theo báo giá cho dòng không in đơn giá; ghi đúng giá đó, không sinh báo giá tự tạo", async () => {
    const quote = (itemId: number, unitPrice: string, date: string) =>
      prisma.supplierPriceQuote.create({ data: { supplierId: w.s1, itemId, unitPrice, effectiveFrom: new Date(`${date}T00:00:00Z`) } });
    const sandQuote = await quote(c.sand, "250000.5", "2026-11-18");
    await quote(c.sand, "260000", "2026-11-25"); // sau ngày dòng — không áp
    await quote(c.cement, "1400000", "2026-11-01"); // dòng xi măng có giá in — giữ giá in
    await quote(c.brick, "1150", "2026-11-01"); // dòng gạch in thành tiền mà không in đơn giá — không điền
    const base = extraction();
    const id = await extractedSlip(w, extraction({
      lines: [...base.lines, { name: "Gạch đặc", unit: "viên", qty: "1000", unitPrice: null, amount: "1.200.000", note: null }],
    }));
    const review = await getDeliveryReview(id);
    expect(review!.set.slips[0].lines.map((l) => [l.unitPriceText, l.quotePrice ?? null])).toEqual([
      ["1.450.000", null],
      ["250.000,5", { quoteId: sandQuote.id, effectiveFrom: "2026-11-18" }],
      ["", null],
    ]);
    expect(review!.quotesBySupplier[w.s1]).toHaveLength(4);

    const sandQuotes = () => prisma.supplierPriceQuote.count({ where: { itemId: c.sand, deletedAt: null } });
    const sandQuotesBefore = await sandQuotes();
    const lines = payload(w, c).slips[0].lines.map((l) => (l.itemId === c.sand ? { ...l, unitPrice: 250_000.5 } : l));
    expect(await commitReviewed(id, payload(w, c, { lines }))).toMatchObject({ ok: true, committed: true });
    const sand = (await deliveries(w)).find((r) => r.itemId === c.sand)!;
    expect([sand.unitPrice?.toString(), sand.totalAmount?.toString()]).toEqual(["250000.5", "2000004"]);
    // Giá theo báo giá bằng mức đang hiệu lực → không có báo giá tự tạo cho cát (xi măng giá in khác báo giá thì có, như cũ).
    expect(await sandQuotes()).toBe(sandQuotesBefore);
  });

  it("ghi cả phiếu: một transaction, audit, ĐVT theo danh mục, ghi chú truy ngược, sổ công nợ, link trang phiếu ngày", async () => {
    const id = await extractedSlip(w);
    const res = await commitReviewed(id, payload(w, c));
    expect(res).toMatchObject({ ok: true, committed: true, slips: [{ no: 1, supplierId: w.s1, projectId: w.p1 }], skipped: [] });
    const rows = await deliveries(w);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ projectId: w.p1, itemId: c.cement, unit: "tấn", cbVatTu: "Nguyễn Văn Kho", note: `Hộp tệp AI #${id} · phiếu PX-0158` });
    expect(rows[0].qty.toString()).toBe("12.5");
    expect(rows[0].unitPrice?.toString()).toBe("1450000");
    expect(rows[0].totalAmount?.toString()).toBe("18125000");
    expect(rows[1]).toMatchObject({ itemId: c.sand, unit: "m3", unitPrice: null, totalAmount: null, note: `Hộp tệp AI #${id} · phiếu PX-0158 · giao 2 chuyến` });
    expect(await prisma.auditLog.count({ where: { tableName: "SupplierDeliveryDaily", action: "create" } })).toBe(2);
    // Dòng có giá vào công nợ ngay (kỳ tháng tự tạo); dòng chưa giá chờ.
    expect(await prisma.ledgerTransaction.count({ where: { deliveryId: rows[0].id, deletedAt: null } })).toBe(1);
    expect(await prisma.ledgerTransaction.count({ where: { deliveryId: rows[1].id, deletedAt: null } })).toBe(0);

    const item = await inboxRow(id);
    expect(item).toMatchObject({
      status: "handed_off", handoffKind: "deliveries",
      handoff: {
        kind: "deliveries", supplierId: w.s1, projectId: w.p1, date: DATE, skipped: [],
        slips: [{
          no: 1, position: null, supplierId: w.s1, projectId: w.p1, date: DATE, slipNumber: "PX-0158", numberDoubted: false, statement: false,
          deliveryIds: rows.map((r) => r.id), vatTransactionId: null,
        }],
      },
    });
    const listing = await listInboxItems();
    expect(listing.items.find((i) => i.id === id)).toMatchObject({ targetHref: `/vat-tu-ncc/${w.s1}/ngay?projectId=${w.p1}` });
    // Ghi lại bị từ chối: phiếu đã chuyển.
    expect(await commitReviewed(id, payload(w, c))).toEqual({ ok: false, message: HANDOFF_STALE });
  });

  it("kỳ đã ký: báo lỗi, không có dòng nào, tệp vẫn chờ duyệt", async () => {
    await prisma.supplierReconciliation.create({
      data: { supplierId: w.s1, projectId: w.p1, periodFrom: new Date("2026-11-01"), periodTo: new Date("2026-11-30"), signedBySupplier: true },
    });
    const id = await extractedSlip(w);
    const res = await commitReviewed(id, payload(w, c));
    expect(res).toMatchObject({ ok: false, message: expect.stringMatching(/đã được NCC ký/) });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    expect(await inboxAudits(id, "commit_failed")).toHaveLength(1);
  });

  it("vật tư không còn trong danh mục / dòng thiếu vật tư bị chặn; nhân viên bị từ chối", async () => {
    const id = await extractedSlip(w);
    await prisma.item.update({ where: { id: c.sand }, data: { deletedAt: new Date() } });
    expect(await commitReviewed(id, payload(w, c))).toEqual({ ok: false, message: "Có vật tư không còn trong danh mục — bấm «Tải lại danh mục» rồi gán lại" });
    const unassigned = payload(w, c, { lines: [{ date: DATE, itemId: null as never, qty: 1, unitPrice: null, totalAmount: null, note: null }] });
    expect(await commitReviewed(id, unassigned)).toMatchObject({ ok: false });
    expect(await commitReviewed(id, payload(w, c, { lines: [] }))).toEqual({ ok: false, message: "Phiếu cần ít nhất một dòng" });
    as(STAFF);
    expect(await commitReviewed(id, payload(w, c))).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(await deliveries(w)).toHaveLength(0);
  });

  it("hai lần ghi song song chỉ ra một bộ dòng", async () => {
    const id = await extractedSlip(w);
    const results = await Promise.all([commitReviewed(id, payload(w, c)), commitReviewed(id, payload(w, c))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, message: HANDOFF_STALE });
    expect(await deliveries(w)).toHaveLength(2);
  });

  it("trùng dòng nhập tay: chưa tick thì không ghi gì; tick rồi thì ghi được", async () => {
    const manual = await prisma.supplierDeliveryDaily.create({
      data: { supplierId: w.s1, projectId: w.p1, date: new Date(`${DATE}T00:00:00Z`), itemId: c.cement, qty: 12.5, unit: "tấn" },
    });
    const id = await extractedSlip(w);
    const first = await commitReviewed(id, payload(w, c));
    expect(first).toMatchObject({
      ok: true, committed: false,
      duplicates: [{
        key: `row:1:${manual.id}`, kind: "row", at: [{ no: 1, lineIndexes: [0] }], targetId: manual.id, itemId: c.cement, qty: "12.5", date: DATE, source: "nhập tay",
      }],
    });
    expect(await deliveries(w)).toHaveLength(1);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    const ok = await commitReviewed(id, { ...payload(w, c), acks: [`row:1:${manual.id}`] });
    expect(ok).toMatchObject({ ok: true, committed: true });
    expect(await deliveries(w)).toHaveLength(3);
  });

  it("phiếu cùng số đã ghi từ mục hộp tệp khác: trùng hẳn thì giữ lại; khác số lượng thì một cảnh báo cho cả tờ, tick rồi mới ghi", async () => {
    const first = await extractedSlip(w);
    expect(await commitReviewed(first, payload(w, c))).toMatchObject({ ok: true, committed: true });
    const again = await extractedSlip(w);
    expect(await commitReviewed(again, payload(w, c, { slipNumber: " px-0158 " }))).toMatchObject({ ok: true, committed: true, slips: [], held: [{ copyOf: { fileId: first, no: 1 } }] });
    expect(await deliveries(w)).toHaveLength(2);

    const second = await extractedSlip(w);
    const lines = payload(w, c).slips[0].lines.map((l, i) => (i === 1 ? { ...l, qty: 9 } : l));
    const res = await commitReviewed(second, payload(w, c, { slipNumber: " px-0158 ", lines }));
    expect(res).toMatchObject({ ok: true, committed: false });
    if (!res.ok || res.committed) return;
    const keys = res.duplicates.map((d) => d.key);
    expect(keys).toEqual([`slip:1:${first}:1`]);
    expect(res.duplicates[0]).toMatchObject({ at: [{ no: 1, lineIndexes: [0] }], recorded: { slipNumber: "PX-0158", liveLines: 2, totalLines: 2 } });
    expect(await commitReviewed(second, payload(w, c, { lines, acks: keys }))).toMatchObject({ ok: true, committed: true });
    expect(await deliveries(w)).toHaveLength(4);
  });

  it("phiếu 100 dòng (tối đa) ghi xong trong một transaction; 101 dòng bị từ chối", async () => {
    const id = await extractedSlip(w);
    const lines = Array.from({ length: 101 }, (_, i) => ({
      date: DATE, itemId: [c.cement, c.sand, c.brick][i % 3], qty: i + 1, unitPrice: 1000 + i, totalAmount: null, note: `dòng ${i + 1}`,
    }));
    expect(await commitReviewed(id, payload(w, c, { lines }))).toMatchObject({ ok: false });
    const started = Date.now();
    expect(await commitReviewed(id, payload(w, c, { lines: lines.slice(0, 100) }))).toMatchObject({ ok: true, committed: true });
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(await deliveries(w)).toHaveLength(100);
  }, 120_000);

  it("trùng xuất hiện sau lần kiểm trước (dòng nhập tay ghi chen dưới khóa NCC): bị từ chối, không ghi gì", async () => {
    const id = await extractedSlip(w);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let holding!: () => void;
    const held = new Promise<void>((r) => { holding = r; });
    // Một lần nhập tay giữ khóa NCC và ghi dòng trùng (chưa commit) trong lúc hộp tệp đang ghi.
    const manual = prisma.$transaction(async (tx) => {
      await lockSuppliers(tx, [w.s1]);
      await tx.supplierDeliveryDaily.create({
        data: { supplierId: w.s1, projectId: w.p1, date: new Date(`${DATE}T00:00:00Z`), itemId: c.cement, qty: 12.5, unit: "tấn" },
      });
      holding();
      await gate;
    }, { timeout: 30_000 });
    await held;
    const commit = commitReviewed(id, payload(w, c));
    await waitForAdvisoryWaiter();
    release();
    await manual;
    expect(await commit).toEqual({ ok: false, message: DUPLICATES_CHANGED });
    expect(await deliveries(w)).toHaveLength(1);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  }, 60_000);

  it("cùng số phiếu ở ngày khác (ảnh khác của cùng phiếu) vẫn bị cảnh báo", async () => {
    const first = await extractedSlip(w);
    expect(await commitReviewed(first, payload(w, c))).toMatchObject({ ok: true, committed: true });
    const second = await extractedSlip(w);
    const on26 = "2026-11-26";
    const res = await commitReviewed(second, payload(w, c, { date: on26, lines: payload(w, c).slips[0].lines.map((l) => ({ ...l, date: on26 })) }));
    expect(res).toMatchObject({ ok: true, committed: false, duplicates: [{ key: `slip:1:${first}:1`, kind: "slip", date: DATE }] });
  });

  it("NCC bị xóa sau khi xác nhận; module Vật tư – NCC chưa mở; lỗi kiểm dữ liệu mang số dòng", async () => {
    const id = await extractedSlip(w);
    expect(await commitReviewed(id, payload(w, c, { lines: [{ date: DATE, itemId: c.cement, qty: 1.00001, unitPrice: null, totalAmount: null, note: null }] })))
      .toEqual({ ok: false, message: "Dòng 1: Số lượng tối đa 4 chữ số thập phân" });
    expect(await commitReviewed(id, payload(w, c, { lines: [{ date: undefined as never, itemId: c.cement, qty: 1, unitPrice: null, totalAmount: null, note: null }] })))
      .toEqual({ ok: false, message: "Dòng 1: Chọn ngày của dòng" });
    await prisma.moduleAvailability.update({ where: { moduleKey: "vat-tu-ncc" }, data: { status: "development" } });
    expect(await commitReviewed(id, payload(w, c))).toEqual({ ok: false, message: DELIVERY_MODULE_CLOSED });
    await prisma.moduleAvailability.update({ where: { moduleKey: "vat-tu-ncc" }, data: { status: "ready" } });
    await prisma.supplier.update({ where: { id: w.s1 }, data: { deletedAt: new Date() } });
    expect(await commitReviewed(id, payload(w, c))).toEqual({ ok: false, message: "NCC đã chọn không còn trong danh mục — chọn NCC khác" });
    expect(await deliveries(w)).toHaveLength(0);
    // Trang vẫn mở, ô NCC trống để chọn NCC khác.
    const review = await getDeliveryReview(id);
    expect(review).toMatchObject({ defaults: { supplierId: null, projectId: w.p1 }, comparisonRows: [] });
    expect(review!.suppliers.map((s) => s.id)).not.toContain(w.s1);
  });

  it("biên bản nhiều ngày: bản nháp điền ngày xuống; mỗi dòng vào ngày của nó; thuế thành dòng Thuế HĐ ở ngày chứng từ", async () => {
    const id = await extractedSlip(w, multiDay);
    const review = await getDeliveryReview(id);
    const [draft] = review!.set.slips;
    expect(draft).toMatchObject({
      date: DOC_DATE, printedSubtotal: 25_950_000, printedTotal: 28_026_000, vat: { rateText: "8%", amountText: "2.076.000" },
    });
    expect(draft.lines.map((l) => l.date)).toEqual(["2026-11-15", "2026-11-15", "2026-11-17", "2026-11-20", DOC_DATE]);

    // Dòng thuế ghi qua LedgerService trong transaction đã khóa NCC: khóa advisory phải tái nhập được, nếu không lần
    // khóa thứ hai chờ chính transaction của nó tới hết giờ và cả phiếu hỏng.
    const res = await commitReviewed(id, multiDayPayload(w, c));
    expect(res).toMatchObject({ ok: true, committed: true, slips: [{ no: 1, supplierId: w.s1, projectId: w.p1 }] });
    if (!res.ok || !res.committed) return;
    const rows = await deliveries(w);
    expect(isoDates(rows)).toEqual(["2026-11-15", "2026-11-15", "2026-11-17", "2026-11-20", DOC_DATE]);
    expect(rows.map((r) => r.itemId)).toEqual([c.cement, c.sand, c.cement, c.brick, c.sand]);

    const [tax] = await taxRows(w);
    expect(tax).toMatchObject({
      ledgerType: "material", transactionType: "thue_hd", partyId: w.s1, projectId: w.p1, entityId: w.e1,
      invoiceNo: "BBĐC 23/11/2026", content: `Thuế GTGT theo chứng từ ngày 23/11/2026 — Hộp tệp AI #${id}`, status: "pending",
      deliveryId: null, itemId: null,
    });
    expect(isoDates([tax])).toEqual([DOC_DATE]);
    expect(tax.invoiceDate?.toISOString().slice(0, 10)).toBe(DOC_DATE);
    expect([tax.amountTt, tax.vatPctTt, tax.totalTt, tax.amountHd, tax.vatPctHd, tax.totalHd].map(String)).toEqual(["2076000", "0", "2076000", "0", "0", "0"]);
    expect(res.slips[0].vatTransactionId).toBe(tax.id);
    expect(await inboxRow(id)).toMatchObject({
      status: "handed_off",
      handoff: { kind: "deliveries", date: DOC_DATE, slips: [{ slipNumber: null, deliveryIds: rows.map((r) => r.id), vatTransactionId: tax.id }] },
    });
    expect(await prisma.auditLog.count({ where: { tableName: "LedgerTransaction", action: "create", recordId: String(tax.id) } })).toBe(1);
  });

  it("kỳ đã ký phủ một ngày của dòng: từ chối cả phiếu, không ghi dòng nào, không ghi thuế", async () => {
    await prisma.supplierReconciliation.create({
      data: { supplierId: w.s1, projectId: w.p1, periodFrom: new Date("2026-11-14"), periodTo: new Date("2026-11-16"), signedBySupplier: true },
    });
    const id = await extractedSlip(w, multiDay);
    expect(await commitReviewed(id, multiDayPayload(w, c))).toMatchObject({ ok: false, message: expect.stringMatching(/đã được NCC ký/) });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await taxRows(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  });

  it("kỳ đã ký chỉ phủ ngày chứng từ: ghi thuế bị từ chối cả phiếu", async () => {
    await prisma.supplierReconciliation.create({
      data: { supplierId: w.s1, projectId: w.p1, periodFrom: new Date("2026-11-21"), periodTo: new Date("2026-11-30"), signedBySupplier: true },
    });
    const id = await extractedSlip(w, multiDay);
    const linesBeforeDoc = multiDayPayload(w, c).slips[0].lines.slice(0, 4);
    expect(await commitReviewed(id, multiDayPayload(w, c, { lines: linesBeforeDoc })))
      .toMatchObject({ ok: false, message: expect.stringMatching(/đã được NCC ký/) });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await taxRows(w)).toHaveLength(0);
  });

  it("trùng so theo ngày của từng dòng", async () => {
    // Cùng vật tư, cùng SL: chỉ dòng ghi ngày 17/11 trùng; dòng ngày 15/11 và dòng nhập tay ngày khác không trùng.
    const on17 = await prisma.supplierDeliveryDaily.create({
      data: { supplierId: w.s1, projectId: w.p1, date: new Date("2026-11-17T00:00:00Z"), itemId: c.cement, qty: 5, unit: "tấn" },
    });
    await prisma.supplierDeliveryDaily.create({
      data: { supplierId: w.s1, projectId: w.p1, date: new Date("2026-11-16T00:00:00Z"), itemId: c.cement, qty: 10, unit: "tấn" },
    });
    const id = await extractedSlip(w, multiDay);
    const res = await commitReviewed(id, multiDayPayload(w, c, { vat: null }));
    expect(res).toMatchObject({
      ok: true, committed: false,
      duplicates: [{ key: `row:1:${on17.id}`, kind: "row", at: [{ no: 1, lineIndexes: [2] }], date: "2026-11-17", qty: "5" }],
    });
    if (!res.ok || res.committed) return;
    expect(res.duplicates).toHaveLength(1);
    expect(await commitReviewed(id, multiDayPayload(w, c, { vat: null, acks: [`row:1:${on17.id}`] }))).toMatchObject({ ok: true, committed: true });
    expect(await deliveries(w)).toHaveLength(7);
  });

  it("thuế thiếu số hóa đơn bị từ chối, không ghi gì", async () => {
    const id = await extractedSlip(w, multiDay);
    expect(await commitReviewed(id, multiDayPayload(w, c, { vat: { amount: 2_076_000, invoiceNo: "   " } })))
      .toEqual({ ok: false, message: "Nhập số hóa đơn cho thuế GTGT" });
    expect(await commitReviewed(id, multiDayPayload(w, c, { vat: { amount: 0, invoiceNo: "HĐ1" } })))
      .toEqual({ ok: false, message: "Số thuế GTGT phải > 0" });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await taxRows(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  });

  it("đã có Thuế HĐ cùng tháng ở công nợ NCC: phải tick `vat:<phiếu>:<id>`; tick rồi thì ghi được", async () => {
    const ledger = new LedgerService("material");
    const base = { transactionType: "thue_hd" as const, entityId: w.e1, partyId: w.s1, projectId: w.p1, amountHd: "0", invoiceNo: "0000123" };
    const sameMonth = await ledger.create({ ...base, date: "2026-11-05", amountTt: "1500000" });
    await ledger.create({ ...base, date: "2026-10-31", amountTt: "900000" }); // tháng trước: không tính
    const removed = await ledger.create({ ...base, date: "2026-11-10", amountTt: "700000" });
    await prisma.ledgerTransaction.update({ where: { id: removed.id }, data: { deletedAt: new Date() } }); // đã xóa: không tính
    const id = await extractedSlip(w, multiDay);

    const first = await commitReviewed(id, multiDayPayload(w, c));
    expect(first).toEqual({
      ok: true, committed: false,
      duplicates: [{
        key: `vat:1:${sameMonth.id}`, kind: "vat", at: [{ no: 1, lineIndexes: [] }], targetId: sameMonth.id, itemId: null, qty: null,
        date: "2026-11-05", projectId: w.p1, amount: "1500000", source: "0000123", recorded: null, ways: null,
      }],
    });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await taxRows(w)).toHaveLength(2);

    const ok = await commitReviewed(id, multiDayPayload(w, c, { acks: [`vat:1:${sameMonth.id}`] }));
    expect(ok).toMatchObject({ ok: true, committed: true, slips: [{ vatTransactionId: expect.any(Number) }] });
    expect((await taxRows(w)).map((t) => String(t.amountTt))).toEqual(["1500000", "900000", "2076000"]);
    expect(await deliveries(w)).toHaveLength(5);
  });

  it("module Công nợ vật tư chưa mở: ghi thuế bị từ chối, không ghi gì; bỏ thuế thì ghi được phiếu", async () => {
    const id = await extractedSlip(w, multiDay);
    await prisma.moduleAvailability.update({ where: { moduleKey: "cong-no-vt" }, data: { status: "development" } });
    expect(await commitReviewed(id, multiDayPayload(w, c))).toEqual({ ok: false, message: VAT_MODULE_CLOSED });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await taxRows(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    expect(await inboxAudits(id, "commit_failed")).toHaveLength(0); // từ chối trước khi mở khung bàn giao

    expect(await commitReviewed(id, multiDayPayload(w, c, { vat: null }))).toMatchObject({ ok: true, committed: true, slips: [{ vatTransactionId: null }] });
    expect(await deliveries(w)).toHaveLength(5);
    expect(await taxRows(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ handoff: { slips: [{ vatTransactionId: null }] } });
  });
});
