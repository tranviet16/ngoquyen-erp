/**
 * Integration test: bảng gán mã đối tượng / người nhận → NCC của "Đối chiếu chi NCC" (Postgres tạm, ACL thật, phiên giả lập).
 * Sổ chi tiết tài khoản tổng hợp, NCC đánh số, số tiền giả.
 *  - lưu lại một người nhận là `update` tại chỗ, audit giữ NCC cũ → mới; lưu song song ra đúng một gán còn sống;
 *  - NCC đã xóa mềm bị từ chối; CHECK của DB chặn dòng sai ghi thẳng SQL;
 *  - người nhận trùng tên NCC mà chưa lưu gán thì chưa có NCC (chỉ được điền sẵn);
 *  - gán mã → công trình còn sót từ bản cũ không còn tác dụng: công trình chỉ theo nội dung;
 *  - báo cáo và xem trước quy tắc dùng cùng gán; chỉ chủ AI dùng được action; sổ công nợ không bị ghi.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, rmSync } from "node:fs";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-bank-mapping-${process.pid}`;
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
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { deleteBankPayeeMapping, previewBankRules, saveBankPayeeMappings } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import { payeeKeyOf } from "@/lib/hop-tep-ai/bank-reconcile/payee-normalize";
import { getBankReconcileReport } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-data";
import { openedLedger, PAYEE_ENTRIES, seedBankWorld, TWIN_SUPPLIER, type BankWorld } from "@/test/helpers/bank-reconcile-world";
import { OUTSIDER, OWNER, STAFF, as, waitForAdvisoryWaiter } from "@/test/helpers/hop-tep-ai-world";

const openPayeeLedger = () => openedLedger({ format: "account_detail", entries: PAYEE_ENTRIES }, "so-chi-tiet.xlsx");

const live = () => prisma.bankPayeeMapping.findMany({ where: { deletedAt: null }, orderBy: { id: "asc" } });
const audits = (table: string, id: number, action: string) =>
  prisma.auditLog.findMany({ where: { tableName: table, recordId: String(id), action }, orderBy: { createdAt: "asc" } });

describe("Hộp tệp AI — gán mã đối tượng → NCC (integration)", () => {
  let w: BankWorld;
  let s3: number;
  let twinId: number;
  let ledgerCount: number;
  let cashCount: number;

  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(h.spool, { recursive: true });
    await truncateAll();
    w = await seedBankWorld();
    s3 = (await prisma.supplier.create({ data: { name: "NCC #3" } })).id;
    twinId = (await prisma.supplier.create({ data: { name: TWIN_SUPPLIER } })).id;
    ledgerCount = await prisma.ledgerTransaction.count();
    cashCount = await prisma.projectCashPayment.count();
    as(OWNER);
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  const unchangedLedger = async () => {
    expect(await prisma.ledgerTransaction.count()).toBe(ledgerCount);
    expect(await prisma.projectCashPayment.count()).toBe(cashCount);
  };

  it("lưu lại một người nhận: cùng dòng được sửa tại chỗ, audit có NCC cũ → mới; lưu y hệt thì không ghi gì", async () => {
    const id = await openPayeeLedger();
    expect(await saveBankPayeeMappings(id, [{ payee: "  Người nhận  B ", outcome: "supplier", supplierId: w.s1 }])).toEqual({ ok: true, saved: 1 });
    const [first] = await live();
    expect([first.payeeKey, first.payeeLabel, first.supplierId, first.createdById]).toEqual(["người nhận b", "Người nhận B", w.s1, OWNER]);

    expect(await saveBankPayeeMappings(id, [{ payee: "NGƯỜI NHẬN B", outcome: "supplier", supplierId: s3 }])).toEqual({ ok: true, saved: 1 });
    const after = await live();
    expect(after.map((m) => [m.id, m.supplierId, m.payeeLabel])).toEqual([[first.id, s3, "Người nhận B"]]);
    const [upd] = await audits("BankPayeeMapping", first.id, "update");
    expect(upd.userId).toBe(OWNER);
    expect([(upd.beforeJson as { supplierId: number }).supplierId, (upd.afterJson as { supplierId: number }).supplierId]).toEqual([w.s1, s3]);

    expect(await saveBankPayeeMappings(id, [{ payee: "Người nhận B", outcome: "supplier", supplierId: s3 }])).toEqual({ ok: true, saved: 0 });
    await unchangedLedger();
  });

  it("lần lưu chen giữa phải đợi khóa rồi sửa gán vừa có, không tạo gán thứ hai; DB chặn gán sống thứ hai", async () => {
    const id = await openPayeeLedger();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let holding!: () => void;
    const held = new Promise<void>((r) => { holding = r; });
    const other = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"hop-tep-ai:bank-mappings"}))`;
      await tx.bankPayeeMapping.create({ data: { payeeKey: "người nhận c", payeeLabel: "Người nhận C", outcome: "supplier", supplierId: w.s1 } });
      holding();
      await gate;
    }, { timeout: 30_000 });
    await held;
    const save = saveBankPayeeMappings(id, [{ payee: "người nhận c", outcome: "not_supplier" }]);
    await waitForAdvisoryWaiter();
    release();
    await other;
    expect(await save).toEqual({ ok: true, saved: 1 });
    expect((await live()).map((m) => [m.payeeKey, m.outcome, m.supplierId])).toEqual([["người nhận c", "not_supplier", null]]);

    const both = await Promise.all([
      saveBankPayeeMappings(id, [{ payee: "Người nhận B", outcome: "supplier", supplierId: w.s1 }]),
      saveBankPayeeMappings(id, [{ payee: "người nhận b", outcome: "supplier", supplierId: s3 }]),
    ]);
    expect(both.every((r) => r.ok)).toBe(true);
    expect((await live()).filter((m) => m.payeeKey === "người nhận b")).toHaveLength(1);
    await expect(prisma.$executeRaw`
      INSERT INTO bank_payee_mappings ("payeeKey", "payeeLabel", outcome, "updatedAt") VALUES ('người nhận c', 'x', 'not_supplier', now())`).rejects.toThrow();
  }, 60_000);

  it("NCC đã xóa mềm bị từ chối; «không phải NCC» không mang NCC", async () => {
    const id = await openPayeeLedger();
    expect(await saveBankPayeeMappings(id, [{ payee: "Người nhận C", outcome: "supplier", supplierId: w.s2 }]))
      .toMatchObject({ ok: false, message: expect.stringContaining("NCC đã chọn không còn") });
    expect(await saveBankPayeeMappings(id, [{ payee: "Người nhận C", outcome: "not_supplier", supplierId: w.s1 }])).toEqual({ ok: true, saved: 1 });
    expect((await live())[0]).toMatchObject({ outcome: "not_supplier", supplierId: null });
    expect(await saveBankPayeeMappings(id, [{ payee: "Người nhận C", outcome: "supplier" }]))
      .toMatchObject({ ok: false, message: expect.stringContaining("Chọn NCC") });
  });

  it("CHECK của DB chặn dòng sai ghi thẳng SQL", async () => {
    const bad = [
      prisma.$executeRaw`INSERT INTO bank_payee_mappings ("payeeKey", "payeeLabel", outcome, "updatedAt") VALUES ('a', 'a', 'supplier', now())`,
      prisma.$executeRaw`INSERT INTO bank_payee_mappings ("payeeKey", "payeeLabel", outcome, "supplierId", "updatedAt") VALUES ('b', 'b', 'not_supplier', ${w.s1}, now())`,
      prisma.$executeRaw`INSERT INTO bank_payee_mappings ("payeeKey", "payeeLabel", outcome, "updatedAt") VALUES ('c', 'c', 'khac', now())`,
      prisma.$executeRaw`INSERT INTO bank_payee_mappings ("payeeKey", "payeeLabel", outcome, "updatedAt") VALUES ('', 'd', 'not_supplier', now())`,
      prisma.$executeRaw`INSERT INTO bank_object_code_mappings (code, outcome, "updatedAt") VALUES ('E', 'project', now())`,
      prisma.$executeRaw`INSERT INTO bank_object_code_mappings (code, outcome, "projectId", "updatedAt") VALUES ('F', 'no_project', ${w.p1}, now())`,
    ];
    for (const q of bad) await expect(q).rejects.toThrow();
  });

  it("người nhận trùng tên NCC: chỉ chọn sẵn ở khu gán, chưa có NCC cho tới khi lưu gán", async () => {
    const id = await openPayeeLedger();
    const before = await getBankReconcileReport(id);
    if (!before.ok) throw new Error(before.error);
    const twinKey = payeeKeyOf(TWIN_SUPPLIER);
    expect(before.report.mapping!.prefills[twinKey]).toMatchObject({ tier: "exact", supplierId: twinId });
    expect(before.report.mapping!.rows.map((r) => [r.code, r.single, r.payees.map((p) => p.payeeLabel)])).toEqual([
      ["CT.A", true, [TWIN_SUPPLIER]], ["DT.B", true, ["Người nhận B"]], [null, false, ["Người nhận C"]],
    ]);
    const row = (r: Awaited<ReturnType<typeof getBankReconcileReport>>) => (r.ok ? r.report.result.rows.find((x) => x.payable.payee === TWIN_SUPPLIER)! : null);
    expect(row(before)?.supplierId).toBeNull();
    expect(before.report.ledger).toMatchObject({ bookKind: "account_detail", wholeBook: true, hasPayee: true });

    expect(await saveBankPayeeMappings(id, [{ payee: TWIN_SUPPLIER, outcome: "supplier", supplierId: twinId }])).toMatchObject({ ok: true });
    const after = await getBankReconcileReport(id);
    expect(row(after)?.supplierId).toBe(twinId);
    expect(after.ok && Object.keys(after.report.mapping!.prefills).sort()).toEqual(["người nhận b", "người nhận c"]);
    expect(after.ok && after.report.mapping!.rows.map((r) => r.code)).toEqual(["DT.B", null, "CT.A"]);
    await unchangedLedger();
  });

  it("gán mã → công trình còn sót từ bản cũ không có tác dụng: dòng có mã đó vẫn chưa rõ công trình", async () => {
    const id = await openPayeeLedger();
    await prisma.bankObjectCodeMapping.create({ data: { code: "DT.B", outcome: "project", projectId: w.p1, createdById: OWNER } });
    const report = await getBankReconcileReport(id);
    if (!report.ok) throw new Error(report.error);
    expect(report.report.result.rows.find((r) => r.payable.objectCode === "DT.B")?.candidates).toEqual([]);
    expect(report.report.content.groups.filter((g) => g.kind === "unknown").map((g) => [g.anyPhrases, g.count])).toEqual([[["đường mới"], 1]]);
  });

  it("xem trước quy tắc dùng cùng gán với báo cáo: người nhận «không phải NCC» không bị quy tắc mới bắt", async () => {
    const id = await openPayeeLedger();
    const rule = { anyPhrases: ["đường mới"], allPhrases: [], excludePhrases: [], outcome: "project", label: null, note: null, projects: [{ projectId: w.p1, related: false }] };
    const caught = async () => {
      const res = await previewBankRules([rule]);
      if (!res.ok) throw new Error(res.message);
      return res.preview.files.find((f) => f.itemId === id)!.caught;
    };
    expect(await caught()).toBe(1);
    expect(await saveBankPayeeMappings(id, [{ payee: "Người nhận B", outcome: "not_supplier" }])).toMatchObject({ ok: true });
    expect(await caught()).toBe(0);
    const report = await getBankReconcileReport(id);
    expect(report.ok && report.report.result.rows.find((r) => r.payable.payee === "Người nhận B")).toMatchObject({ status: "out_of_scope", outLabel: "Người nhận không phải NCC" });
  });

  it("xóa mềm gán; xóa lần nữa báo gán không còn", async () => {
    const id = await openPayeeLedger();
    await saveBankPayeeMappings(id, [{ payee: "Người nhận B", outcome: "supplier", supplierId: w.s1 }]);
    const [p] = await live();
    expect(await deleteBankPayeeMapping(id, p.id)).toEqual({ ok: true, deleted: true });
    expect(await live()).toHaveLength(0);
    expect(await prisma.bankPayeeMapping.count()).toBe(1);
    expect(await deleteBankPayeeMapping(id, p.id)).toMatchObject({ ok: false, message: expect.stringContaining("Gán không còn") });
    // Gán mới sau khi xóa: dòng mới, không đụng dòng đã xóa.
    expect(await saveBankPayeeMappings(id, [{ payee: "Người nhận B", outcome: "not_supplier" }])).toEqual({ ok: true, saved: 1 });
    expect(await prisma.bankPayeeMapping.count()).toBe(2);
  });

  it.each([STAFF, OUTSIDER])("không phải chủ (%s): mọi action gán bị từ chối, không ghi gì", async (user) => {
    const id = await openPayeeLedger();
    await saveBankPayeeMappings(id, [{ payee: "Người nhận B", outcome: "supplier", supplierId: w.s1 }]);
    const [m] = await live();
    as(user);
    for (const res of [
      await saveBankPayeeMappings(id, [{ payee: "Người nhận C", outcome: "not_supplier" }]),
      await deleteBankPayeeMapping(id, m.id),
    ]) expect(res.ok).toBe(false);
    expect(await live()).toHaveLength(1);
    await unchangedLedger();
  });
});
