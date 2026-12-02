/**
 * Ghi cả phiếu giao hàng đã duyệt vào sổ phiếu ngày của NCC trong **một transaction** (`withInboxHandoff`,
 * loại `deliveries`), qua đúng các kiểm tra của đường nhập tay:
 *   1. khóa NCC (`lockSuppliers`);
 *   2. công trình còn (`assertProjectActive`), NCC còn trong danh mục;
 *   3. kỳ của cặp chưa ký (`assertPeriodOpen`, không có đường admin bỏ qua khóa);
 *   4. mọi vật tư còn trong danh mục (ĐVT lấy theo danh mục);
 *   5. tính lại cảnh báo trùng dưới khóa và so với các dấu đã tick;
 * rồi mới ghi từng dòng (`createDeliveryLineInTx`: sổ công nợ, báo giá tự tạo). Ghi chú mỗi dòng mang
 * "Hộp tệp AI #<id> · phiếu <số>" để truy ngược. NCC và dự án lấy từ lựa chọn chủ đã xác nhận, không từ client.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { toBusinessDateFromInput } from "@/lib/ledger/business-date";
import { assertPeriodOpen, lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import { assertProjectActive, createDeliveryLineInTx } from "@/lib/vat-tu-ncc/delivery-lines-tx";
import { isModuleReleased } from "@/lib/acl/module-availability";
import { HANDOFF_STALE, ITEM_GONE, withInboxHandoff } from "./handoff-tx";
import { MAX_DELIVERY_LINES } from "./extract/delivery-extract-schema";
import { findDeliveryDuplicates, INBOX_NOTE_PREFIX, slipKeyOf, type DeliveryDuplicate, type DuplicateQuery } from "./delivery-duplicates";

/** Giới hạn trên theo cột: SL Decimal(18, 4) < 1e14, tiền Decimal(18, 2) < 1e16 (chừa biên). */
const MAX_QTY = 1e13;
const MAX_MONEY = 1e15;

export const DUPLICATES_CHANGED = "Cảnh báo trùng vừa thay đổi — kiểm tra lại và tick xác nhận";
export const DELIVERY_MODULE_CLOSED = "Module Vật tư – NCC chưa mở — bật module đó trước khi ghi phiếu";

/** Số có tối đa `digits` chữ số thập phân (cột Decimal làm tròn phần dư, nên chặn trước). */
const maxDecimals = (digits: number) => (n: number) => Math.abs(n * 10 ** digits - Math.round(n * 10 ** digits)) < 1e-6;

const lineSchema = z.object({
  itemId: z.number({ error: "Chưa gán vật tư" }).int().positive("Chưa gán vật tư"),
  qty: z.number({ error: "Thiếu số lượng" }).positive("Số lượng phải > 0").lt(MAX_QTY, "Số lượng quá lớn")
    .refine(maxDecimals(4), "Số lượng tối đa 4 chữ số thập phân"),
  unitPrice: z.number().nonnegative("Đơn giá phải ≥ 0").lt(MAX_MONEY, "Đơn giá quá lớn").refine(maxDecimals(2), "Đơn giá tối đa 2 chữ số thập phân").nullable(),
  totalAmount: z.number().nonnegative("Thành tiền phải ≥ 0").lt(MAX_MONEY, "Thành tiền quá lớn").refine(maxDecimals(2), "Thành tiền tối đa 2 chữ số thập phân").nullable(),
  note: z.string().trim().max(200, "Ghi chú tối đa 200 ký tự").nullable(),
}).strict().refine((l) => l.totalAmount === null || l.unitPrice !== null, { message: "Dòng có thành tiền phải có đơn giá" });

export const deliveryCommitSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày của phiếu"),
  slipNumber: z.string().trim().max(60).nullable(),
  /** Người nhận hàng — ghi vào cột CB vật tư. */
  receiverName: z.string().trim().max(120).nullable(),
  lines: z.array(lineSchema).min(1, "Phiếu cần ít nhất một dòng").max(MAX_DELIVERY_LINES),
  /** Khóa cảnh báo trùng người duyệt đã tick (`row:<id>` / `slip:<id>`). */
  acks: z.array(z.string().max(40)).max(MAX_DELIVERY_LINES * 4),
}).strict();
export type DeliveryCommitPayload = z.infer<typeof deliveryCommitSchema>;

export type DeliveryCommitResult =
  | { committed: true; deliveryIds: number[]; supplierId: number; projectId: number }
  | { committed: false; duplicates: DeliveryDuplicate[] };

