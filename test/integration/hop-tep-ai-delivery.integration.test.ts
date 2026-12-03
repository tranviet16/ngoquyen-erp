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
import { commitDeliverySlip, confirmInboxItem, listInboxItems, syncInboxJobs } from "@/lib/hop-tep-ai/inbox-service";
import { getDeliveryReview } from "@/lib/hop-tep-ai/delivery-review-data";
import { HANDOFF_STALE } from "@/lib/hop-tep-ai/handoff-tx";
import { DELIVERY_MODULE_CLOSED, DUPLICATES_CHANGED, VAT_MODULE_CLOSED } from "@/lib/hop-tep-ai/delivery-commit";
import { LedgerService } from "@/lib/ledger/ledger-service";
import { lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import type { DeliveryExtraction } from "@/lib/hop-tep-ai/extract/delivery-extract-schema";
import { DELIVERY_PROMPT_VERSION } from "@/lib/hop-tep-ai/extract/delivery-extract-prompt";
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

interface Catalog { cement: number; sand: number; brick: number }

async function seedItems(): Promise<Catalog> {
  const cement = await prisma.item.create({ data: { code: "XM-40", name: "Xi măng PCB40", unit: "tấn", type: "material" } });
  const sand = await prisma.item.create({ data: { code: "CV", name: "Cát vàng", unit: "m3", type: "material" } });
  const brick = await prisma.item.create({ data: { code: "GD", name: "Gạch đặc", unit: "viên", type: "material" } });
  return { cement: cement.id, sand: sand.id, brick: brick.id };
}

/** Tệp đã qua phân loại, xác nhận phiếu giao hàng (P1, NCC s1) và đọc chi tiết xong. */
async function extractedSlip(w: InboxWorld, x: DeliveryExtraction = extraction()): Promise<number> {
  as(STAFF);
  const { id } = await upload(fileOf(pngBytes(), "phieu-giao.png", "image/png"));
  await makeProposed(id, w, classification({ docType: "delivery_slip" }));
  as(OWNER);
  const res = await confirmInboxItem(id, { docType: "delivery_slip", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 });
  expect(res).toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
  const job = await jobOf(id);
  workerPublishes(h.spool, job, OK_STDOUT(x));
  expect(await syncInboxJobs()).toMatchObject({ ok: true });
  expect(await inboxRow(id)).toMatchObject({ status: "extracted" });
  return id;
}

const payload = (c: Catalog, over: Record<string, unknown> = {}) => ({
  date: DATE, slipNumber: "PX-0158", receiverName: "Nguyễn Văn Kho",
  lines: [
    { date: DATE, itemId: c.cement, qty: 12.5, unitPrice: 1_450_000, totalAmount: 18_125_000, note: null },
    { date: DATE, itemId: c.sand, qty: 8, unitPrice: null, totalAmount: null, note: "giao 2 chuyến" },
  ],
  vat: null,
  acks: [] as string[],
  ...over,
});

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
const multiDayPayload = (c: Catalog, over: Record<string, unknown> = {}) => ({
  date: DOC_DATE, slipNumber: null, receiverName: null,
  lines: [
    { date: "2026-11-15", itemId: c.cement, qty: 10, unitPrice: 1_450_000, totalAmount: 14_500_000, note: null },
    { date: "2026-11-15", itemId: c.sand, qty: 8, unitPrice: 250_000, totalAmount: 2_000_000, note: null },
    { date: "2026-11-17", itemId: c.cement, qty: 5, unitPrice: 1_450_000, totalAmount: 7_250_000, note: null },
    { date: "2026-11-20", itemId: c.brick, qty: 1000, unitPrice: 1200, totalAmount: 1_200_000, note: null },
    { date: DOC_DATE, itemId: c.sand, qty: 4, unitPrice: 250_000, totalAmount: 1_000_000, note: null },
  ],
  vat: { amount: 2_076_000, invoiceNo: "BBĐC 23/11/2026" },
  acks: [] as string[],
  ...over,
});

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
      .toMatchObject({ kind: "inbox", model: "opus", promptVersion: DELIVERY_PROMPT_VERSION });

    // Kết quả sai schema (thiếu dòng) không được nhận.
    workerPublishes(h.spool, job, OK_STDOUT({ slipNumber: "x" }));
    await syncInboxJobs();
    expect(await inboxRow(id)).toMatchObject({ extraction: null });

    const id2 = await extractedSlip(w);
    const review = await getDeliveryReview(id2);
    expect(review).toMatchObject({
      supplier: { id: w.s1 }, project: { id: w.p1 },
      draft: { slipNumber: "PX-0158", date: DATE, receiverName: "Nguyễn Văn Kho", printedTotal: 18_125_000 },
    });
    expect(review!.draft.lines.map((l) => l.itemId)).toEqual([c.cement, c.sand]);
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
    expect(review!.draft.lines.map((l) => [l.unitPriceText, l.quotePrice ?? null])).toEqual([
      ["1.450.000", null],
      ["250.000,5", { quoteId: sandQuote.id, effectiveFrom: "2026-11-18" }],
      ["", null],
    ]);
    expect(review!.quotes).toHaveLength(4);

    const sandQuotes = () => prisma.supplierPriceQuote.count({ where: { itemId: c.sand, deletedAt: null } });
    const sandQuotesBefore = await sandQuotes();
    const lines = payload(c).lines.map((l) => (l.itemId === c.sand ? { ...l, unitPrice: 250_000.5 } : l));
    expect(await commitDeliverySlip(id, payload(c, { lines }))).toMatchObject({ ok: true, committed: true });
    const sand = (await deliveries(w)).find((r) => r.itemId === c.sand)!;
    expect([sand.unitPrice?.toString(), sand.totalAmount?.toString()]).toEqual(["250000.5", "2000004"]);
    // Giá theo báo giá bằng mức đang hiệu lực → không có báo giá tự tạo cho cát (xi măng giá in khác báo giá thì có, như cũ).
    expect(await sandQuotes()).toBe(sandQuotesBefore);
  });

  it("ghi cả phiếu: một transaction, audit, ĐVT theo danh mục, ghi chú truy ngược, sổ công nợ, link trang phiếu ngày", async () => {
    const id = await extractedSlip(w);
    const res = await commitDeliverySlip(id, payload(c));
    expect(res).toMatchObject({ ok: true, committed: true, supplierId: w.s1, projectId: w.p1 });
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
      handoff: { kind: "deliveries", supplierId: w.s1, projectId: w.p1, date: DATE, slipKey: "PX-0158", deliveryIds: rows.map((r) => r.id) },
    });
    const listing = await listInboxItems();
    expect(listing.items.find((i) => i.id === id)).toMatchObject({ targetHref: `/vat-tu-ncc/${w.s1}/ngay?projectId=${w.p1}` });
    // Ghi lại bị từ chối: phiếu đã chuyển.
    expect(await commitDeliverySlip(id, payload(c))).toEqual({ ok: false, message: HANDOFF_STALE });
  });

  it("kỳ đã ký: báo lỗi, không có dòng nào, tệp vẫn chờ duyệt", async () => {
    await prisma.supplierReconciliation.create({
      data: { supplierId: w.s1, projectId: w.p1, periodFrom: new Date("2026-11-01"), periodTo: new Date("2026-11-30"), signedBySupplier: true },
    });
    const id = await extractedSlip(w);
    const res = await commitDeliverySlip(id, payload(c));
    expect(res).toMatchObject({ ok: false, message: expect.stringMatching(/đã được NCC ký/) });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    expect(await inboxAudits(id, "commit_failed")).toHaveLength(1);
  });

  it("vật tư không còn trong danh mục / dòng thiếu vật tư bị chặn; nhân viên bị từ chối", async () => {
    const id = await extractedSlip(w);
    await prisma.item.update({ where: { id: c.sand }, data: { deletedAt: new Date() } });
    expect(await commitDeliverySlip(id, payload(c))).toEqual({ ok: false, message: "Có vật tư không còn trong danh mục — tải lại trang rồi gán lại" });
    const unassigned = payload(c, { lines: [{ date: DATE, itemId: null, qty: 1, unitPrice: null, totalAmount: null, note: null }] });
    expect(await commitDeliverySlip(id, unassigned)).toMatchObject({ ok: false });
    expect(await commitDeliverySlip(id, payload(c, { lines: [] }))).toEqual({ ok: false, message: "Phiếu cần ít nhất một dòng" });
    as(STAFF);
    expect(await commitDeliverySlip(id, payload(c))).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(await deliveries(w)).toHaveLength(0);
  });

  it("hai lần ghi song song chỉ ra một bộ dòng", async () => {
    const id = await extractedSlip(w);
    const results = await Promise.all([commitDeliverySlip(id, payload(c)), commitDeliverySlip(id, payload(c))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, message: HANDOFF_STALE });
    expect(await deliveries(w)).toHaveLength(2);
  });

  it("trùng dòng nhập tay: chưa tick thì không ghi gì; tick rồi thì ghi được", async () => {
    const manual = await prisma.supplierDeliveryDaily.create({
      data: { supplierId: w.s1, projectId: w.p1, date: new Date(`${DATE}T00:00:00Z`), itemId: c.cement, qty: 12.5, unit: "tấn" },
    });
    const id = await extractedSlip(w);
    const first = await commitDeliverySlip(id, payload(c));
    expect(first).toMatchObject({
      ok: true, committed: false,
      duplicates: [{ key: `row:${manual.id}`, kind: "row", lineIndexes: [0], targetId: manual.id, itemId: c.cement, qty: "12.5", date: DATE, source: "nhập tay" }],
    });
    expect(await deliveries(w)).toHaveLength(1);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    const ok = await commitDeliverySlip(id, { ...payload(c), acks: [`row:${manual.id}`] });
    expect(ok).toMatchObject({ ok: true, committed: true });
    expect(await deliveries(w)).toHaveLength(3);
  });

  it("phiếu cùng số đã ghi từ mục hộp tệp khác: cảnh báo cả phiếu lẫn dòng, tick rồi mới ghi", async () => {
    const first = await extractedSlip(w);
    expect(await commitDeliverySlip(first, payload(c))).toMatchObject({ ok: true, committed: true });
    const second = await extractedSlip(w);
    const res = await commitDeliverySlip(second, payload(c, { slipNumber: " px-0158 " }));
    expect(res).toMatchObject({ ok: true, committed: false });
    if (!res.ok || res.committed) return;
    const keys = res.duplicates.map((d) => d.key);
    expect(keys).toContain(`slip:${first}`);
    expect(res.duplicates.filter((d) => d.kind === "row")).toHaveLength(2);
    expect(res.duplicates.find((d) => d.kind === "row")?.source).toMatch(new RegExp(`^Hộp tệp AI #${first}`));
    expect(await commitDeliverySlip(second, payload(c, { acks: keys }))).toMatchObject({ ok: true, committed: true });
    expect(await deliveries(w)).toHaveLength(4);
  });

  it("phiếu 100 dòng (tối đa) ghi xong trong một transaction; 101 dòng bị từ chối", async () => {
    const id = await extractedSlip(w);
    const lines = Array.from({ length: 101 }, (_, i) => ({
      date: DATE, itemId: [c.cement, c.sand, c.brick][i % 3], qty: i + 1, unitPrice: 1000 + i, totalAmount: null, note: `dòng ${i + 1}`,
    }));
    expect(await commitDeliverySlip(id, payload(c, { lines }))).toMatchObject({ ok: false });
    const started = Date.now();
    expect(await commitDeliverySlip(id, payload(c, { lines: lines.slice(0, 100) }))).toMatchObject({ ok: true, committed: true });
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
    const commit = commitDeliverySlip(id, payload(c));
    await waitForAdvisoryWaiter();
    release();
    await manual;
    expect(await commit).toEqual({ ok: false, message: DUPLICATES_CHANGED });
    expect(await deliveries(w)).toHaveLength(1);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  }, 60_000);

  it("cùng số phiếu ở ngày khác (ảnh khác của cùng phiếu) vẫn bị cảnh báo", async () => {
    const first = await extractedSlip(w);
    expect(await commitDeliverySlip(first, payload(c))).toMatchObject({ ok: true, committed: true });
    const second = await extractedSlip(w);
    const on26 = "2026-11-26";
    const res = await commitDeliverySlip(second, payload(c, { date: on26, lines: payload(c).lines.map((l) => ({ ...l, date: on26 })) }));
    expect(res).toMatchObject({ ok: true, committed: false, duplicates: [{ key: `slip:${first}`, kind: "slip", date: DATE }] });
  });

  it("NCC bị xóa sau khi xác nhận; module Vật tư – NCC chưa mở; lỗi kiểm dữ liệu mang số dòng", async () => {
    const id = await extractedSlip(w);
    expect(await commitDeliverySlip(id, payload(c, { lines: [{ date: DATE, itemId: c.cement, qty: 1.00001, unitPrice: null, totalAmount: null, note: null }] })))
      .toEqual({ ok: false, message: "Dòng 1: Số lượng tối đa 4 chữ số thập phân" });
    expect(await commitDeliverySlip(id, payload(c, { lines: [{ itemId: c.cement, qty: 1, unitPrice: null, totalAmount: null, note: null }] })))
      .toEqual({ ok: false, message: "Dòng 1: Chọn ngày của dòng" });
    await prisma.moduleAvailability.update({ where: { moduleKey: "vat-tu-ncc" }, data: { status: "development" } });
    expect(await commitDeliverySlip(id, payload(c))).toEqual({ ok: false, message: DELIVERY_MODULE_CLOSED });
    await prisma.moduleAvailability.update({ where: { moduleKey: "vat-tu-ncc" }, data: { status: "ready" } });
    await prisma.supplier.update({ where: { id: w.s1 }, data: { deletedAt: new Date() } });
    expect(await commitDeliverySlip(id, payload(c))).toEqual({ ok: false, message: "NCC đã chọn không còn trong danh mục — bỏ tệp rồi tải lại" });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await getDeliveryReview(id)).toMatchObject({ supplier: { id: w.s1 } }); // trang vẫn mở được để bỏ tệp
  });

  it("biên bản nhiều ngày: bản nháp điền ngày xuống; mỗi dòng vào ngày của nó; thuế thành dòng Thuế HĐ ở ngày chứng từ", async () => {
    const id = await extractedSlip(w, multiDay);
    const review = await getDeliveryReview(id);
    expect(review!.draft).toMatchObject({
      date: DOC_DATE, printedSubtotal: 25_950_000, printedTotal: 28_026_000, vat: { rateText: "8%", amountText: "2.076.000" },
    });
    expect(review!.draft.lines.map((l) => l.date)).toEqual(["2026-11-15", "2026-11-15", "2026-11-17", "2026-11-20", DOC_DATE]);

    // Dòng thuế ghi qua LedgerService trong transaction đã khóa NCC: khóa advisory phải tái nhập được, nếu không lần
    // khóa thứ hai chờ chính transaction của nó tới hết giờ và cả phiếu hỏng.
    const res = await commitDeliverySlip(id, multiDayPayload(c));
    expect(res).toMatchObject({ ok: true, committed: true, supplierId: w.s1, projectId: w.p1 });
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
    expect(res.vatTransactionId).toBe(tax.id);
    expect(await inboxRow(id)).toMatchObject({
      status: "handed_off",
      handoff: { kind: "deliveries", date: DOC_DATE, slipKey: null, deliveryIds: rows.map((r) => r.id), vatTransactionId: tax.id },
    });
    expect(await prisma.auditLog.count({ where: { tableName: "LedgerTransaction", action: "create", recordId: String(tax.id) } })).toBe(1);
  });

  it("kỳ đã ký phủ một ngày của dòng: từ chối cả phiếu, không ghi dòng nào, không ghi thuế", async () => {
    await prisma.supplierReconciliation.create({
      data: { supplierId: w.s1, projectId: w.p1, periodFrom: new Date("2026-11-14"), periodTo: new Date("2026-11-16"), signedBySupplier: true },
    });
    const id = await extractedSlip(w, multiDay);
    expect(await commitDeliverySlip(id, multiDayPayload(c))).toMatchObject({ ok: false, message: expect.stringMatching(/đã được NCC ký/) });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await taxRows(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  });

  it("kỳ đã ký chỉ phủ ngày chứng từ: ghi thuế bị từ chối cả phiếu", async () => {
    await prisma.supplierReconciliation.create({
      data: { supplierId: w.s1, projectId: w.p1, periodFrom: new Date("2026-11-21"), periodTo: new Date("2026-11-30"), signedBySupplier: true },
    });
    const id = await extractedSlip(w, multiDay);
    const linesBeforeDoc = multiDayPayload(c).lines.slice(0, 4);
    expect(await commitDeliverySlip(id, multiDayPayload(c, { lines: linesBeforeDoc })))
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
    const res = await commitDeliverySlip(id, multiDayPayload(c, { vat: null }));
    expect(res).toMatchObject({
      ok: true, committed: false,
      duplicates: [{ key: `row:${on17.id}`, kind: "row", lineIndexes: [2], date: "2026-11-17", qty: "5" }],
    });
    if (!res.ok || res.committed) return;
    expect(res.duplicates).toHaveLength(1);
    expect(await commitDeliverySlip(id, multiDayPayload(c, { vat: null, acks: [`row:${on17.id}`] }))).toMatchObject({ ok: true, committed: true });
    expect(await deliveries(w)).toHaveLength(7);
  });

  it("thuế thiếu số hóa đơn bị từ chối, không ghi gì", async () => {
    const id = await extractedSlip(w, multiDay);
    expect(await commitDeliverySlip(id, multiDayPayload(c, { vat: { amount: 2_076_000, invoiceNo: "   " } })))
      .toEqual({ ok: false, message: "Nhập số hóa đơn cho thuế GTGT" });
    expect(await commitDeliverySlip(id, multiDayPayload(c, { vat: { amount: 0, invoiceNo: "HĐ1" } })))
      .toEqual({ ok: false, message: "Số thuế GTGT phải > 0" });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await taxRows(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  });

  it("đã có Thuế HĐ cùng tháng ở công nợ NCC: phải tick `vat:<id>`; tick rồi thì ghi được", async () => {
    const ledger = new LedgerService("material");
    const base = { transactionType: "thue_hd" as const, entityId: w.e1, partyId: w.s1, projectId: w.p1, amountHd: "0", invoiceNo: "0000123" };
    const sameMonth = await ledger.create({ ...base, date: "2026-11-05", amountTt: "1500000" });
    await ledger.create({ ...base, date: "2026-10-31", amountTt: "900000" }); // tháng trước: không tính
    const removed = await ledger.create({ ...base, date: "2026-11-10", amountTt: "700000" });
    await prisma.ledgerTransaction.update({ where: { id: removed.id }, data: { deletedAt: new Date() } }); // đã xóa: không tính
    const id = await extractedSlip(w, multiDay);

    const first = await commitDeliverySlip(id, multiDayPayload(c));
    expect(first).toEqual({
      ok: true, committed: false,
      duplicates: [{
        key: `vat:${sameMonth.id}`, kind: "vat", lineIndexes: [], targetId: sameMonth.id, itemId: null, qty: null,
        date: "2026-11-05", amount: "1500000", source: "0000123",
      }],
    });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await taxRows(w)).toHaveLength(2);

    const ok = await commitDeliverySlip(id, multiDayPayload(c, { acks: [`vat:${sameMonth.id}`] }));
    expect(ok).toMatchObject({ ok: true, committed: true, vatTransactionId: expect.any(Number) });
    expect((await taxRows(w)).map((t) => String(t.amountTt))).toEqual(["1500000", "900000", "2076000"]);
    expect(await deliveries(w)).toHaveLength(5);
  });

  it("module Công nợ vật tư chưa mở: ghi thuế bị từ chối, không ghi gì; bỏ thuế thì ghi được phiếu", async () => {
    const id = await extractedSlip(w, multiDay);
    await prisma.moduleAvailability.update({ where: { moduleKey: "cong-no-vt" }, data: { status: "development" } });
    expect(await commitDeliverySlip(id, multiDayPayload(c))).toEqual({ ok: false, message: VAT_MODULE_CLOSED });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await taxRows(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    expect(await inboxAudits(id, "commit_failed")).toHaveLength(0); // từ chối trước khi mở khung bàn giao

    expect(await commitDeliverySlip(id, multiDayPayload(c, { vat: null }))).toMatchObject({ ok: true, committed: true, vatTransactionId: null });
    expect(await deliveries(w)).toHaveLength(5);
    expect(await taxRows(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ handoff: { vatTransactionId: null } });
  });
});
