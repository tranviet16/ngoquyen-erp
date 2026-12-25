/**
 * Gỡ (xóa mềm) một dòng phiếu vật tư ngày bên trong transaction đã mở, dùng chung cho nút xóa ở trang phiếu ngày
 * (`softDeleteDelivery`) và Hộp tệp AI (gỡ bản thừa của một tờ phiếu đã ghi hai lần).
 *
 * Caller chịu trách nhiệm guard ACL và khóa NCC (`lockSuppliers`). Dòng, dòng công nợ đối ứng và báo giá tự tạo của nó đi
 * cùng nhau; kỳ đã ký thì từ chối, trừ đường admin đã xác nhận.
 *
 * Không "use server": hàm nhận client transaction không được lộ ra làm server action.
 */

import { syncAutoQuote } from "./auto-quote-sync";
import { anyLocked, type DeliveryLinesTx, type DeliveryLineWriteOptions } from "./delivery-lines-tx";
import { applyAdminSlipChange } from "./locked-delivery-edit";
import { requireProjectId } from "./pair-scope";
import { assertPeriodOpen } from "./period-lock";

export async function softDeleteDeliveryInTx(
  tx: DeliveryLinesTx, { id, supplierId }: { id: number; supplierId: number }, { adminUserId }: DeliveryLineWriteOptions,
) {
  const guard = adminUserId ? ({ adminOverride: true } as const) : undefined;
  const current = await tx.supplierDeliveryDaily.findUnique({
    where: { id },
    select: { date: true, projectId: true, itemId: true, qty: true, unitPrice: true },
  });
  if (!current) throw new Error("Forbidden");
  const currentProjectId = requireProjectId(current.projectId, `Phiếu #${id}`);
  await assertPeriodOpen(supplierId, currentProjectId, current.date, tx, guard);
  // Phiếu đã chốt kỳ (chưa ký) có tối đa 1 event lay_hang đối ứng (deliveryId
  // unique) — gỡ cùng lúc để sổ cái khớp. Event có thể mang ngày khác phiếu (phiếu đã dời
  // ngày sau khi chốt) nên kiểm khoá kỳ theo ngày + cặp của event trước khi xoá.
  const event = await tx.ledgerTransaction.findFirst({
    where: { deliveryId: id, deletedAt: null },
    select: { id: true, date: true, partyId: true, projectId: true },
  });
  const eventProjectId = event ? requireProjectId(event.projectId, `Sự kiện #${event.id}`) : null;
  if (event) await assertPeriodOpen(event.partyId, eventProjectId!, event.date, tx, guard);
  const locked =
    adminUserId != null &&
    (await anyLocked(tx, supplierId, [
      { projectId: currentProjectId, date: current.date },
      ...(event ? [{ projectId: eventProjectId!, date: event.date }] : []),
    ]));
  const updated = await tx.supplierDeliveryDaily.update({ where: { id, supplierId }, data: { deletedAt: new Date() } });
  if (locked) {
    // Kỳ khoá (admin): gỡ tiền của phiếu (điều chỉnh âm / gỡ dòng công nợ) + đông cứng lại kỳ đã ký.
    await applyAdminSlipChange(tx, { id, supplierId, ...current }, null, adminUserId!);
  } else if (event) {
    await tx.ledgerTransaction.update({ where: { id: event.id }, data: { deletedAt: new Date() } });
  }
  // Báo giá tự tạo đi theo phiếu: phiếu bị xoá thì báo giá đó cũng bị xoá (bản đã sửa tay thì giữ).
  await syncAutoQuote(tx, id, null);
  return updated;
}
