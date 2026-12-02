"use server";

/**
 * Phiếu vật tư ngày — luôn thuộc một cặp NCC × công trình (CHECK supplier_delivery_project_required).
 * Mọi ghi chạy dưới khoá NCC rồi mới kiểm khoá kỳ của cặp + guard mốc chuyển đổi (period-lock.ts).
 */

import { prisma } from "@/lib/prisma";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { Prisma } from "@prisma/client";
import { deliverySchema, type DeliveryInput } from "./schemas";
import { assertPeriodOpen, lockSuppliers } from "./period-lock";
import { requireProjectId } from "./pair-scope";
import { toBusinessDateFromInput } from "@/lib/ledger/business-date";
import { requireActiveAdmin } from "@/lib/admin/require-active-admin";
import { applyAdminSlipChange } from "./locked-delivery-edit";
import { syncAutoQuote } from "./auto-quote-sync";
import {
  anyLocked,
  assertProjectActive,
  createDeliveryLineInTx,
  pricingData,
  revalidateDeliveryViews,
  syncDeliveryLedger,
  type DeliveryLedgerStatus,
} from "./delivery-lines-tx";

export type { DeliveryLedgerStatus } from "./delivery-lines-tx";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface DeliveryListOptions {
  /** Có thì chỉ trả phiếu của cặp (NCC, công trình); không có thì mọi công trình của NCC. */
  projectId?: number;
  dateFrom?: string;
  dateTo?: string;
}

function optionalProjectFilter(projectId: number | undefined) {
  return projectId === undefined ? {} : { projectId: requireProjectId(projectId) };
}

export async function listDeliveries(supplierId: number, opts?: DeliveryListOptions) {
  await requireReleasedModuleRequest("vat-tu-ncc");
  const dateFilter =
    opts?.dateFrom || opts?.dateTo
      ? {
          date: {
            ...(opts.dateFrom ? { gte: toBusinessDateFromInput(opts.dateFrom) } : {}),
            // Cận trên loại trừ (< to + 1 ngày) để phiếu trong ngày `dateTo` luôn được tính.
            ...(opts.dateTo ? { lt: new Date(toBusinessDateFromInput(opts.dateTo).getTime() + DAY_MS) } : {}),
          },
        }
      : {};
  return prisma.supplierDeliveryDaily.findMany({
    where: { supplierId, deletedAt: null, ...optionalProjectFilter(opts?.projectId), ...dateFilter },
    orderBy: [{ date: "desc" }, { id: "desc" }],
  });
}

/**
 * Vật tư tháng của NCC (tuỳ chọn lọc theo công trình). Truy vấn bảng có GROUP BY thay vì view
 * `vw_supplier_delivery_monthly` vì view không có cột công trình; cùng hình dạng kết quả.
 */
export async function listDeliveriesMonthly(supplierId: number, opts?: { projectId?: number }) {
  await requireReleasedModuleRequest("vat-tu-ncc");
  const projectFilter =
    opts?.projectId === undefined ? Prisma.empty : Prisma.sql`AND "projectId" = ${requireProjectId(opts.projectId)}`;
  return prisma.$queryRaw<
    { supplier_id: number; item_id: number; month: Date; qty: unknown; unit: string }[]
  >`
    SELECT
      "supplierId"                AS supplier_id,
      "itemId"                    AS item_id,
      date_trunc('month', "date") AS month,
      SUM("qty")                  AS qty,
      MAX("unit")                 AS unit
    FROM supplier_delivery_daily
    WHERE "deletedAt" IS NULL AND "supplierId" = ${supplierId} ${projectFilter}
    GROUP BY "supplierId", "itemId", date_trunc('month', "date")
    ORDER BY month DESC, item_id ASC
  `;
}

/**
 * Admin đã xác nhận cảnh báo "kỳ đã ký / kỳ chuyển đổi" và vẫn muốn thêm / sửa / xoá: bỏ qua khoá kỳ,
 * ghi thay đổi tiền vào công nợ và đông cứng lại các kỳ đã ký (locked-delivery-edit.ts). Server tự
 * kiểm admin — không tin cờ từ client.
 */
export interface LockedOverrideOptions {
  overrideLocked?: boolean;
}

/** Admin còn hoạt động khi client xin bỏ qua khoá kỳ; null khi không xin. */
async function overrideAdmin(opts: LockedOverrideOptions) {
  const adminUserId = opts.overrideLocked ? await requireActiveAdmin() : null;
  return { adminUserId, guard: adminUserId ? ({ adminOverride: true } as const) : undefined };
}

