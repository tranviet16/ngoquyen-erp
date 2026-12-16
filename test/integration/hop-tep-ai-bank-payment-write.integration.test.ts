/**
 * Integration test: ghi thanh toán NCC theo lô từ báo cáo đối chiếu sổ ngân hàng, và hoàn tác lô (Postgres tạm, ACL
 * thật, phiên giả lập). Sổ chi tiết tài khoản tổng hợp, người nhận / NCC đánh số, số tiền giả; hai công trình thuộc hai
 * Chủ thể; mốc chuyển đổi 30/11/2026, ngày dữ liệu ERP 09/12/2026.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, rmSync } from "node:fs";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-bank-write-${process.pid}`;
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
import { LedgerService } from "@/lib/ledger/ledger-service";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import type { LedgerEntry } from "@/lib/hop-tep-ai/__tests__/bank-ledger-fixture";
import {
  commitBankPaymentWrite, listBankPaymentBatches, previewBankPaymentUndo, previewBankPaymentWrite, undoBankPaymentBatch,
} from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-actions";
import type { UndoPlan, WritePlan } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-plan";
import type { WriteSelection } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-plan-pure";
import { getBankReconcileReport } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-data";
import { loadCutoff } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-erp-source";
import { objectCodeOf, payeeKeyOf } from "@/lib/hop-tep-ai/bank-reconcile/payee-normalize";
import type { PayableResult } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-types";
import { openedLedger } from "@/test/helpers/bank-reconcile-world";
import { OWNER, STAFF, as, seedInboxWorld, type InboxWorld } from "@/test/helpers/hop-tep-ai-world";

const A = "Người nhận A";
const B = "Người nhận B";
const ENTRIES: Record<"A" | "B" | "C" | "D" | "E" | "F" | "G", LedgerEntry> = {
  A: { date: " 02/12/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: "33105:DT.A", chi: 1_100_000, payee: A },
  B: { date: " 03/12/2026", voucher: "UNC", desc: "Trả tiền vật tư - Đường mới", tk: "33105:DT.B", chi: 2_200_000, payee: B },
  C: { date: " 04/12/2026", voucher: "UNC", desc: "Chuyển tiền hàng", tk: "33105", chi: 3_000_000, payee: A },
  F: { date: " 05/12/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: "33105:DT.A", chi: 6_000_000, payee: A },
  G: { date: " 10/12/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông đợt 2", tk: "33105:DT.A", chi: 6_000_000, payee: A },
  D: { date: " 11/12/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: "33105:DT.A", chi: 4_400_000, payee: A },
  E: { date: " 20/11/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: "33105:DT.A", chi: 5_500_000, payee: A },
};
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("Hộp tệp AI — ghi thanh toán NCC từ sổ ngân hàng (integration)", () => {
  let w: InboxWorld & { s2: number };
  let fileId: number;

  const open = async (entries: LedgerEntry[] = Object.values(ENTRIES), name = "so-chi-tiet.xlsx") =>
    openedLedger({ format: "account_detail", entries }, name);
  const rowsOf = async (id = fileId): Promise<PayableResult[]> => {
    const load = await getBankReconcileReport(id);
    if (!load.ok) throw new Error(load.error);
    return load.report.result.rows;
  };
  const keyOf = async (entry: LedgerEntry, id = fileId): Promise<string> => {
    const date = String(entry.date).trim().split("/").reverse().join("-");
    const row = (await rowsOf(id)).find((r) => r.payable.date === date && r.payable.amount === entry.chi && r.payable.desc === entry.desc)!;
    return row.bankKey!;
  };
  const sel = async (entry: LedgerEntry, p: Partial<WriteSelection> = {}, id = fileId): Promise<WriteSelection> =>
    ({ bankKey: await keyOf(entry, id), projectId: null, side: "both", ...p });
  const preview = async (selections: WriteSelection[], id = fileId): Promise<WritePlan> => {
    const res = await previewBankPaymentWrite(id, selections);
    if (!res.ok) throw new Error(res.message);
    return res.plan;
  };
  const commit = (plan: WritePlan, selections: WriteSelection[], over: { acks?: WritePlan["acknowledgements"]; overrides?: WritePlan["overrides"]; id?: number } = {}) =>
    commitBankPaymentWrite(over.id ?? fileId, selections, plan.token, over.acks ?? plan.acknowledgements, (over.overrides ?? plan.overrides).map(({ supplierId, projectId, periodId }) => ({ supplierId, projectId, periodId })));
  const write = async (selections: WriteSelection[]) => {
    const plan = await preview(selections);
    const res = await commit(plan, selections);
    if (!res.ok) throw new Error(res.message);
    return res.batchId;
  };
  const payment = (partyId: number, projectId: number, date: string, amount: number, extra: { paymentRoundItemId?: number; ledgerType?: string } = {}) =>
    prisma.ledgerTransaction.create({
      data: {
        ledgerType: extra.ledgerType ?? "material", date: day(date), transactionType: "thanh_toan", entityId: w.e1, partyId, projectId,
        amountTt: amount, totalTt: amount, amountHd: amount, totalHd: amount, paymentRoundItemId: extra.paymentRoundItemId ?? null,
      },
    });
  const previewUndo = async (batchId: number): Promise<UndoPlan> => {
    const res = await previewBankPaymentUndo(batchId);
    if (!res.ok) throw new Error(res.message);
    return res.plan;
  };
  const undo = (plan: UndoPlan, acks = plan.acknowledgements) =>
    undoBankPaymentBatch(plan.batchId, plan.token, acks, plan.overrides.map(({ supplierId, projectId, periodId }) => ({ supplierId, projectId, periodId })));

  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(h.spool, { recursive: true });
    await truncateAll();
    const base = await seedInboxWorld();
    const s2 = (await prisma.supplier.create({ data: { name: "NCC #2" } })).id;
    w = { ...base, s2 };
    await prisma.importRun.create({
      data: {
        fileName: "chuyen-doi.xlsx", fileHash: "x", adapter: "vat-tu-chuyen-doi", status: "committed", createdBy: OWNER, committedAt: new Date(),
        reviewJson: { expected: { cutoverDate: "2026-11-30" } },
      },
    });
    for (const [position, phrase, projectId] of [[10, "khu đông", w.p1], [20, "đường mới", w.p2]] as const) {
      const rule = await prisma.bankDescriptionRule.create({ data: { position, anyPhrases: [phrase], outcome: "project" } });
      await prisma.bankDescriptionRuleProject.create({ data: { ruleId: rule.id, projectId } });
    }
    for (const [payee, supplierId] of [[A, w.s1], [B, s2]] as const) {
      await prisma.bankPayeeMapping.create({ data: { payeeKey: payeeKeyOf(payee), payeeLabel: payee, outcome: "supplier", supplierId, createdById: OWNER } });
    }
    // Gán mã → công trình còn sót từ bản cũ, trỏ NHẦM công trình: không còn được đọc, không được quyết định công trình ghi.
    await prisma.bankObjectCodeMapping.create({ data: { code: objectCodeOf("DT.B"), outcome: "project", projectId: w.p1, createdById: OWNER } });
    // Ngày dữ liệu ERP: thanh toán mới nhất 09/12/2026 (số lẻ, không UNC nào khớp).
    await prisma.ledgerTransaction.create({
      data: { ledgerType: "material", date: day("2026-12-09"), transactionType: "thanh_toan", entityId: w.e2, partyId: s2, projectId: w.p2, amountTt: 123_456, totalTt: 123_456 },
    });
    as(OWNER);
    fileId = await open();
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  describe("ghi cơ bản", () => {
    it("lô 3 dòng (cả TT-HĐ, chỉ TT, chỉ HĐ): dòng sổ, liên kết, lô, audit; báo cáo nhận là đã ghi", async () => {
      const selections = [await sel(ENTRIES.A), await sel(ENTRIES.B, { side: "tt" }), await sel(ENTRIES.C, { side: "hd", projectId: w.p1 })];
      const plan = await preview(selections);
      expect(plan.blocked).toEqual([]);
      expect(plan.lines.map((l) => [l.supplierId, l.projectId, l.entityId, l.side, l.projectFrom])).toEqual([
        [w.s1, w.p1, w.e1, "both", "rule"], [w.s2, w.p2, w.e2, "tt", "rule"], [w.s1, w.p1, w.e1, "hd", "chosen"],
      ]);
      const codes = (i: number) => plan.lines[i].warnings.map((x) => x.code);
      expect(codes(0)).toEqual(["new_pair", "new_periods", "other_uploader"]);
      expect(codes(1)).toEqual(["new_periods", "other_uploader"]);
      expect(plan.overrides).toEqual([]);

      const res = await commit(plan, selections);
      expect(res).toMatchObject({ ok: true, rowCount: 3 });
      const batchId = res.ok ? res.batchId : 0;
      const ledger = await prisma.ledgerTransaction.findMany({ where: { note: `Ghi từ sổ ngân hàng — lô #${batchId}` }, orderBy: { id: "asc" } });
      expect(ledger.map((x) => [x.partyId, x.projectId, x.entityId, x.date.toISOString().slice(0, 10), Number(x.totalTt), Number(x.totalHd), x.status, x.transactionType])).toEqual([
        [w.s1, w.p1, w.e1, "2026-12-02", 1_100_000, 1_100_000, "pending", "thanh_toan"],
        [w.s2, w.p2, w.e2, "2026-12-03", 2_200_000, 0, "pending", "thanh_toan"],
        [w.s1, w.p1, w.e1, "2026-12-04", 0, 3_000_000, "pending", "thanh_toan"],
      ]);
      const links = await prisma.bankPaymentLink.findMany({ where: { batchId }, orderBy: { id: "asc" } });
      expect(links.map((l) => [l.ledgerTransactionId, l.side, l.payeeKey, l.objectCode, l.releasedAt])).toEqual([
        [ledger[0].id, "both", payeeKeyOf(A), "DT.A", null], [ledger[1].id, "tt", payeeKeyOf(B), "DT.B", null], [ledger[2].id, "hd", payeeKeyOf(A), null, null],
      ]);
      const batch = await prisma.bankPaymentBatch.findUniqueOrThrow({ where: { id: batchId } });
      expect(batch).toMatchObject({ uploaderId: STAFF, createdById: OWNER, rowCount: 3, adminOverride: false, undoneAt: null });
      expect((batch.sideEffects as { createdPeriods: unknown[] }).createdPeriods).toHaveLength(2);

      const rows = await rowsOf();
      for (const e of [ENTRIES.A, ENTRIES.B, ENTRIES.C]) {
        const r = rows.find((x) => x.bankKey === links[[ENTRIES.A, ENTRIES.B, ENTRIES.C].indexOf(e)].bankKey)!;
        expect(r).toMatchObject({ status: "recorded", batchId, linkIssue: null });
        expect(r.reason?.pass).toBe("bank_link");
      }
      for (const [table, ids] of [["LedgerTransaction", ledger.map((x) => x.id)], ["BankPaymentLink", links.map((l) => l.id)], ["BankPaymentBatch", [batchId]]] as const) {
        for (const id of ids) expect(await prisma.auditLog.count({ where: { tableName: table, recordId: String(id), action: "create" } }), `${table} #${id}`).toBe(1);
      }
      expect(await listBankPaymentBatches()).toMatchObject({ ok: true, batches: [{ id: batchId, rowCount: 3, totalAmount: 6_300_000, undone: null }] });
      // Ghi lại cùng lựa chọn: mọi dòng bị chặn vì đã ghi.
      const again = await preview(selections);
      expect(again.lines).toEqual([]);
      expect(again.blocked.map((b) => b.reasons[0].code)).toEqual(["linked", "linked", "linked"]);
    });

    it("UNC «Sau ngày dữ liệu ERP»: cần xác nhận nhóm; ghi xong ngày cắt và trạng thái UNC khác không đổi", async () => {
      const selections = [await sel(ENTRIES.D)];
      const plan = await preview(selections);
      expect(plan.lines[0]).toMatchObject({ status: "after_cutoff" });
      expect(plan.lines[0].warnings.map((x) => x.code)).toContain("after_cutoff");
      const before = { cutoff: await loadCutoff(), rows: (await rowsOf()).map((r) => [r.bankKey, r.status]) };
      expect(await commit(plan, selections, { acks: plan.acknowledgements.filter((a) => a.warningCode !== "after_cutoff") }))
        .toMatchObject({ ok: false, message: expect.stringMatching(/Xác nhận chưa khớp/) });
      expect(await commit(plan, selections)).toMatchObject({ ok: true });
      expect(await loadCutoff()).toEqual(before.cutoff);
      const after = new Map((await rowsOf()).map((r) => [r.bankKey, r.status]));
      for (const [key, status] of before.rows) expect(after.get(key as string)).toBe(key === selections[0].bankKey ? "recorded" : status);
    });
  });

  describe("mốc chuyển đổi và kỳ đã ký", () => {
    it("UNC trước mốc bị chặn; gửi kỳ ghi đè không có trong bản xem trước bị từ chối", async () => {
      const selections = [await sel(ENTRIES.A), await sel(ENTRIES.E)];
      const plan = await preview(selections);
      expect(plan.blocked).toMatchObject([{ reasons: [{ code: "before_cutover", detail: expect.stringContaining("Trước mốc chuyển đổi") }] }]);
      const fake = [{ supplierId: w.s1, projectId: w.p1, periodId: 999, periodFrom: "2026-10-27", periodTo: "2026-11-26" }];
      expect(await commit(plan, selections, { overrides: fake })).toMatchObject({ ok: false, message: expect.stringMatching(/kỳ đã ký ghi đè chưa khớp/) });
      expect(await prisma.bankPaymentBatch.count()).toBe(0);
    });

    it("chưa có mốc chuyển đổi: không dòng nào ghi được", async () => {
      const run = await prisma.importRun.findFirstOrThrow();
      await prisma.importRun.update({ where: { id: run.id }, data: { status: "rolled_back" } });
      const plan = await preview([await sel(ENTRIES.A)]);
      expect(plan.lines).toEqual([]);
      expect(plan.blocked[0].reasons[0].code).toBe("no_cutover");
    });

    it("kỳ đã ký sau mốc: phải ghi đè đúng mọi kỳ đã ký từ ngày ghi; kỳ đông cứng lại một lần", async () => {
      const recon = (from: string, to: string) =>
        prisma.supplierReconciliation.create({ data: { supplierId: w.s1, projectId: w.p1, periodFrom: day(from), periodTo: day(to), signedBySupplier: true, signedDate: day(to) } });
      const p1 = await recon("2026-11-27", "2026-12-26");
      const p2 = await recon("2026-12-27", "2027-01-26");
      const selections = [await sel(ENTRIES.A)];
      const plan = await preview(selections);
      expect(plan.lines[0]).toMatchObject({ signed: true });
      expect(plan.overrides.map((o) => o.periodId)).toEqual([p1.id, p2.id]);
      expect(await commit(plan, selections, { overrides: plan.overrides.slice(0, 1) })).toMatchObject({ ok: false, message: expect.stringMatching(/kỳ đã ký ghi đè/) });
      const res = await commit(plan, selections);
      expect(res).toMatchObject({ ok: true });
      const batch = await prisma.bankPaymentBatch.findFirstOrThrow();
      expect(batch.adminOverride).toBe(true);
      expect((batch.sideEffects as { refrozenPeriodIds: number[] }).refrozenPeriodIds).toEqual([p1.id, p2.id]);
      const refrozen = await prisma.auditLog.findMany({ where: { tableName: "SupplierReconciliation", afterJson: { path: ["event"], equals: "refrozen_after_admin_edit" } } });
      expect(refrozen.map((x) => x.recordId).sort()).toEqual([String(p1.id), String(p2.id)].sort());
      expect((refrozen[0].afterJson as { reason: string }).reason).toMatch(/^Ghi từ sổ ngân hàng lô #\d+: dòng #\d+$/);
      const [a, b] = await prisma.supplierReconciliation.findMany({ where: { id: { in: [p1.id, p2.id] } }, orderBy: { periodFrom: "asc" } });
      expect(Number(a.totalPaid)).toBe(1_100_000);
      expect(Number(b.openingBalance)).toBe(Number(a.closingBalance));
    });
  });

  describe("chống ghi trùng", () => {
    it("tệp thứ hai chứa cùng UNC: báo cáo nhận là đã ghi, không ghi được lần nữa", async () => {
      const batchId = await write([await sel(ENTRIES.A)]);
      const extra: LedgerEntry = { date: " 12/12/2026", voucher: "UNC", desc: "Phí chuyển tiền", tk: "6428", chi: 11_000, payee: "Ngân hàng" };
      const second = await open([...Object.values(ENTRIES), extra], "so-chi-tiet-2.xlsx");
      const key = await keyOf(ENTRIES.A, second);
      expect((await rowsOf(second)).find((r) => r.bankKey === key)).toMatchObject({ status: "recorded", batchId });
      const plan = await preview([{ bankKey: key, projectId: null, side: "both" }], second);
      expect(plan.blocked[0].reasons[0]).toMatchObject({ code: "linked", detail: `Đã ghi ở lô #${batchId}` });
    });

    it("khóa UNC trôi ở tệp sau (diễn giải bị sửa): dòng đã ghi từ ngân hàng vẫn chặn cùng NCC cùng số tiền", async () => {
      // UNC chưa rõ công trình, số tròn: bộ khớp không khớp được, chỉ chặn cứng bắt được dòng đã ghi ở lô trước.
      await write([await sel(ENTRIES.C, { projectId: w.p1 })]);
      const drifted: LedgerEntry = { ...ENTRIES.C, desc: "Chuyển tiền hàng đợt 1" };
      const second = await open([drifted], "so-chi-tiet-sua.xlsx");
      const row = (await rowsOf(second))[0];
      expect(row).toMatchObject({ status: "missing", batchId: null });
      const plan = await preview([{ bankKey: row.bankKey!, projectId: w.p1, side: "both" }], second);
      expect(plan.lines).toEqual([]);
      expect(plan.blocked[0].reasons.map((r) => r.code)).toEqual(["same_supplier_amount"]);
    });

    it("mã xem trước cũ sau khi ERP đổi bị từ chối, không ghi gì", async () => {
      const selections = [await sel(ENTRIES.A)];
      const plan = await preview(selections);
      await payment(w.s1, w.p2, "2026-12-05", 1_100_000);
      expect(await commit(plan, selections)).toMatchObject({ ok: false, message: "Số liệu đã đổi — xem trước lại" });
      expect(await prisma.bankPaymentLink.count()).toBe(0);
    });

    it("hai lệnh ghi song song cùng dòng: đúng một lô", async () => {
      const selections = [await sel(ENTRIES.A)];
      const plan = await preview(selections);
      const results = await Promise.all([commit(plan, selections), commit(plan, selections)]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toMatchObject({ message: expect.stringMatching(/UNC vừa được ghi ở lô khác|Số liệu đã đổi/) });
      expect(await prisma.bankPaymentBatch.count()).toBe(1);
      expect(await prisma.bankPaymentLink.count()).toBe(1);
    });

    it("dòng đợt thanh toán chưa đóng (đã duyệt, nhân công) cùng cặp: chặn", async () => {
      const round = await prisma.paymentRound.create({ data: { month: "2026-12", sequence: 1, status: "approved", createdById: OWNER } });
      await prisma.paymentRoundItem.create({ data: { roundId: round.id, entityId: w.e1, supplierId: w.s1, projectId: w.p1, category: "nhan_cong" } });
      const plan = await preview([await sel(ENTRIES.A)]);
      expect(plan.blocked[0].reasons.map((r) => r.code)).toEqual(["payment_round"]);
    });

    it("dòng sinh từ đợt đã đóng cách 20 ngày: chặn", async () => {
      const round = await prisma.paymentRound.create({ data: { month: "2026-11", sequence: 1, status: "closed", createdById: OWNER } });
      const item = await prisma.paymentRoundItem.create({ data: { roundId: round.id, entityId: w.e1, supplierId: w.s1, projectId: w.p1, category: "vat_tu" } });
      await payment(w.s1, w.p1, "2026-11-12", 777_000, { paymentRoundItemId: item.id });
      const plan = await preview([await sel(ENTRIES.A)]);
      expect(plan.blocked[0].reasons.map((r) => r.code)).toEqual(["payment_round"]);
    });

    it("cùng NCC cùng số tiền ở công trình khác cách 7 ngày: chặn", async () => {
      await payment(w.s1, w.p2, "2026-12-12", 6_000_000);
      const plan = await preview([await sel(ENTRIES.F)]);
      expect(plan.blocked[0].reasons.map((r) => r.code)).toEqual(["same_supplier_amount"]);
    });

    it("NCC khác cùng công trình cùng số tiền cách 2 ngày: chặn", async () => {
      await payment(w.s2, w.p1, "2026-12-06", 3_000_000);
      const plan = await preview([await sel(ENTRIES.C, { projectId: w.p1 })]);
      expect(plan.blocked[0].reasons.map((r) => r.code)).toEqual(["other_supplier_amount"]);
    });

    it("hoàn tiền cùng số tiền, cùng người nhận trong tệp: chặn", async () => {
      const refund: LedgerEntry = { date: " 15/12/2026", voucher: "PT", desc: "Hoàn tiền", tk: "33105", thu: 1_100_000, payee: A };
      const id = await open([...Object.values(ENTRIES), refund], "so-co-hoan-tien.xlsx");
      const plan = await preview([await sel(ENTRIES.A, {}, id)], id);
      expect(plan.blocked[0].reasons.map((r) => r.code)).toEqual(["counter_entry"]);
    });

    it("hai UNC cùng NCC cùng số tiền cách 5 ngày, một UNC đã ghi: UNC còn lại vẫn ghi được", async () => {
      await write([await sel(ENTRIES.F)]);
      const plan = await preview([await sel(ENTRIES.G)]);
      expect(plan.blocked).toEqual([]);
      expect(plan.lines).toHaveLength(1);
    });
  });

  describe("lỗi giữa lô", () => {
    it("lần ghi sổ thứ ba ném lỗi: cả lô quay lui, một dòng audit bù nêu hai dòng sổ đã quay lui", async () => {
      const selections = [await sel(ENTRIES.A), await sel(ENTRIES.B), await sel(ENTRIES.C, { projectId: w.p1 })];
      const plan = await preview(selections);
      const original = LedgerService.prototype.create;
      let calls = 0;
      const spy = vi.spyOn(LedgerService.prototype, "create").mockImplementation(function (this: LedgerService, ...args) {
        calls += 1;
        if (calls === 3) throw new Error("lỗi giả lập");
        return original.apply(this, args);
      });
      try {
        expect(await commit(plan, selections)).toMatchObject({ ok: false });
      } finally {
        spy.mockRestore();
      }
      expect(await prisma.bankPaymentBatch.count()).toBe(0);
      expect(await prisma.bankPaymentLink.count()).toBe(0);
      expect(await prisma.ledgerTransaction.count({ where: { note: { startsWith: "Ghi từ sổ ngân hàng" } } })).toBe(0);
      const audits = await prisma.auditLog.findMany({ where: { tableName: "bank_payment_batches", action: "write_rolled_back" } });
      expect(audits).toHaveLength(1);
      const rolledBack = (audits[0].afterJson as { rolledBackLedgerIds: number[] }).rolledBackLedgerIds;
      expect(rolledBack).toHaveLength(2);
      // Giới hạn chung: audit `create` tự động của hai dòng đã quay lui vẫn còn (ghi bằng kết nối riêng).
      for (const id of rolledBack) expect(await prisma.auditLog.count({ where: { tableName: "LedgerTransaction", recordId: String(id), action: "create" } })).toBe(1);
    });
  });

  describe("cảnh báo", () => {
    it("ghi tạo kỳ tháng và đưa phiếu chờ vào sổ; hoàn tác giữ lại", async () => {
      const item = await prisma.item.create({ data: { code: "VT-1", name: "Vật tư thử", unit: "m3", type: "material" } });
      await prisma.supplierDeliveryDaily.create({ data: { supplierId: w.s1, projectId: w.p1, date: day("2026-12-01"), itemId: item.id, qty: 2, unit: "m3", unitPrice: 150_000 } });
      const plan = await preview([await sel(ENTRIES.A)]);
      expect(plan.lines[0].warnings.find((x) => x.code === "new_periods")?.detail).toBe("Tạo kỳ 27/11/2026–26/12/2026; đưa 1 phiếu chờ vào sổ");
      const batchId = await write([await sel(ENTRIES.A)]);
      const effects = (await prisma.bankPaymentBatch.findUniqueOrThrow({ where: { id: batchId } })).sideEffects as { createdPeriods: { periodFrom: string }[]; slipEventIds: number[] };
      expect(effects.createdPeriods.map((p) => p.periodFrom)).toEqual(["2026-11-27"]);
      expect(effects.slipEventIds).toHaveLength(1);
      const undoPlan = await previewUndo(batchId);
      expect(undoPlan).toMatchObject({ keptPeriods: [{ periodFrom: "2026-11-27" }], keptSlipEvents: 1 });
      expect(await undo(undoPlan)).toMatchObject({ ok: true, deleted: 1 });
      expect(await prisma.supplierReconciliation.count({ where: { supplierId: w.s1, projectId: w.p1, deletedAt: null } })).toBe(1);
      expect(await prisma.ledgerTransaction.count({ where: { id: { in: effects.slipEventIds }, deletedAt: null } })).toBe(1);
    });

    it("sổ nhân công cùng số tiền gần ngày: thiếu xác nhận thì từ chối", async () => {
      await prisma.ledgerTransaction.create({
        data: { ledgerType: "labor", date: day("2026-12-04"), transactionType: "thanh_toan", entityId: w.e1, partyId: w.c1, projectId: w.p1, amountTt: 1_100_000, totalTt: 1_100_000 },
      });
      const selections = [await sel(ENTRIES.A)];
      const plan = await preview(selections);
      expect(plan.lines[0].warnings.map((x) => x.code)).toContain("labor_same_amount");
      expect(await commit(plan, selections, { acks: plan.acknowledgements.filter((a) => a.warningCode !== "labor_same_amount") })).toMatchObject({ ok: false });
      expect(await commit(plan, selections, { acks: [...plan.acknowledgements, { bankKey: selections[0].bankKey, warningCode: "after_cutoff" }] })).toMatchObject({ ok: false });
      expect(await commit(plan, selections)).toMatchObject({ ok: true });
    });
  });

  describe("sửa tay, hoàn tác, quyền", () => {
    it("xóa tay dòng đã ghi: UNC lại «Chưa ghi nhận», ghi lại được; liên kết cũ nhả «ledger_deleted»", async () => {
      const first = await write([await sel(ENTRIES.A)]);
      const old = await prisma.bankPaymentLink.findFirstOrThrow({ where: { batchId: first } });
      await prisma.ledgerTransaction.update({ where: { id: old.ledgerTransactionId }, data: { deletedAt: new Date() } });
      expect((await rowsOf()).find((r) => r.bankKey === old.bankKey)?.status).toBe("missing");
      await write([await sel(ENTRIES.A)]);
      expect(await prisma.bankPaymentLink.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ releaseReason: "ledger_deleted" });
      expect(await prisma.bankPaymentLink.count({ where: { bankKey: old.bankKey, releasedAt: null } })).toBe(1);
    });

    it("hoàn tác sau khi bỏ tệp nguồn: xóa mềm dòng sổ, nhả liên kết; hoàn tác lần hai bị từ chối", async () => {
      const batchId = await write([await sel(ENTRIES.A), await sel(ENTRIES.B)]);
      const links = await prisma.bankPaymentLink.findMany({ where: { batchId }, orderBy: { id: "asc" } });
      await prisma.ledgerTransaction.update({ where: { id: links[1].ledgerTransactionId }, data: { deletedAt: new Date() } });
      await prisma.aiInboxFile.update({ where: { id: fileId }, data: { status: "discarded", discardedAt: new Date() } });
      const plan = await previewUndo(batchId);
      expect(plan.inboxFile).toMatchObject({ id: fileId, discarded: true });
      expect(plan.lines.map((l) => l.action)).toEqual(["delete", "release"]);
      expect(await undo(plan)).toMatchObject({ ok: true, deleted: 1, released: 1 });
      expect(await prisma.ledgerTransaction.findUniqueOrThrow({ where: { id: links[0].ledgerTransactionId } })).toMatchObject({ deletedAt: expect.any(Date) });
      expect((await prisma.bankPaymentLink.findMany({ where: { batchId }, orderBy: { id: "asc" } })).map((l) => l.releaseReason)).toEqual(["undo", "ledger_deleted"]);
      expect(await prisma.bankPaymentBatch.findUniqueOrThrow({ where: { id: batchId } })).toMatchObject({ undoneById: OWNER, undoneAt: expect.any(Date) });
      expect(await previewBankPaymentUndo(batchId)).toMatchObject({ ok: false, message: `Lô #${batchId} đã hoàn tác` });
      expect(await undo(plan)).toMatchObject({ ok: false });
    });

    it("hai lệnh hoàn tác song song: đúng một thành công", async () => {
      const batchId = await write([await sel(ENTRIES.A)]);
      const plan = await previewUndo(batchId);
      const results = await Promise.all([undo(plan), undo(plan)]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(await prisma.ledgerTransaction.count({ where: { note: `Ghi từ sổ ngân hàng — lô #${batchId}`, deletedAt: { not: null } } })).toBe(1);
    });

    it("dòng đã sửa tay sau khi ghi: báo cáo bỏ liên kết; xem trước hoàn tác liệt kê, thiếu xác nhận thì từ chối", async () => {
      const batchId = await write([await sel(ENTRIES.A)]);
      const link = await prisma.bankPaymentLink.findFirstOrThrow({ where: { batchId } });
      await prisma.ledgerTransaction.update({ where: { id: link.ledgerTransactionId }, data: { amountTt: 1_000_000, totalTt: 1_000_000 } });
      expect((await rowsOf()).find((r) => r.bankKey === link.bankKey)).toMatchObject({ linkIssue: "edited", batchId: null });
      const plan = await previewUndo(batchId);
      expect(plan.lines[0]).toMatchObject({ edited: true, action: "delete" });
      expect(plan.acknowledgements).toEqual([{ bankKey: link.bankKey, warningCode: "edited" }]);
      expect(await undo(plan, [])).toMatchObject({ ok: false, message: expect.stringMatching(/Xác nhận chưa khớp/) });
      expect(await undo(plan)).toMatchObject({ ok: true });
    });

    it("dòng đã duyệt sau khi ghi: hoàn tác phải xác nhận như dòng đã sửa", async () => {
      const batchId = await write([await sel(ENTRIES.A)]);
      const link = await prisma.bankPaymentLink.findFirstOrThrow({ where: { batchId } });
      await prisma.ledgerTransaction.update({ where: { id: link.ledgerTransactionId }, data: { status: "approved" } });
      const plan = await previewUndo(batchId);
      expect(plan.lines[0]).toMatchObject({ edited: true, action: "delete" });
      expect(await undo(plan, [])).toMatchObject({ ok: false, message: expect.stringMatching(/Xác nhận chưa khớp/) });
      expect(await undo(plan)).toMatchObject({ ok: true });
    });

    it("quyền: không phải chủ, admin khác, công nợ vật tư chưa phát hành → từ chối", async () => {
      const selections = [await sel(ENTRIES.A)];
      as(STAFF);
      expect(await previewBankPaymentWrite(fileId, selections)).toMatchObject({ ok: false });
      expect(await listBankPaymentBatches()).toMatchObject({ ok: false });
      await prisma.user.create({ data: { id: "ht-admin-2", name: "ht-admin-2", email: "ht-admin-2@test.local", role: "admin" } });
      as("ht-admin-2");
      expect(await previewBankPaymentWrite(fileId, selections)).toMatchObject({ ok: false });
      expect(await previewBankPaymentUndo(1)).toMatchObject({ ok: false });
      as(OWNER);
      await prisma.moduleAvailability.update({ where: { moduleKey: "cong-no-vt" }, data: { status: "development" } });
      expect(await previewBankPaymentWrite(fileId, selections)).toMatchObject({ ok: false, message: expect.stringMatching(/chưa phát hành/) });
      expect(await listBankPaymentBatches()).toMatchObject({ ok: false, message: expect.stringMatching(/chưa phát hành/) });
      await prisma.moduleAvailability.update({ where: { moduleKey: "cong-no-vt" }, data: { status: "ready" } });
    });

    it("lô 26 dòng bị từ chối trước khi đọc gì", async () => {
      const many = Array.from({ length: 26 }, (_, i) => ({ bankKey: `k${i}`, projectId: null, side: "both" as const }));
      expect(await previewBankPaymentWrite(fileId, many)).toMatchObject({ ok: false, message: "Tối đa 25 dòng một lô" });
    });
  });
});
