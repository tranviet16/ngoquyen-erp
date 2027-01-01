/**
 * Phần dùng chung của các đường sửa tay sổ công nợ vật tư (`material-ledger-service.ts`, hóa đơn NCC): kiểm dòng còn sống,
 * gộp thay đổi vào dòng hiện có, đông cứng lại kỳ đã ký khi admin ghi trong giai đoạn khóa.
 *
 * Không "use server": hàm nhận client transaction, caller đã kiểm quyền và giữ khóa NCC.
 */

import type { Prisma } from "@prisma/client";
import { toBusinessDateUtc } from "@/lib/ledger/business-date";
import { TRANSACTION_TYPE_LABELS } from "@/lib/ledger/transaction-classification";
import { refreezeSignedPeriodsFrom, type LockedEditTx } from "@/lib/vat-tu-ncc/locked-delivery-edit";
import { requireProjectId } from "@/lib/vat-tu-ncc/pair-scope";
import { formatDmy } from "@/lib/vat-tu-ncc/period-bounds";
import { transactionSchema, type TransactionInput } from "./schemas";

export type LedgerRow = Prisma.LedgerTransactionGetPayload<object>;

export type LedgerPlace = { partyId: number; projectId: number | null; date: Date; transactionType: string };

/** Giao dịch chạm nhiều dòng + khoá advisory → cần thời gian dài hơn mặc định 5s. */
export const LONG_TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 } as const;

/** Đông cứng lại kỳ đã ký của mọi cặp bị đụng (chỗ cũ + chỗ mới), mỗi cặp từ ngày sớm nhất. */
export async function refreezeTouchedPairs(client: LockedEditTx, places: LedgerPlace[], reason: string, adminUserId: string) {
  const fromByPair = new Map<string, { supplierId: number; projectId: number; date: Date }>();
  for (const p of places) {
    const projectId = requireProjectId(p.projectId);
    const key = `${p.partyId}|${projectId}`;
    const prev = fromByPair.get(key);
    if (!prev || p.date < prev.date) fromByPair.set(key, { supplierId: p.partyId, projectId, date: p.date });
  }
  for (const p of fromByPair.values()) {
    await refreezeSignedPeriodsFrom(client, p.supplierId, p.projectId, p.date, { reason, adminUserId });
  }
}

/** Lý do đông cứng lại (ghi vào audit của bảng đối chiếu). */
export function describeAdminLedgerWrite(verb: string, place: LedgerPlace, id: number) {
  const label = TRANSACTION_TYPE_LABELS[place.transactionType as keyof typeof TRANSACTION_TYPE_LABELS] ?? place.transactionType;
  return `Admin ${verb} ${label} ngày ${formatDmy(toBusinessDateUtc(place.date))} (#${id}) trong giai đoạn khoá`;
}

/** Dòng sổ vật tư còn sống, hoặc lỗi "không tồn tại". */
export function assertLiveMaterialRow<T extends { ledgerType: string; deletedAt: Date | null }>(id: number, row: T | null | undefined): T {
  if (!row || row.ledgerType !== "material" || row.deletedAt) throw new Error(`Giao dịch #${id} không tồn tại`);
  return row;
}

/** Gộp patch vào dòng hiện có rồi kiểm bằng schema của nhập tay. */
export function mergeTransactionPatch(current: LedgerRow, patch: Record<string, unknown>): TransactionInput {
  const id = current.id;
  const merged: TransactionInput = {
    date: (patch.date as string | undefined) ?? current.date.toISOString(),
    transactionType: (patch.transactionType as TransactionInput["transactionType"]) ?? (current.transactionType as TransactionInput["transactionType"]),
    entityId: (patch.entityId as number | undefined) ?? current.entityId,
    partyId: (patch.partyId as number | undefined) ?? current.partyId,
    projectId: requireProjectId(
      "projectId" in patch ? (patch.projectId as number | null) : current.projectId,
      `Giao dịch #${id}`,
    ),
    itemId: "itemId" in patch ? (patch.itemId as number | null) : current.itemId,
    amountTt: "amountTt" in patch ? String(patch.amountTt ?? "0") : current.amountTt.toString(),
    vatPctTt: "vatPctTt" in patch ? String(patch.vatPctTt ?? "0") : current.vatPctTt.toString(),
    amountHd: "amountHd" in patch ? String(patch.amountHd ?? "0") : current.amountHd.toString(),
    vatPctHd: "vatPctHd" in patch ? String(patch.vatPctHd ?? "0") : current.vatPctHd.toString(),
    invoiceNo: "invoiceNo" in patch ? (patch.invoiceNo as string | null) : current.invoiceNo,
    invoiceDate: "invoiceDate" in patch
      ? (patch.invoiceDate as string | null)
      : current.invoiceDate?.toISOString() ?? null,
    content: "content" in patch ? (patch.content as string | null) : current.content,
    status: (patch.status as TransactionInput["status"]) ?? (current.status as TransactionInput["status"]),
    note: "note" in patch ? (patch.note as string | null) : current.note,
  };

  return transactionSchema.parse(merged);
}
