/**
 * Integration test: các chặn khi ghi hóa đơn PDF và các trạng thái biên, trên Postgres tạm, ACL thật (phiên giả
 * lập), AI giả lập (không bao giờ được gọi ở đây).
 *  - bốn assert của đường nhập tay đều từ chối được, không để lại audit;
 *  - hóa đơn thay thế: bản gốc còn trong sổ → chặn; không thấy → xác nhận;
 *  - lưu MST vào NCC: chỉ admin, không ghi đè, hai lần gắn cùng MST đồng thời chỉ một lần thành công; MST chi
 *    nhánh phải xác nhận;
 *  - ghi và bỏ chạy đua: PDF đã ghi không bao giờ thành "đã bỏ"; PDF kẹt quá 10 phút bỏ được;
 *  - lỗi sau lần ghi đầu: sổ trống, có audit bù "commit_failed";
 *  - hóa đơn dài nhất cho phép ghi xong trong hạn transaction.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";

const h = vi.hoisted(() => {
  // Chỉ chạy trên Postgres tạm ở localhost (CI dùng 5432) — không bao giờ 5433 (production) hay 5434 (bản sao dev).
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  return { extract: vi.fn(), failSync: false };
});

import { authMock, clearSession } from "@/test/helpers/session-mock";
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T extends (...args: unknown[]) => unknown>(fn: T): T => fn,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/du-an/dt-hd-tt/invoice-pdf/extract-invoice", async (orig) => ({ ...(await orig<object>()), extractInvoice: h.extract }));
vi.mock("@/lib/du-an/dt-hd-tt/invoice-transaction-sync", async (orig) => {
  const real = await orig<typeof import("@/lib/du-an/dt-hd-tt/invoice-transaction-sync")>();
  return {
    ...real,
    syncDerivedTransactions: (...args: Parameters<typeof real.syncDerivedTransactions>) =>
      h.failSync ? Promise.reject(new Error("Lỗi giả lập khi sinh giao dịch")) : real.syncDerivedTransactions(...args),
  };
});

import { prisma } from "@/lib/prisma";
import { bypassAudit } from "@/lib/async-context";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { ADMIN, as, auditCount, CREATOR, EDITOR, extraction, payloadFor, seedExtractedPdf, seedWorld, type World } from "@/test/helpers/hoa-don-pdf-world";
import { commitInvoicePdf, discardInvoicePdf } from "@/lib/du-an/dt-hd-tt/invoice-pdf-service";
import { unresolvedIssues } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-checks";
import { line } from "@/lib/du-an/dt-hd-tt/invoice-pdf/__tests__/invoice-fixture";
import { MAX_LINES } from "@/lib/du-an/dt-hd-tt/invoice-pdf/draft-types";
import type { CommitPayload } from "@/lib/du-an/dt-hd-tt/invoice-pdf/commit-payload-schema";

type Res = Awaited<ReturnType<typeof commitInvoicePdf>>;
const blocking = (res: Res, acks: string[]) => (res.ok && !res.committed ? unresolvedIssues(res.issues, acks) : []);
const isCommitted = (res: Res) => res.ok && res.committed;

async function mustCommit(pdfId: number, projectId: number, payload: CommitPayload) {
  const res = await commitInvoicePdf(pdfId, projectId, payload);
  if (!isCommitted(res)) throw new Error(`Không ghi được: ${JSON.stringify(res)}`);
}

describe("chặn khi ghi hóa đơn PDF (integration)", () => {
  let w: World;
  beforeEach(async () => {
    clearSession();
    h.failSync = false;
    h.extract.mockReset();
    await truncateAll();
    w = await seedWorld();
  });
  // Ghi / hoàn tác / bỏ không bao giờ gọi AI — kiểm sau MỖI test (beforeEach xóa lịch sử gọi).
  afterEach(() => expect(h.extract).not.toHaveBeenCalled());
  afterAll(async () => {
    await closeTestDb();
  });

  it("bốn assert của đường nhập tay đều từ chối được, không để lại audit", async () => {
    as(CREATOR);
    const payload = payloadFor(extraction(), { supplierId: w.s1 });
    const cat = await prisma.projectCategory.findFirstOrThrow({ where: { projectId: w.p1 } });
    const cases: [string, () => Promise<unknown>, () => Promise<unknown>, RegExp][] = [
      ["công trình đã xóa", () => prisma.project.update({ where: { id: w.p1 }, data: { deletedAt: new Date() } }), () => prisma.project.update({ where: { id: w.p1 }, data: { deletedAt: null } }), /không tồn tại/],
      ["giao dịch HĐ cũ", () => prisma.projectTransaction.create({ data: { projectId: w.p1, date: new Date("2026-01-01"), transactionType: "lay_hang", categoryId: cat.id, itemCode: "X", itemName: "X", qty: 1, unit: "m", amountHd: 5 } }), () => prisma.projectTransaction.updateMany({ where: { projectId: w.p1 }, data: { deletedAt: new Date() } }), /giao dịch HĐ cũ/],
      ["chưa có hạng mục", () => prisma.projectCategory.update({ where: { id: cat.id }, data: { deletedAt: new Date() } }), () => prisma.projectCategory.update({ where: { id: cat.id }, data: { deletedAt: null } }), /hạng mục/],
    ];
    for (const [label, breakIt, fixIt, message] of cases) {
      await bypassAudit(breakIt);
      const pdf = await seedExtractedPdf(w.p1);
      const before = await auditCount();
      const res = await commitInvoicePdf(pdf, w.p1, payload);
      expect(res.ok, label).toBe(false);
      expect(!res.ok && res.message, label).toMatch(message);
      expect(await auditCount(), label).toBe(before);
      await bypassAudit(fixIt);
      await prisma.projectInvoicePdf.update({ where: { id: pdf }, data: { status: "discarded" } });
    }
    // NCC ngừng dùng: K10 chặn trước mọi lần ghi.
    await prisma.supplier.update({ where: { id: w.s1 }, data: { deletedAt: new Date() } });
    const pdf = await seedExtractedPdf(w.p1);
    const before = await auditCount();
    expect(blocking(await commitInvoicePdf(pdf, w.p1, payload), payload.acks).map((i) => i.code)).toEqual(["K10"]);
    expect(await auditCount()).toBe(before);
    expect(await prisma.projectInvoiceLine.count()).toBe(0);
  });

  it("hóa đơn thay thế: bản gốc còn trong sổ → chặn; không thấy bản gốc → xác nhận rồi ghi", async () => {
    as(CREATOR);
    const original = await seedExtractedPdf(w.p1, extraction({ number: "00000100" }));
    const replacement = extraction({
      number: "00000200", invoiceNature: "thay_the",
      referencedInvoice: { formNo: "1", symbol: "C26TAA", number: "00000100", dateText: "01/03/2026" },
    });
    const pdf = await seedExtractedPdf(w.p1, replacement);
    const payload = payloadFor(replacement, { supplierId: w.s1, confirmedKind: "thay_the" });

    await mustCommit(original, w.p1, payloadFor(extraction({ number: "00000100" }), { supplierId: w.s1 }));
    const blocked = await commitInvoicePdf(pdf, w.p1, payload);
    expect(blocking(blocked, payload.acks).map((i) => `${i.code}:${i.level}`)).toContain("K15:block");

    const other = extraction({ number: "00000300", invoiceNature: "thay_the", referencedInvoice: { formNo: "1", symbol: "C26TAA", number: "00000999", dateText: null } });
    const pdf2 = await seedExtractedPdf(w.p1, other);
    const p2 = payloadFor(other, { supplierId: w.s1, confirmedKind: "thay_the" });
    const needsAck = await commitInvoicePdf(pdf2, w.p1, p2);
    const k15 = blocking(needsAck, p2.acks).find((i) => i.code === "K15");
    expect(k15?.level).toBe("confirm");
    await mustCommit(pdf2, w.p1, { ...p2, acks: [...p2.acks, k15!.ackCode!] });
    const lines = await prisma.projectInvoiceLine.findMany({ where: { sourcePdfId: pdf2 } });
    expect(lines[0].note).toBe("Hóa đơn thay thế cho HĐ ký hiệu 1C26TAA số 00000999");
  });

  it("lưu MST vào NCC: chỉ admin, không ghi đè MST đã có", async () => {
    const ext = extraction({ sellerTaxCode: "0500000005" });
    const pdf = await seedExtractedPdf(w.p1, ext);
    as(CREATOR);
    const denied = await commitInvoicePdf(pdf, w.p1, payloadFor(ext, { supplierId: w.s2, attachTaxCode: true }));
    expect(blocking(denied, []).map((i) => i.message)).toContain("Chỉ admin được lưu MST vào NCC");
    as(ADMIN);
    const overwrite = await commitInvoicePdf(pdf, w.p1, payloadFor(ext, { supplierId: w.s3, attachTaxCode: true }));
    expect(blocking(overwrite, ["K19:first-book-line"]).map((i) => i.code)).toEqual(expect.arrayContaining(["K10", "K13"]));
    await mustCommit(pdf, w.p1, payloadFor(ext, { supplierId: w.s2, attachTaxCode: true }));
    expect((await prisma.supplier.findUniqueOrThrow({ where: { id: w.s2 } })).taxCode).toBe("0500000005");
    expect((await prisma.supplier.findUniqueOrThrow({ where: { id: w.s3 } })).taxCode).toBe("0300000003");
    expect((await prisma.projectInvoicePdf.findUniqueOrThrow({ where: { id: pdf } })).taxCodeAttachedSupplierId).toBe(w.s2);
    expect(await prisma.auditLog.count({ where: { tableName: "Supplier", recordId: String(w.s2), action: "update" } })).toBe(1);
  });

  it("hai lần gắn cùng một MST mới cho hai NCC ở hai công trình đồng thời: chỉ một lần thành công", async () => {
    as(ADMIN);
    const s4 = await prisma.supplier.create({ data: { name: "NCC Bốn" } });
    const a = extraction({ sellerTaxCode: "0600000006", number: "00000001" });
    const b = extraction({ sellerTaxCode: "0600000006", number: "00000002" });
    const pa = await seedExtractedPdf(w.p1, a);
    const pb = await seedExtractedPdf(w.p2, b);
    const results = await Promise.all([
      commitInvoicePdf(pa, w.p1, payloadFor(a, { supplierId: w.s2, attachTaxCode: true })),
      commitInvoicePdf(pb, w.p2, payloadFor(b, { supplierId: s4.id, attachTaxCode: true })),
    ]);
    expect(results.filter(isCommitted)).toHaveLength(1);
    const holders = await prisma.supplier.count({ where: { taxCode: "0600000006" } });
    expect(holders).toBe(1);
  });

  it("MST chi nhánh: phải xác nhận K13 trước khi ghi", async () => {
    as(CREATOR);
    const ext = extraction({ sellerTaxCode: "0100000001-002" });
    const pdf = await seedExtractedPdf(w.p1, ext);
    const payload = payloadFor(ext, { supplierId: w.s1 });
    const res = await commitInvoicePdf(pdf, w.p1, payload);
    const k13 = blocking(res, payload.acks);
    expect(k13.map((i) => i.code)).toEqual(["K13"]);
    expect(k13[0].message).toContain("MST chi nhánh");
    await mustCommit(pdf, w.p1, { ...payload, acks: [...payload.acks, k13[0].ackCode!] });
  });

  it("ghi và bỏ chạy đua: PDF đã ghi không bao giờ thành đã bỏ; PDF kẹt quá 10 phút bỏ được", async () => {
    as(EDITOR);
    const pdf = await seedExtractedPdf(w.p1);
    const [c, d] = await Promise.all([commitInvoicePdf(pdf, w.p1, payloadFor(extraction(), { supplierId: w.s1 })), discardInvoicePdf(pdf, w.p1)]);
    const row = await prisma.projectInvoicePdf.findUniqueOrThrow({ where: { id: pdf } });
    if (row.status === "committed") {
      expect(isCommitted(c)).toBe(true);
      expect(d).toEqual({ ok: false, message: "Hóa đơn này đã được ghi vào sổ" });
    } else {
      expect(row.status).toBe("discarded");
      expect(await prisma.projectInvoiceLine.count()).toBe(0);
    }
    expect(await discardInvoicePdf(pdf, w.p1)).toMatchObject({ ok: false });

    const stuck = await seedExtractedPdf(w.p1);
    await prisma.projectInvoicePdf.update({ where: { id: stuck }, data: { status: "extracting", extractStartedAt: new Date(Date.now() - 60_000) } });
    expect(await discardInvoicePdf(stuck, w.p1)).toEqual({ ok: false, message: "PDF đang được đọc — chờ đọc xong (hoặc 10 phút) rồi bỏ" });
    await prisma.projectInvoicePdf.update({ where: { id: stuck }, data: { extractStartedAt: new Date(Date.now() - 11 * 60_000) } });
    expect(await discardInvoicePdf(stuck, w.p1)).toEqual({ ok: true });
    expect((await prisma.projectInvoicePdf.findUniqueOrThrow({ where: { id: stuck } })).status).toBe("discarded");
  });

  it("lỗi sau lần ghi đầu: sổ trống, PDF vẫn chờ duyệt, có audit bù commit_failed", async () => {
    as(CREATOR);
    const pdf = await seedExtractedPdf(w.p1);
    h.failSync = true;
    const res = await commitInvoicePdf(pdf, w.p1, payloadFor(extraction(), { supplierId: w.s1 }));
    expect(res).toEqual({ ok: false, message: "Lỗi giả lập khi sinh giao dịch" });
    expect(await prisma.projectInvoiceLine.count()).toBe(0);
    expect((await prisma.projectInvoicePdf.findUniqueOrThrow({ where: { id: pdf } })).status).toBe("extracted");
    const comp = await prisma.auditLog.findMany({ where: { tableName: "ProjectInvoicePdf", recordId: String(pdf), action: "commit_failed" } });
    expect(comp).toHaveLength(1);
    expect(comp[0].userId).toBe(CREATOR);
  });

  it(`hóa đơn ${MAX_LINES} dòng ghi xong trong hạn transaction`, async () => {
    as(CREATOR);
    const lines = Array.from({ length: MAX_LINES }, (_, i) => line({ itemName: `Vật tư ${i + 1}`, qtyText: "1", unitPriceText: "10.000", amountText: "10.000" }));
    const ext = extraction({ lines, subtotalText: "1.000.000", vatTotalText: "100.000", grandTotalText: "1.100.000" });
    const pdf = await seedExtractedPdf(w.p1, ext);
    const started = Date.now();
    await mustCommit(pdf, w.p1, payloadFor(ext, { supplierId: w.s1 }));
    const elapsed = Date.now() - started;
    expect(await prisma.projectInvoiceLine.count({ where: { sourcePdfId: pdf } })).toBe(MAX_LINES);
    expect(elapsed).toBeLessThan(60_000);
    console.log(`[đo] ghi ${MAX_LINES} dòng: ${elapsed} ms`);
  }, 90_000);
});
