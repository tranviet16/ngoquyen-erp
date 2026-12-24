/**
 * Integration test: báo giá NCC từ Hộp tệp AI vào trang Báo giá của NCC (Postgres tạm, kho tệp và spool thật, ACL thật,
 * phiên giả lập):
 *  - bảng Excel không khớp mẫu: AI phân loại được là báo giá NCC; xác nhận cần NCC và công trình đặt hàng; đọc chi
 *    tiết gửi bản CSV của cả workbook (kể cả dòng cuối, tổng, câu VAT);
 *  - ghi: vật tư có sẵn + vật tư mới (mã VTBG-0001…), giá trước VAT sau chiết khấu, ngày hiệu lực, ghi chú truy ngược,
 *    chứng từ báo giá của cặp NCC × công trình (số lượng đặt từng dòng), audit, bàn giao `price_quotes` qua CHECK, link
 *    trang Báo giá;
 *  - báo giá cùng ngày hiệu lực phải tick; hai dòng tạo cùng vật tư mới bị từ chối; lỗi ở một dòng (giá hoặc dòng chứng
 *    từ) rollback tất cả; tệp xác nhận không có công trình bị từ chối; module Vật tư – NCC / Dữ liệu nền tảng chưa mở bị
 *    từ chối; nhân viên bị từ chối;
 *  - nguồn gợi ý thuế suất (`lastVat`): báo giá Hộp tệp AI gần nhất của NCC, chỉ khi dòng đó có trong bàn giao của tệp;
 *    bỏ dòng đã xóa và dòng tự tạo từ phiếu ngày; ghi chú giả → không gợi ý; dòng nguồn sửa sau khi ghi (kể cả chỉ sửa
 *    ghi chú cho khớp giá) → `edited`, trang chỉ hiện chữ; giá bị sửa → `priceChanged`.
 * Số liệu bốn dòng lấy từ một báo giá thật; tên NCC là giả.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-price-quote-${process.pid}`;
  process.env.UPLOAD_DIR = `${base}/uploads`;
  process.env.AI_SPOOL_DIR = `${base}/spool`;
  return { base, spool: `${base}/spool` };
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
// Giả lập lỗi khi ghi dòng báo giá thứ n (sau khi vật tư mới và các dòng trước đã ghi trong transaction), hoặc dòng
// chứng từ thứ n (sau khi mọi dòng giá, chứng từ và các dòng chứng từ trước đã ghi).
const fault = vi.hoisted(() => ({ failOnQuote: 0, seen: 0, failOnLine: 0, linesSeen: 0 }));
vi.mock("@/lib/hop-tep-ai/quote-document-lines", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/hop-tep-ai/quote-document-lines")>();
  return {
    ...real,
    quoteDocumentLine: (...args: Parameters<typeof real.quoteDocumentLine>) => {
      fault.linesSeen++;
      if (fault.failOnLine > 0 && fault.linesSeen === fault.failOnLine) throw new Error("Lỗi ghi giả lập ở một dòng chứng từ");
      return real.quoteDocumentLine(...args);
    },
  };
});
vi.mock("@/lib/vat-tu-ncc/schemas", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/vat-tu-ncc/schemas")>();
  return {
    ...real,
    priceQuoteSchema: {
      parse: (input: unknown) => {
        fault.seen++;
        if (fault.failOnQuote > 0 && fault.seen === fault.failOnQuote) throw new Error("Lỗi ghi giả lập ở một dòng báo giá");
        return real.priceQuoteSchema.parse(input);
      },
    },
  };
});

import * as XLSX from "xlsx";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { NOT_OWNER_MESSAGE } from "@/lib/ai-spool/ai-read-mode";
import { commitPriceQuote, confirmInboxItem, keepAsSummary, listInboxItems, requestInboxRead, syncInboxJobs } from "@/lib/hop-tep-ai/inbox-service";
import { HANDOFF_STALE } from "@/lib/hop-tep-ai/handoff-tx";
import { XLSX_MIME } from "@/lib/hop-tep-ai/inbox-types";
import { MASTER_DATA_MODULE_CLOSED, PRICE_QUOTE_MODULE_CLOSED, PRICE_QUOTE_PROJECT_MISSING } from "@/lib/hop-tep-ai/price-quote-commit";
import { getPriceQuoteReview, SUPPLIER_GONE, type PriceQuoteReviewModel } from "@/lib/hop-tep-ai/price-quote-review-data";
import { PRICE_QUOTE_PROMPT_VERSION } from "@/lib/hop-tep-ai/extract/price-quote-extract-prompt";
import type { PriceQuoteExtraction } from "@/lib/hop-tep-ai/extract/price-quote-extract-schema";
import { lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import { updatePriceQuote } from "@/lib/vat-tu-ncc/price-quote-service";
import { vatSuggestion } from "@/lib/hop-tep-ai/price-quote-vat-suggestion";
import {
  OK_STDOUT, OWNER, STAFF, as, classification, fileOf, inboxAudits, inboxRow, jobOf, makeProposed, pngBytes, readTokenFor,
  seedInboxWorld, upload, waitForAdvisoryWaiter, workerPublishes, type InboxWorld,
} from "@/test/helpers/hop-tep-ai-world";

const DATE = "2026-11-23";
const REAL_LINES = [
  { name: "Ống PVC Đk 110 class 1", unit: "m", quantity: "360", unitPrice: "95,148", amount: "34,253,280", discountPercent: "18.0", amountAfterDiscount: "28,087,690", note: null },
  { name: "Thanh ty treo 8", unit: "m", quantity: "210", unitPrice: "15,312", amount: "3,215,520", discountPercent: "0.0", amountAfterDiscount: "3,215,520", note: null },
  { name: "Ống PPR ĐK 25 PN20", unit: "m", quantity: "240", unitPrice: "38,016", amount: "9,123,840", discountPercent: "28.0", amountAfterDiscount: "6,569,165", note: null },
  { name: "Đầu bịt ren ĐK 21", unit: "Cái", quantity: "450", unitPrice: "756", amount: "340,200", discountPercent: "18.0", amountAfterDiscount: "278,964", note: null },
];

function extraction(over: Partial<PriceQuoteExtraction> = {}): PriceQuoteExtraction {
  return {
    quoteDate: "Ngày 23 tháng 11 năm 2026 ( 11:07)", quoteNumber: null, supplierName: "Xi măng Phương Minh", supplierTaxCode: "0100000001",
    vatIncluded: "yes", vatRate: null, total: "38,151,339", lines: REAL_LINES, warnings: [],
    ...over,
  };
}

/** Bảng báo giá như tệp thật: 9 dòng đầu trang, 52 dòng hàng, tổng, câu VAT, ký tên (67 dòng). */
function quoteWorkbook(tag = String(Math.random())): Buffer {
  const header = [
    ["CÔNG TY VẬT TƯ ÁNH DƯƠNG"], [`Mã ${tag}`], ["Mã số thuế: 0100000001"], ["Điện thoại"], ["PHIẾU BÁO GIÁ"],
    ["Ngày 23 tháng 11 năm 2026 ( 11:07)"], ["Kính gửi: Công ty xây dựng"], ["Người liên hệ"],
    ["STT", "", "Tên sản phẩm", "", "ĐVT", "SL", "Đơn giá", "Thành tiền", "%CK", "Tiền CK", "T.Tiền SCK"],
  ];
  const lines = Array.from({ length: 52 }, (_, i) => {
    const l = REAL_LINES[i % REAL_LINES.length];
    return [i + 1, "", `${l.name} (${i + 1})`, "", l.unit, l.quantity, l.unitPrice, l.amount, l.discountPercent, "", l.amountAfterDiscount];
  });
  const footer = [["TỔNG CỘNG", "", "", "", "", "", "", "", "", "", "235,743,017"], ["Giá trên đã bao gồm VAT"], ["Trân trọng"], ["Người lập", "", "Giám đốc"], ["Ký tên"], ["Đóng dấu"]];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([...header, ...lines, ...footer]), "Báo giá");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const quotePayload = (pvc: number, over: Record<string, unknown> = {}) => ({
  effectiveFrom: DATE,
  vat: { included: true, rate: 8 },
  lines: [
    { lineIndex: 0, unitPrice: "72242", item: { mode: "existing", itemId: pvc, unitConfirmed: false } },
    { lineIndex: 1, unitPrice: "14178", item: { mode: "new", name: "Thanh ty treo 8", unit: "m" } },
    { lineIndex: 2, unitPrice: "25344", item: { mode: "new", name: "Ống PPR ĐK 25 PN20", unit: "m" } },
    { lineIndex: 3, unitPrice: "574", item: { mode: "new", name: "Đầu bịt ren ĐK 21", unit: "Cái" } },
  ],
  acks: [] as string[],
  ...over,
});

