/**
 * Ghi một dòng phiếu vật tư ngày bên trong transaction đã mở, dùng chung cho nhập tay (`createDelivery`)
 * và Hộp tệp AI (ghi cả phiếu giao hàng trong một transaction).
 *
 * Caller chịu trách nhiệm các bước trước dòng nghiệp vụ đầu tiên: guard ACL, `lockSuppliers`,
 * `assertProjectActive`, `assertPeriodOpen`. Hàm ở đây giữ nguyên thứ tự còn lại của đường nhập tay:
 * kiểm kỳ khoá cho admin → tạo dòng → sổ công nợ (hoặc đường admin) → báo giá tự tạo.
 *
 * Không "use server": các hàm nhận client transaction không được lộ ra làm server action.
 */

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import type { prisma } from "@/lib/prisma";
import { LedgerService, type LedgerWriteClient } from "@/lib/ledger/ledger-service";
import { requireProjectId } from "./pair-scope";
import { periodLabel } from "./period";
import type { DeliveryInput } from "./schemas";
import { applyAdminSlipChange, lockedKindOf, type LockedEditTx } from "./locked-delivery-edit";
import { ensureMonthlyPeriodFor } from "./auto-monthly-period";
import { syncAutoQuote, type AutoQuoteChange } from "./auto-quote-sync";

/**
 * Trạng thái công nợ của phiếu sau khi ghi:
 *  - `posted`: phiếu thuộc kỳ đã chốt (chưa ký) của cặp và có đơn giá → dòng lấy hàng trên sổ công
 *    nợ đã được ghi / cập nhật ngay theo phiếu;
 *  - `awaiting_close`: phiếu thuộc kỳ chưa chốt → vào công nợ khi kế toán chốt kỳ;
 *  - `missing_price`: phiếu thuộc kỳ đã chốt nhưng chưa có đơn giá → chưa vào công nợ (nhập đơn giá
 *    hoặc chốt lại kỳ).
 */
export type DeliveryLedgerStatus = "posted" | "awaiting_close" | "missing_price";

/** Client của `prisma.$transaction` (client đã $extends nên không dùng Prisma.TransactionClient). */
export type DeliveryLinesTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

interface SyncableDelivery {
  id: number;
  supplierId: number;
  projectId: number | null;
  date: Date;
  itemId: number;
  qty: Prisma.Decimal;
  unitPrice: Prisma.Decimal | null;
}

/**
 * Giữ sổ công nợ khớp phiếu ngay khi phiếu được thêm / sửa, thay vì bắt chốt lại kỳ:
 * phiếu nằm trong kỳ đã chốt (marker chưa ký) của cặp và có đơn giá thì ghi / cập nhật event
 * lay_hang (idempotent theo deliveryId, như chốt kỳ lại cho riêng phiếu này). Phiếu ngoài kỳ đã chốt
 * (hoặc chưa có giá) không được có event: event cũ (nếu có) bị gỡ để phiếu chờ chốt kỳ.
 * Kỳ đã ký không tới được đây — caller đã kiểm khoá kỳ cho cả ngày / cặp cũ lẫn mới.
 */
export async function syncDeliveryLedger(tx: LedgerWriteClient, d: SyncableDelivery): Promise<DeliveryLedgerStatus> {
  const projectId = requireProjectId(d.projectId, `Phiếu #${d.id}`);
  // Tháng của phiếu chưa có kỳ → tự tạo kỳ tháng chưa ký (và ghi phiếu chờ của tháng đó) để phiếu vào
  // công nợ ngay; không tạo được (trước mốc, tương lai, thiếu Chủ thể…) thì phiếu chờ chốt kỳ như cũ.
  const ledger = new LedgerService("material");
  await ensureMonthlyPeriodFor(tx, d.supplierId, projectId, d.date, (input) => ledger.upsertFromDelivery(input, tx));
  const closed = await tx.supplierReconciliation.findFirst({
    where: {
      supplierId: d.supplierId,
      projectId,
      deletedAt: null,
      signedBySupplier: false,
      periodFrom: { lte: d.date },
      periodTo: { gte: d.date },
    },
    select: { periodFrom: true, periodTo: true },
  });
  if (closed && d.unitPrice != null) {
    await ledger.upsertFromDelivery(
      {
        deliveryId: d.id,
        date: d.date,
        partyId: d.supplierId,
        projectId,
        itemId: d.itemId,
        qty: d.qty,
        unitPrice: d.unitPrice,
        content: `Chốt kỳ ${periodLabel(closed.periodFrom, closed.periodTo)} — phiếu ngày #${d.id}`,
      },
      tx,
    );
    return "posted";
  }
  const event = await tx.ledgerTransaction.findFirst({
    where: { deliveryId: d.id, deletedAt: null },
    select: { id: true },
  });
  if (event) await tx.ledgerTransaction.update({ where: { id: event.id }, data: { deletedAt: new Date() } });
  return closed ? "missing_price" : "awaiting_close";
}