export async function createDelivery(input: DeliveryInput, opts: LockedOverrideOptions = {}) {
  await requireReleasedModuleRequest("vat-tu-ncc", { minLevel: "create", scope: "module" });
  const data = deliverySchema.parse(input);
  const { adminUserId, guard } = await overrideAdmin(opts);
  const date = toBusinessDateFromInput(data.date);
  const record = await prisma.$transaction(async (tx) => {
    // Khoá NCC rồi kiểm khoá kỳ của cặp trong cùng transaction — không đua với ký kỳ.
    await lockSuppliers(tx, [data.supplierId]);
    await assertProjectActive(tx, data.projectId);
    await assertPeriodOpen(data.supplierId, data.projectId, date, tx, guard);
    // Kiểm kỳ khoá cho admin, tạo dòng, sổ công nợ, báo giá tự tạo (dùng chung với Hộp tệp AI).
    return createDeliveryLineInTx(tx, data, date, { adminUserId });
  });
  revalidateDeliveryViews(data.supplierId);
  return record;
}

export async function updateDelivery(id: number, input: DeliveryInput, opts: LockedOverrideOptions = {}) {
  const data = deliverySchema.parse(input);
  const existing = await prisma.supplierDeliveryDaily.findUnique({ where: { id }, select: { supplierId: true } });
  if (!existing || existing.supplierId !== data.supplierId) throw new Error("Forbidden");
  await requireReleasedModuleRequest("vat-tu-ncc", { minLevel: "edit", scope: "module" });
  const { adminUserId, guard } = await overrideAdmin(opts);
  const newDate = toBusinessDateFromInput(data.date);
  const record = await prisma.$transaction(async (tx) => {
    await lockSuppliers(tx, [existing.supplierId]);
    // Đọc lại dưới khoá: chặn cả (cặp cũ, ngày cũ) lẫn (cặp mới, ngày mới) — không cho kéo phiếu
    // ra/vào kỳ đã ký của cặp nào, kể cả khi đổi công trình.
    const current = await tx.supplierDeliveryDaily.findUnique({
      where: { id },
      select: { date: true, projectId: true, itemId: true, qty: true, unitPrice: true },
    });
    if (!current) throw new Error("Forbidden");
    const currentProjectId = requireProjectId(current.projectId, `Phiếu #${id}`);
    if (data.projectId !== currentProjectId) await assertProjectActive(tx, data.projectId);
    await assertPeriodOpen(existing.supplierId, currentProjectId, current.date, tx, guard);
    await assertPeriodOpen(existing.supplierId, data.projectId, newDate, tx, guard);
    // Chỉ các trường quyết định số tiền/kỳ/cặp mới làm event lệch; sửa CB vật tư, CHCT, KT,
    // ghi chú, ĐVT không cần chốt lại.
    const affectsLedger =
      current.date.getTime() !== newDate.getTime() ||
      currentProjectId !== data.projectId ||
      current.itemId !== data.itemId ||
      !new Prisma.Decimal(data.qty).equals(current.qty) ||
      (data.unitPrice !== undefined &&
        (current.unitPrice == null || !new Prisma.Decimal(data.unitPrice).equals(current.unitPrice)));
    // Phiếu đã chốt có event lay_hang đối ứng (ngày/qty/giá đã chụp lúc chốt). Kiểm khoá kỳ theo NGÀY
    // + CẶP CỦA EVENT (event có thể nằm trong kỳ đã ký dù phiếu đã dời ngày) trước khi đụng tới nó;
    // sau khi ghi phiếu, event được đồng bộ theo phiếu mới (syncDeliveryLedger) — số lượng / đơn giá
    // cũ không bao giờ được ký đông cứng.
    const event = await tx.ledgerTransaction.findFirst({
      where: { deliveryId: id, deletedAt: null },
      select: { id: true, date: true, partyId: true, projectId: true },
    });
    const eventProjectId = event ? requireProjectId(event.projectId, `Sự kiện #${event.id}`) : null;
    if (event) await assertPeriodOpen(event.partyId, eventProjectId!, event.date, tx, guard);
    // Admin đã xác nhận: chỗ cũ, chỗ mới hoặc dòng công nợ của phiếu nằm trong kỳ khoá → đi đường admin.
    const locked =
      adminUserId != null &&
      (await anyLocked(tx, existing.supplierId, [
        { projectId: currentProjectId, date: current.date },
        { projectId: data.projectId, date: newDate },
        ...(event ? [{ projectId: eventProjectId!, date: event.date }] : []),
      ]));
    const updated = await tx.supplierDeliveryDaily.update({
      where: { id, supplierId: existing.supplierId },
      data: {
        projectId: data.projectId,
        date: newDate,
        itemId: data.itemId,
        qty: new Prisma.Decimal(data.qty),
        unit: data.unit,
        ...pricingData(data),
        cbVatTu: data.cbVatTu ?? null,
        chiHuyCt: data.chiHuyCt ?? null,
        keToan: data.keToan ?? null,
        note: data.note ?? null,
        updatedAt: new Date(),
      },
    });
    // Báo giá tự tạo chỉ phụ thuộc vật tư, ngày, đơn giá — sửa ghi chú / cán bộ không đụng tới báo giá.
    const quoteChange =
      current.date.getTime() !== newDate.getTime() ||
      current.itemId !== data.itemId ||
      !(current.unitPrice == null ? updated.unitPrice == null : updated.unitPrice?.equals(current.unitPrice))
        ? await syncAutoQuote(tx, id, updated)
        : null;
    if (locked) {
      // Kỳ khoá: gỡ tiền ở chỗ cũ, ghi ở chỗ mới, đông cứng lại các kỳ đã ký (sửa chữ thì không đổi tiền).
      const ledgerStatus: DeliveryLedgerStatus = affectsLedger
        ? await applyAdminSlipChange(tx, { id, supplierId: existing.supplierId, ...current }, updated, adminUserId!)
        : "posted";
      return { ...updated, ledgerStatus, quoteChange };
    }
    // Sửa CB vật tư, CHCT, KT, ghi chú, ĐVT không đổi tiền → giữ nguyên event; còn lại (hoặc phiếu
    // chưa có event) thì đồng bộ sổ công nợ theo phiếu mới.
    const ledgerStatus: DeliveryLedgerStatus =
      affectsLedger || !event ? await syncDeliveryLedger(tx, updated) : "posted";
    return { ...updated, ledgerStatus, quoteChange };
  });
  revalidateDeliveryViews(data.supplierId);
  return record;
}

