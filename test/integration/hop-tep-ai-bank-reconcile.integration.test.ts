/**
 * Integration test: sổ ngân hàng trong Hộp tệp AI → "Đối chiếu chi NCC" (Postgres tạm, kho tệp thật, ACL thật, phiên
 * giả lập). Sổ tổng hợp, NCC đánh số, số tiền giả.
 *  - AI không bao giờ đọc tệp sổ kế toán, kể cả khi chưa nhận diện hay thiếu cột; nhận diện mẫu ra `bank_ledger`;
 *  - không xác nhận thành loại khác; bàn giao một lần, kiểm tổng / số dư, bản đọc không vào audit;
 *  - đọc lại khi bản đọc cũ; bỏ tệp xóa bản đọc; báo cáo đủ trạng thái, tên NCC đã xóa, dự án đã xong, ngày cắt;
 *  - quy tắc qua xem trước có mã, audit từng dòng dự án, transaction trọn vẹn; chỉ chủ AI; không ghi sổ nghiệp vụ.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-bank-${process.pid}`;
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

import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { NOT_OWNER_MESSAGE } from "@/lib/ai-spool/ai-read-mode";
import { BANK_LEDGER_NOT_FOR_AI } from "@/lib/hop-tep-ai/classify-queue";
import { BANK_LEDGER_NOT_CONFIRMABLE } from "@/lib/hop-tep-ai/inbox-confirm";
import { HANDOFF_STALE } from "@/lib/hop-tep-ai/handoff-tx";
import { confirmInboxItem, detectExcelTemplates, discardInboxItem, requestInboxRead } from "@/lib/hop-tep-ai/inbox-service";
import { EXCEL_NO_TEMPLATE } from "@/lib/hop-tep-ai/inbox-types";
import {
  createBankRules, deleteBankRule, moveBankRule, openBankReconciliation, previewBankRules, rereadBankLedgerAction,
} from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import { BANK_LEDGER_PARSER_VERSION, bankLedgerExtractionSchema } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-types";
import { getBankReconcileReport } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-data";
import { ENTRIES, LATER, openedLedger, seedBankWorld, uploadLedger, type BankWorld } from "@/test/helpers/bank-reconcile-world";
import {
  OUTSIDER, OWNER, STAFF, as, fileOf, inboxAudits, inboxRow, pdfBytes, upload,
} from "@/test/helpers/hop-tep-ai-world";

const queueJobs = () => { try { return readdirSync(join(h.spool, "queue")).filter((n) => !n.startsWith(".")); } catch { return []; } };
const ruleInput = (over: Record<string, unknown> = {}) => ({
  anyPhrases: ["phí dịch vụ"], allPhrases: [], excludePhrases: [], outcome: "out_of_scope", label: "Chi phí công ty", note: null, projects: [], ...over,
});

const businessCounts = async () => ({ ledger: await prisma.ledgerTransaction.count(), cash: await prisma.projectCashPayment.count() });

describe("Hộp tệp AI — đối chiếu chi NCC từ sổ ngân hàng (integration)", () => {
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

  it("AI không đọc tệp sổ kế toán: chưa nhận diện, đã ghi chú không khớp mẫu, hay thiếu cột — không có việc, không trừ lượt", async () => {
    const plain = await uploadLedger();
    const noted = await uploadLedger({ opening: 1 }, "so-2.xlsx");
    await prisma.aiInboxFile.update({ where: { id: noted }, data: { readError: EXCEL_NO_TEMPLATE } });
    const broken = await uploadLedger({ dropColumn: "Chi" }, "so-3.xlsx");
    const res = await requestInboxRead([plain, noted, broken]);
    expect(res).toEqual({ ok: true, results: [plain, noted, broken].map((id) => ({ id, queued: false, message: BANK_LEDGER_NOT_FOR_AI })) });
    expect(queueJobs()).toEqual([]);
    for (const id of [plain, noted, broken]) expect((await inboxRow(id)).readAttempts).toBe(0);
  });

  it("nhận diện mẫu: sổ ngân hàng → chờ xác nhận với bank_ledger; thiếu cột → giữ nguyên kèm ghi chú nêu cột thiếu", async () => {
    const id = await uploadLedger();
    await prisma.aiInboxFile.update({ where: { id }, data: { readError: EXCEL_NO_TEMPLATE } });
    expect(await detectExcelTemplates([id])).toEqual({ ok: true, results: [{ id, result: "bank_ledger" }] });
    expect(await inboxRow(id)).toMatchObject({
      status: "proposed", readError: null,
      proposal: { docType: "bank_ledger", bankLedger: { bookKind: "bank_all", encoding: "tcvn3", title: "Sổ tiền gửi Ngân hàng" } },
    });
    const broken = await uploadLedger({ dropColumn: "Chi" }, "thieu-cot.xlsx");
    expect(await detectExcelTemplates([broken])).toEqual({ ok: true, results: [{ id: broken, result: "bank_ledger_unreadable", message: "Giống sổ kế toán nhưng thiếu cột: Chi / PS có" }] });
    expect(await inboxRow(broken)).toMatchObject({ status: "uploaded", proposal: null, readError: "Giống sổ kế toán nhưng thiếu cột: Chi / PS có" });
  });

  it("không xác nhận thành loại khác; không loại tệp nào xác nhận được thành bank_ledger", async () => {
    const id = await uploadLedger();
    await detectExcelTemplates([id]);
    const payload = { docType: "other", projectId: null, counterpartyRole: "none", counterpartyId: null };
    expect(await confirmInboxItem(id, payload)).toEqual({ ok: false, message: BANK_LEDGER_NOT_CONFIRMABLE });
    expect(await confirmInboxItem(id, { ...payload, docType: "bank_ledger" })).toMatchObject({ ok: false });
    as(STAFF);
    const pdf = (await upload(fileOf(await pdfBytes(), "a.pdf", "application/pdf"))).id;
    as(OWNER);
    await prisma.aiInboxFile.update({ where: { id: pdf }, data: { status: "proposed", proposal: { docType: "other" } } });
    expect(await confirmInboxItem(pdf, { ...payload, docType: "bank_ledger" })).toMatchObject({ ok: false });
    expect((await inboxRow(pdf)).status).toBe("proposed");
  });

  it("bàn giao một lần: bản đọc hợp schema, kỳ trong handoff; hai lần song song chỉ một lần thành; audit không chép bản đọc", async () => {
    const before = await businessCounts();
    const id = await uploadLedger();
    await detectExcelTemplates([id]);
    const results = await Promise.all([1, 2].map(() => openBankReconciliation(id)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, message: HANDOFF_STALE });
    const row = await inboxRow(id);
    expect(row).toMatchObject({ status: "handed_off", handoffKind: "bank_reconciliation", confirmed: { docType: "bank_ledger" } });
    expect(row.handoff).toEqual({
      kind: "bank_reconciliation", bookKind: "bank_all", periodFrom: "2026-01-03", periodTo: "2026-01-20", payableCount: 8, parserVersion: BANK_LEDGER_PARSER_VERSION,
    });
    expect(bankLedgerExtractionSchema.safeParse(row.extraction).success).toBe(true);
    const audits = await prisma.auditLog.findMany({ where: { tableName: "AiInboxFile", recordId: String(id) } });
    expect(audits.length).toBeGreaterThan(0);
    for (const a of audits) expect(JSON.stringify([a.beforeJson, a.afterJson])).not.toContain("payables");
    expect(await businessCounts()).toEqual(before);
  });

  it("tổng phát sinh lệch: giữ chờ xác nhận, không ghi gì, thông báo có số liệu", async () => {
    const id = await uploadLedger({ declaredChi: 1 });
    await detectExcelTemplates([id]);
    const res = await openBankReconciliation(id);
    expect(res.ok).toBe(false);
    expect(!res.ok && res.message).toMatch(/Tổng phát sinh lệch: sổ ghi Thu .* \/ Chi 1, đọc được/);
    expect(await inboxRow(id)).toMatchObject({ status: "proposed", handoff: null, extraction: null });
  });

  it("báo cáo: đủ trạng thái, chiều ngược, tên NCC đã xóa, dự án đã xong vẫn khớp, ngày tương lai không đổi ngày cắt", async () => {
    const before = await businessCounts();
    const id = await openedLedger();
    const load = await getBankReconcileReport(id);
    if (!load.ok) throw new Error(load.error);
    const { report } = load;
    expect(report.cutoff).toBe("2026-01-15");
    expect(report.result.rows.map((r) => [r.payable.amount, r.status])).toEqual([
      [30_000_000, "recorded"], [12_345_000, "recorded"], [20_000_000, "recorded"], [7_000_000, "missing"], [9_000_000, "cash_page_only"],
      [1_500_000, "out_of_scope"], [2_000_000, "unclassified"], [5_000_000, "after_cutoff"],
    ]);
    const byAmount = (a: number) => report.result.rows.find((r) => r.payable.amount === a)!;
    expect(byAmount(12_345_000).erp?.ids).toEqual([w.ledger.l2, w.ledger.l3]);
    expect(byAmount(20_000_000)).toMatchObject({ candidates: [w.p3], erp: { ids: [w.ledger.l4] } });
    expect(report.projects[w.p3]).toMatchObject({ status: "completed", deleted: false });
    expect(report.suppliers[w.s2]).toEqual({ id: w.s2, name: "NCC #2", deleted: true });
    expect(report.result.reverse.map((x) => x.ids)).toEqual([[w.ledger.l5]]);
    expect(report.newerFile).toBeNull();
    expect(await businessCounts()).toEqual(before);
  });

  it("đọc lại: bản đọc cũ → báo cáo đòi đọc lại; đọc lại thay bản đọc, audit reread; tệp không phải sổ bị từ chối", async () => {
    const id = await openedLedger();
    const row = await inboxRow(id);
    await prisma.aiInboxFile.update({ where: { id }, data: { extraction: { ...(row.extraction as object), version: 0 } } });
    expect(await getBankReconcileReport(id)).toMatchObject({ ok: false, canReread: true });
    expect(await rereadBankLedgerAction(id)).toMatchObject({ ok: true });
    expect((await inboxRow(id)).extraction).toMatchObject({ version: BANK_LEDGER_PARSER_VERSION });
    expect(await inboxAudits(id, "reread")).toHaveLength(1);
    expect((await getBankReconcileReport(id)).ok).toBe(true);
    const other = await uploadLedger({ opening: 2 }, "khac.xlsx");
    expect(await rereadBankLedgerAction(other)).toEqual({ ok: false, message: "Chỉ đọc lại được tệp sổ ngân hàng đã mở bảng đối chiếu" });
  });

  it("tệp mới hơn cùng loại được báo; bỏ tệp xóa bản đọc và tắt cờ", async () => {
    const older = await openedLedger();
    const newer = await openedLedger({ entries: [...ENTRIES, LATER] }, "so-moi.xlsx");
    const load = await getBankReconcileReport(older);
    expect(load.ok && load.report.newerFile).toEqual({ id: newer, filename: "so-moi.xlsx" });
    expect(await discardInboxItem(newer)).toEqual({ ok: true });
    expect(await inboxRow(newer)).toMatchObject({ status: "discarded", extraction: null });
    const after = await getBankReconcileReport(older);
    expect(after.ok && after.report.newerFile).toBeNull();
  });

  it("quy tắc: xem trước rồi lưu; báo cáo đổi theo; mã cũ / thiếu mã bị từ chối; kiểm cụm và dự án", async () => {
    const id = await openedLedger();
    const preview = await previewBankRules([ruleInput()]);
    if (!preview.ok) throw new Error(preview.message);
    expect(preview.preview.files).toEqual([{
      itemId: id, filename: "so-ngan-hang.xlsx", stale: false, caught: 1, caughtByRule: [1], amount: 2_000_000, otherChanged: 0,
      transitions: [{ from: "unclassified", to: "out_of_scope", count: 1, amount: 2_000_000 }],
    }]);
    expect(await createBankRules(id, [ruleInput()], "")).toEqual({ ok: false, message: "Xem trước quy tắc trước khi lưu" });

    const other = ruleInput({ anyPhrases: ["phí quản lý"], label: "Phí ngân hàng" });
    const otherPreview = await previewBankRules([other]);
    expect(await createBankRules(id, [ruleInput()], preview.preview.previewToken)).toMatchObject({ ok: true });
    expect(await createBankRules(id, [other], otherPreview.ok ? otherPreview.preview.previewToken : "")).toEqual({ ok: false, message: "Số liệu đã đổi — xem trước lại" });

    const load = await getBankReconcileReport(id);
    expect(load.ok && load.report.result.rows.find((r) => r.payable.amount === 2_000_000)).toMatchObject({ status: "out_of_scope", outLabel: "Chi phí công ty" });

    expect(await previewBankRules([ruleInput({ anyPhrases: ["abc"] })])).toMatchObject({ ok: false, message: expect.stringContaining("4–60") });
    await prisma.project.update({ where: { id: w.p2 }, data: { deletedAt: new Date() } });
    const projectRule = (projects: unknown[]) => ruleInput({ anyPhrases: ["khu tây"], outcome: "project", label: null, projects });
    expect(await previewBankRules([projectRule([{ projectId: w.p2, related: false }])])).toEqual({ ok: false, message: `Dự án #${w.p2} đã xóa hoặc không tồn tại` });
    expect(await previewBankRules([projectRule([{ projectId: w.p1, related: true }])])).toMatchObject({ ok: false, message: expect.stringContaining("dự án chính") });
    expect((await previewBankRules([projectRule([{ projectId: w.p3, related: false }])])).ok).toBe(true);
    expect(await previewBankRules([])).toMatchObject({ ok: false });
  });

  it("nhiều quy tắc một lần: xem trước đúng thứ tự lưu, mã xem trước gắn với cả danh sách; một quy tắc sai thì không lưu cái nào", async () => {
    const id = await openedLedger();
    const before = await prisma.bankDescriptionRule.count();
    const rules = [
      ruleInput({ anyPhrases: ["phí dịch vụ"], outcome: "project", label: null, projects: [{ projectId: w.p1, related: false }] }),
      ruleInput({ anyPhrases: ["thanh toán phí"], label: "Phí khác" }),
    ];
    const preview = await previewBankRules(rules);
    if (!preview.ok) throw new Error(preview.message);
    // Cả hai cụm đều có trong một UNC: quy tắc đứng trước bắt, quy tắc sau không còn gì — đúng như sau khi lưu.
    expect(preview.preview.files[0]).toMatchObject({ caught: 1, caughtByRule: [1, 0] });
    const token = preview.preview.previewToken;
    expect(await createBankRules(id, [...rules].reverse(), token)).toMatchObject({ ok: false });
    expect(await createBankRules(id, rules.slice(0, 1), token)).toMatchObject({ ok: false });
    expect(await createBankRules(id, [rules[0], ruleInput({ anyPhrases: ["abc"] })], token)).toMatchObject({ ok: false });
    expect(await prisma.bankDescriptionRule.count()).toBe(before);

    const created = await createBankRules(id, rules, token);
    if (!created.ok) throw new Error(created.message);
    const live = await prisma.bankDescriptionRule.findMany({ where: { deletedAt: null }, orderBy: { position: "asc" } });
    expect(live.slice(-2).map((r) => [r.id, r.anyPhrases])).toEqual([[created.ids[0], ["phí dịch vụ"]], [created.ids[1], ["thanh toán phí"]]]);
    const load = await getBankReconcileReport(id);
    expect(load.ok && load.report.result.rows.find((r) => r.payable.amount === 2_000_000)).toMatchObject({ ruleId: created.ids[0], candidates: [w.p1] });
  });

  it("hai lần lưu cùng một bản xem trước chạy song song: một lần thành, lần kia báo số liệu đã đổi, vị trí không trùng", async () => {
    const id = await openedLedger();
    const preview = await previewBankRules([ruleInput()]);
    if (!preview.ok) throw new Error(preview.message);
    const before = await prisma.bankDescriptionRule.count({ where: { deletedAt: null } });
    const results = await Promise.all([1, 2].map(() => createBankRules(id, [ruleInput()], preview.preview.previewToken)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, message: "Số liệu đã đổi — xem trước lại" });
    const live = await prisma.bankDescriptionRule.findMany({ where: { deletedAt: null }, select: { position: true } });
    expect(live).toHaveLength(before + 1);
    expect(new Set(live.map((r) => r.position)).size).toBe(live.length);
  });

  it("quy tắc công trình: mỗi dòng dự án có audit riêng; lỗi giữa chừng không để lại quy tắc; đổi thứ tự; xóa mềm", async () => {
    const id = await openedLedger();
    const input = ruleInput({ anyPhrases: ["khu tây"], outcome: "project", label: null, projects: [{ projectId: w.p3, related: false }, { projectId: w.p1, related: true }] });
    const preview = await previewBankRules([input]);
    const res = await createBankRules(id, [input], preview.ok ? preview.preview.previewToken : "");
    if (!res.ok) throw new Error(res.message);
    const created = { id: res.ids[0] };
    const audits = await prisma.auditLog.findMany({
      where: { tableName: "BankDescriptionRuleProject", action: "create", recordId: { startsWith: `${created.id}:` } }, orderBy: { id: "asc" },
    });
    expect(audits.map((a) => a.recordId).sort()).toEqual([`${created.id}:${w.p1}`, `${created.id}:${w.p3}`].sort());

    await prisma.$executeRawUnsafe(`CREATE FUNCTION test_fail_rule_project() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'giả lập lỗi'; END $$`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER test_fail_rule_project BEFORE INSERT ON bank_description_rule_projects FOR EACH ROW EXECUTE FUNCTION test_fail_rule_project()`);
    try {
      const count = await prisma.bankDescriptionRule.count();
      const failing = ruleInput({ anyPhrases: ["khu bắc"], outcome: "project", label: null, projects: [{ projectId: w.p1, related: false }] });
      // Quy tắc đầu ghi được, quy tắc sau lỗi ở DB: không quy tắc nào còn lại.
      const batch = [ruleInput(), failing];
      const p = await previewBankRules(batch);
      expect((await createBankRules(id, batch, p.ok ? p.preview.previewToken : "")).ok).toBe(false);
      expect(await prisma.bankDescriptionRule.count()).toBe(count);
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER test_fail_rule_project ON bank_description_rule_projects`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION test_fail_rule_project()`);
    }

    const order = async () => (await prisma.bankDescriptionRule.findMany({ where: { deletedAt: null }, orderBy: [{ position: "asc" }, { id: "asc" }] })).map((r) => r.id);
    const [first, second, third] = await order();
    expect(third).toBe(created.id);
    expect(await moveBankRule(id, created.id, "up")).toEqual({ ok: true, moved: true });
    expect(await order()).toEqual([first, created.id, second]);
    expect(await deleteBankRule(id, created.id)).toEqual({ ok: true, deleted: true });
    expect(await order()).toEqual([first, second]);
    const load = await getBankReconcileReport(id);
    expect(load.ok && load.report.rules.map((r) => r.id)).toEqual([first, second]);
  });

  it("chỉ chủ AI: nhân viên và người ngoài bị từ chối ở mọi action", async () => {
    const id = await uploadLedger();
    await detectExcelTemplates([id]);
    for (const user of [STAFF, OUTSIDER]) {
      as(user);
      for (const res of [
        await openBankReconciliation(id), await rereadBankLedgerAction(id), await previewBankRules([ruleInput()]),
        await createBankRules(id, [ruleInput()], "0".repeat(64)), await moveBankRule(id, 1, "up"), await deleteBankRule(id, 1),
      ]) {
        expect(res.ok).toBe(false);
        if (user === STAFF) expect(res).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
      }
    }
    expect((await inboxRow(id)).status).toBe("proposed");
  });
});