/** Đơn giá đi kèm thành tiền: nếu client chỉ gửi đơn giá, thành tiền = qty × đơn giá. */
export function pricingData(data: Pick<DeliveryInput, "qty" | "unitPrice" | "totalAmount">) {
  if (data.unitPrice === undefined) return {};
  const unitPrice = new Prisma.Decimal(data.unitPrice);
  const totalAmount =
    data.totalAmount !== undefined
      ? new Prisma.Decimal(data.totalAmount)
      : new Prisma.Decimal(data.qty).times(unitPrice);
  return { unitPrice, totalAmount };
}

export async function assertProjectActive(client: Pick<typeof prisma, "project">, projectId: number) {
  const project = await client.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } });
  if (!project) throw new Error(`Công trình #${projectId} không tồn tại`);
}

/** Phiếu đổi thì sổ công nợ, đối chiếu, báo giá và báo cáo công nợ vật tư có thể đổi theo. */
export function revalidateDeliveryViews(supplierId: number) {
  revalidatePath(`/vat-tu-ncc/${supplierId}/ngay`);
  revalidatePath(`/vat-tu-ncc/${supplierId}/bao-gia`);
  revalidatePath(`/vat-tu-ncc/${supplierId}/thang`);
  revalidatePath(`/vat-tu-ncc/${supplierId}/doi-chieu`);
  revalidatePath("/cong-no-vt", "layout");
}

/** Có (cặp, ngày) nào trong số này nằm trong kỳ đã ký / giai đoạn chuyển đổi không. */
export async function anyLocked(tx: LockedEditTx, supplierId: number, places: { projectId: number; date: Date }[]) {
  for (const p of places) {
    if (await lockedKindOf(tx, supplierId, p.projectId, p.date)) return true;
  }
  return false;
}

export interface DeliveryLineWriteOptions {
  /** Admin đã xác nhận bỏ qua khoá kỳ (đường nhập tay); null với mọi đường khác. */
  adminUserId: string | null;
}

/**
 * Tạo một dòng phiếu ngày đã qua guard và các kiểm tra của caller, rồi đồng bộ sổ công nợ và báo giá
 * tự tạo. `date` là ngày nghiệp vụ đã chuẩn hoá (`toBusinessDateFromInput`).
 */
export async function createDeliveryLineInTx(
  tx: DeliveryLinesTx,
  data: DeliveryInput,
  date: Date,
  { adminUserId }: DeliveryLineWriteOptions,
) {
  const locked = adminUserId != null && (await anyLocked(tx, data.supplierId, [{ projectId: data.projectId, date }]));
  const created = await tx.supplierDeliveryDaily.create({
    data: {
      supplierId: data.supplierId,
      projectId: data.projectId,
      date,
      itemId: data.itemId,
      qty: new Prisma.Decimal(data.qty),
      unit: data.unit,
      ...pricingData(data),
      cbVatTu: data.cbVatTu ?? null,
      chiHuyCt: data.chiHuyCt ?? null,
      keToan: data.keToan ?? null,
      note: data.note ?? null,
    },
  });
  // Kỳ khoá (admin): tiền vào công nợ + đông cứng lại kỳ đã ký. Còn lại: phiếu thêm vào kỳ đã chốt
  // vào công nợ ngay (nếu có đơn giá), không phải chốt lại kỳ.
  const ledgerStatus: DeliveryLedgerStatus = locked
    ? await applyAdminSlipChange(tx, null, created, adminUserId!)
    : await syncDeliveryLedger(tx, created);
  // Đơn giá mới (khác báo giá đang hiệu lực) → báo giá tự tạo, để lần sau form tự điền giá này.
  const quoteChange: AutoQuoteChange = await syncAutoQuote(tx, created.id, created);
  return { ...created, ledgerStatus, quoteChange };
}