const quotes = (w: InboxWorld) => prisma.supplierPriceQuote.findMany({ where: { supplierId: w.s1, deletedAt: null }, orderBy: { id: "asc" } });
const quoteItems = () => prisma.item.findMany({ where: { code: { startsWith: "VTBG-" } }, orderBy: { code: "asc" } });
const documents = () => prisma.supplierQuoteDocument.findMany({ include: { lines: { orderBy: { lineIndex: "asc" } } }, orderBy: { id: "asc" } });
const queueDir = (job: string) => join(h.spool, "queue", job);

async function reviewOf(id: number): Promise<PriceQuoteReviewModel> {
  const review = await getPriceQuoteReview(id);
  if (review === null || review === SUPPLIER_GONE) throw new Error(`không dựng được trang duyệt: ${review}`);
  return review;
}

/** Ảnh báo giá đã qua phân loại, xác nhận (NCC s1, công trình p1) và đọc chi tiết xong. */
async function extractedQuote(w: InboxWorld, x: PriceQuoteExtraction = extraction()): Promise<number> {
  as(STAFF);
  const { id } = await upload(fileOf(pngBytes(), "bao-gia.png", "image/png"));
  await makeProposed(id, w, classification({ docType: "price_quote" }));
  as(OWNER);
  expect(await confirmInboxItem(id, { docType: "price_quote", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 }))
    .toMatchObject({ ok: true, outcome: { kind: "detail_read" } });
  workerPublishes(h.spool, await jobOf(id), OK_STDOUT(x));
  expect(await syncInboxJobs()).toMatchObject({ ok: true });
  expect(await inboxRow(id)).toMatchObject({ status: "extracted" });
  return id;
}

