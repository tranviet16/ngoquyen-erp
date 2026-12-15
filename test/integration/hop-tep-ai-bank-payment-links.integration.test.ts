/**
 * Integration test: bảng lô / liên kết ghi từ sổ ngân hàng (Postgres tạm). Sổ chi tiết tài khoản tổng hợp, NCC đánh
 * số, số tiền giả.
 *  - CHECK và unique một phần của DB: hai liên kết còn sống cùng khóa bị chặn, nhả một cái thì chèn lại được;
 *  - `releaseDeadLinks` chỉ nhả liên kết có dòng sổ đã xóa mềm;
 *  - dòng sổ có liên kết không dời ngày cắt; báo cáo nhận UNC đã ghi là "Đã ghi sổ (lô #N)" qua liên kết.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, rmSync } from "node:fs";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-bank-links-${process.pid}`;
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
import { bankKeysOf, BANK_KEY_VERSION } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-key";
import { releaseDeadLinks } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-links";
import { payeeKeyOf } from "@/lib/hop-tep-ai/bank-reconcile/payee-normalize";
import { getBankReconcileReport, storedRead } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-data";
import { loadCutoff } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-erp-source";
import { openedLedger, PAYEE_ENTRIES, seedBankWorld, type BankWorld } from "@/test/helpers/bank-reconcile-world";
import { OWNER, STAFF, as } from "@/test/helpers/hop-tep-ai-world";

describe("Hộp tệp AI — bảng lô và liên kết ghi từ sổ ngân hàng (integration)", () => {
  let w: BankWorld;
  let fileId: number;
  let keyB: string;
  let mappingId: number;

  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(h.spool, { recursive: true });
    await truncateAll();
    w = await seedBankWorld();
    as(OWNER);
    fileId = await openedLedger({ format: "account_detail", entries: PAYEE_ENTRIES }, "so-chi-tiet.xlsx");
    const item = await prisma.aiInboxFile.findUniqueOrThrow({ where: { id: fileId } });
    const read = storedRead(item.extraction);
    if (!read.ok) throw new Error(read.error);
    const rowB = read.read.payables.find((p) => p.payee === "Người nhận B")!;
    keyB = bankKeysOf(read.read.payables).get(rowB.row)!;
    mappingId = (await prisma.bankPayeeMapping.create({
      data: { payeeKey: payeeKeyOf("Người nhận B"), payeeLabel: "Người nhận B", outcome: "supplier", supplierId: w.s1, createdById: OWNER },
    })).id;
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  const batch = async (rowCount = 1) =>
    (await prisma.bankPaymentBatch.create({
      data: { inboxFileId: fileId, fileSha256: "a".repeat(64), uploaderId: STAFF, createdById: OWNER, rowCount, totalAmount: 7_770_000 },
    })).id;
  const payment = async (date: string, amount: number) =>
    (await prisma.ledgerTransaction.create({
      data: {
        ledgerType: "material", date: new Date(`${date}T00:00:00.000Z`), transactionType: "thanh_toan", entityId: w.e1, partyId: w.s1,
        projectId: w.p1, amountTt: amount, totalTt: amount, amountHd: amount, totalHd: amount,
      },
    })).id;
  const link = async (batchId: number, ledgerTransactionId: number, bankKey = keyB) =>
    prisma.bankPaymentLink.create({
      data: {
        batchId, bankKey, keyVersion: BANK_KEY_VERSION, bankDate: new Date("2026-01-06T00:00:00.000Z"), amount: 7_770_000, excelRow: 7,
        payeeKey: payeeKeyOf("Người nhận B"), objectCode: "DT.B", payeeMappingId: mappingId, supplierId: w.s1, projectId: w.p1, side: "both",
        ledgerTransactionId,
      },
    });

  it("CHECK của DB chặn dữ liệu sai ghi thẳng SQL", async () => {
    const b = await batch();
    const l = await link(b, await payment("2026-01-06", 7_770_000));
    await expect(prisma.$executeRaw`UPDATE bank_payment_links SET side = 'x' WHERE id = ${l.id}`).rejects.toThrow(/bank_payment_links_side_check/);
    await expect(prisma.$executeRaw`UPDATE bank_payment_links SET "releaseReason" = 'undo' WHERE id = ${l.id}`).rejects.toThrow(/bank_payment_links_released_check/);
    await expect(prisma.$executeRaw`UPDATE bank_payment_batches SET "rowCount" = 0 WHERE id = ${b}`).rejects.toThrow(/bank_payment_batches_row_count_check/);
    await expect(prisma.$executeRaw`UPDATE bank_payment_batches SET "undoneAt" = now() WHERE id = ${b}`).rejects.toThrow(/bank_payment_batches_undone_check/);
  });

  it("hai liên kết còn sống cùng khóa bị chặn; nhả một cái thì chèn lại được", async () => {
    const b = await batch();
    const first = await link(b, await payment("2026-01-06", 7_770_000));
    await expect(link(b, await payment("2026-01-06", 7_770_000))).rejects.toThrow();
    await prisma.bankPaymentLink.update({ where: { id: first.id }, data: { releasedAt: new Date(), releaseReason: "undo" } });
    await expect(link(b, await payment("2026-01-06", 7_770_000))).resolves.toMatchObject({ bankKey: keyB, releasedAt: null });
  });

  it("releaseDeadLinks chỉ nhả liên kết có dòng sổ đã xóa mềm, mỗi liên kết một audit update", async () => {
    const b = await batch(2);
    const deadLedger = await payment("2026-01-06", 7_770_000);
    const dead = await link(b, deadLedger, "khoa-a");
    const alive = await link(b, await payment("2026-01-06", 7_770_000), "khoa-b");
    await prisma.ledgerTransaction.update({ where: { id: deadLedger }, data: { deletedAt: new Date() } });
    expect(await prisma.$transaction((tx) => releaseDeadLinks(["khoa-a", "khoa-b"], tx))).toBe(1);
    expect(await prisma.bankPaymentLink.findUniqueOrThrow({ where: { id: dead.id } })).toMatchObject({ releaseReason: "ledger_deleted" });
    expect(await prisma.bankPaymentLink.findUniqueOrThrow({ where: { id: alive.id } })).toMatchObject({ releasedAt: null });
    expect(await prisma.auditLog.count({ where: { tableName: "BankPaymentLink", recordId: String(dead.id), action: "update" } })).toBe(1);
  });

  it("dòng sổ có liên kết đề ngày sau ngày cắt không dời ngày cắt; báo cáo nhận UNC đã ghi qua liên kết", async () => {
    const before = await loadCutoff();
    const ledgerId = await payment("2026-01-06", 7_770_000);
    await prisma.ledgerTransaction.update({ where: { id: ledgerId }, data: { date: new Date("2026-02-20T00:00:00.000Z") } });
    await link(await batch(), ledgerId);
    expect(await loadCutoff()).toEqual(before);

    await prisma.ledgerTransaction.update({ where: { id: ledgerId }, data: { date: new Date("2026-01-06T00:00:00.000Z") } });
    const load = await getBankReconcileReport(fileId);
    if (!load.ok) throw new Error(load.error);
    const row = load.report.result.rows.find((r) => r.payable.payee === "Người nhận B")!;
    expect(row).toMatchObject({ status: "recorded", bankKey: keyB, linkIssue: null, candidates: [w.p1] });
    expect(row.reason?.pass).toBe("bank_link");
    expect(load.report.cutoff).toBe(before.cutoff);
  });

  it("dòng sổ đã liên kết bị sửa số tiền: báo cáo bỏ liên kết, cờ edited", async () => {
    const ledgerId = await payment("2026-01-06", 7_770_000);
    await link(await batch(), ledgerId);
    await prisma.ledgerTransaction.update({ where: { id: ledgerId }, data: { amountTt: 7_000_000, totalTt: 7_000_000 } });
    const load = await getBankReconcileReport(fileId);
    if (!load.ok) throw new Error(load.error);
    const row = load.report.result.rows.find((r) => r.payable.payee === "Người nhận B")!;
    expect(row.linkIssue).toBe("edited");
    expect(row.batchId).toBeNull();
  });
});
