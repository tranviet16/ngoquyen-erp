/**
 * Integration test: báo giá NCC là đơn đặt hàng của cặp NCC × công trình (Postgres tạm, phiên giả lập):
 *  - bù chứng từ báo giá cho tệp Hộp tệp AI đã ghi trước khi có bảng chứng từ (hình dạng như bản ghi production: 52 dòng,
 *    ghi chú có tên in, bàn giao không có `lineIndexes`): ghi một lần, chạy lại không ghi thêm, ghi chú bị sửa thì từ chối;
 *  - tab "Báo giá ↔ Thực nhập": phiếu của cặp làm giảm còn thiếu; phiếu công trình khác / khác ĐVT / trước ngày báo
 *    giá / đã xóa không được cộng; vật tư ngoài báo giá hiện ở bảng riêng; công trình chỉ có báo giá chọn được;
 *  - "Đổi ngày báo giá": chứng từ và các dòng giá gắn với nó cùng đổi, audit từng dòng, không thêm dòng giá, báo giá
 *    của NCC khác và báo giá tự tạo từ phiếu không bị đụng.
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

import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { prisma } from "@/lib/prisma";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { BACKFILL_DOCUMENT_NOTE, backfillQuoteDocuments } from "@/lib/hop-tep-ai/quote-document-backfill";
import { getQuoteVsDelivery } from "@/lib/vat-tu-ncc/quote-vs-delivery-service";
import { changeQuoteDateAction, previewQuoteDateChangeAction } from "@/lib/vat-tu-ncc/quote-document-date-actions";
import { listSupplierProjects } from "@/lib/vat-tu-ncc/project-overview-service";
import { QUOTE_USER, day, quoteLineName, seedPriceQuoteHandoff, seedQuoteWorld, type QuoteWorld } from "@/test/helpers/quote-document-world";

// Client không có extension audit, như script bù chứng từ chạy ngoài Next.
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const raw = new PrismaClient({ adapter: new PrismaPg(pool) });

const documents = () => prisma.supplierQuoteDocument.findMany({ include: { lines: { orderBy: { lineIndex: "asc" } } }, orderBy: { id: "asc" } });

async function slip(w: QuoteWorld, itemId: number, date: string, qty: number, over: { unit?: string; projectId?: number; deleted?: boolean } = {}) {
  return prisma.supplierDeliveryDaily.create({
    data: {
      supplierId: w.supplierId, projectId: over.projectId ?? w.projectId, date: day(date), itemId, qty, unit: over.unit ?? "m",
      deletedAt: over.deleted ? new Date() : null,
    },
  });
}

describe("vat-tu-ncc báo giá ↔ thực nhập (integration)", () => {
  let w: QuoteWorld;
  beforeEach(async () => {
    await truncateAll();
    w = await seedQuoteWorld();
    mockSession({ id: QUOTE_USER, role: "admin" });
  });
  afterAll(async () => {
    await raw.$disconnect();
    await pool.end();
    await closeTestDb();
  });

  describe("bù chứng từ báo giá", () => {
    it("tệp như production: chạy thử không ghi; ghi một lần (ngày theo dòng giá, tên bị cắt vẫn khớp); chạy lại không ghi thêm", async () => {
      const seeded = await seedPriceQuoteHandoff(w, { tag: "prod-4" });
      // Ngày dòng giá đã đổi trước khi bù: chứng từ theo ngày của dòng giá, không theo bàn giao.
      for (const id of seeded.quoteIds) await prisma.supplierPriceQuote.update({ where: { id }, data: { effectiveFrom: day("2026-11-20") } });

      const dry = await backfillQuoteDocuments(raw, { apply: false });
      expect(dry).toEqual([{
        inboxFileId: seeded.inboxFileId, status: "would_create", supplierId: w.supplierId, projectId: w.projectId, quoteDate: "2026-11-20",
        quoteNumber: null, lines: 52, quantities: 51, nulls: 1, documentId: null,
      }]);
      expect(await documents()).toHaveLength(0);

      const [applied] = await backfillQuoteDocuments(raw, { apply: true });
      expect(applied).toMatchObject({ status: "created", lines: 52, quantities: 51, nulls: 1 });
      const [doc] = await documents();
      expect(doc).toMatchObject({ supplierId: w.supplierId, projectId: w.projectId, inboxFileId: seeded.inboxFileId, note: BACKFILL_DOCUMENT_NOTE });
      expect(applied).toMatchObject({ documentId: doc.id });
      expect(doc.quoteDate.toISOString().slice(0, 10)).toBe("2026-11-20");
      expect(doc.lines.map((l) => [l.lineIndex, l.itemId, l.priceQuoteId])).toEqual(seeded.quoteIds.map((q, i) => [i, seeded.itemIds[i], q]));
      expect(doc.lines.slice(0, 4).map((l) => [l.quantity?.toString() ?? null, l.unit])).toEqual([["360", "Cái"], ["580", "m"], ["60", "m"], ["360", "m"]]);
      expect(doc.lines[7].printedName).toBe(quoteLineName(7));
      expect(doc.lines[51].quantity).toBeNull();
      expect(await prisma.auditLog.count({ where: { tableName: "SupplierQuoteDocument", recordId: String(doc.id), action: "create" } })).toBe(1);
      expect(await prisma.auditLog.count({ where: { tableName: "SupplierQuoteLine", action: "create" } })).toBe(52);

      expect(await backfillQuoteDocuments(raw, { apply: true })).toEqual([]);
      expect(await prisma.supplierQuoteLine.count()).toBe(52);
    }, 60_000);

    it("từ chối cả tệp (không ghi gì): ghi chú bị sửa, dòng giá đã xóa, NCC khác, thiếu công trình; tệp khác vẫn ghi được", async () => {
      const tampered = await seedPriceQuoteHandoff(w, { tag: "sua", lineCount: 6, noteOf: (i, n) => (i === 2 ? n.replace("Vật tư báo giá số 3", "Vật tư khác") : n) });
      const deleted = await seedPriceQuoteHandoff(w, { tag: "xoa", lineCount: 3, codeOffset: 100 });
      await prisma.supplierPriceQuote.update({ where: { id: deleted.quoteIds[1] }, data: { deletedAt: new Date() } });
      const foreign = await seedPriceQuoteHandoff(w, { tag: "ncc", lineCount: 3, codeOffset: 200 });
      await prisma.supplierPriceQuote.update({ where: { id: foreign.quoteIds[0] }, data: { supplierId: w.otherSupplierId } });
      const noProject = await seedPriceQuoteHandoff(w, { tag: "ct", lineCount: 3, codeOffset: 300 });
      const row = await prisma.aiInboxFile.findUniqueOrThrow({ where: { id: noProject.inboxFileId } });
      await prisma.aiInboxFile.update({ where: { id: row.id }, data: { confirmed: { ...(row.confirmed as Record<string, unknown>), projectId: null } } });
      const good = await seedPriceQuoteHandoff(w, { tag: "tot", lineCount: 3, codeOffset: 400 });

      const reports = await backfillQuoteDocuments(raw, { apply: true });
      expect(reports.map((r) => [r.inboxFileId, r.status, r.status === "refused" ? r.reason : null])).toEqual([
        [tampered.inboxFileId, "refused", `báo giá #${tampered.quoteIds[2]}: tên «Vật tư khác» không khớp dòng nào của kết quả đọc`],
        [deleted.inboxFileId, "refused", `báo giá #${deleted.quoteIds[1]} đã bị xóa`],
        [foreign.inboxFileId, "refused", `báo giá #${foreign.quoteIds[0]} thuộc NCC #${w.otherSupplierId}, khác NCC đã xác nhận (#${w.supplierId})`],
        [noProject.inboxFileId, "refused", "lựa chọn đã xác nhận không có công trình"],
        [good.inboxFileId, "created", null],
      ]);
      expect((await documents()).map((d) => [d.inboxFileId, d.lines.length])).toEqual([[good.inboxFileId, 3]]);
    }, 60_000);
  });

  describe("so báo giá với thực nhập", () => {
    it("còn thiếu / nhập vượt theo phiếu của cặp; loại công trình khác, khác ĐVT, trước ngày báo giá, phiếu đã xóa; vật tư ngoài báo giá", async () => {
      const seeded = await seedPriceQuoteHandoff(w, { tag: "so", lineCount: 4 });
      await backfillQuoteDocuments(raw, { apply: true });
      // Dòng 1: 360 Cái; dòng 2: 580 m; dòng 3: 60 m; dòng 4: không đọc được SL.
      const [a, b, c, d] = seeded.itemIds;
      await slip(w, a, "2026-11-23", 100, { unit: "Cái" });
      await slip(w, a, "2026-11-26", 60, { unit: "cái" });
      await slip(w, a, "2026-11-22", 500, { unit: "Cái" }); // trước ngày báo giá
      await slip(w, a, "2026-11-24", 7, { unit: "Cái", deleted: true });
      await slip(w, b, "2026-11-24", 600);
      await slip(w, b, "2026-11-24", 3, { unit: "cây" });
      await slip(w, b, "2026-11-25", 40, { projectId: w.otherProjectId });
      await slip(w, d, "2026-11-30", 2);
      const stray = await prisma.item.create({ data: { code: "VT-XM", name: "Xi măng PCB40", unit: "bao", type: "material" } });
      await slip(w, stray.id, "2026-11-26", 10, { unit: "bao" });
      await slip(w, stray.id, "2026-11-30", 5, { unit: "bao" });
      await slip(w, stray.id, "2026-11-01", 99, { unit: "bao" }); // trước báo giá sớm nhất

      const view = await getQuoteVsDelivery(w.supplierId, w.projectId);
      expect(view.since).toBe("2026-11-23");
      expect(view.documents).toHaveLength(1);
      expect(view.documents[0].lines.map((l) => [l.itemId, l.unit, l.quoted, l.delivered, l.remaining, l.over, l.status])).toEqual([
        [a, "Cái", "360", "160", "200", null, "con_thieu"],
        [b, "m", "580", "600", "0", "20", "nhap_vuot"],
        [c, "m", "60", "0", "60", null, "chua_nhap"],
        [d, "m", null, "2", null, null, "khong_doc_duoc"],
      ]);
      expect(view.documents[0].lines[1]).toMatchObject({ otherUnits: [{ unit: "cây", qty: "3" }], otherProjects: [{ unit: "m", qty: "40" }] });
      expect(view.documents[0].totals).toEqual({ chua_nhap: 1, con_thieu: 1, du: 0, nhap_vuot: 1, khong_doc_duoc: 1 });
      expect(view.unquoted).toEqual([
        { itemId: stray.id, itemCode: "VT-XM", itemName: "Xi măng PCB40", unit: "bao", qty: "15", firstDate: "2026-11-26", lastDate: "2026-11-30", count: 2 },
      ]);

      // Công trình chỉ có báo giá (chưa có phiếu) vẫn nằm trong bộ chọn công trình của NCC.
      expect((await listSupplierProjects(w.supplierId)).map((p) => p.id)).toEqual([w.projectId, w.otherProjectId].sort((x, y) => x - y));
      expect(await getQuoteVsDelivery(w.supplierId, w.otherProjectId)).toEqual({ documents: [], unquoted: [], since: null });
    }, 60_000);

    it("chưa có phiếu: mọi dòng Chưa nhập (trừ dòng không đọc được SL)", async () => {
      await seedPriceQuoteHandoff(w, { tag: "trong", lineCount: 3 });
      await backfillQuoteDocuments(raw, { apply: true });
      const view = await getQuoteVsDelivery(w.supplierId, w.projectId);
      expect(view.documents[0].lines.map((l) => l.status)).toEqual(["chua_nhap", "chua_nhap", "khong_doc_duoc"]);
      expect(view.unquoted).toEqual([]);
      expect((await listSupplierProjects(w.supplierId)).map((p) => p.id)).toEqual([w.projectId]);
    });
  });

  describe("đổi ngày báo giá", () => {
    it("báo giá xen giữa phải tick (kiểm lại dưới khóa); phiếu đếm ở mọi công trình, tách tác động mong muốn và tác dụng phụ", async () => {
      const seeded = await seedPriceQuoteHandoff(w, { tag: "xen", lineCount: 3 });
      await backfillQuoteDocuments(raw, { apply: true });
      const [doc] = await documents();
      const [a, b, c] = seeded.itemIds;
      // Báo giá tự tạo từ giá gõ ở phiếu 21/11 — nằm giữa ngày mới (20/11) và ngày cũ (23/11).
      const typed = await slip(w, a, "2026-11-21", 1, { unit: "Cái" });
      const auto = await prisma.supplierPriceQuote.create({
        data: { supplierId: w.supplierId, itemId: a, unitPrice: 80_000, effectiveFrom: day("2026-11-21"), sourceDeliveryId: typed.id },
      });
      await prisma.supplierPriceQuote.create({ data: { supplierId: w.otherSupplierId, itemId: a, unitPrice: 1, effectiveFrom: day("2026-11-22") } });
      await slip(w, a, "2026-11-20", 2, { unit: "Cái", projectId: w.otherProjectId }); // → giá báo giá này, công trình khác
      await slip(w, a, "2026-11-25", 3, { unit: "Cái" }); // 72.242 → 80.000 (báo giá tự tạo 21/11 thắng)
      await slip(w, b, "2026-11-22", 4); // chưa có giá báo → giá báo giá này

      const preview = await previewQuoteDateChangeAction(w.supplierId, doc.id, "2026-11-20");
      expect(preview).toEqual({
        ok: true,
        preview: {
          documentId: doc.id, currentDate: "2026-11-23", newDate: "2026-11-20", quoteRows: 3,
          slipsToDocument: 2, slipsToOther: 1, slipsOtherProjects: 1,
          conflicts: [{
            key: `quote:${auto.id}`, quoteId: auto.id, itemId: a, itemCode: "VTBG-0001", itemName: "Vật tư báo giá số 1",
            effectiveFrom: "2026-11-21", unitPrice: "80000", sourceDeliveryId: typed.id,
          }],
        },
      });

      // Chưa tick: không đổi gì, trả bản xem trước.
      expect(await changeQuoteDateAction(w.supplierId, doc.id, "2026-11-20")).toMatchObject({ ok: true, applied: false, preview: { conflicts: [{ quoteId: auto.id }] } });
      // Tick danh sách cũ nhưng dưới khóa có thêm báo giá xen giữa → trả danh sách mới, không đổi gì.
      const manual = await prisma.supplierPriceQuote.create({ data: { supplierId: w.supplierId, itemId: c, unitPrice: 9, effectiveFrom: day("2026-11-22") } });
      const stale = await changeQuoteDateAction(w.supplierId, doc.id, "2026-11-20", [`quote:${auto.id}`]);
      expect(stale).toMatchObject({ ok: true, applied: false });
      if (stale.ok && !stale.applied) expect(stale.preview.conflicts.map((k) => [k.quoteId, k.sourceDeliveryId])).toEqual([[auto.id, typed.id], [manual.id, null]]);
      expect((await prisma.supplierQuoteDocument.findUniqueOrThrow({ where: { id: doc.id } })).quoteDate.toISOString().slice(0, 10)).toBe("2026-11-23");
      expect(await prisma.auditLog.count({ where: { tableName: "SupplierPriceQuote", action: "update" } })).toBe(0);

      expect(await changeQuoteDateAction(w.supplierId, doc.id, "2026-11-20", [`quote:${auto.id}`, `quote:${manual.id}`]))
        .toEqual({ ok: true, applied: true, documentId: doc.id, changedQuotes: 3 });
      // Báo giá xen giữa giữ nguyên ngày.
      expect((await prisma.supplierPriceQuote.findUniqueOrThrow({ where: { id: auto.id } })).effectiveFrom.toISOString().slice(0, 10)).toBe("2026-11-21");
    }, 60_000);

    it("chứng từ và dòng giá gắn với nó cùng đổi; audit từng dòng; không thêm dòng giá; NCC khác và giá tự tạo không bị đụng", async () => {
      const seeded = await seedPriceQuoteHandoff(w, { tag: "doi", lineCount: 3 });
      await backfillQuoteDocuments(raw, { apply: true });
      const [doc] = await documents();
      const otherSupplierQuote = await prisma.supplierPriceQuote.create({
        data: { supplierId: w.otherSupplierId, itemId: seeded.itemIds[0], unitPrice: 1, effectiveFrom: day("2026-11-23") },
      });
      const fromSlip = await prisma.supplierPriceQuote.create({
        data: { supplierId: w.supplierId, itemId: seeded.itemIds[1], unitPrice: 2, effectiveFrom: day("2026-11-23"), sourceDeliveryId: 999 },
      });
      // Phiếu 21/11 chưa có giá báo (báo giá từ 23/11) → sau khi đổi sang 20/11 thì tra ra giá báo.
      await slip(w, seeded.itemIds[0], "2026-11-21", 5, { unit: "Cái" });
      await slip(w, seeded.itemIds[0], "2026-11-25", 5, { unit: "Cái" });
      const countBefore = await prisma.supplierPriceQuote.count();

      const preview = await previewQuoteDateChangeAction(w.supplierId, doc.id, "2026-11-20");
      // Báo giá tự tạo cùng ngày cũ (23/11) của vật tư thứ hai là báo giá xen giữa (cùng ngày: id lớn hơn thắng).
      expect(preview).toMatchObject({
        ok: true,
        preview: {
          documentId: doc.id, currentDate: "2026-11-23", newDate: "2026-11-20", quoteRows: 3, slipsToDocument: 1, slipsToOther: 0,
          slipsOtherProjects: 0, conflicts: [{ quoteId: fromSlip.id, sourceDeliveryId: 999, effectiveFrom: "2026-11-23", unitPrice: "2" }],
        },
      });
      expect(requireReleasedModuleRequest).toHaveBeenLastCalledWith("vat-tu-ncc");

      expect(await changeQuoteDateAction(w.supplierId, doc.id, "2026-11-20", [`quote:${fromSlip.id}`]))
        .toEqual({ ok: true, applied: true, documentId: doc.id, changedQuotes: 3 });
      expect(requireReleasedModuleRequest).toHaveBeenLastCalledWith("vat-tu-ncc", { minLevel: "edit", scope: "module" });
      const after = await prisma.supplierQuoteDocument.findUniqueOrThrow({ where: { id: doc.id } });
      expect(after.quoteDate.toISOString().slice(0, 10)).toBe("2026-11-20");
      const linked = await prisma.supplierPriceQuote.findMany({ where: { id: { in: seeded.quoteIds } } });
      expect(linked.every((q) => q.effectiveFrom.toISOString().slice(0, 10) === "2026-11-20")).toBe(true);
      expect(await prisma.supplierPriceQuote.count()).toBe(countBefore);
      const audits = await prisma.auditLog.findMany({ where: { tableName: "SupplierPriceQuote", action: "update" } });
      expect(audits.map((a) => a.recordId).sort()).toEqual(seeded.quoteIds.map(String).sort());
      expect(audits.every((a) => a.userId === QUOTE_USER)).toBe(true);
      expect(await prisma.auditLog.count({ where: { tableName: "SupplierQuoteDocument", recordId: String(doc.id), action: "update" } })).toBe(1);
      for (const q of [otherSupplierQuote, fromSlip]) {
        expect((await prisma.supplierPriceQuote.findUniqueOrThrow({ where: { id: q.id } })).effectiveFrom.toISOString().slice(0, 10)).toBe("2026-11-23");
      }

      expect(await changeQuoteDateAction(w.supplierId, doc.id, "2026-11-20")).toEqual({ ok: false, message: "Báo giá đã ở ngày này — chọn ngày khác" });
      expect(await changeQuoteDateAction(w.otherSupplierId, doc.id, "2026-11-21")).toEqual({ ok: false, message: "Báo giá không còn — tải lại trang" });
      expect(await changeQuoteDateAction(w.supplierId, doc.id, "2026-02-30")).toEqual({ ok: false, message: "Chọn ngày báo giá mới (dd/mm/yyyy)" });
    }, 60_000);
  });
});
