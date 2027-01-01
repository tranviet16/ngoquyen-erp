/**
 * Integration test: hóa đơn NCC của một cặp NCC × công trình trên DB test thật — hai số nợ, các điều phải hỏi trước khi
 * ghi, sửa hóa đơn, kỳ đã ký, và mặt hàng «Thuế GTGT» (không báo giá, tính là thuế ở trang hợp đồng).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const { requireActiveAdmin } = vi.hoisted(() => ({ requireActiveAdmin: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/acl/released-module-request", async (orig) => ({
  ...(await orig<typeof import("@/lib/acl/released-module-request")>()),
  requireReleasedModuleRequest: vi.fn(async () => ({ userId: "integration-admin", role: "admin" })),
}));
vi.mock("@/lib/admin/require-active-admin", () => ({ requireActiveAdmin }));

import { prisma } from "@/lib/prisma";
import { closeTestDb, truncateAll } from "@/test/helpers/test-db";
import { toBusinessDateUtc } from "@/lib/ledger/business-date";
import { LedgerService } from "@/lib/ledger/ledger-service";
import { createSupplierInvoiceAction, getInvoiceEntryDefaultsAction, updateSupplierInvoiceAction } from "@/lib/cong-no-vt/supplier-invoice-actions";
import { patchMaterialTransaction } from "@/lib/cong-no-vt/material-ledger-service";
import { createDelivery } from "@/lib/vat-tu-ncc/delivery-service";
import { applyQuoteFill, previewQuoteFill } from "@/lib/vat-tu-ncc/delivery-quote-fill";
import { previewPeriodClose } from "@/lib/vat-tu-ncc/period-close-service";
import { getReconciliationView, signReconciliation } from "@/lib/vat-tu-ncc/reconciliation-derive-service";
import { pairBalanceAsOf, pairInvoiceBalanceAsOf } from "@/lib/vat-tu-ncc/supplier-balance";
import { findDeliveryDuplicates } from "@/lib/hop-tep-ai/delivery-duplicates";
import { loadLedgerRows } from "@/lib/du-an/contract-detail/ledger-source";
import { buildLedgerFigures } from "@/lib/du-an/contract-detail/ledger-figures";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const today = () => toBusinessDateUtc(new Date());
const isoToday = () => today().toISOString().slice(0, 10);

async function seed() {
  const entity = await prisma.entity.create({ data: { name: "Công ty thử", type: "company" } });
  const supplier = await prisma.supplier.create({ data: { name: "NCC thử" } });
  const [project, other] = [
    await prisma.project.create({ data: { code: "CT-A", name: "Công trình A", status: "active", entityId: entity.id } }),
    await prisma.project.create({ data: { code: "CT-B", name: "Công trình B", status: "active", entityId: entity.id } }),
  ];
  const item = (code: string, name: string) => prisma.item.create({ data: { code, name, unit: "lần", type: "material" } });
  return {
    entity, supplier, project, other,
    goods: await item("GACH", "Gạch đặc"), tax: await item("THUE", "Thuế GTGT"), rent: await item("MAY", "Thuê máy xúc"),
  };
}
type World = Awaited<ReturnType<typeof seed>>;
let w: World;

type Create = Parameters<typeof createSupplierInvoiceAction>[0];
const invoice = (over: Partial<Create> = {}): Create => ({
  supplierId: w.supplier.id, projectId: w.project.id, invoiceNo: "232", invoiceDate: "2026-12-05", net: 100_000_000, rate: 0.08, vat: 8_000_000, amountTt: 0, ...over,
});
const pair = () => ({ supplierId: w.supplier.id, projectId: w.project.id });

const debts = async (projectId = w.project.id) => ({
  tt: await pairBalanceAsOf(w.supplier.id, projectId, today()), hd: await pairInvoiceBalanceAsOf(w.supplier.id, projectId, today()),
});

const slip = (itemId: number, date: string, unitPrice?: number) =>
  createDelivery({ supplierId: w.supplier.id, projectId: w.project.id, date, itemId, qty: 1, unit: "lần", unitPrice });

async function save(input: Create, opts: Parameters<typeof createSupplierInvoiceAction>[1] = {}) {
  const r = await createSupplierInvoiceAction(input, opts);
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r;
}
const keys = (r: Awaited<ReturnType<typeof createSupplierInvoiceAction>>) => {
  expect(r).toMatchObject({ ok: false, code: "invoice_confirm" });
  return r.ok ? [] : r.confirmations!.map((c) => c.key);
};

/** Mốc chuyển đổi 26/10/2026 như bản đang chạy. */
const commitCutover = () => prisma.importRun.create({
  data: {
    adapter: "vat-tu-chuyen-doi", fileName: "chuyen-doi.xlsx", fileHash: "hash", createdBy: "integration-admin", status: "committed", committedAt: new Date(),
    reviewJson: { expected: { cutoverDate: "2026-10-26" } },
  } as never,
});