export async function softDeleteDelivery(id: number, supplierId: number, opts: LockedOverrideOptions = {}) {
  const existing = await prisma.supplierDeliveryDaily.findUnique({ where: { id }, select: { supplierId: true } });
  if (!existing || existing.supplierId !== supplierId) throw new Error("Forbidden");
  await requireReleasedModuleRequest("vat-tu-ncc", { minLevel: "edit", scope: "module" });
  const { adminUserId, guard } = await overrideAdmin(opts);
  const record = await prisma.$transaction(async (tx) => {
    await lockSuppliers(tx, [existing.supplierId]);
    const current = await tx.supplierDeliveryDaily.findUnique({
      where: { id },
      select: { date: true, projectId: true, itemId: true, qty: true, unitPrice: true },
    });
    if (!current) throw new Error("Forbidden");
    const currentProjectId = requireProjectId(current.projectId, `Phiếu #${id}`);
    await assertPeriodOpen(existing.supplierId, currentProjectId, current.date, tx, guard);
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
      (await anyLocked(tx, existing.supplierId, [
        { projectId: currentProjectId, date: current.date },
        ...(event ? [{ projectId: eventProjectId!, date: event.date }] : []),
      ]));
    const updated = await tx.supplierDeliveryDaily.update({
      where: { id, supplierId: existing.supplierId },
      data: { deletedAt: new Date() },
    });
    if (locked) {
      // Kỳ khoá (admin): gỡ tiền của phiếu (điều chỉnh âm / gỡ dòng công nợ) + đông cứng lại kỳ đã ký.
      await applyAdminSlipChange(tx, { id, supplierId: existing.supplierId, ...current }, null, adminUserId!);
    } else if (event) {
      await tx.ledgerTransaction.update({
        where: { id: event.id },
        data: { deletedAt: new Date() },
      });
    }
    // Báo giá tự tạo đi theo phiếu: phiếu bị xoá thì báo giá đó cũng bị xoá (bản đã sửa tay thì giữ).
    await syncAutoQuote(tx, id, null);
    return updated;
  });
  revalidateDeliveryViews(supplierId);
  return record;
}
