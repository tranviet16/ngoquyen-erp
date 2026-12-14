/**
 * Dữ liệu dựng sẵn cho test tích hợp "Đối chiếu chi NCC" (số liệu tổng hợp, NCC đánh số, số tiền giả). Gọi sau
 * `truncateAll()`; mọi vi.mock của tệp test áp dụng cho các module helper này nạp.
 */
import { expect } from "vitest";
import { prisma } from "@/lib/prisma";
import { detectExcelTemplates } from "@/lib/hop-tep-ai/inbox-service";
import { XLSX_MIME } from "@/lib/hop-tep-ai/inbox-types";
import { openBankReconciliation } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import { ledgerBuffer, type LedgerEntry, type LedgerFixture } from "@/lib/hop-tep-ai/__tests__/bank-ledger-fixture";
import { OWNER, STAFF, as, fileOf, seedInboxWorld, upload, type InboxWorld } from "./hop-tep-ai-world";

export const ENTRIES: LedgerEntry[] = [
  { date: " 03/01/2026", voucher: "UNC", desc: "Phí quản lý tài khoản", tk: 6428, chi: 22_000 },
  { date: " 05/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: 33105, chi: 30_000_000 },
  { date: " 06/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: 33105, chi: 12_345_000 },
  { date: " 07/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Nam", tk: 33105, chi: 20_000_000 },
  { date: " 08/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: 33105, chi: 7_000_000 },
  { date: " 09/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: 33105, chi: 9_000_000 },
  { date: " 10/01/2026", voucher: "UNC", desc: "Nộp tiền điện tháng 12", tk: 33105, chi: 1_500_000 },
  { date: " 11/01/2026", voucher: "UNC", desc: "Thanh toán phí dịch vụ", tk: 33105, chi: 2_000_000 },
  { date: " 12/01/2026", voucher: "PC07", desc: "Nộp tiền mặt vào TK", tk: "1111", thu: 100_000_000 },
  { date: " 20/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: 33105, chi: 5_000_000 },
];
export const LATER: LedgerEntry = { date: " 25/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: 33105, chi: 3_000_000 };

/** Tên NCC giả trùng đúng tên người nhận đầu của `PAYEE_ENTRIES`; test cần tạo NCC này. */
export const TWIN_SUPPLIER = "Công ty Vật tư A";

/** Sổ chi tiết tài khoản (mọi tài khoản ngân hàng) có cột người nhận; người nhận đầu trùng tên `TWIN_SUPPLIER`. */
export const PAYEE_ENTRIES: LedgerEntry[] = [
  { date: " 05/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Đông", tk: "33105:CT.A", chi: 30_000_000, payee: TWIN_SUPPLIER },
  { date: " 06/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - Đường mới", tk: "33105:DT.B", chi: 7_770_000, payee: "Người nhận B" },
  { date: " 07/01/2026", voucher: "UNC", desc: "Trả tiền vật tư - khu Nam", tk: "33105", chi: 20_000_000, payee: "Người nhận C" },
];

export interface BankWorld extends InboxWorld { p3: number; s2: number; ledger: Record<string, number>; }

/**
 * Dự án p3 đã xong, NCC s2 đã xóa mềm; sổ công nợ có thanh toán khớp một phần với ENTRIES, một dòng ngày tương lai và
 * một dòng lấy hàng; trang Chi tiền Dự án có một khoản chuyển khoản; quy tắc "khu đông" → p1, "khu nam" → p3.
 */
export async function seedBankWorld(): Promise<BankWorld> {
  const w = await seedInboxWorld();
  const p3 = (await prisma.project.create({ data: { code: "HT-3", name: "Nhà kho", status: "completed", entityId: w.e1 } })).id;
  const s2 = (await prisma.supplier.create({ data: { name: "NCC #2" } })).id;
  const pay = async (projectId: number, partyId: number, date: string, tt: number, hd = tt, transactionType = "thanh_toan") =>
    (await prisma.ledgerTransaction.create({
      data: {
        ledgerType: "material", date: new Date(`${date}T00:00:00.000Z`), transactionType, entityId: w.e1, partyId, projectId,
        amountTt: tt, totalTt: tt, amountHd: hd, totalHd: hd,
      },
    })).id;
  const ledger = {
    l1: await pay(w.p1, w.s1, "2026-01-05", 30_000_000),
    l2: await pay(w.p1, s2, "2026-01-06", 12_345_000, 0),
    l3: await pay(w.p1, s2, "2026-01-06", 0, 12_500_000),
    l4: await pay(p3, s2, "2026-01-07", 20_000_000),
    l5: await pay(w.p1, w.s1, "2026-01-15", 4_000_000),
    future: await pay(w.p1, w.s1, "2099-01-01", 1_000_000),
    delivery: await pay(w.p1, w.s1, "2026-01-08", 7_000_000, 7_000_000, "lay_hang"),
  };
  await prisma.projectCashPayment.create({ data: { projectId: w.p1, date: new Date("2026-01-09T00:00:00.000Z"), content: "Chi NCC", bankVnd: 9_000_000, section: "I" } });
  await prisma.supplier.update({ where: { id: s2 }, data: { deletedAt: new Date() } });
  // Quy tắc tối thiểu: tên khu → dự án (khu Nam là dự án đã xong).
  for (const [position, phrase, projectId] of [[10, "khu đông", w.p1], [20, "khu nam", p3]] as const) {
    const rule = await prisma.bankDescriptionRule.create({ data: { position, anyPhrases: [phrase], outcome: "project" } });
    await prisma.bankDescriptionRuleProject.create({ data: { ruleId: rule.id, projectId } });
  }
  return { ...w, p3, s2, ledger };
}

/** Người tải lên (STAFF) tải tệp sổ; trả về id, phiên chuyển sang chủ. */
export async function uploadLedger(f: Partial<LedgerFixture> = {}, name = "so-ngan-hang.xlsx"): Promise<number> {
  as(STAFF);
  const { id } = await upload(fileOf(ledgerBuffer({ entries: ENTRIES, ...f }), name, XLSX_MIME));
  as(OWNER);
  return id;
}

/** Tải lên, nhận diện mẫu ra sổ ngân hàng và mở bảng đối chiếu. */
export async function openedLedger(f: Partial<LedgerFixture> = {}, name?: string): Promise<number> {
  const id = await uploadLedger(f, name);
  expect(await detectExcelTemplates([id])).toMatchObject({ ok: true, results: [{ id, result: "bank_ledger" }] });
  expect(await openBankReconciliation(id)).toMatchObject({ ok: true });
  return id;
}