const thueHd = (over: Record<string, unknown> = {}) => new LedgerService("material").create({
  date: "2026-12-10", transactionType: "thue_hd", entityId: w.entity.id, partyId: w.supplier.id, projectId: w.project.id,
  amountTt: "500000", amountHd: "0", invoiceNo: "BBĐC tháng 12/2026", invoiceDate: "2026-12-10", ...over,
} as never);

describe("hóa đơn NCC (integration)", () => {
  beforeEach(async () => {
    await truncateAll();
    requireActiveAdmin.mockResolvedValue("integration-admin");
    w = await seed();
  });
  afterAll(async () => { await closeTestDb(); });

  describe("ghi", () => {
    it("không cộng VAT: chỉ nợ hóa đơn tăng; không mở kỳ, không kéo phiếu chờ vào công nợ", async () => {
      const pending = await prisma.supplierDeliveryDaily.create({
        data: { ...pair(), date: day("2026-12-03"), itemId: w.goods.id, qty: 1, unit: "lần", unitPrice: 5_000_000, totalAmount: 5_000_000 },
      });
      const r = await save(invoice());
      expect(r).toMatchObject({ postingDate: "2026-12-05", movedFromInvoiceDate: false, debtTt: 0, debtHd: 108_000_000, postedSlips: 0 });
      expect(await prisma.supplierReconciliation.count()).toBe(0);
      expect(await prisma.ledgerTransaction.count({ where: { deliveryId: pending.id } })).toBe(0);
      expect(await prisma.ledgerTransaction.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ transactionType: "thue_hd", invoiceNo: "232", content: "Hóa đơn 232 ngày 05/12/2026" });
      expect(await debts()).toEqual({ tt: 0, hd: 108_000_000 });
    });

    it("cộng VAT: cặp chưa có kỳ thì hỏi; đồng ý thì TT tăng đúng VAT và phiếu chờ của kỳ được ghi theo", async () => {
      await prisma.supplierDeliveryDaily.create({
        data: { ...pair(), date: day("2026-12-03"), itemId: w.goods.id, qty: 1, unit: "lần", unitPrice: 5_000_000, totalAmount: 5_000_000 },
      });
      expect(keys(await createSupplierInvoiceAction(invoice({ amountTt: 8_000_000 })))).toEqual(["first_period"]);
      expect(await prisma.ledgerTransaction.count()).toBe(0);
      expect(await save(invoice({ amountTt: 8_000_000 }), { confirmedKeys: ["first_period"] })).toMatchObject({ debtTt: 13_000_000, debtHd: 108_000_000, postedSlips: 1 });
    });

    it("giữ đúng VAT gõ tay, kể cả sau khi sửa ghi chú ở lưới Nhập liệu", async () => {
      const r = await save(invoice({ net: 33_333_333, vat: 2_666_660 }));
      await patchMaterialTransaction(r.id, { note: "đã kiểm" });
      const row = await prisma.ledgerTransaction.findUniqueOrThrow({ where: { id: r.id } });
      expect([Number(row.vatHd), Number(row.totalHd), row.note]).toEqual([2_666_660, 35_999_993, "đã kiểm"]);
    });

    it("từ chối: ngày sau hôm nay, VAT cộng vượt VAT hóa đơn, không có tiền, thiếu số, số lẻ đồng", async () => {
      const tomorrow = new Date(today().getTime() + 86_400_000).toISOString().slice(0, 10);
      for (const bad of [
        { invoiceDate: tomorrow }, { postingDate: tomorrow }, { amountTt: 8_000_001 }, { net: 0, vat: 0 }, { invoiceNo: "  " }, { net: 10.5 }, { invoiceDate: "2026-02-30" },
      ]) expect((await createSupplierInvoiceAction(invoice(bad))).ok, JSON.stringify(bad)).toBe(false);
      expect(await prisma.ledgerTransaction.count()).toBe(0);
    });

    it("NCC đã xóa hoặc công trình không có Chủ thể thì không ghi", async () => {
      await prisma.project.update({ where: { id: w.other.id }, data: { entityId: null } });
      expect((await createSupplierInvoiceAction(invoice({ projectId: w.other.id })))).toMatchObject({ ok: false, code: "missing_entity" });
      await prisma.supplier.update({ where: { id: w.supplier.id }, data: { deletedAt: new Date() } });
      expect((await createSupplierInvoiceAction(invoice())).ok).toBe(false);
    });
  });

  describe("hỏi trước khi ghi", () => {
    it("trùng số hóa đơn cùng NCC, mọi công trình; dòng đã xóa thì không", async () => {
      const first = await save(invoice({ invoiceNo: "1C26TAA-232" }));
      expect(keys(await createSupplierInvoiceAction(invoice({ projectId: w.other.id })))).toEqual([`invoice:${first.id}`]);
      expect((await createSupplierInvoiceAction(invoice({ invoiceNo: "1C26TBB-232" }))).ok).toBe(true);
      for (const { id } of await prisma.ledgerTransaction.findMany({ select: { id: true } })) await prisma.ledgerTransaction.update({ where: { id }, data: { deletedAt: new Date() } });
      expect((await createSupplierInvoiceAction(invoice())).ok).toBe(true);
    });

    it("hai lần lưu cùng lúc một số: một lần ghi, một lần bị hỏi", async () => {
      const results = await Promise.all([createSupplierInvoiceAction(invoice()), createSupplierInvoiceAction(invoice())]);
      expect(results.map((r) => r.ok).sort()).toEqual([false, true]);
      expect(await prisma.ledgerTransaction.count()).toBe(1);
    });

    it("hóa đơn tới hết mốc chuyển đổi hoặc số dư ban đầu: hỏi kèm nợ hóa đơn đang có, ghi vào hôm nay", async () => {
      await prisma.ledgerTransaction.create({
        data: { ledgerType: "material", date: day("2026-10-26"), transactionType: "lay_hang", entityId: w.entity.id, partyId: w.supplier.id, projectId: w.project.id, totalHd: 70_000_000, amountHd: 70_000_000 },
      });
      await commitCutover();
      const asked = await createSupplierInvoiceAction(invoice({ invoiceDate: "2026-10-20" }));
      expect(keys(asked)).toEqual(["opening"]);
      expect(asked).toMatchObject({ message: expect.stringContaining("70.000.000 đ") });
      expect(await save(invoice({ invoiceDate: "2026-10-20" }), { confirmedKeys: ["opening"] }))
        .toMatchObject({ postingDate: isoToday(), movedFromInvoiceDate: true, debtHd: 178_000_000 });

      await prisma.ledgerOpeningBalance.create({
        data: { ledgerType: "material", entityId: w.entity.id, partyId: w.supplier.id, projectId: w.other.id, balanceTt: 0, balanceHd: 1_000, asOfDate: day("2026-11-30") },
      });
      expect(keys(await createSupplierInvoiceAction(invoice({ projectId: w.other.id, invoiceNo: "900", invoiceDate: "2026-11-30" })))).toEqual(["opening"]);
    });

    it("cộng VAT khi tháng đã có phiếu Thuế GTGT: đã vào công nợ, chưa có giá đều nêu một lần; Thuê máy xúc thì không", async () => {
      const posted = await slip(w.tax.id, "2026-12-24", 8_000_000);
      const unpriced = await slip(w.tax.id, "2026-12-20");
      await slip(w.rent.id, "2026-12-21", 3_000_000);
      const asked = await createSupplierInvoiceAction(invoice({ amountTt: 8_000_000 }));
      expect(keys(asked)).toEqual([`tax:d${unpriced.id}`, `tax:d${posted.id}`]);
      expect(asked).toMatchObject({ message: expect.stringContaining("chưa có giá ngày 20/12/2026 (phiếu Thuế GTGT)") });
      // Không cộng VAT thì không hỏi.
      expect((await createSupplierInvoiceAction(invoice())).ok).toBe(true);
    });

    it("nguồn thuế khác: dòng thuế tạm, hóa đơn đã cộng VAT, dòng lấy hàng nhập tay; bỏ qua dòng xóa và ngoài tháng", async () => {
      const temp = await thueHd();
      const both = await thueHd({ amountTt: "300000", amountHd: "300000", invoiceNo: "77" });
      const hand = await new LedgerService("material").create({
        date: "2026-12-11", transactionType: "lay_hang", entityId: w.entity.id, partyId: w.supplier.id, projectId: w.project.id, itemId: w.tax.id, amountTt: "200000", amountHd: "0",
      });
      const ticked = await thueHd({ amountTt: "8000000", amountHd: "100000000", vatHd: "8000000", invoiceNo: "78" });
      await thueHd({ date: "2026-11-01", invoiceDate: "2026-11-01", invoiceNo: "79" }).then(
        () => undefined, () => undefined, // tháng trước kỳ đầu tiên: ghi được hay không đều ngoài tháng đang xét
      );
      await prisma.ledgerTransaction.update({ where: { id: (await thueHd({ invoiceNo: "80" })).id }, data: { deletedAt: new Date() } });
      expect(keys(await createSupplierInvoiceAction(invoice({ amountTt: 8_000_000 }))).sort()).toEqual([temp, both, hand, ticked].map((r) => `tax:t${r.id}`).sort());
    });

    it("AI ghi phiếu thuế sau khi hộp thoại mở: khóa đã đồng ý không che khoản mới", async () => {
      const first = await thueHd();
      const second = await thueHd({ invoiceNo: "BBĐC khác" });
      expect(keys(await createSupplierInvoiceAction(invoice({ amountTt: 8_000_000 }), { confirmedKeys: [`tax:t${first.id}`] }))).toEqual([`tax:t${second.id}`]);
    });
  });

  it("dữ liệu điền sẵn: thuế đã ghi, thuế kỳ trước, thuế suất gần nhất", async () => {
    await slip(w.tax.id, "2026-11-10", 1_000_000);
    await slip(w.tax.id, "2026-12-24", 8_000_000);
    await save(invoice());
    const r = await getInvoiceEntryDefaultsAction({ ...pair(), invoiceDate: "2026-12-28" });
    expect(r).toMatchObject({ ok: true, suggestedPostingDate: "2026-12-28", lastRate: 0.08 });
    if (!r.ok) return;
    expect(r.taxes.map((t) => t.text)).toEqual(["8.000.000 đ ngày 24/12/2026 (phiếu Thuế GTGT)"]);
    const early = await getInvoiceEntryDefaultsAction({ ...pair(), invoiceDate: "2026-12-05" });
    expect(early).toMatchObject({ reminders: ["Kỳ trước đã ghi thuế 1.000.000 đ ngày 10/11/2026 (phiếu Thuế GTGT)."] });
    await save(invoice({ invoiceNo: "233", rate: 0, vat: 9_000_000 }));
    expect(await getInvoiceEntryDefaultsAction({ ...pair(), invoiceDate: "2026-12-05" })).toMatchObject({ lastRate: "multi" });
    // Dòng từ form cũ không có thuế suất: để người nhập tự chọn, không điền 0 %.
    await thueHd({ amountTt: "0", amountHd: "5000000", invoiceNo: "234" });
    expect(await getInvoiceEntryDefaultsAction({ ...pair(), invoiceDate: "2026-12-05" })).toMatchObject({ lastRate: null });
  });

  describe("kỳ đã ký", () => {
    /** Kỳ 27/11→26/12 đã ký, có 5 triệu tiền hàng. */
    async function signedPeriod() {
      await slip(w.goods.id, "2026-12-03", 5_000_000);
      const recon = await prisma.supplierReconciliation.findFirstOrThrow({ where: pair(), select: { id: true } });
      await signReconciliation(recon.id);
      return recon.id;
    }

    it("tự ghi vào hôm nay, giữ ngày hóa đơn, bảng đã ký không đổi; chọn ngày trong kỳ thì bị từ chối", async () => {
      const id = await signedPeriod();
      const before = await getReconciliationView(id);
      const r = await save(invoice());
      expect(r).toMatchObject({ postingDate: isoToday(), movedFromInvoiceDate: true });
      expect((await prisma.ledgerTransaction.findUniqueOrThrow({ where: { id: r.id } })).invoiceDate).toEqual(day("2026-12-05"));
      expect(await getReconciliationView(id)).toEqual(before);
      expect(await createSupplierInvoiceAction(invoice({ invoiceNo: "5", postingDate: "2026-12-05" }))).toMatchObject({ ok: false, code: "signed_period" });
    });

    it("admin ghi rồi chuyển hóa đơn ra khỏi kỳ đã ký: bảng đã ký được tính lại cả hai lần", async () => {
      const id = await signedPeriod();
      const input = invoice({ postingDate: "2026-12-05", amountTt: 8_000_000 });
      const r = await save(input, { overrideLocked: true });
      expect(await getReconciliationView(id)).toMatchObject({ signedBySupplier: true, totalTax: 8_000_000, closing: 13_000_000 });
      const moved = await updateSupplierInvoiceAction({ id: r.id, ...pair(), patch: { postingDate: isoToday() } }, { overrideLocked: true });
      expect(moved.ok).toBe(true);
      expect(await getReconciliationView(id)).toMatchObject({ totalTax: 0, closing: 5_000_000 });
    });

    it("không phải admin gửi overrideLocked thì bị từ chối", async () => {
      await signedPeriod();
      requireActiveAdmin.mockRejectedValue(new Error("Chỉ admin"));
      expect((await createSupplierInvoiceAction(invoice({ postingDate: "2026-12-05" }), { overrideLocked: true })).ok).toBe(false);
      expect(await prisma.ledgerTransaction.count({ where: { transactionType: "thue_hd" } })).toBe(0);
    });
  });

  describe("sửa", () => {
    const update = (id: number, patch: Parameters<typeof updateSupplierInvoiceAction>[0]["patch"], opts = {}) =>
      updateSupplierInvoiceAction({ id, ...pair(), patch }, opts);

    it("đổi tiền: hai số nợ đổi theo phần chênh; các cột không gửi giữ nguyên", async () => {
      const r = await save(invoice());
      await prisma.ledgerTransaction.update({ where: { id: r.id }, data: { itemId: w.goods.id, status: "approved", note: "ghi chú" } });
      expect(await update(r.id, { net: 50_000_000, vat: 4_000_000 })).toMatchObject({ ok: true, debtHd: 54_000_000, debtTt: 0 });
      expect(await prisma.ledgerTransaction.findUniqueOrThrow({ where: { id: r.id } }))
        .toMatchObject({ itemId: w.goods.id, status: "approved", note: "ghi chú", invoiceNo: "232", content: "Hóa đơn 232 ngày 05/12/2026" });
      expect(keys(await update(r.id, { amountTt: 4_000_000 }))).toEqual(["first_period"]);
      expect(await update(r.id, { amountTt: 4_000_000 }, { confirmedKeys: ["first_period"] })).toMatchObject({ ok: true, debtTt: 4_000_000 });
      expect(await update(r.id, { amountTt: 0 })).toMatchObject({ ok: true, debtTt: 0, debtHd: 54_000_000 });
    });

    it("điền hóa đơn thật vào dòng thuế tạm: TT giữ nguyên, không hỏi lại thuế của chính nó", async () => {
      const temp = await thueHd({ amountTt: "8000000", content: "Thuế HĐ: BBĐC tháng 12/2026 ngày 10/12/2026" });
      const r = await update(temp.id, { invoiceNo: "232", invoiceDate: "2026-12-12", net: 100_000_000, rate: 0.08, vat: 8_000_000 });
      expect(r).toMatchObject({ ok: true, debtTt: 8_000_000, debtHd: 108_000_000 });
      expect((await prisma.ledgerTransaction.findUniqueOrThrow({ where: { id: temp.id } })).content).toBe("Hóa đơn 232 ngày 12/12/2026");
    });

    it("nội dung người dùng gõ không bị sinh lại; chỉ hỏi về phần thay đổi", async () => {
      const a = await save(invoice());
      const b = await save(invoice({ invoiceNo: "233" }));
      await prisma.ledgerTransaction.update({ where: { id: b.id }, data: { content: "Hóa đơn đợt 2" } });
      expect(await update(b.id, { net: 90_000_000 })).toMatchObject({ ok: true });
      expect((await prisma.ledgerTransaction.findUniqueOrThrow({ where: { id: b.id } })).content).toBe("Hóa đơn đợt 2");
      expect(keys(await update(b.id, { invoiceNo: "HĐ 232" }))).toEqual([`invoice:${a.id}`]);
    });

    it("tổng do admin sửa thẳng ở lưới: đổi số hóa đơn không làm đổi nợ", async () => {
      const r = await save(invoice({ amountTt: 8_000_000 }), { confirmedKeys: ["first_period"] });
      await prisma.ledgerTransaction.update({ where: { id: r.id }, data: { totalHd: 107_000_000, totalTt: 7_000_000 } });
      expect(await update(r.id, { invoiceNo: "233" })).toMatchObject({ ok: true, debtHd: 107_000_000, debtTt: 7_000_000 });
    });

    it("từ chối dòng đã xóa, dòng của cặp khác, dòng không phải hóa đơn, VAT cộng vượt VAT", async () => {
      const r = await save(invoice());
      expect((await updateSupplierInvoiceAction({ id: r.id, supplierId: w.supplier.id, projectId: w.other.id, patch: { net: 1 } })).ok).toBe(false);
      expect((await update(r.id, { amountTt: 9_000_000 })).ok).toBe(false);
      const pay = await new LedgerService("material").create({
        date: "2026-12-10", transactionType: "thanh_toan", entityId: w.entity.id, partyId: w.supplier.id, projectId: w.project.id, amountTt: "1", amountHd: "0",
      });
      expect((await update(pay.id, { net: 1 })).ok).toBe(false);
      await prisma.ledgerTransaction.update({ where: { id: r.id }, data: { deletedAt: new Date() } });
      expect((await update(r.id, { net: 1 })).ok).toBe(false);
    });
  });

  describe("mặt hàng Thuế GTGT", () => {
    it("không tạo báo giá, chốt kỳ và điền giá không gợi ý số của phiếu trước; mặt hàng thường vẫn có", async () => {
      expect((await slip(w.tax.id, "2026-11-10", 1_000_000)).quoteChange).toBeNull();
      expect((await slip(w.goods.id, "2026-11-10", 2_000)).quoteChange).toBe("created");
      expect(await prisma.supplierPriceQuote.count({ where: { itemId: w.tax.id } })).toBe(0);
      // Báo giá đã lỡ tạo từ trước vẫn còn trong dữ liệu.
      await prisma.supplierPriceQuote.create({ data: { supplierId: w.supplier.id, itemId: w.tax.id, unitPrice: 1_000_000, effectiveFrom: day("2026-11-10") } });
      await slip(w.tax.id, "2026-12-10");
      await slip(w.goods.id, "2026-12-10");
      const preview = await previewPeriodClose(w.supplier.id, w.project.id, { from: "2026-11-27", to: "2026-12-26" });
      expect(preview.deliveries.map((d) => [d.itemId, d.suggestedUnitPrice]).sort()).toEqual([[w.goods.id, 2_000], [w.tax.id, null]].sort());
      const plan = await previewQuoteFill(w.supplier.id, w.project.id);
      expect(plan.rows.map((r) => r.itemCode)).toEqual(["GACH"]);
      expect(plan.skipped).toMatchObject([{ itemCode: "THUE", reason: "no_quote" }]);
      expect(await applyQuoteFill(w.supplier.id, w.project.id, undefined, plan.rows.map((r) => ({ deliveryId: r.deliveryId, unitPrice: r.unitPrice })))).toMatchObject({ applied: true, filled: 1 });
    });

    it("trang hợp đồng: hàng 100 triệu, hóa đơn 108 triệu thì không còn phải lấy hóa đơn, có hay không có phiếu thuế", async () => {
      await slip(w.goods.id, "2026-12-03", 100_000_000);
      await save(invoice());
      const figures = async () => buildLedgerFigures(await loadLedgerRows("material", w.supplier.id, w.project.id), []);
      expect(await figures()).toMatchObject({ debt: { hoaDonConPhaiLay: "0", conPhaiTraHd: "108000000" }, performed: { layHang: "100000000", hoaDon: "100000000" } });
      await slip(w.tax.id, "2026-12-24", 8_000_000);
      expect(await figures()).toMatchObject({ debt: { hoaDonConPhaiLay: "0", conPhaiTraTt: "108000000" } });
      expect(await debts()).toEqual({ tt: 108_000_000, hd: 108_000_000 });
      // Dòng lấy hàng mặt hàng thuế có cả cột HĐ thì cũng là thuế ở vế hóa đơn.
      const row = (over: object) => ({ entityId: 1, date: day("2026-12-03"), transactionType: "lay_hang", decTt: 0, decHd: 0, ...over });
      expect(buildLedgerFigures([
        row({ id: 1, itemName: "Gạch", incTt: 100, incHd: 100 }), row({ id: 2, itemName: "Thuế GTGT", incTt: 8, incHd: 8 }),
      ] as never, []).debt).toMatchObject({ hoaDonConPhaiLay: "0", conPhaiTraHd: "108" });
    });

    it("AI ghi thuế: cảnh báo khi tháng đã có phiếu thuế hoặc hóa đơn đã cộng VAT; hóa đơn không cộng VAT thì không", async () => {
      const vatKeys = async () => (await findDeliveryDuplicates(prisma, {
        fileId: 1, separate: new Set(), loadPool: async () => { throw new Error("không cần nạp"); },
        slips: [{ no: 1, supplierId: w.supplier.id, projectId: w.project.id, slipNumber: null, numberDoubted: false, lines: [], printed: [], vat: { date: "2026-12-20", invoiceNo: "X" } }],
      } as never)).duplicates.map((d) => d.key);
      await save(invoice());
      expect(await vatKeys()).toEqual([]);
      const taxSlip = await slip(w.tax.id, "2026-12-24", 8_000_000);
      // Hóa đơn ngày 5/12 ghi sổ sang tháng sau vẫn là thuế của tháng 12.
      const ticked = await prisma.ledgerTransaction.create({
        data: { ledgerType: "material", date: day("2027-01-05"), invoiceDate: day("2026-12-05"), transactionType: "thue_hd", entityId: w.entity.id, partyId: w.supplier.id, projectId: w.project.id, invoiceNo: "9", totalTt: 1, amountTt: 1, totalHd: 11, amountHd: 10, vatHd: 1 },
      });
      expect(await vatKeys()).toEqual([`vat:1:${ticked.id}`, `vat:1:d${taxSlip.id}`]);
    });
  });
});
