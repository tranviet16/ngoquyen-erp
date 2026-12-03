/**
 * Integration test: "Điền giá theo báo giá" cho phiếu vật tư ngày chưa có giá của một cặp NCC × công trình (Postgres
 * tạm, phiên giả lập). Phiếu tạo bằng đường nhập tay (kỳ tháng tự tạo) như phiếu viết tay ghi từ Hộp tệp AI:
 *  - phiếu chưa giá nhận đúng giá báo giá hiệu lực tại ngày phiếu và thành tiền SL × giá; mỗi phiếu có một dòng
 *    `lay_hang` đúng số tiền; audit từng phiếu; không sinh báo giá tự tạo;
 *  - phiếu đã có giá không bị đụng; phiếu trong kỳ đã ký, khác ĐVT danh mục, chưa có báo giá ở ngày đó bị bỏ qua và báo;
 *  - chạy lại không điền thêm; khoảng ngày giới hạn phiếu được điền;
 *  - chỉ điền đúng bản xem trước: thêm phiếu chưa giá hoặc đổi giá báo giá giữa lúc xem và lúc điền thì không ghi gì và
 *    trả bản xem trước mới; bản xem trước trùng thì điền và trả các phiếu đã điền.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";

const guard = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  return {};
});
void guard;

import { authMock, mockSession } from "@/test/helpers/session-mock";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/acl/released-module-request", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/acl/released-module-request")>()),
  requireReleasedModuleRequest: vi.fn().mockResolvedValue({ userId: "quote-admin", role: "admin" }),
}));

import { prisma } from "@/lib/prisma";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { createDelivery } from "@/lib/vat-tu-ncc/delivery-service";
import { applyQuoteFillAction, previewQuoteFillAction } from "@/lib/vat-tu-ncc/delivery-actions";
import { QUOTE_FILL_PLAN_CHANGED, type QuoteFillExpectedRow, type QuoteFillRange } from "@/lib/vat-tu-ncc/delivery-quote-fill";
import { QUOTE_USER, day, seedQuoteWorld, type QuoteWorld } from "@/test/helpers/quote-document-world";

interface Seeded {
  w: QuoteWorld;
  pipe: number;
  fitting: number;
  bar: number;
  slips: Record<"signed" | "d21" | "d26" | "d30" | "noQuote" | "otherUnit" | "priced", number>;
}

async function seed(): Promise<Seeded> {
  const w = await seedQuoteWorld();
  mockSession({ id: QUOTE_USER, role: "admin" });
  const pipe = (await prisma.item.create({ data: { code: "VTBG-0001", name: "Ống PVC Đk 110", unit: "m", type: "material" } })).id;
  const fitting = (await prisma.item.create({ data: { code: "VTBG-0002", name: "Đầu bịt ren", unit: "Cái", type: "material" } })).id;
  const bar = (await prisma.item.create({ data: { code: "VTBG-0003", name: "Thép D16", unit: "m", type: "material" } })).id;
  for (const [itemId, unitPrice, date] of [[pipe, 70_000, "2026-11-01"], [pipe, 72_242, "2026-11-20"], [bar, 5_000, "2026-11-01"]] as const) {
    await prisma.supplierPriceQuote.create({ data: { supplierId: w.supplierId, itemId, unitPrice, effectiveFrom: day(date), note: "báo giá" } });
  }
  const base = { supplierId: w.supplierId, projectId: w.projectId };
  const slip = async (itemId: number, date: string, qty: number, unit: string, unitPrice?: number) =>
    (await createDelivery({ ...base, itemId, date, qty, unit, ...(unitPrice !== undefined ? { unitPrice } : {}) })).id;
  const slips = {
    signed: await slip(pipe, "2026-10-20", 5, "m"),
    d21: await slip(pipe, "2026-11-21", 12.5, "m"),
    priced: await slip(pipe, "2026-11-19", 10, "m", 80_000), // giá khác báo giá → có báo giá tự tạo từ 19/11
    d26: await slip(pipe, "2026-11-26", 100, "m"),
    d30: await slip(pipe, "2026-11-30", 3, "m"),
    noQuote: await slip(fitting, "2026-11-21", 4, "Cái"),
    otherUnit: await slip(bar, "2026-11-22", 2, "cây"),
  };
  // Kỳ tháng chứa 20/10 (tự tạo khi ghi phiếu) được NCC ký.
  const signed = await prisma.supplierReconciliation.findFirstOrThrow({
    where: { supplierId: w.supplierId, projectId: w.projectId, periodFrom: { lte: day("2026-10-20") }, periodTo: { gte: day("2026-10-20") } },
  });
  await prisma.supplierReconciliation.update({ where: { id: signed.id }, data: { signedBySupplier: true, signedDate: day("2026-10-27") } });
  return { w, pipe, fitting, bar, slips };
}

const row = (id: number) => prisma.supplierDeliveryDaily.findUniqueOrThrow({ where: { id } });

/** Xem trước rồi trả các cặp (phiếu, đơn giá) như nút "Điền giá" gửi lại. */
async function previewed(w: QuoteWorld, range?: QuoteFillRange): Promise<QuoteFillExpectedRow[]> {
  const res = await previewQuoteFillAction(w.supplierId, w.projectId, range);
  if (!res.ok) throw new Error(res.message);
  return res.plan.rows.map((r) => ({ deliveryId: r.deliveryId, unitPrice: r.unitPrice }));
}

