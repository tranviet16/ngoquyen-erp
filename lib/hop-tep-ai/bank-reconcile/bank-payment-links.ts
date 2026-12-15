/**
 * Đọc và nhả liên kết UNC ↔ dòng sổ công nợ vật tư ghi từ sổ ngân hàng. "Liên kết sống" khi đọc luôn nghĩa là chưa
 * nhả (`releasedAt IS NULL`) và dòng sổ chưa xóa mềm.
 *
 * Liên kết mà dòng sổ đã bị xóa tay vẫn giữ chỗ trong unique một phần ("bankKey") cho tới khi được nhả: lần ghi lô sau
 * nhả nó (`releaseDeadLinks`, trong transaction ghi) rồi mới ghi lại UNC đó.
 *
 * Không phải file "use server"; quyền do trang / action gọi kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { LiveLink } from "./bank-payment-link-check";
import type { PaymentSide } from "./reconcile-types";

/** Client chung hoặc client của một transaction. */
export type LinkClient = Pick<typeof prisma, "bankPaymentLink">;

const vnd = (x: Prisma.Decimal | number): number => Math.round(Number(x));
const SIDES: readonly PaymentSide[] = ["tt", "hd", "both"];
const sideOf = (s: string): PaymentSide => (SIDES.includes(s as PaymentSide) ? (s as PaymentSide) : "both");

/** Liên kết sống có khóa trong `keys` hoặc trỏ tới một dòng sổ trong `ledgerIds`, kèm dòng sổ lúc này. */
export async function loadLiveLinks(keys: readonly string[], ledgerIds: readonly number[], db: LinkClient = prisma): Promise<LiveLink[]> {
  if (keys.length === 0 && ledgerIds.length === 0) return [];
  const rows = await db.bankPaymentLink.findMany({
    where: {
      releasedAt: null,
      ledgerTransaction: { deletedAt: null },
      OR: [{ bankKey: { in: [...keys] } }, { ledgerTransactionId: { in: [...ledgerIds] } }],
    },
    select: {
      id: true, batchId: true, bankKey: true, payeeKey: true, objectCode: true, payeeMappingId: true, supplierId: true,
      projectId: true, side: true, amount: true, ledgerTransactionId: true,
      ledgerTransaction: { select: { ledgerType: true, transactionType: true, partyId: true, projectId: true, totalTt: true, totalHd: true } },
    },
    orderBy: { id: "asc" },
  });
  return rows.map((r) => ({
    id: r.id, batchId: r.batchId, bankKey: r.bankKey, payeeKey: r.payeeKey, objectCode: r.objectCode, payeeMappingId: r.payeeMappingId,
    supplierId: r.supplierId, projectId: r.projectId, side: sideOf(r.side), amount: vnd(r.amount), ledgerTransactionId: r.ledgerTransactionId,
    ledger: {
      ledgerType: r.ledgerTransaction.ledgerType, transactionType: r.ledgerTransaction.transactionType, partyId: r.ledgerTransaction.partyId,
      projectId: r.ledgerTransaction.projectId, tt: vnd(r.ledgerTransaction.totalTt), hd: vnd(r.ledgerTransaction.totalHd),
    },
  }));
}

/**
 * Nhả mọi liên kết chưa nhả có khóa trong `keys` mà dòng sổ đã bị xóa mềm. Mỗi liên kết một lệnh `update` (audit tự
 * động). Trả số liên kết đã nhả.
 */
export async function releaseDeadLinks(keys: readonly string[], tx: LinkClient): Promise<number> {
  if (keys.length === 0) return 0;
  const dead = await tx.bankPaymentLink.findMany({
    where: { releasedAt: null, bankKey: { in: [...keys] }, ledgerTransaction: { deletedAt: { not: null } } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  const now = new Date();
  for (const d of dead) {
    await tx.bankPaymentLink.update({ where: { id: d.id }, data: { releasedAt: now, releaseReason: "ledger_deleted" } });
  }
  return dead.length;
}