describe("Hộp tệp AI — báo giá NCC (integration)", () => {
  let w: InboxWorld;
  let pvc: number;
  beforeEach(async () => {
    fault.failOnQuote = 0;
    fault.seen = 0;
    fault.failOnLine = 0;
    fault.linesSeen = 0;
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(join(h.spool, "queue"), { recursive: true });
    await truncateAll();
    w = await seedInboxWorld();
    pvc = (await prisma.item.create({ data: { code: "VT-PVC110", name: "Ống PVC Đk 110 class 1", unit: "m", type: "material" } })).id;
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  it("Excel không khớp mẫu: AI phân loại là báo giá NCC; xác nhận cần NCC và công trình; đọc chi tiết gửi cả workbook", async () => {
    // Vật tư giống tên nhưng khác ĐVT: dòng đó không được mặc định "Tạo vật tư mới".
    const fitting = (await prisma.item.create({ data: { code: "VT-DB21", name: "Đầu bịt ren ĐK 21", unit: "Bộ", type: "material" } })).id;
    as(STAFF);
    const { id } = await upload(fileOf(quoteWorkbook(), "bao-gia.xlsx", XLSX_MIME));
    as(OWNER);
    expect(await requestInboxRead([id])).toEqual({ ok: true, results: [{ id, queued: true }] });
    const classifyJob = await jobOf(id);
    expect(JSON.parse(readFileSync(join(queueDir(classifyJob), "job.json"), "utf8"))).toMatchObject({ promptVersion: "hop-tep-ai-classify-v3" });
    // Bản tóm tắt để phân loại chỉ gồm 60 dòng đầu: không thấy dòng 52, tổng, câu VAT.
    expect(readFileSync(join(queueDir(classifyJob), "tai-lieu.csv"), "utf8")).not.toContain("Giá trên đã bao gồm VAT");
    workerPublishes(h.spool, classifyJob, OK_STDOUT(classification({ docType: "price_quote" })));
    expect(await syncInboxJobs()).toMatchObject({ ok: true, processed: 1 });
    expect((await inboxRow(id)).proposal).toMatchObject({ docType: "price_quote", counterparty: { role: "supplier", suggestedId: w.s1 } });

    expect(await confirmInboxItem(id, { docType: "price_quote", projectId: null, counterpartyRole: "supplier", counterpartyId: w.s1 }))
      .toEqual({ ok: false, message: "Báo giá cần chọn công trình đặt hàng (để so với thực nhập)" });
    expect(await confirmInboxItem(id, { docType: "price_quote", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: null }))
      .toEqual({ ok: false, message: "Báo giá cần chọn nhà cung cấp trong danh mục" });
    expect(await confirmInboxItem(id, { docType: "price_quote", projectId: w.p1, counterpartyRole: "none", counterpartyId: null }))
      .toEqual({ ok: false, message: "Báo giá cần chọn nhà cung cấp trong danh mục" });
    expect(await confirmInboxItem(id, { docType: "delivery_slip", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 }))
      .toEqual({ ok: false, message: "Tệp Excel chỉ chuyển sang màn import, ghi báo giá NCC hoặc giữ như văn bản khác" });
    expect(await confirmInboxItem(id, { docType: "price_quote", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 }))
      .toEqual({ ok: true, outcome: { kind: "detail_read" } });
    expect(await inboxRow(id)).toMatchObject({
      status: "extracting", stage: "extract", confirmed: { docType: "price_quote", projectId: w.p1, counterparty: { role: "supplier", id: w.s1 } },
    });

    const job = await jobOf(id);
    expect(readdirSync(queueDir(job)).sort()).toEqual(["job.json", "tai-lieu.csv"]);
    const jobJson = JSON.parse(readFileSync(join(queueDir(job), "job.json"), "utf8"));
    expect(jobJson).toMatchObject({ kind: "inbox", model: "opus", promptVersion: PRICE_QUOTE_PROMPT_VERSION, document: "tai-lieu.csv" });
    expect(jobJson.prompt).toContain("### Sheet:");
    expect(jobJson.prompt).not.toContain("chỉ gồm phần đầu của workbook");
    const csv = readFileSync(join(queueDir(job), "tai-lieu.csv"), "utf8");
    expect(csv).toContain("Đầu bịt ren ĐK 21 (52)");
    expect(csv).toContain("TỔNG CỘNG");
    expect(csv).toContain("Giá trên đã bao gồm VAT");
    // Bản CSV có bị cắt không được ghi một lần lúc xếp việc; trang duyệt đọc lại từ đó, không đọc lại workbook.
    expect((await inboxAudits(id, "ai_read_request")).map((a) => a.afterJson))
      .toContainEqual(expect.objectContaining({ stage: "extract", job, excelTruncated: false }));

    workerPublishes(h.spool, job, OK_STDOUT(extraction()));
    expect(await syncInboxJobs()).toMatchObject({ ok: true, processed: 1 });
    const review = await reviewOf(id);
    expect(review).toMatchObject({ supplier: { id: w.s1 }, excelTruncated: false, draft: { effectiveDate: DATE, vatIncluded: "yes", printedTotal: 38_151_339 } });
    expect(review.draft.warnings.some((w) => w.includes("Excel"))).toBe(false);
    expect(review.draft.lines.map((l) => [l.item, l.candidates])).toEqual([
      [{ mode: "existing", itemId: pvc }, [pvc]],
      [{ mode: "new", name: "Thanh ty treo 8", unit: "m" }, []],
      [{ mode: "new", name: "Ống PPR ĐK 25 PN20", unit: "m" }, []],
      [{ mode: "existing", itemId: null }, [fitting]],
    ]);
  });

  it("vật tư có sẵn khác ĐVT in: server chặn tới khi tick đã đổi giá về ĐVT danh mục", async () => {
    const fitting = (await prisma.item.create({ data: { code: "VT-DB21", name: "Đầu bịt ren ĐK 21", unit: "Bộ", type: "material" } })).id;
    const id = await extractedQuote(w);
    const line = { lineIndex: 3, unitPrice: "6000", item: { mode: "existing", itemId: fitting, unitConfirmed: false } };
    expect(await commitPriceQuote(id, quotePayload(pvc, { lines: [line] })))
      .toEqual({ ok: false, message: "Dòng 4: ĐVT in «Cái» khác ĐVT danh mục «Bộ» — đổi giá ghi về giá theo «Bộ» rồi tick xác nhận" });
    expect(await quotes(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    // Dòng cùng ĐVT với vật tư có sẵn không cần tick.
    const sameUnit = { lineIndex: 0, unitPrice: "72242", item: { mode: "existing", itemId: pvc, unitConfirmed: false } };
    const confirmed = { ...line, item: { ...line.item, unitConfirmed: true } };
    expect(await commitPriceQuote(id, quotePayload(pvc, { lines: [sameUnit, confirmed] }))).toMatchObject({ ok: true, committed: true });
    expect((await quotes(w)).map((q) => [q.itemId, q.unitPrice.toString()])).toEqual([[pvc, "72242"], [fitting, "6000"]]);
  });

  it("NCC bị xóa sau khi xác nhận: trang duyệt báo rõ thay vì hiện form; ghi bị từ chối", async () => {
    const id = await extractedQuote(w);
    await prisma.supplier.update({ where: { id: w.s1 }, data: { deletedAt: new Date() } });
    expect(await getPriceQuoteReview(id)).toBe(SUPPLIER_GONE);
    expect(await commitPriceQuote(id, quotePayload(pvc))).toEqual({ ok: false, message: "NCC đã chọn không còn trong danh mục — bỏ tệp rồi tải lại" });
    expect(await quotes(w)).toHaveLength(0);
  });

  it("báo giá cùng ngày ghi chen dưới khóa NCC: trả danh sách mới để tick, không ghi gì; tick rồi thì ghi được", async () => {
    const id = await extractedQuote(w);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let holding!: () => void;
    const held = new Promise<void>((r) => { holding = r; });
    // Một lần nhập tay giữ khóa NCC và ghi báo giá cùng ngày (chưa commit) trong lúc hộp tệp đang ghi.
    const manual = prisma.$transaction(async (tx) => {
      await lockSuppliers(tx, [w.s1]);
      const created = await tx.supplierPriceQuote.create({
        data: { supplierId: w.s1, itemId: pvc, unitPrice: 70_000, effectiveFrom: new Date(`${DATE}T00:00:00Z`) },
      });
      holding();
      await gate;
      return created.id;
    }, { timeout: 30_000 });
    await held;
    const commit = commitPriceQuote(id, quotePayload(pvc));
    await waitForAdvisoryWaiter();
    release();
    const sameDay = await manual;
    expect(await commit).toEqual({
      ok: true, committed: false,
      duplicates: [{ key: `quote:${sameDay}`, quoteId: sameDay, itemId: pvc, lineIndexes: [0], unitPrice: "70000", note: null }],
    });
    expect(await quoteItems()).toHaveLength(0);
    expect(await quotes(w)).toHaveLength(1);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });

    expect(await commitPriceQuote(id, quotePayload(pvc, { acks: [`quote:${sameDay}`] }))).toMatchObject({ ok: true, committed: true });
    expect(await quotes(w)).toHaveLength(5);
  }, 60_000);

  it("ghi: vật tư có sẵn + vật tư mới VTBG-…, giá trước VAT sau CK, ngày hiệu lực, ghi chú, audit, bàn giao price_quotes", async () => {
    const id = await extractedQuote(w);
    const res = await commitPriceQuote(id, quotePayload(pvc));
    expect(res).toMatchObject({ ok: true, committed: true, supplierId: w.s1 });
    if (!res.ok || !res.committed) return;

    const created = await quoteItems();
    expect(created.map((i) => [i.code, i.name, i.unit, i.type])).toEqual([
      ["VTBG-0001", "Thanh ty treo 8", "m", "material"],
      ["VTBG-0002", "Ống PPR ĐK 25 PN20", "m", "material"],
      ["VTBG-0003", "Đầu bịt ren ĐK 21", "Cái", "material"],
    ]);
    expect(res.createdItemIds).toEqual(created.map((i) => i.id));

    const rows = await quotes(w);
    expect(rows.map((q) => [q.itemId, q.unitPrice.toString()])).toEqual([
      [pvc, "72242"], [created[0].id, "14178"], [created[1].id, "25344"], [created[2].id, "574"],
    ]);
    expect(rows.every((q) => q.effectiveFrom.toISOString() === `${DATE}T00:00:00.000Z` && q.sourceDeliveryId === null)).toBe(true);
    expect(rows[0].note).toBe(`Hộp tệp AI #${id}: Ống PVC Đk 110 class 1 — giá in 95.148, CK 18%, đã gồm VAT 8%`);
    expect(rows[1].note).toBe(`Hộp tệp AI #${id}: Thanh ty treo 8 — giá in 15.312, CK 0%, đã gồm VAT 8%`);
    expect(res.quoteIds).toEqual(rows.map((q) => q.id));
    expect(await prisma.auditLog.count({ where: { tableName: "Item", action: "create", recordId: { in: res.createdItemIds.map(String) } } })).toBe(3);
    expect(await prisma.auditLog.count({ where: { tableName: "SupplierPriceQuote", action: "create", recordId: { in: res.quoteIds.map(String) } } })).toBe(4);

    // Chứng từ báo giá của cặp NCC × công trình: một dòng mỗi dòng giá, số lượng in, ĐVT in, vị trí trong kết quả đọc.
    const [doc] = await documents();
    expect(doc).toMatchObject({ supplierId: w.s1, projectId: w.p1, quoteNumber: null, inboxFileId: id, deletedAt: null, note: null });
    expect(doc.quoteDate.toISOString()).toBe(`${DATE}T00:00:00.000Z`);
    expect(doc.lines.map((l) => [l.lineIndex, l.itemId, l.priceQuoteId, l.printedName, l.quantity?.toString() ?? null, l.unit])).toEqual([
      [0, pvc, res.quoteIds[0], "Ống PVC Đk 110 class 1", "360", "m"],
      [1, created[0].id, res.quoteIds[1], "Thanh ty treo 8", "210", "m"],
      [2, created[1].id, res.quoteIds[2], "Ống PPR ĐK 25 PN20", "240", "m"],
      [3, created[2].id, res.quoteIds[3], "Đầu bịt ren ĐK 21", "450", "Cái"],
    ]);
    expect(await prisma.auditLog.count({ where: { tableName: "SupplierQuoteDocument", action: "create", recordId: String(doc.id) } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { tableName: "SupplierQuoteLine", action: "create", recordId: { in: doc.lines.map((l) => String(l.id)) } } })).toBe(4);

    expect(await inboxRow(id)).toMatchObject({
      status: "handed_off", handoffKind: "price_quotes",
      handoff: {
        kind: "price_quotes", supplierId: w.s1, projectId: w.p1, effectiveFrom: DATE, documentId: doc.id,
        quoteIds: res.quoteIds, lineIndexes: [0, 1, 2, 3], createdItemIds: res.createdItemIds,
      },
    });
    expect((await listInboxItems()).items.find((i) => i.id === id)).toMatchObject({ targetHref: `/vat-tu-ncc/${w.s1}/bao-gia` });
    expect(await commitPriceQuote(id, quotePayload(pvc))).toEqual({ ok: false, message: HANDOFF_STALE });

    // Báo giá sau tiếp tục dãy mã.
    const second = await extractedQuote(w, extraction({ lines: [REAL_LINES[0]] }));
    const next = await commitPriceQuote(second, quotePayload(pvc, {
      effectiveFrom: "2026-12-01", vat: { included: false },
      lines: [{ lineIndex: 0, unitPrice: "78021", item: { mode: "new", name: "Ống PVC Đk 110 class 2", unit: "m" } }],
    }));
    expect(next).toMatchObject({ ok: true, committed: true });
    expect((await quoteItems()).map((i) => i.code)).toEqual(["VTBG-0001", "VTBG-0002", "VTBG-0003", "VTBG-0004"]);
    expect((await quotes(w)).at(-1)?.note).toBe(`Hộp tệp AI #${second}: Ống PVC Đk 110 class 1 — giá in 95.148, CK 18%, chưa gồm VAT`);
  });

  it("báo giá cùng NCC, vật tư, ngày hiệu lực: chưa tick thì không ghi gì; tick rồi thì ghi được", async () => {
    const sameDay = await prisma.supplierPriceQuote.create({
      data: { supplierId: w.s1, itemId: pvc, unitPrice: 70_000, effectiveFrom: new Date(`${DATE}T00:00:00Z`), note: "nhập tay" },
    });
    await prisma.supplierPriceQuote.create({ data: { supplierId: w.s1, itemId: pvc, unitPrice: 69_000, effectiveFrom: new Date("2026-11-01T00:00:00Z") } });
    const id = await extractedQuote(w);
    const first = await commitPriceQuote(id, quotePayload(pvc));
    expect(first).toEqual({
      ok: true, committed: false,
      duplicates: [{ key: `quote:${sameDay.id}`, quoteId: sameDay.id, itemId: pvc, lineIndexes: [0], unitPrice: "70000", note: "nhập tay" }],
    });
    expect(await quoteItems()).toHaveLength(0);
    expect(await quotes(w)).toHaveLength(2);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });

    expect(await commitPriceQuote(id, quotePayload(pvc, { acks: [`quote:${sameDay.id}`] }))).toMatchObject({ ok: true, committed: true });
    expect(await quotes(w)).toHaveLength(6);
  });

  it("hai dòng tạo cùng một vật tư mới (trùng tên và ĐVT) bị từ chối, không ghi gì", async () => {
    const id = await extractedQuote(w);
    const payload = quotePayload(pvc, {
      lines: [
        { lineIndex: 1, unitPrice: "14178", item: { mode: "new", name: "Thanh ty treo 8", unit: "m" } },
        { lineIndex: 2, unitPrice: "25344", item: { mode: "new", name: "thanh  ty treo 8", unit: "M" } },
      ],
    });
    expect(await commitPriceQuote(id, payload)).toEqual({ ok: false, message: "Dòng 2, 3 cùng tạo một vật tư mới (trùng tên và ĐVT) — mỗi vật tư một dòng" });
    expect(await quoteItems()).toHaveLength(0);
    expect(await quotes(w)).toHaveLength(0);
  });

  it("lỗi ở một dòng: rollback cả vật tư mới, báo giá lẫn bàn giao; có audit commit_failed; ghi lại được", async () => {
    const id = await extractedQuote(w);
    fault.failOnQuote = 2;
    expect(await commitPriceQuote(id, quotePayload(pvc))).toEqual({ ok: false, message: "Lỗi ghi giả lập ở một dòng báo giá" });
    expect(await quoteItems()).toHaveLength(0);
    expect(await quotes(w)).toHaveLength(0);
    expect(await documents()).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null, handoffKind: null });
    expect(await inboxAudits(id, "commit_failed")).toHaveLength(1);

    fault.failOnQuote = 0;
    expect(await commitPriceQuote(id, quotePayload(pvc))).toMatchObject({ ok: true, committed: true });
    expect((await quoteItems()).map((i) => i.code)).toEqual(["VTBG-0001", "VTBG-0002", "VTBG-0003"]);
    expect((await documents()).map((d) => d.lines.length)).toEqual([4]);
  });

  it("lỗi ở một dòng chứng từ: rollback chứng từ, các dòng chứng từ, báo giá, vật tư mới lẫn bàn giao", async () => {
    const id = await extractedQuote(w);
    fault.failOnLine = 3;
    expect(await commitPriceQuote(id, quotePayload(pvc))).toEqual({ ok: false, message: "Lỗi ghi giả lập ở một dòng chứng từ" });
    expect(await documents()).toHaveLength(0);
    expect(await prisma.supplierQuoteLine.count()).toBe(0);
    expect(await quotes(w)).toHaveLength(0);
    expect(await quoteItems()).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null, handoffKind: null });
  });

  it("chứng từ: SL không đọc được → null, ĐVT không in → null, số báo giá in được giữ", async () => {
    const lines = [
      { ...REAL_LINES[0], quantity: "khoảng 50" },
      { ...REAL_LINES[1], unit: null, quantity: "12.5" },
    ];
    const id = await extractedQuote(w, extraction({ quoteNumber: " BG-2311 ", lines }));
    const payload = quotePayload(pvc, { lines: quotePayload(pvc).lines.slice(0, 2) });
    expect(await commitPriceQuote(id, payload)).toMatchObject({ ok: true, committed: true });
    const [doc] = await documents();
    expect(doc.quoteNumber).toBe("BG-2311");
    expect(doc.lines.map((l) => [l.lineIndex, l.quantity?.toString() ?? null, l.unit])).toEqual([[0, null, "m"], [1, "12.5", null]]);
  });

  it("tệp xác nhận báo giá không có công trình (trước khi bắt buộc): ghi bị từ chối, không ghi gì", async () => {
    const id = await extractedQuote(w);
    const row = await inboxRow(id);
    await prisma.aiInboxFile.update({ where: { id }, data: { confirmed: { ...(row.confirmed as Record<string, unknown>), projectId: null } } });
    expect(await commitPriceQuote(id, quotePayload(pvc))).toEqual({ ok: false, message: PRICE_QUOTE_PROJECT_MISSING });
    expect(await quotes(w)).toHaveLength(0);
    expect(await documents()).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
  });

  it("module Vật tư – NCC chưa mở; module Dữ liệu nền tảng chưa mở khi tạo vật tư mới; nhân viên bị từ chối", async () => {
    const id = await extractedQuote(w);
    await prisma.moduleAvailability.update({ where: { moduleKey: "vat-tu-ncc" }, data: { status: "development" } });
    expect(await commitPriceQuote(id, quotePayload(pvc))).toEqual({ ok: false, message: PRICE_QUOTE_MODULE_CLOSED });
    await prisma.moduleAvailability.update({ where: { moduleKey: "vat-tu-ncc" }, data: { status: "ready" } });

    await prisma.moduleAvailability.update({ where: { moduleKey: "master-data" }, data: { status: "development" } });
    expect(await commitPriceQuote(id, quotePayload(pvc))).toEqual({ ok: false, message: MASTER_DATA_MODULE_CLOSED });
    as(STAFF);
    expect(await commitPriceQuote(id, quotePayload(pvc))).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(await quotes(w)).toHaveLength(0);
    expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    expect(await inboxAudits(id, "commit_failed")).toHaveLength(0); // từ chối trước khi mở khung bàn giao

    // Chỉ gán vật tư có sẵn thì không cần module Dữ liệu nền tảng.
    as(OWNER);
    const onlyExisting = quotePayload(pvc, { lines: [quotePayload(pvc).lines[0]] });
    expect(await commitPriceQuote(id, onlyExisting)).toMatchObject({ ok: true, committed: true, createdItemIds: [] });
    expect(await quotes(w)).toHaveLength(1);
  });

  it("gợi ý thuế suất: báo giá Hộp tệp AI gần nhất của NCC, chỉ khi có trong bàn giao; dòng sửa sau khi ghi thì đánh dấu", async () => {
    const first = await extractedQuote(w);
    expect((await reviewOf(first)).lastVat).toBeNull(); // NCC chưa có báo giá Hộp tệp AI nào
    const res = await commitPriceQuote(first, quotePayload(pvc));
    expect(res).toMatchObject({ ok: true, committed: true });
    if (!res.ok || !res.committed) return;

    // Dòng ghi sau cùng của tệp trước: «Đầu bịt ren ĐK 21», giá in 756, CK 18 %, VAT 8 % → lưu 574.
    const next = await extractedQuote(w);
    const fromFirst = {
      inboxItemId: first, printedPrice: 756, discount: 18, vat: { included: true, rate: 8 }, effectiveFrom: DATE, edited: false, priceChanged: false,
    } as const;
    // Vừa ghi: createdAt = updatedAt (cùng một lần ghi) — nguồn tin được, trang hiện nút một chạm.
    expect((await reviewOf(next)).lastVat).toEqual(fromFirst);
    expect(vatSuggestion(fromFirst, DATE, DATE)).toMatchObject({ kind: "offer", rate: 8 });

    const at = new Date("2026-12-01T00:00:00Z");
    // Dòng Hộp tệp AI mới hơn đã xóa và dòng tự tạo từ phiếu ngày mới hơn: bỏ qua.
    await prisma.supplierPriceQuote.create({
      data: { supplierId: w.s1, itemId: pvc, unitPrice: 1, effectiveFrom: at, note: `Hộp tệp AI #${first}: X — giá in 1, CK 0%, đã gồm VAT 10%`, deletedAt: new Date() },
    });
    await prisma.supplierPriceQuote.create({ data: { supplierId: w.s1, itemId: pvc, unitPrice: 2, effectiveFrom: at, note: "Tự tạo từ phiếu ngày #5" } });
    expect((await reviewOf(next)).lastVat).toEqual(fromFirst);

    // Ghi chú giả nhập tay (không có trong bàn giao của tệp nào) mới hơn: không gợi ý, không lùi về dòng cũ.
    const forged = await prisma.supplierPriceQuote.create({
      data: { supplierId: w.s1, itemId: pvc, unitPrice: 3, effectiveFrom: at, note: `Hộp tệp AI #${first}: Đầu bịt ren ĐK 21 — giá in 756, CK 18%, đã gồm VAT 0%` },
    });
    expect((await reviewOf(next)).lastVat).toBeNull();
    await prisma.supplierPriceQuote.update({ where: { id: forged.id }, data: { deletedAt: new Date() } });

    // Sửa ghi chú dòng nguồn thật ở trang Báo giá cho khớp giá lưu (VAT 0 %, giá in = 574): giá vẫn khớp ghi chú, nhưng
    // dòng đã sửa sau khi ghi → `edited`, trang chỉ hiện chữ, không nút.
    const source = res.quoteIds[3];
    const sourceRow = await prisma.supplierPriceQuote.findUniqueOrThrow({ where: { id: source } });
    as(OWNER);
    const rewritten = `Hộp tệp AI #${first}: Đầu bịt ren ĐK 21 — giá in 574, CK 0%, đã gồm VAT 0%`;
    await updatePriceQuote(source, { supplierId: w.s1, itemId: sourceRow.itemId, unitPrice: 574, effectiveFrom: DATE, note: rewritten });
    const afterNoteEdit = (await reviewOf(next)).lastVat;
    expect(afterNoteEdit).toEqual({ ...fromFirst, printedPrice: 574, discount: 0, vat: { included: true, rate: 0 }, edited: true });
    expect(vatSuggestion(afterNoteEdit, DATE, DATE)).toMatchObject({ kind: "info" });

    // Sửa giá dòng nguồn mà giữ ghi chú gốc: vừa `edited` vừa `priceChanged`.
    await updatePriceQuote(source, { supplierId: w.s1, itemId: sourceRow.itemId, unitPrice: 562, effectiveFrom: DATE, note: sourceRow.note ?? undefined });
    expect((await reviewOf(next)).lastVat).toEqual({ ...fromFirst, edited: true, priceChanged: true });
  });

  it("không ghi giá nào: giữ dạng chỉ tóm tắt", async () => {
    const id = await extractedQuote(w);
    expect(await keepAsSummary(id, await readTokenFor(id))).toEqual({ ok: true });
    expect(await inboxRow(id)).toMatchObject({ status: "handed_off", handoffKind: "summary_only" });
    expect(await quotes(w)).toHaveLength(0);
  });
});