describe("vat-tu-ncc điền giá theo báo giá (integration)", () => {
  let s: Seeded;
  beforeEach(async () => {
    await truncateAll();
    s = await seed();
  });
  afterAll(async () => {
    await closeTestDb();
  });

  it("xem trước rồi điền: giá báo giá chính xác, thành tiền, dòng lay_hang, bỏ qua có lý do; chạy lại không điền thêm", async () => {
    const { w, slips } = s;
    const quotesBefore = await prisma.supplierPriceQuote.count({ where: { deletedAt: null } });
    const pricedBefore = await row(slips.priced);

    const preview = await previewQuoteFillAction(w.supplierId, w.projectId);
    expect(requireReleasedModuleRequest).toHaveBeenLastCalledWith("vat-tu-ncc");
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.plan.rows.map((r) => [r.deliveryId, r.date, r.qty, r.unitPrice, r.totalAmount, r.quoteEffectiveFrom])).toEqual([
      [slips.d21, "2026-11-21", "12.5", "72242", "903025", "2026-11-20"],
      [slips.d26, "2026-11-26", "100", "72242", "7224200", "2026-11-20"],
      [slips.d30, "2026-11-30", "3", "72242", "216726", "2026-11-20"],
    ]);
    expect(preview.plan.totalAmount).toBe("8343951");
    expect(preview.plan.skipped.map((k) => [k.deliveryId, k.reason])).toEqual([
      [slips.signed, "signed_period"], [slips.noQuote, "no_quote"], [slips.otherUnit, "unit_mismatch"],
    ]);
    expect(await prisma.supplierDeliveryDaily.count({ where: { unitPrice: { not: null } } })).toBe(1); // xem trước không ghi

    const expected = preview.plan.rows.map((r) => ({ deliveryId: r.deliveryId, unitPrice: r.unitPrice }));
    const applied = await applyQuoteFillAction(w.supplierId, w.projectId, undefined, expected);
    expect(requireReleasedModuleRequest).toHaveBeenLastCalledWith("vat-tu-ncc", { minLevel: "edit", scope: "module" });
    // Trả các phiếu đã điền (không chỉ phiếu bỏ qua).
    expect(applied).toMatchObject({ ok: true, result: { applied: true, filled: 3, totalAmount: "8343951", rows: preview.plan.rows } });

    for (const [id, total] of [[slips.d21, "903025"], [slips.d26, "7224200"], [slips.d30, "216726"]] as const) {
      const r = await row(id);
      expect([r.unitPrice?.toString(), r.totalAmount?.toString()]).toEqual(["72242", total]);
      const events = await prisma.ledgerTransaction.findMany({ where: { deliveryId: id, deletedAt: null } });
      expect(events.map((e) => [e.transactionType, e.amountTt.toString(), e.totalTt.toString(), e.projectId])).toEqual([["lay_hang", total, total, w.projectId]]);
    }
    expect(await prisma.auditLog.count({ where: { tableName: "SupplierDeliveryDaily", action: "update", recordId: { in: [slips.d21, slips.d26, slips.d30].map(String) } } })).toBe(3);
    // Giá bằng báo giá đang hiệu lực → không có báo giá tự tạo mới.
    expect(await prisma.supplierPriceQuote.count({ where: { deletedAt: null } })).toBe(quotesBefore);
    // Phiếu đã có giá không bị đụng; phiếu bỏ qua vẫn chưa có giá.
    const pricedAfter = await row(slips.priced);
    expect([pricedAfter.unitPrice?.toString(), pricedAfter.updatedAt.getTime()]).toEqual(["80000", pricedBefore.updatedAt.getTime()]);
    for (const id of [slips.signed, slips.noQuote, slips.otherUnit]) expect((await row(id)).unitPrice).toBeNull();

    // Chạy lại: bản xem trước mới rỗng → không điền thêm; gửi lại bản xem trước cũ → danh sách đã đổi, không ghi gì.
    const again = await applyQuoteFillAction(w.supplierId, w.projectId, undefined, await previewed(w));
    expect(again).toMatchObject({ ok: true, result: { applied: true, filled: 0, rows: [], totalAmount: "0" } });
    if (again.ok && again.result.applied) expect(again.result.skipped).toHaveLength(3);
    expect(await applyQuoteFillAction(w.supplierId, w.projectId, undefined, expected))
      .toMatchObject({ ok: true, result: { applied: false, message: QUOTE_FILL_PLAN_CHANGED, plan: { rows: [] } } });
    expect(await prisma.ledgerTransaction.count({ where: { transactionType: "lay_hang", deletedAt: null } })).toBe(4); // 3 phiếu điền + phiếu đã có giá
  }, 60_000);

  it("bản xem trước đã cũ: thêm phiếu chưa giá, hoặc đổi giá báo giá → không ghi gì, trả bản mới; điền lại theo bản mới", async () => {
    const { w, pipe, slips } = s;
    const nullPriced = () => prisma.supplierDeliveryDaily.count({ where: { unitPrice: null, deletedAt: null } });
    const before = await nullPriced();

    // Phiếu chưa giá mới giữa lúc xem và lúc điền.
    const stale = await previewed(w);
    const extra = (await createDelivery({ supplierId: w.supplierId, projectId: w.projectId, itemId: pipe, date: "2026-11-27", qty: 1, unit: "m" })).id;
    const added = await applyQuoteFillAction(w.supplierId, w.projectId, undefined, stale);
    expect(added).toMatchObject({ ok: true, result: { applied: false, message: QUOTE_FILL_PLAN_CHANGED } });
    if (added.ok && !added.result.applied) expect(added.result.plan.rows.map((r) => r.deliveryId)).toEqual([slips.d21, slips.d26, extra, slips.d30]);
    expect(await nullPriced()).toBe(before + 1);

    // Giá báo giá đổi giữa lúc xem và lúc điền (cùng phiếu, khác giá).
    const stale2 = await previewed(w);
    const quote = await prisma.supplierPriceQuote.findFirstOrThrow({ where: { supplierId: w.supplierId, itemId: pipe, effectiveFrom: day("2026-11-20") } });
    await prisma.supplierPriceQuote.update({ where: { id: quote.id }, data: { unitPrice: 73_000 } });
    expect(await applyQuoteFillAction(w.supplierId, w.projectId, undefined, stale2))
      .toMatchObject({ ok: true, result: { applied: false, plan: { rows: [{ unitPrice: "73000" }, { unitPrice: "73000" }, { unitPrice: "73000" }, { unitPrice: "73000" }] } } });
    expect(await nullPriced()).toBe(before + 1);
    expect(await prisma.auditLog.count({ where: { tableName: "SupplierDeliveryDaily", action: "update" } })).toBe(0);

    // Bản xem trước trùng → điền đúng các phiếu và giá đó.
    const fresh = await previewed(w);
    expect(await applyQuoteFillAction(w.supplierId, w.projectId, undefined, fresh)).toMatchObject({ ok: true, result: { applied: true, filled: 4 } });
    expect((await row(slips.d21)).unitPrice?.toString()).toBe("73000");
    // Bản xem trước không hợp lệ bị từ chối.
    expect(await applyQuoteFillAction(w.supplierId, w.projectId, undefined, [{ deliveryId: 1, unitPrice: "abc" }]))
      .toEqual({ ok: false, message: "Bản xem trước không hợp lệ — bấm Xem trước lại" });
  }, 60_000);

  it("khoảng ngày giới hạn phiếu được điền; ngày sai bị từ chối; cặp khác không bị đụng", async () => {
    const { w, slips } = s;
    const range = { from: "2026-11-26", to: "2026-11-26" };
    const res = await applyQuoteFillAction(w.supplierId, w.projectId, range, await previewed(w, range));
    expect(res).toMatchObject({ ok: true, result: { applied: true, filled: 1, rows: [{ deliveryId: slips.d26 }] } });
    expect((await row(slips.d21)).unitPrice).toBeNull();
    expect(await previewQuoteFillAction(w.supplierId, w.projectId, { from: "2026-11-30", to: "2026-11-01" }))
      .toEqual({ ok: false, message: "Từ ngày phải ≤ đến ngày" });
    expect(await previewQuoteFillAction(w.supplierId, w.projectId, { from: "30/11/2026" }))
      .toEqual({ ok: false, message: "Từ ngày không hợp lệ" });
    expect(await applyQuoteFillAction(w.supplierId, w.otherProjectId, undefined, []))
      .toMatchObject({ ok: true, result: { applied: true, filled: 0, skipped: [] } });
  }, 60_000);
});