/** NCC và dự án chủ đã xác nhận cho phiếu (vai trò NCC, có id). */
export function deliveryTargetOf(confirmed: Prisma.JsonValue | null): { supplierId: number; projectId: number } | null {
  if (!confirmed || typeof confirmed !== "object" || Array.isArray(confirmed)) return null;
  const c = confirmed as Record<string, unknown>;
  const cp = c.counterparty as Record<string, unknown> | null | undefined;
  if (c.docType !== "delivery_slip" || typeof c.projectId !== "number" || cp?.role !== "supplier" || typeof cp.id !== "number") return null;
  return { supplierId: cp.id, projectId: c.projectId };
}

export async function commitDeliveryItem(itemId: number, ownerId: string, payload: DeliveryCommitPayload): Promise<DeliveryCommitResult> {
  const item = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, handoff: true, confirmed: true } });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  if (item.status !== "extracted" || item.handoff !== null) throw new Error(HANDOFF_STALE);
  const target = deliveryTargetOf(item.confirmed);
  if (!target) throw new Error("Phiếu chưa được xác nhận với một NCC và một dự án — bỏ tệp rồi tải lại");
  const { supplierId, projectId } = target;
  // Phiếu ghi vào sổ của module Vật tư – NCC: module đó phải đã mở (như bàn giao import kiểm màn import).
  if (!(await isModuleReleased("vat-tu-ncc"))) throw new Error(DELIVERY_MODULE_CLOSED);

  const date = toBusinessDateFromInput(payload.date);
  const slipKey = slipKeyOf(payload.slipNumber);
  const query: DuplicateQuery = { itemId, supplierId, projectId, date, slipKey, lines: payload.lines };
  const acks = new Set(payload.acks);
  const unacked = (list: DeliveryDuplicate[]) => list.some((d) => !acks.has(d.key));

  // Kiểm trước (ngoài transaction) để người duyệt thấy danh sách trùng mà không mở khung bàn giao.
  const before = await findDeliveryDuplicates(prisma, query);
  if (unacked(before)) return { committed: false, duplicates: before };

  const slipNumber = payload.slipNumber?.trim() || null;
  const baseNote = `${INBOX_NOTE_PREFIX}${itemId}${slipNumber ? ` · phiếu ${slipNumber}` : ""}`;
  const handoff = await withInboxHandoff(
    { itemId, ownerId, expect: ["extracted"], kind: "deliveries", confirmed: item.confirmed as Prisma.InputJsonValue },
    async (tx, row) => {
      // NCC / dự án đọc trước khung phải khớp lựa chọn trên dòng đã khóa (lựa chọn không đổi sau khi đọc chi tiết).
      const locked = deliveryTargetOf(row.confirmed);
      if (locked?.supplierId !== supplierId || locked.projectId !== projectId) throw new Error(HANDOFF_STALE);
      await lockSuppliers(tx, [supplierId]);
      await assertProjectActive(tx, projectId);
      const supplier = await tx.supplier.findFirst({ where: { id: supplierId, deletedAt: null }, select: { id: true } });
      if (!supplier) throw new Error("NCC đã chọn không còn trong danh mục — bỏ tệp rồi tải lại");
      await assertPeriodOpen(supplierId, projectId, date, tx);
      const itemIds = [...new Set(payload.lines.map((l) => l.itemId))];
      const items = await tx.item.findMany({ where: { id: { in: itemIds }, deletedAt: null }, select: { id: true, unit: true } });
      if (items.length !== itemIds.length) throw new Error("Có vật tư không còn trong danh mục — tải lại trang rồi gán lại");
      const unitOf = new Map(items.map((i) => [i.id, i.unit]));
      if (unacked(await findDeliveryDuplicates(tx, query))) throw new Error(DUPLICATES_CHANGED);

      const deliveryIds: number[] = [];
      for (const line of payload.lines) {
        const created = await createDeliveryLineInTx(tx, {
          supplierId, projectId, date: payload.date, itemId: line.itemId, qty: line.qty, unit: unitOf.get(line.itemId)!,
          unitPrice: line.unitPrice ?? undefined,
          totalAmount: line.unitPrice !== null ? line.totalAmount ?? undefined : undefined,
          cbVatTu: payload.receiverName?.trim() || undefined,
          note: line.note ? `${baseNote} · ${line.note}` : baseNote,
        }, date, { adminUserId: null });
        deliveryIds.push(created.id);
      }
      return { supplierId, projectId, date: payload.date, slipKey, slipNumber, deliveryIds };
    },
  );
  return { committed: true, deliveryIds: handoff.deliveryIds as number[], supplierId, projectId };
}
