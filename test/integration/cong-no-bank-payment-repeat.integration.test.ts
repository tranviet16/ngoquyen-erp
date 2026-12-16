/**
 * Integration test (Postgres tạm): ghi tay một khoản thanh toán lặp lại khoản đã ghi từ sổ ngân hàng phải được người nhập
 * xác nhận, ở mọi đường ghi tay của sổ công nợ vật tư — tab Thanh toán (ghi mới, sửa), lưới Nhập liệu (sửa ô, sửa tổng
 * của admin, dán nhiều dòng). Từ chối thì không có dòng sổ nào và không có audit nào được ghi. Số liệu giả.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/acl/released-module-request", async (original) => ({
  ...(await original<typeof import("@/lib/acl/released-module-request")>()),
  requireReleasedModuleRequest: vi.fn().mockResolvedValue({ userId: "nguoi-nhap", role: "admin" }),
}));
vi.mock("@/lib/admin/require-active-admin", () => ({ requireActiveAdmin: vi.fn().mockResolvedValue("nguoi-nhap") }));

import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import {
  adminPatchMaterialTransactionAction,
  bulkUpsertMaterialTransactionsAction,
  createMaterialTransactionAction,
  patchMaterialTransactionAction,
} from "@/lib/cong-no-vt/material-ledger-actions";
import { updateMaterialTransaction } from "@/lib/cong-no-vt/material-ledger-service";
import { XLSX_MIME } from "@/lib/hop-tep-ai/inbox-types";
import { BankPaymentRepeatError } from "@/lib/cong-no-vt/bank-payment-repeat";
import type { TransactionInput } from "@/lib/cong-no-vt/schemas";

const AMOUNT = 7_770_000;

describe("ghi tay lặp lại khoản đã ghi từ sổ ngân hàng (integration)", () => {
  let entityId: number, s1: number, s2: number, p1: number, p2: number, batchId: number, mappingId: number, bankRow: number;
  let seq = 0;

  /** Dòng sổ ghi từ sổ ngân hàng kèm liên kết còn sống, như lúc ghi lô. */
  async function bankPayment(over: { supplierId?: number; projectId?: number; date?: string; tt?: number; hd?: number } = {}): Promise<number> {
    const { supplierId = s1, projectId = p1, date = "2026-11-18", tt = AMOUNT, hd = AMOUNT } = over;
    const row = await prisma.ledgerTransaction.create({
      data: {
        ledgerType: "material", date: new Date(`${date}T00:00:00.000Z`), transactionType: "thanh_toan", entityId, partyId: supplierId, projectId,
        amountTt: tt, totalTt: tt, amountHd: hd, totalHd: hd,
      },
    });
    await prisma.bankPaymentLink.create({
      data: {
        batchId, bankKey: `khoa-${++seq}`, keyVersion: 1, bankDate: new Date(`${date}T00:00:00.000Z`), amount: tt || hd, excelRow: seq,
        payeeKey: "người nhận b", payeeMappingId: mappingId, supplierId, projectId, side: "both", ledgerTransactionId: row.id,
      },
    });
    return row.id;
  }

  const input = (over: Partial<TransactionInput> = {}): TransactionInput => ({
    date: "2026-11-20", transactionType: "thanh_toan", entityId, partyId: s1, projectId: p1,
    amountTt: String(AMOUNT), vatPctTt: "0", amountHd: "0", vatPctHd: "0", status: "pending", ...over,
  });
  const countRows = () => prisma.ledgerTransaction.count({ where: { deletedAt: null } });
  const refused = (...ids: number[]) => ({ ok: false, code: "bank_repeat", bankLedgerIds: ids });
  const newRow = async (over: Partial<TransactionInput> = {}) => {
    const r = await createMaterialTransactionAction(input(over));
    if (!r.ok) throw new Error(r.message);
    return r.id;
  };

  beforeEach(async () => {
    await truncateAll();
    entityId = (await prisma.entity.create({ data: { name: "Chủ thể 1", type: "company" } })).id;
    s1 = (await prisma.supplier.create({ data: { name: "NCC #1" } })).id;
    s2 = (await prisma.supplier.create({ data: { name: "NCC #2" } })).id;
    p1 = (await prisma.project.create({ data: { code: "CT-1", name: "Công trình 1", status: "active", entityId } })).id;
    p2 = (await prisma.project.create({ data: { code: "CT-2", name: "Công trình 2", status: "active", entityId } })).id;
    await prisma.user.create({ data: { id: "nguoi-nhap", name: "Người nhập", email: "nguoi-nhap@test.local", role: "admin" } });
    const file = await prisma.aiInboxFile.create({
      data: { uploaderId: "nguoi-nhap", filename: "so.xlsx", storedPath: "hop-tep-ai/so.xlsx", mimeType: XLSX_MIME, sizeBytes: 1, fileSha256: "a".repeat(64) },
    });
    batchId = (await prisma.bankPaymentBatch.create({
      data: { inboxFileId: file.id, fileSha256: file.fileSha256, uploaderId: "nguoi-nhap", createdById: "nguoi-nhap", rowCount: 1, totalAmount: AMOUNT },
    })).id;
    mappingId = (await prisma.bankPayeeMapping.create({ data: { payeeKey: "người nhận b", payeeLabel: "Người nhận B", outcome: "supplier", supplierId: s1 } })).id;
    bankRow = await bankPayment();
  });
  afterAll(async () => { await closeTestDb(); });

  it("ghi mới ở tab Thanh toán: bị từ chối kèm khoản đã có, không để lại dòng sổ hay audit; xác nhận đúng dòng thì ghi được", async () => {
    const rows = await countRows();
    const audits = await prisma.auditLog.count();
    const res = await createMaterialTransactionAction(input({ projectId: p2 })); // công trình khác vẫn hỏi
    expect(res).toMatchObject(refused(bankRow));
    expect(!res.ok && res.message).toContain(`ngày 18/11/2026, 7.770.000 đ, công trình CT-1 (lô #${batchId}, dòng sổ #${bankRow})`);
    expect(await countRows()).toBe(rows);
    expect(await prisma.auditLog.count()).toBe(audits);

    expect(await createMaterialTransactionAction(input(), { confirmedBankLedgerIds: [bankRow + 999] })).toMatchObject(refused(bankRow));
    expect(await createMaterialTransactionAction(input(), { confirmedBankLedgerIds: [bankRow] })).toMatchObject({ ok: true });
    expect(await countRows()).toBe(rows + 1);
  });

  it("admin bỏ qua khoá kỳ vẫn phải xác nhận khoản trùng", async () => {
    expect(await createMaterialTransactionAction(input(), { overrideLocked: true })).toMatchObject(refused(bankRow));
    expect(await createMaterialTransactionAction(input(), { overrideLocked: true, confirmedBankLedgerIds: [bankRow] })).toMatchObject({ ok: true });
  });

  it("số tiền so gồm VAT, như số ghi vào sổ", async () => {
    await bankPayment({ tt: 1_100_000, hd: 0 });
    expect(await createMaterialTransactionAction(input({ amountTt: "1000000", vatPctTt: "0.1" }))).toMatchObject({ ok: false, code: "bank_repeat" });
    expect(await createMaterialTransactionAction(input({ amountTt: "1100000", vatPctTt: "0.1" }))).toMatchObject({ ok: true });
  });

  it("không hỏi: NCC khác, số tiền khác, lệch quá 10 ngày, thuế hoá đơn, khoản nhập tay với nhau", async () => {
    for (const over of [
      { partyId: s2 }, { amountTt: "7770001" }, { date: "2026-11-29" }, { date: "2026-11-07" },
      { transactionType: "thue_hd", invoiceNo: "01", invoiceDate: "2026-11-20" },
    ] as Partial<TransactionInput>[]) {
      expect(await createMaterialTransactionAction(input(over))).toMatchObject({ ok: true });
    }
    await newRow({ amountTt: "5000000" });
    expect(await createMaterialTransactionAction(input({ amountTt: "5000000" }))).toMatchObject({ ok: true });
  });

  it("dòng ngân hàng đã xóa hoặc lô đã hoàn tác thì không còn là khoản trùng", async () => {
    await prisma.bankPaymentLink.update({ where: { ledgerTransactionId: bankRow }, data: { releasedAt: new Date(), releaseReason: "undo" } });
    await prisma.ledgerTransaction.update({ where: { id: bankRow }, data: { deletedAt: new Date() } });
    const other = await bankPayment();
    await prisma.ledgerTransaction.update({ where: { id: other }, data: { deletedAt: new Date() } });
    expect(await createMaterialTransactionAction(input())).toMatchObject({ ok: true });
  });

  it("lưới Nhập liệu: dòng rỗng sửa từng ô, ô làm dòng thành khoản trùng bị hỏi và dòng giữ nguyên", async () => {
    const created = await bulkUpsertMaterialTransactionsAction([input({ transactionType: "lay_hang", amountTt: "0" })]);
    if (!created.ok) throw new Error(created.message);
    const id = created.rows[0].id;
    expect(await patchMaterialTransactionAction(id, { transactionType: "thanh_toan" })).toMatchObject({ ok: true });
    expect(await patchMaterialTransactionAction(id, { amountTt: String(AMOUNT) })).toMatchObject(refused(bankRow));
    expect(Number((await prisma.ledgerTransaction.findUniqueOrThrow({ where: { id } })).totalTt)).toBe(0);

    expect(await patchMaterialTransactionAction(id, { amountTt: String(AMOUNT) }, { confirmedBankLedgerIds: [bankRow] })).toMatchObject({ ok: true });
    // Đã xác nhận: sửa tiếp nội dung, ngày gần đó không hỏi lại.
    expect(await patchMaterialTransactionAction(id, { content: "khoản riêng", date: "2026-11-21" })).toMatchObject({ ok: true });
  });

  it("sửa ngày, NCC hay tổng tiền (ô admin, hàm cập nhật cả dòng) thành khoản trùng đều bị hỏi", async () => {
    const far = await newRow({ date: "2026-12-10" });
    expect(await patchMaterialTransactionAction(far, { date: "2026-11-25" })).toMatchObject(refused(bankRow));
    expect(await patchMaterialTransactionAction(far, { date: "2026-11-25" }, { overrideLocked: true })).toMatchObject(refused(bankRow));
    await expect(updateMaterialTransaction(far, input())).rejects.toBeInstanceOf(BankPaymentRepeatError);

    const otherSupplier = await newRow({ partyId: s2 });
    expect(await patchMaterialTransactionAction(otherSupplier, { partyId: s1 })).toMatchObject(refused(bankRow));

    const small = await newRow({ amountTt: "1" });
    expect(await adminPatchMaterialTransactionAction(small, { totalTt: AMOUNT })).toMatchObject(refused(bankRow));
    expect(await adminPatchMaterialTransactionAction(small, { totalTt: AMOUNT }, { confirmedBankLedgerIds: [bankRow] })).toMatchObject({ ok: true });
  });

  it("sửa chính dòng ghi từ ngân hàng thì không hỏi: số tiền, dời ngày xa, đổi NCC, đổi loại rồi đổi lại", async () => {
    await bankPayment({ date: "2026-12-05" });
    await bankPayment({ supplierId: s2, projectId: p2, date: "2026-11-30" });
    for (const patch of [
      { amountHd: "0", content: "bổ sung" }, { amountHd: String(AMOUNT) },
      { date: "2026-11-30" }, { partyId: s2 }, { transactionType: "lay_hang" }, { transactionType: "thanh_toan" },
    ]) {
      expect(await patchMaterialTransactionAction(bankRow, patch)).toMatchObject({ ok: true });
    }
  });

  it("một lần dán vừa sửa dòng ngân hàng vừa thêm khoản trùng với số mới của nó thì vẫn hỏi", async () => {
    const batch = [
      { id: bankRow, amountTt: "8000000", amountHd: "8000000" }, input({ amountTt: "8000000" }), input(),
    ] as Parameters<typeof bulkUpsertMaterialTransactionsAction>[0];
    const res = await bulkUpsertMaterialTransactionsAction(batch);
    expect(res).toMatchObject(refused(bankRow));
    expect(!res.ok && res.message).toContain("• Dòng 2 trùng: ngày 18/11/2026, 8.000.000 đ"); // dòng 3 chỉ trùng số cũ
  });

  it("hơn 10 khoản ngân hàng bị lặp: mỗi lần chỉ đòi xác nhận đúng các khoản đã nêu", async () => {
    const ids = [bankRow];
    for (let i = 0; i < 11; i++) ids.push(await bankPayment());
    const first = await createMaterialTransactionAction(input());
    expect(first).toMatchObject(refused(...ids.slice(0, 10)));
    const message = first.ok ? "" : first.message;
    expect(message.match(/dòng sổ #/g)).toHaveLength(10);
    expect(message).toContain("Còn 2 khoản nữa");
    expect(await createMaterialTransactionAction(input(), { confirmedBankLedgerIds: ids.slice(0, 10) })).toMatchObject(refused(...ids.slice(10)));
    expect(await createMaterialTransactionAction(input(), { confirmedBankLedgerIds: ids })).toMatchObject({ ok: true });
  });

  it("dán nhiều dòng: hỏi một lần cho mọi dòng trùng, chưa xác nhận đủ thì không dòng nào được ghi", async () => {
    const second = await bankPayment({ supplierId: s2, projectId: p2, tt: 3_000_000, hd: 0 });
    const editable = await newRow({ amountTt: "9" });
    const rows = await countRows();
    const audits = await prisma.auditLog.count();
    const batch = [
      input({ amountTt: "1234567" }),
      input(),
      { id: editable, amountTt: "3000000", partyId: s2, projectId: p2 },
    ] as Parameters<typeof bulkUpsertMaterialTransactionsAction>[0];

    const res = await bulkUpsertMaterialTransactionsAction(batch);
    expect(res).toMatchObject(refused(bankRow, second));
    expect(!res.ok && res.message).toMatch(/Dòng 2 trùng: .*CT-1[\s\S]*Dòng 3 trùng: .*CT-2/);
    expect(await bulkUpsertMaterialTransactionsAction(batch, { confirmedBankLedgerIds: [bankRow] })).toMatchObject(refused(second));
    expect(await countRows()).toBe(rows);
    expect(await prisma.auditLog.count()).toBe(audits);

    expect(await bulkUpsertMaterialTransactionsAction(batch, { confirmedBankLedgerIds: [bankRow, second] })).toMatchObject({ ok: true });
    expect(await countRows()).toBe(rows + 2);
  });

  it("lô ngân hàng đang ghi dở giữ khoá NCC: lần nhập tay đợi lô xong rồi mới so, nên vẫn thấy khoản vừa ghi", async () => {
    let manual: ReturnType<typeof createMaterialTransactionAction> | undefined;
    let settled = false;
    const late = await prisma.$transaction(async (tx) => {
      await lockSuppliers(tx, [s2]);
      manual = createMaterialTransactionAction(input({ partyId: s2, projectId: p2, amountTt: "6543000" }));
      void manual.then(() => { settled = true; });
      await new Promise((r) => setTimeout(r, 400));
      expect(settled).toBe(false);
      return bankPayment({ supplierId: s2, projectId: p2, tt: 6_543_000, hd: 0 });
    }, { timeout: 20_000 });
    expect(await manual).toMatchObject(refused(late));
  });
});
