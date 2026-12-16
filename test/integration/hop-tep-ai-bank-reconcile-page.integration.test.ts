/**
 * Integration test: trang một tệp của Hộp tệp AI với sổ ngân hàng (Postgres tạm, kho tệp thật, ACL thật, phiên giả
 * lập; trang server được render ra HTML tĩnh). Sổ tổng hợp, NCC đánh số, số tiền giả.
 *  - chủ: tệp vừa nhận diện có thẻ "Mở bảng đối chiếu" thay cho thẻ xác nhận; tệp đã mở có báo cáo đủ mục và không có
 *    link "Mở nơi đã chuyển" (trỏ về chính trang này);
 *  - người tải lên mở cùng URL chỉ thấy trạng thái;
 *  - tệp không có dòng chi TK 331 ra trạng thái rỗng; sổ một tài khoản không có mục chiều ngược;
 *  - sổ chi tiết tài khoản có người nhận: hai bảng gán (nội dung → công trình, mã đối tượng → NCC), cột người nhận / NCC theo gán, chiều ngược, mục trước mốc chuyển đổi.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, rmSync } from "node:fs";
import { cloneElement, createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-bank-page-${process.pid}`;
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
import InboxItemPage from "@/app/(app)/hop-tep-ai/[itemId]/page";
import { prisma } from "@/lib/prisma";
import { saveBankPayeeMappings } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import { ENTRIES, openedLedger, PAYEE_ENTRIES, seedBankWorld, TWIN_SUPPLIER, uploadLedger, type BankWorld } from "@/test/helpers/bank-reconcile-world";
import { OWNER, STAFF, as } from "@/test/helpers/hop-tep-ai-world";

const isAsync = (fn: unknown): fn is (props: unknown) => Promise<ReactNode> =>
  typeof fn === "function" && fn.constructor.name === "AsyncFunction";

/** Chạy các server component async (trang, nhánh chủ, báo cáo) để phần còn lại render được bằng react-dom/server. */
async function resolveTree(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolveTree));
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (isAsync(el.type)) return resolveTree(await el.type(el.props));
  if (el.props.children === undefined) return el;
  const children = await resolveTree(el.props.children);
  return cloneElement(el, undefined, ...(Array.isArray(children) ? children : [children]));
}

async function pageHtml(itemId: number): Promise<string> {
  const tree = await InboxItemPage({ params: Promise.resolve({ itemId: String(itemId) }) });
  return renderToStaticMarkup(createElement(Fragment, null, await resolveTree(tree)));
}

