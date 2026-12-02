/**
 * Integration test: phiếu giao hàng từ Hộp tệp AI vào sổ phiếu ngày của NCC (Postgres tạm, kho tệp và spool thật,
 * ACL thật, phiên giả lập):
 *  - xác nhận dự án + NCC → đọc chi tiết (opus) → kết quả hợp schema → trang duyệt có bản nháp, gợi ý vật tư;
 *  - ghi cả phiếu trong một transaction: có audit, ĐVT theo danh mục, ghi chú truy ngược, sổ công nợ đồng bộ;
 *  - kỳ đã ký: báo lỗi, không có dòng nào; vật tư không còn: bị chặn; nhân viên bị từ chối;
 *  - hai lần ghi song song chỉ ra một bộ dòng; trùng với dòng nhập tay / phiếu cùng số phải tick xác nhận;
 *  - phiếu 50 dòng ghi xong trong giới hạn transaction.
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
import { DELIVERY_MODULE_CLOSED, DUPLICATES_CHANGED } from "@/lib/hop-tep-ai/delivery-commit";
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
    { itemId: c.cement, qty: 12.5, unitPrice: 1_450_000, totalAmount: 18_125_000, note: null },
    { itemId: c.sand, qty: 8, unitPrice: null, totalAmount: null, note: "giao 2 chuyến" },
  ],
  acks: [] as string[],
  ...over,
});

const deliveries = (w: InboxWorld) =>
  prisma.supplierDeliveryDaily.findMany({ where: { supplierId: w.s1, deletedAt: null }, orderBy: { id: "asc" } });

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
    const unassigned = payload(c, { lines: [{ itemId: null, qty: 1, unitPrice: null, totalAmount: null, note: null }] });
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
      duplicates: [{ key: `row:${manual.id}`, kind: "row", lineIndexes: [0], targetId: manual.id, itemId: c.cement, qty: "12.5", source: "nhập tay" }],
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
      itemId: [c.cement, c.sand, c.brick][i % 3], qty: i + 1, unitPrice: 1000 + i, totalAmount: null, note: `dòng ${i + 1}`,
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
    const res = await commitDeliverySlip(second, payload(c, { date: "2026-11-26" }));
    expect(res).toMatchObject({ ok: true, committed: false, duplicates: [{ key: `slip:${first}`, kind: "slip", date: DATE }] });
  });

  it("NCC bị xóa sau khi xác nhận; module Vật tư – NCC chưa mở; lỗi kiểm dữ liệu mang số dòng", async () => {
    const id = await extractedSlip(w);
    expect(await commitDeliverySlip(id, payload(c, { lines: [{ itemId: c.cement, qty: 1.00001, unitPrice: null, totalAmount: null, note: null }] })))
      .toEqual({ ok: false, message: "Dòng 1: Số lượng tối đa 4 chữ số thập phân" });
    await prisma.moduleAvailability.update({ where: { moduleKey: "vat-tu-ncc" }, data: { status: "development" } });
    expect(await commitDeliverySlip(id, payload(c))).toEqual({ ok: false, message: DELIVERY_MODULE_CLOSED });
    await prisma.moduleAvailability.update({ where: { moduleKey: "vat-tu-ncc" }, data: { status: "ready" } });
    await prisma.supplier.update({ where: { id: w.s1 }, data: { deletedAt: new Date() } });
    expect(await commitDeliverySlip(id, payload(c))).toEqual({ ok: false, message: "NCC đã chọn không còn trong danh mục — bỏ tệp rồi tải lại" });
    expect(await deliveries(w)).toHaveLength(0);
    expect(await getDeliveryReview(id)).toMatchObject({ supplier: { id: w.s1 } }); // trang vẫn mở được để bỏ tệp
  });
});
