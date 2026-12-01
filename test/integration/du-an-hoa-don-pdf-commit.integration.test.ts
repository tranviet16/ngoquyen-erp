/**
 * Integration test: ghi hóa đơn PDF đã duyệt vào Sổ hóa đơn và hoàn tác, trên Postgres tạm, ACL thật (phiên giả
 * lập), AI giả lập để khẳng định ghi / hoàn tác / bỏ KHÔNG gọi AI.
 *  - ghi: N dòng có sourcePdfId, itemKey, tiền đúng, tổng VAT bằng số in; N giao dịch dẫn xuất; N audit "create";
 *  - hoàn tác ngay sau khi ghi; ghi lại được; từ chối khi có dòng đã sửa sau khi ghi;
 *  - từ chối không để lại dòng sổ hay audit; payload giả mạo projectId / supplierId; thiếu xác nhận;
 *  - chống trùng toàn công ty theo khóa chuẩn (mẫu số, MST có gạch), kể cả hai lần ghi đồng thời;
 *  - quyền: read / create / edit; PDF của công trình khác.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";

const h = vi.hoisted(() => {
  // Chỉ chạy trên Postgres tạm ở localhost (CI dùng 5432) — không bao giờ 5433 (production) hay 5434 (bản sao dev).
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  return { extract: vi.fn() };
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

import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { as, auditCount, CREATOR, EDITOR, extraction, payloadFor, READER, seedExtractedPdf, seedWorld, type World } from "@/test/helpers/hoa-don-pdf-world";
import { commitInvoicePdf, discardInvoicePdf, undoInvoicePdf } from "@/lib/du-an/dt-hd-tt/invoice-pdf-service";
import { createInvoiceLine, updateInvoiceLine } from "@/lib/du-an/dt-hd-tt/invoice-service";
import { itemKeyOf } from "@/lib/du-an/dt-hd-tt/keys";
import type { CommitPayload } from "@/lib/du-an/dt-hd-tt/invoice-pdf/commit-payload-schema";
import { unresolvedIssues } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-checks";

const NO_PERMISSION = "Bạn không có quyền thao tác này trên công trình.";
const PDF_GONE = "PDF hóa đơn không còn trong công trình này — tải lại trang.";

async function commit(pdfId: number, projectId: number, payload: CommitPayload | Record<string, unknown>) {
  return commitInvoicePdf(pdfId, projectId, payload);
}

/** Ghi phải thành công — trả id các dòng. */
async function committed(pdfId: number, projectId: number, payload: CommitPayload): Promise<number[]> {
  const res = await commit(pdfId, projectId, payload);
  if (!res.ok) throw new Error(`Bị từ chối: ${res.message}`);
  if (!res.committed) throw new Error(`Chưa qua kiểm: ${res.issues.map((i) => `${i.code} ${i.message}`).join(" | ")}`);
  return res.lineIds;
}

const liveLines = (pdfId: number) => prisma.projectInvoiceLine.findMany({ where: { sourcePdfId: pdfId, deletedAt: null }, orderBy: { id: "asc" } });
/** Mã các mục còn chặn ghi (server trả đủ danh sách, kể cả mục đã xác nhận). */
const issueCodes = (res: Awaited<ReturnType<typeof commit>>, acks: string[] = []) =>
  res.ok && !res.committed ? unresolvedIssues(res.issues, acks).map((i) => i.code) : [];

