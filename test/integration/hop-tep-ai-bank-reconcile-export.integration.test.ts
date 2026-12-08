/**
 * Integration test: route tải bản Excel của trang "Đối chiếu chi NCC" (Postgres tạm, kho tệp thật, ACL thật, phiên giả
 * lập). Sổ tổng hợp, NCC đánh số, số tiền giả.
 *  - chủ tải được tệp .xlsx mở lại bằng SheetJS ra đủ sheet, số liệu khớp báo cáo của trang; mỗi lượt tải có audit
 *    "export";
 *  - người tải lên và nhân viên khác nhận 404; người không có quyền module 403; id hỏng 400;
 *  - tệp chưa mở bảng đối chiếu (mới nhận diện, hoặc tệp không phải sổ ngân hàng) nhận 404;
 *  - sổ một tài khoản không có sheet chiều ngược.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, rmSync } from "node:fs";
import * as XLSX from "xlsx";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-bank-export-${process.pid}`;
  process.env.UPLOAD_DIR = `${base}/uploads`;
  process.env.AI_SPOOL_DIR = `${base}/spool`;
  return { base, spool: `${base}/spool` };
});

import { authMock, clearSession } from "@/test/helpers/session-mock";
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/notification/sse-emitter", () => ({ broadcastToUser: vi.fn() }));

import { env } from "@/lib/env";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { detectExcelTemplates } from "@/lib/hop-tep-ai/inbox-service";
import { XLSX_MIME } from "@/lib/hop-tep-ai/inbox-types";
import { getBankReconcileReport } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-data";
import { exportFilename } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-export-sheets";
import { splitSections, sumAmount } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view";
import { GET } from "@/app/api/hop-tep-ai/[itemId]/bank-reconcile-export/route";
import { openedLedger, seedBankWorld, uploadLedger } from "@/test/helpers/bank-reconcile-world";
import { OUTSIDER, OWNER, STAFF, STAFF2, as, fileOf, inboxAudits, pdfBytes, upload } from "@/test/helpers/hop-tep-ai-world";

const download = (itemId: number | string) =>
  GET(new Request(`http://localhost/api/hop-tep-ai/${itemId}/bank-reconcile-export`), { params: Promise.resolve({ itemId: String(itemId) }) });

async function workbookOf(res: Response): Promise<XLSX.WorkBook> {
  return XLSX.read(Buffer.from(await res.arrayBuffer()), { type: "buffer" });
}

const rowsOf = (wb: XLSX.WorkBook, sheet: string) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheet], { header: 1, defval: "" });

describe("Hộp tệp AI — tải Excel đối chiếu chi NCC (integration)", () => {
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(h.spool, { recursive: true });
    await truncateAll();
    await seedBankWorld();
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  it("chủ tải được tệp .xlsx đủ sheet, số liệu khớp trang, mỗi lượt tải có audit export", async () => {
    const id = await openedLedger();
    const load = await getBankReconcileReport(id);
    if (!load.ok) throw new Error(load.error);
    const res = await download(id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(XLSX_MIME);
    expect(exportFilename(load.report)).toMatch(/^doi-chieu-chi-ncc-2026-01-\d\d\.xlsx$/);
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="${exportFilename(load.report)}"`);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const wb = await workbookOf(res);
    expect(wb.SheetNames).toEqual(["Tổng hợp", "Chưa ghi nhận", "Chưa xếp loại", "Đã ghi sổ", "ERP có, NH không có", "Cách đọc"]);

    const missing = splitSections(load.report.result.rows).missing;
    expect(missing.length).toBeGreaterThan(0);
    const missingRows = rowsOf(wb, "Chưa ghi nhận").slice(1).filter((r) => r[0] === "Chưa ghi nhận");
    expect(missingRows).toHaveLength(missing.length);
    expect(missingRows.reduce((s, r) => s + (r[4] as number), 0)).toBe(sumAmount(missing));
    expect(rowsOf(wb, "Đã ghi sổ").slice(1).map((r) => r[3])).toContain("NCC #2 (đã xóa)");

    expect((await download(id)).status).toBe(200);
    expect((await inboxAudits(id, "export")).map((a) => a.userId)).toEqual([OWNER, OWNER]);
  });

  it("người tải lên và nhân viên khác nhận 404; không có quyền module 403; id hỏng 400; không ghi audit", async () => {
    const id = await openedLedger();
    as(STAFF);
    expect((await download(id)).status).toBe(404);
    as(STAFF2);
    expect((await download(id)).status).toBe(404);
    as(OUTSIDER);
    expect((await download(id)).status).toBe(403);
    as(OWNER);
    expect((await download("abc")).status).toBe(400);
    expect((await download(0)).status).toBe(400);
    expect(await inboxAudits(id, "export")).toEqual([]);
  });

  it("tệp chưa mở bảng đối chiếu nhận 404: sổ mới nhận diện, tệp không phải sổ ngân hàng, id không tồn tại", async () => {
    const detected = await uploadLedger();
    expect(await detectExcelTemplates([detected])).toMatchObject({ ok: true, results: [{ id: detected, result: "bank_ledger" }] });
    expect((await download(detected)).status).toBe(404);

    as(STAFF);
    const { id: pdf } = await upload(fileOf(await pdfBytes(1), "hoa-don.pdf", "application/pdf"));
    as(OWNER);
    expect((await download(pdf)).status).toBe(404);
    expect((await download(999_999)).status).toBe(404);
    expect(await inboxAudits(detected, "export")).toEqual([]);
  });

  it("sổ một tài khoản: tệp tải về không có sheet chiều ngược", async () => {
    const id = await openedLedger({ title: "Sổ chi tiết TK 1121" }, "so-chi-tiet-1121.xlsx");
    const res = await download(id);
    expect(res.status).toBe(200);
    expect((await workbookOf(res)).SheetNames).not.toContain("ERP có, NH không có");
  });
});