describe("Hộp tệp AI — trang tệp sổ ngân hàng (integration)", () => {
  let w: BankWorld;
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(h.spool, { recursive: true });
    await truncateAll();
    w = await seedBankWorld();
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  it("chủ: tệp vừa nhận diện có thẻ «Mở bảng đối chiếu», không có thẻ xác nhận loại khác", async () => {
    const id = await uploadLedger();
    expect(await detectExcelTemplates([id])).toMatchObject({ ok: true, results: [{ id, result: "bank_ledger" }] });
    const html = await pageHtml(id);
    expect(html).toContain("Mở bảng đối chiếu");
    expect(html).toContain("Sổ tiền gửi ngân hàng (gộp mọi tài khoản)");
    expect(html).not.toMatch(/>Xác nhận</);
    expect(html).not.toContain("Trả tiền vật tư");
  });

  it("chủ: tệp đã mở có báo cáo đủ mục, NCC đã xóa có ghi chú, không có link «Mở nơi đã chuyển»", async () => {
    const id = await openedLedger();
    const html = await pageHtml(id);
    for (const text of [
      "Đối chiếu chi NCC", "Đã đọc đủ dòng — tổng phát sinh và số dư khớp", "Tổng hợp theo công trình", "Chưa ghi nhận",
      "Chi TK 331 chưa xếp loại", "Có ở Chi tiền Dự án, chưa có ở sổ công nợ NCC", "Sau ngày dữ liệu ERP", "Đã ghi sổ",
      "ERP có, sổ ngân hàng không có", "Ngoài phạm vi", "Quy tắc diễn giải (2)", "Cách đọc", "Thanh toán phí dịch vụ", "NCC #2 (đã xóa)",
    ]) expect(html).toContain(text);
    expect(html).not.toContain("Mở nơi đã chuyển");
  });

  it("người tải lên mở cùng URL chỉ thấy trạng thái tệp", async () => {
    const id = await openedLedger();
    as(STAFF);
    const html = await pageHtml(id);
    expect(html).toContain("Đã chuyển");
    expect(html).not.toContain("Đối chiếu chi NCC");
    expect(html).not.toContain("Trả tiền vật tư");
  });

  it("tệp không có dòng chi TK 331: trạng thái rỗng, không có mục đối chiếu", async () => {
    const id = await openedLedger({ entries: ENTRIES.filter((e) => e.tk !== 33105) });
    const html = await pageHtml(id);
    expect(html).toContain("Tệp này không có khoản chi TK 331 nên không có gì để đối chiếu với NCC.");
    expect(html).not.toContain("Tổng hợp theo công trình");
  });

  it("sổ chi tiết một tài khoản: không có mục chiều ngược, chỉ có câu giải thích", async () => {
    const id = await openedLedger({ title: "Sổ chi tiết TK 1121" });
    const html = await pageHtml(id);
    expect(html).toContain("Sổ chi tiết một tài khoản");
    expect(html).toContain("Tệp là sổ một tài khoản");
    expect(html).not.toContain("ERP có, sổ ngân hàng không có");
    expect(html).toContain("Chưa có mốc chuyển đổi công nợ vật tư");
    // Sổ không có người nhận vẫn gán được công trình theo nội dung; bảng NCC chỉ còn câu giải thích.
    expect(html).toContain("1. Nội dung → Công trình");
    expect(html).toContain("«thanh toán phí dịch vụ»");
    expect(html).toContain("Tệp không có cột người nhận nên không gán được NCC.");
    expect(html).toContain("Tệp không có cột người nhận nên không ghi được vào sổ công nợ — chỉ đối chiếu.");
    expect(html).not.toContain(">Ghi</th>");
  });

  it("sổ chi tiết tài khoản có người nhận: khu gán, cột NCC theo gán, chiều ngược, mục trước mốc chuyển đổi", async () => {
    await prisma.importRun.create({
      data: {
        fileName: "chuyen-doi.xlsx", fileHash: "x", adapter: "vat-tu-chuyen-doi", status: "committed", createdBy: OWNER, committedAt: new Date(),
        reviewJson: { expected: { cutoverDate: "2026-01-06" } },
      },
    });
    await prisma.supplier.create({ data: { name: TWIN_SUPPLIER } });
    // Thêm một UNC sau mốc của người nhận đã gán, chưa có ở sổ công nợ: dòng ghi được (có ô tick).
    const writable = { date: " 08/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: "33105", chi: 3_330_000, payee: "Người nhận C" };
    const id = await openedLedger({ format: "account_detail", entries: [...PAYEE_ENTRIES, writable] }, "so-chi-tiet.xlsx");
    expect(await saveBankPayeeMappings(id, [{ payee: "Người nhận C", outcome: "supplier", supplierId: w.s1 }])).toMatchObject({ ok: true });
    const html = await pageHtml(id);
    for (const text of [
      "Sổ chi tiết tài khoản (mọi tài khoản ngân hàng)", "Gán công trình và NCC", "(1 nội dung chưa có công trình · 2 người nhận chưa có NCC)",
      "1. Nội dung → Công trình", "«đường mới»", "Chưa rõ công trình — 1 UNC", "2. Mã đối tượng → NCC", "CT.A", "trùng tên — kiểm rồi tick",
      "Xem trước (0 nội dung)", "Lưu NCC đã chọn (0 người nhận)", "NCC (theo gán)", "Mốc chuyển đổi 06/01/2026",
      "Trước mốc chuyển đổi — chỉ xem, đối chiếu tay", "ERP có, sổ ngân hàng không có", "DT.B",
      // Ghi vào sổ công nợ: cột «Ghi» có ô tick cho UNC sau mốc đã gán NCC; bảng lô (chưa có lô).
      "Tick cột «Ghi»", ">Ghi</th>", 'aria-label="Chọn ghi vào sổ công nợ"', "Các lô ghi từ sổ ngân hàng (0)", "Chưa có lô nào.",
    ]) expect(html).toContain(text);
    expect(html).not.toContain("Tệp là sổ một tài khoản");

    await prisma.moduleAvailability.update({ where: { moduleKey: "cong-no-vt" }, data: { status: "development" } });
    const unreleased = await pageHtml(id);
    expect(unreleased).toContain("Sổ công nợ vật tư chưa phát hành — chưa ghi được từ sổ ngân hàng.");
    expect(unreleased).not.toContain(">Ghi</th>");
    expect(unreleased).not.toContain("Các lô ghi từ sổ ngân hàng");
  });
});