describe("ghi hóa đơn PDF vào Sổ hóa đơn (integration)", () => {
  let w: World;
  beforeEach(async () => {
    clearSession();
    h.extract.mockReset();
    await truncateAll();
    w = await seedWorld();
  });
  // Ghi / hoàn tác / bỏ không bao giờ gọi AI — kiểm sau MỖI test (beforeEach xóa lịch sử gọi).
  afterEach(() => expect(h.extract).not.toHaveBeenCalled());
  afterAll(async () => {
    await closeTestDb();
  });

  it("ghi: dòng sổ có sourcePdfId, tiền đúng, VAT bằng số in; giao dịch dẫn xuất; audit create; khóa chuẩn", async () => {
    as(CREATOR);
    const pdf = await seedExtractedPdf(w.p1);
    const auditBefore = await prisma.auditLog.count({ where: { tableName: "ProjectInvoiceLine", action: "create" } });
    const ids = await committed(pdf, w.p1, payloadFor(extraction(), { supplierId: w.s1 }));
    expect(ids).toHaveLength(2);

    const lines = await liveLines(pdf);
    expect(lines.map((l) => [l.itemKey, l.amountVnd.toNumber(), l.vatVnd.toNumber(), l.vatPct?.toNumber(), l.invoiceNo, l.supplierId, l.projectId])).toEqual([
      [itemKeyOf("Xi măng PCB40", "tấn"), 1_000_000, 100_000, 0.1, "00000123", w.s1, w.p1],
      [itemKeyOf("Cát vàng", "m3"), 500_000, 50_000, 0.1, "00000123", w.s1, w.p1],
    ]);
    const row = await prisma.projectInvoicePdf.findUniqueOrThrow({ where: { id: pdf } });
    expect(row).toMatchObject({
      status: "committed", supplierId: w.s1, sellerTaxCode: "0100000001", invoiceSymbol: "C26TAA", invoiceNoKey: "123",
      confirmedKind: "goc", committedById: CREATOR, reviewOverrides: [],
    });
    for (const l of lines) {
      expect(l.createdAt.getTime()).toBe(row.committedAt!.getTime());
      expect(l.updatedAt.getTime()).toBe(row.committedAt!.getTime());
    }
    const derived = await prisma.projectTransaction.count({ where: { sourceInvoiceLineId: { in: ids }, deletedAt: null } });
    expect(derived).toBe(2);
    expect(await prisma.auditLog.count({ where: { tableName: "ProjectInvoiceLine", action: "create" } })).toBe(auditBefore + 2);
  });

  it("hoàn tác ngay sau khi ghi: xóa mềm dòng và giao dịch, giải phóng khóa, ghi lại được", async () => {
    as(EDITOR);
    const pdf = await seedExtractedPdf(w.p1);
    const payload = payloadFor(extraction(), { supplierId: w.s1 });
    const ids = await committed(pdf, w.p1, payload);
    expect(await undoInvoicePdf(pdf, w.p1)).toEqual({ ok: true, removed: 2 });
    expect(await liveLines(pdf)).toEqual([]);
    // Dòng audit của hoàn tác ghi đủ dòng bị xóa mềm (như xóa tay), không chỉ id.
    const undoAudit = await prisma.auditLog.findFirst({ where: { tableName: "ProjectInvoiceLine", recordId: String(ids[0]), action: "update" }, orderBy: { id: "desc" } });
    expect(undoAudit?.afterJson).toMatchObject({ sourcePdfId: pdf, deletedAt: expect.anything() });
    expect(await prisma.projectTransaction.count({ where: { sourceInvoiceLineId: { in: ids }, deletedAt: null } })).toBe(0);
    expect(await prisma.projectInvoicePdf.findUniqueOrThrow({ where: { id: pdf } })).toMatchObject({ status: "extracted", committedAt: null, committedById: null });
    await committed(pdf, w.p1, payload);
    expect(await liveLines(pdf)).toHaveLength(2);
  });

  it("hoàn tác bị từ chối khi có dòng đã sửa sau khi ghi; dòng đã xóa tay không tính", async () => {
    as(EDITOR);
    const pdf = await seedExtractedPdf(w.p1);
    const [first, second] = await committed(pdf, w.p1, payloadFor(extraction(), { supplierId: w.s1 }));
    expect((await updateInvoiceLine(first, w.p1, { note: "sửa sau khi ghi" })).ok).toBe(true);
    expect(await undoInvoicePdf(pdf, w.p1)).toEqual({ ok: false, message: "Có dòng đã sửa sau khi ghi — sửa tiếp trên sổ hoặc xóa tay từng dòng" });
    await prisma.projectInvoiceLine.update({ where: { id: first }, data: { deletedAt: new Date() } });
    expect(await undoInvoicePdf(pdf, w.p1)).toEqual({ ok: true, removed: 1 });
    expect(second).toBeGreaterThan(0);
  });

  it("phép kiểm số học chặn: không dòng sổ, không audit", async () => {
    as(CREATOR);
    const pdf = await seedExtractedPdf(w.p1);
    const payload = payloadFor(extraction(), { supplierId: w.s1 });
    payload.draft.lines[0].amount = 1_000_010;
    const before = await auditCount();
    const res = await commit(pdf, w.p1, payload);
    expect(issueCodes(res)).toEqual(expect.arrayContaining(["K6", "K7"]));
    expect(await auditCount()).toBe(before);
    expect(await prisma.projectInvoiceLine.count()).toBe(0);
    expect((await prisma.projectInvoicePdf.findUniqueOrThrow({ where: { id: pdf } })).status).toBe("extracted");
  });

  it("payload sửa tay có projectId / supplierId trong dòng bị từ chối, không audit", async () => {
    as(CREATOR);
    const pdf = await seedExtractedPdf(w.p1);
    const payload = payloadFor(extraction(), { supplierId: w.s1 });
    const before = await auditCount();
    for (const extra of [{ projectId: w.p2 }, { supplierId: w.s3 }]) {
      const forged = { ...payload, draft: { ...payload.draft, lines: [{ ...payload.draft.lines[0], ...extra }, payload.draft.lines[1]] } };
      expect(await commit(pdf, w.p1, forged)).toEqual({ ok: false, message: "Dữ liệu ghi sổ không hợp lệ — tải lại trang duyệt" });
    }
    expect(await auditCount()).toBe(before);
  });

  it("thiếu xác nhận K19 / K12 / K18, gõ lại tổng lệch: chặn; đủ xác nhận thì ghi", async () => {
    as(CREATOR);
    const pdf = await seedExtractedPdf(w.p1);
    const base = payloadFor(extraction(), { supplierId: w.s1 });
    expect(issueCodes(await commit(pdf, w.p1, { ...base, acks: [] }))).toEqual(["K19"]);
    expect(issueCodes(await commit(pdf, w.p1, { ...base, retypedGrandTotal: 1_650_001 }), base.acks)).toEqual(["K16"]);

    // Dòng nhập tay cùng NCC, cùng số (viết không có số 0 đầu) → K12.
    await createInvoiceLine({ projectId: w.p1, supplierId: w.s1, invoiceNo: "123", invoiceDate: "2026-03-01", itemName: "Đá", unit: "m3", amountVnd: 1000, vatPct: 0.1 });
    const res = await commit(pdf, w.p1, { ...base, acks: [] });
    expect(issueCodes(res)).toEqual(["K12"]);
    const k12 = res.ok && !res.committed ? res.issues[0].ackCode! : "";

    // Sửa tổng in (kèm dòng cho khớp) → K18 cho từng tổng.
    const edited = structuredClone(base);
    edited.draft.lines[1].amount = 500_001;
    edited.draft.subtotal = 1_500_001;
    edited.draft.grandTotal = 1_650_001;
    edited.retypedGrandTotal = 1_650_001;
    edited.acks = [k12];
    const k18 = await commit(pdf, w.p1, edited);
    expect(issueCodes(k18, edited.acks)).toEqual(["K18", "K18"]);
    edited.acks.push(...(k18.ok && !k18.committed ? k18.issues.map((i) => i.ackCode!) : []));
    await committed(pdf, w.p1, edited);
    const row = await prisma.projectInvoicePdf.findUniqueOrThrow({ where: { id: pdf } });
    expect((row.reviewOverrides as { path: string }[]).map((o) => o.path)).toEqual(["subtotal", "grandTotal", "lines[1].amount"]);
  });

  it("chống trùng toàn công ty theo khóa chuẩn: có / không chữ số mẫu số, MST có gạch; không đọc được công trình kia thì không lộ link", async () => {
    as(EDITOR);
    const first = await seedExtractedPdf(w.p2);
    await committed(first, w.p2, payloadFor(extraction(), { supplierId: w.s1 }));
    // Cùng hóa đơn, viết khác: ký hiệu có chữ số mẫu số, số không có 0 đầu, MST có gạch.
    const same = extraction({ symbol: "1C26TAA", number: "123", sellerTaxCode: "0100-000-001" });
    as(CREATOR); // không đọc được P2
    const pdf = await seedExtractedPdf(w.p1, same);
    const k11 = (r: Awaited<ReturnType<typeof commit>>) => (r.ok && !r.committed ? r.issues.find((i) => i.code === "K11") : undefined);
    const res = await commit(pdf, w.p1, payloadFor(same, { supplierId: w.s1 }));
    expect(k11(res)?.level).toBe("block");
    expect(k11(res)?.message).toContain("ở một công trình khác");
    as(EDITOR); // đọc được P2 → nêu PDF đã ghi
    const res2 = await commit(pdf, w.p1, payloadFor(same, { supplierId: w.s1 }));
    expect(k11(res2)?.message).toContain(`PDF #${first}`);
    expect(await prisma.projectInvoiceLine.count({ where: { projectId: w.p1 } })).toBe(0);
  });

  it("hai lần ghi đồng thời cùng khóa ở hai công trình: chỉ một lần thành công", async () => {
    as(EDITOR);
    const a = await seedExtractedPdf(w.p1);
    const b = await seedExtractedPdf(w.p2);
    const results = await Promise.all([
      commit(a, w.p1, payloadFor(extraction(), { supplierId: w.s1 })),
      commit(b, w.p2, payloadFor(extraction(), { supplierId: w.s1 })),
    ]);
    expect(results.filter((r) => r.ok && r.committed)).toHaveLength(1);
    expect(await prisma.projectInvoicePdf.count({ where: { status: "committed" } })).toBe(1);
    expect(await prisma.projectInvoiceLine.count({ where: { deletedAt: null } })).toBe(2);
  });

  it("quyền: read không ghi; create ghi nhưng không hoàn tác; edit hoàn tác; PDF công trình khác báo không còn", async () => {
    const pdf = await seedExtractedPdf(w.p1);
    const payload = payloadFor(extraction(), { supplierId: w.s1 });
    as(READER);
    expect(await commit(pdf, w.p1, payload)).toEqual({ ok: false, message: NO_PERMISSION });
    expect(await discardInvoicePdf(pdf, w.p1)).toEqual({ ok: false, message: NO_PERMISSION });
    as(CREATOR);
    expect(await commit(pdf, w.p2, payload)).toEqual({ ok: false, message: PDF_GONE });
    await committed(pdf, w.p1, payload);
    expect(await undoInvoicePdf(pdf, w.p1)).toEqual({ ok: false, message: NO_PERMISSION });
    as(EDITOR);
    expect(await undoInvoicePdf(pdf, w.p2)).toEqual({ ok: false, message: PDF_GONE });
    expect((await undoInvoicePdf(pdf, w.p1)).ok).toBe(true);
  });
});
