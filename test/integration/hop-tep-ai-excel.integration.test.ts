/**
 * Integration test: tệp Excel trong Hộp tệp AI (Postgres tạm, kho tệp và spool thật, ACL thật, phiên giả lập).
 *  - nhận diện mẫu chỉ khi chủ thao tác, không tốn lượt AI, không tạo việc AI; nhân viên không gọi được;
 *  - khớp mẫu → xác nhận tạo `ImportRun` ở `preview`, chưa có dòng nghiệp vụ; hai lần xác nhận song song chỉ tạo
 *    một run; mẫu cố định công trình chặn chọn dự án khác;
 *  - không khớp mẫu → cho AI đọc bản tóm tắt CSV, kết quả chỉ là văn bản khác (hoặc báo giá NCC); tệp khớp mẫu không cho AI đọc;
 *  - zip không qua kiểm tra → "không đọc được" kèm lý do.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-excel-${process.pid}`;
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
// Giả lập bước xem trước hỏng SAU KHI đã tạo run (vd. review của adapter ném) để kiểm việc dọn run mồ côi.
const previewFault = vi.hoisted(() => ({ afterCreate: false }));
vi.mock("@/lib/import/import-preview", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/import/import-preview")>();
  return {
    ...real,
    previewImport: async (...args: Parameters<typeof real.previewImport>) => {
      const result = await real.previewImport(...args);
      if (previewFault.afterCreate) throw new Error("review của adapter hỏng (giả lập)");
      return result;
    },
  };
});

import * as XLSX from "xlsx";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { NOT_OWNER_MESSAGE } from "@/lib/ai-spool/ai-read-mode";
import { findImportRunIdsWithData } from "@/lib/import/import-engine";
import { confirmInboxItem, detectExcelTemplates, listInboxItems, requestInboxRead, saveToProjectRecords, syncInboxJobs } from "@/lib/hop-tep-ai/inbox-service";
import { EXCEL_NO_TEMPLATE, XLSX_MIME } from "@/lib/hop-tep-ai/inbox-types";
import {
  OK_STDOUT, OWNER, STAFF, as, classification, fileOf, inboxAudits, inboxRow, jobOf, pdfBytes, seedInboxWorld, upload, workerPublishes, xlsxBytes,
  type InboxWorld,
} from "@/test/helpers/hop-tep-ai-world";

function wbBuffer(sheets: Record<string, unknown[][]>): Buffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const laborWorkbook = (tag = String(Math.random())) => wbBuffer({
  "Nhập Liệu": [
    ["BẢNG NHẬP LIỆU CÔNG NỢ"], [tag],
    ["Ngày GD", "Loại GD", "Chủ Thể", "Đội Thi Công", "Dự Án / Công Trình", "Hạng Mục", "Tổng TT (VND)", "Tổng HĐ (VND)", "Số HĐ", "Nội dung"],
    ["01/11/2026", "Lấy hàng", "Công ty Ngô Quyền", "Đội anh Hải", "Trường mầm non", "Móng", "1000000", "0", "", "tạm ứng"],
  ],
});
const balanceWorkbook = () => wbBuffer({
  "Bảng vật tư theo dự toán": [
    ["CÔNG TY CP XÂY DỰNG NGÔ QUYỀN"], [""], ["BẢNG CÂN ĐỐI VẬT TƯ"], ["Công trình: Mầm non"], ["HM: Kết cấu khối nhà xây mới"],
    ["STT", "Tên vật tư", "ĐV", "Dự Toán", "", "", "Hoá đơn", "", "", "Còn phải nhập", "", "", "Số HĐ"],
    ["I", "Vật liệu"], ["1", "Cát vàng", "m3", "10", "500,000", "5,000,000", "10", "500,000", "5,000,000"],
  ],
});
const strangeWorkbook = () => wbBuffer({ "Danh sách": [["Họ tên", "Số điện thoại", "Ghi chú, khác"], ["Anh A", "0900", "x"]] });

const xlsxFile = (buf: Buffer, name = "bang.xlsx") => fileOf(buf, name, XLSX_MIME);
const queueJobs = () => { try { return readdirSync(join(h.spool, "queue")).filter((n) => !n.startsWith(".")); } catch { return []; } };

async function uploadedBy(user: string, buf: Buffer, name?: string): Promise<number> {
  as(user);
  const { id } = await upload(xlsxFile(buf, name));
  as(OWNER);
  return id;
}

describe("Hộp tệp AI — Excel theo mẫu import (integration)", () => {
  let w: InboxWorld;
  beforeEach(async () => {
    previewFault.afterCreate = false;
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(h.spool, { recursive: true });
    await truncateAll();
    w = await seedInboxWorld();
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  it("nhận diện mẫu: chỉ chủ gọi; khớp mẫu → chờ xác nhận, không tốn lượt AI, không có việc AI; audit excel_detect", async () => {
    const id = await uploadedBy(STAFF, laborWorkbook());
    as(STAFF);
    expect(await detectExcelTemplates([id])).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    as(OWNER);
    expect(await detectExcelTemplates([id])).toEqual({ ok: true, results: [{ id, result: "matched" }] });
    const row = await inboxRow(id);
    expect(row).toMatchObject({ status: "proposed", readAttempts: 0, readStartedAt: null });
    expect(row.proposal).toMatchObject({ docType: "import_excel", excel: { matches: [{ adapter: "cong-no-nhan-cong", warning: expect.stringContaining("có thể tạo") }] } });
    expect(queueJobs()).toEqual([]);
    expect((await inboxAudits(id, "excel_detect")).map((a) => a.afterJson)).toEqual([{ kind: "matched", adapters: ["cong-no-nhan-cong"] }]);
    expect(await detectExcelTemplates([id])).toMatchObject({ ok: true, results: [{ id, result: "error", message: "Tệp này đã được nhận diện" }] });
  });

  it("xác nhận theo mẫu: tạo ImportRun ở preview, chưa có dòng nghiệp vụ, link tới màn import; hai lần song song chỉ một run", async () => {
    const id = await uploadedBy(STAFF, laborWorkbook());
    await detectExcelTemplates([id]);
    const payload = { docType: "import_excel", projectId: null, counterpartyRole: "none", counterpartyId: null, adapter: "cong-no-nhan-cong" };
    const results = await Promise.all([1, 2].map(() => confirmInboxItem(id, payload)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const runs = await prisma.importRun.findMany();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "preview", adapter: "cong-no-nhan-cong", fileName: "bang.xlsx" });
    expect((await findImportRunIdsWithData([runs[0].id])).size).toBe(0);
    const row = await inboxRow(id);
    expect(row).toMatchObject({ status: "handed_off", handoffKind: "import_run" });
    expect(row.handoff).toEqual({ kind: "import_run", importRunId: runs[0].id, adapter: "cong-no-nhan-cong" });
    expect((await listInboxItems()).items[0]).toMatchObject({ targetHref: `/admin/import/${runs[0].id}` });
  });

  it("mẫu cố định công trình: phải tick xác nhận công trình; chọn dự án khác bị chặn; mẫu chọn công trình ở màn import thì không nhận dự án trên thẻ; mẫu phải nằm trong các mẫu đã khớp", async () => {
    const id = await uploadedBy(STAFF, balanceWorkbook());
    await detectExcelTemplates([id]);
    expect((await inboxRow(id)).proposal).toMatchObject({ excel: { matches: [{ adapter: "bang-can-doi-vat-tu", fixedProjectCode: "MNTC-GD1", fileProjectName: "Mầm non" }] } });
    expect(await confirmInboxItem(id, { docType: "import_excel", projectId: null, counterpartyRole: "none", counterpartyId: null, adapter: "bang-can-doi-vat-tu" }))
      .toEqual({ ok: false, message: "Xác nhận tệp này thuộc công trình MNTC-GD1 trước khi chuyển sang màn import" });
    expect(await confirmInboxItem(id, { docType: "import_excel", projectId: w.p1, counterpartyRole: "none", counterpartyId: null, adapter: "bang-can-doi-vat-tu", fixedProjectConfirmed: true }))
      .toEqual({ ok: false, message: "Mẫu này chỉ nhập cho một công trình cố định (MNTC-GD1)" });
    expect(await confirmInboxItem(id, { docType: "import_excel", projectId: null, counterpartyRole: "none", counterpartyId: null, adapter: "sl-dt" }))
      .toEqual({ ok: false, message: "Tệp này không khớp mẫu import nào" });

    const labor = await uploadedBy(STAFF, laborWorkbook());
    await detectExcelTemplates([labor]);
    expect(await confirmInboxItem(labor, { docType: "import_excel", projectId: w.p1, counterpartyRole: "none", counterpartyId: null, adapter: "cong-no-nhan-cong" }))
      .toEqual({ ok: false, message: "Mẫu này chọn công trình ở màn import — để trống dự án trên thẻ" });
    expect(await confirmInboxItem(labor, { docType: "invoice", projectId: w.p1, counterpartyRole: "none", counterpartyId: null }))
      .toEqual({ ok: false, message: "Tệp Excel chỉ chuyển sang màn import, ghi báo giá NCC hoặc giữ như văn bản khác" });
    expect(await prisma.importRun.count()).toBe(0);
  });

  it("bước xem trước hỏng sau khi đã tạo run: run mồ côi bị xóa, tệp vẫn chờ xác nhận, có audit commit_failed", async () => {
    const id = await uploadedBy(STAFF, laborWorkbook());
    await detectExcelTemplates([id]);
    previewFault.afterCreate = true;
    const res = await confirmInboxItem(id, { docType: "import_excel", projectId: null, counterpartyRole: "none", counterpartyId: null, adapter: "cong-no-nhan-cong" });
    expect(res).toEqual({ ok: false, message: "Không xem trước được: review của adapter hỏng (giả lập)" });
    expect(await prisma.importRun.count()).toBe(0);
    expect(await inboxRow(id)).toMatchObject({ status: "proposed", handoff: null });
    expect(await inboxAudits(id, "commit_failed")).toHaveLength(1);

    previewFault.afterCreate = false;
    expect(await confirmInboxItem(id, { docType: "import_excel", projectId: null, counterpartyRole: "none", counterpartyId: null, adapter: "cong-no-nhan-cong" })).toMatchObject({ ok: true });
    expect(await prisma.importRun.count()).toBe(1);
  });

  it("Excel giữ như văn bản khác: không lưu được vào hồ sơ dự án và không tạo hồ sơ nào", async () => {
    const id = await uploadedBy(STAFF, strangeWorkbook());
    await prisma.aiInboxFile.update({ where: { id }, data: { status: "proposed", proposal: { docType: "other", project: { question: true, optionIds: [] }, counterparty: { role: "none" }, entity: { aiId: null } } } });
    expect(await confirmInboxItem(id, { docType: "other", projectId: w.p1, counterpartyRole: "none", counterpartyId: null })).toMatchObject({ ok: true, outcome: { kind: "summary_only" } });
    expect(await saveToProjectRecords(id)).toEqual({ ok: false, message: "Hồ sơ dự án chỉ nhận PDF, JPG, PNG — tệp này chỉ giữ bản tóm tắt" });
    expect(await prisma.projectContract.count()).toBe(0);
  });

  it("tệp không phải Excel không chuyển sang màn import được", async () => {
    as(STAFF);
    const { id } = await upload(fileOf(await pdfBytes(), "hd.pdf", "application/pdf"));
    await prisma.aiInboxFile.update({ where: { id }, data: { status: "proposed", proposal: { docType: "other", project: { question: true, optionIds: [] }, counterparty: { role: "none" }, entity: { aiId: null } } } });
    as(OWNER);
    expect(await confirmInboxItem(id, { docType: "import_excel", projectId: null, counterpartyRole: "none", counterpartyId: null, adapter: "sl-dt" }))
      .toEqual({ ok: false, message: "Chỉ bảng Excel khớp mẫu mới chuyển sang màn import" });
  });

  it("không khớp mẫu: giữ chờ đọc kèm ghi chú; cho AI đọc bản tóm tắt CSV; AI trả hóa đơn thì đổi về văn bản khác", async () => {
    const id = await uploadedBy(STAFF, strangeWorkbook());
    expect(await detectExcelTemplates([id])).toEqual({ ok: true, results: [{ id, result: "no_template" }] });
    expect(await inboxRow(id)).toMatchObject({ status: "uploaded", readError: EXCEL_NO_TEMPLATE, proposal: null });

    expect(await requestInboxRead([id])).toEqual({ ok: true, results: [{ id, queued: true }] });
    const job = await jobOf(id);
    const dir = join(h.spool, "queue", job);
    expect(readdirSync(dir).sort()).toEqual(["job.json", "tai-lieu.csv"]);
    expect(readFileSync(join(dir, "tai-lieu.csv"), "utf8")).toContain("### Sheet: Danh sách\nHọ tên,Số điện thoại,\"Ghi chú, khác\"");
    expect(JSON.parse(readFileSync(join(dir, "job.json"), "utf8")).prompt).toContain("bản tóm tắt CSV");

    workerPublishes(h.spool, job, OK_STDOUT(classification({ docType: "invoice" })));
    expect(await syncInboxJobs()).toMatchObject({ ok: true, processed: 1 });
    expect((await inboxRow(id)).proposal).toMatchObject({ docType: "other", warnings: [expect.stringContaining("chỉ xử lý như văn bản khác")] });
  });

  it("tệp khớp mẫu không cho AI đọc; tệp không qua kiểm tra zip thành 'không đọc được' kèm lý do", async () => {
    const matched = await uploadedBy(STAFF, laborWorkbook());
    expect(await requestInboxRead([matched])).toEqual({ ok: true, results: [{ id: matched, queued: false, message: "Tệp khớp mẫu import — bấm Nhận diện mẫu, không cần AI" }] });
    expect(await inboxRow(matched)).toMatchObject({ status: "uploaded", readAttempts: 0 });

    const broken = await uploadedBy(STAFF, xlsxBytes(), "hong.xlsx");
    expect(await detectExcelTemplates([broken])).toMatchObject({ ok: true, results: [{ id: broken, result: "unreadable", message: expect.any(String) }] });
    expect(await inboxRow(broken)).toMatchObject({ status: "proposed", proposal: { docType: "unreadable" } });
    expect((await listInboxItems()).items.find((i) => i.id === broken)).toMatchObject({ tab: "unclear" });
    expect(queueJobs()).toEqual([]);
  });
});
