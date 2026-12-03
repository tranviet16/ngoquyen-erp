"use server";

/**
 * "Đổi ngày báo giá" của một chứng từ báo giá (tab "Báo giá ↔ Thực nhập"): đổi ngày chứng từ cùng ngày hiệu lực của
 * mọi dòng giá còn sống gắn với các dòng của nó (`priceQuoteId`), trong một transaction dưới khóa NCC
 * (`lockSuppliers`). Ghi từng dòng một (`update` có audit tự động; `updateMany` thì không). Báo giá tự tạo từ phiếu ngày
 * (`sourceDeliveryId`) không bao giờ gắn với chứng từ nên không bị đụng tới. Giá đã ghi trên phiếu ngày KHÔNG đổi.
 *
 * Xem trước (quyền đọc, `quote-document-date-preview.ts`): dòng giá đổi ngày, báo giá xen giữa, số phiếu ở mọi công
 * trình sẽ tra ra giá báo khác. Đổi ngày (quyền sửa vat-tu-ncc, như sửa một dòng ở trang Báo giá): báo giá xen giữa
 * phải được tick (`quote:<id>`); dưới khóa NCC tính lại — còn báo giá xen giữa chưa tick (danh sách vừa đổi) thì không
 * ghi gì và trả bản xem trước mới. Trả `ActionResult` (không ném) để lý do từ chối hiện được ở production.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { isIsoDate } from "@/lib/hop-tep-ai/delivery-draft";
import { parseIsoDateUtc } from "@/lib/ledger/business-date";
import { runAction, type ActionResult } from "./action-result";
import { lockSuppliers } from "./period-lock";
import { buildQuoteDatePreview, type QuoteDateChangePreview } from "./quote-document-date-preview";

const LOG_TAG = "vat-tu-ncc.quote-document-date-actions";

/** Kết quả đổi ngày: đã đổi, hoặc không ghi gì vì còn báo giá xen giữa chưa tick (kèm bản xem trước mới). */
export type QuoteDateChangeOutcome =
  | { applied: true; documentId: number; changedQuotes: number }
  | { applied: false; preview: QuoteDateChangePreview };

const acksSchema = z.array(z.string().max(40)).max(2000, "Danh sách xác nhận quá dài — tải lại trang");

function parseNewDate(newDate: unknown): Date {
  if (typeof newDate !== "string" || !isIsoDate(newDate)) throw new Error("Chọn ngày báo giá mới (dd/mm/yyyy)");
  return parseIsoDateUtc(newDate);
}

function assertIds(supplierId: unknown, documentId: unknown): asserts supplierId is number {
  for (const v of [supplierId, documentId]) {
    if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) throw new Error("Báo giá không hợp lệ — tải lại trang");
  }
}

export async function previewQuoteDateChangeAction(
  supplierId: number,
  documentId: number,
  newDate: string,
): Promise<ActionResult<{ preview: QuoteDateChangePreview }>> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("vat-tu-ncc");
    assertIds(supplierId, documentId);
    return { preview: await buildQuoteDatePreview(prisma, supplierId, documentId, parseNewDate(newDate)) };
  });
}

export async function changeQuoteDateAction(
  supplierId: number,
  documentId: number,
  newDate: string,
  acks: string[] = [],
): Promise<ActionResult<QuoteDateChangeOutcome>> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("vat-tu-ncc", { minLevel: "edit", scope: "module" });
    assertIds(supplierId, documentId);
    const date = parseNewDate(newDate);
    const acked = new Set(acksSchema.parse(acks));
    const outcome = await prisma.$transaction(async (tx): Promise<QuoteDateChangeOutcome> => {
      await lockSuppliers(tx, [supplierId]);
      // Tính lại dưới khóa: báo giá xen giữa mới xuất hiện (hoặc chưa tick) → không ghi gì, trả danh sách mới.
      const preview = await buildQuoteDatePreview(tx, supplierId, documentId, date);
      if (preview.conflicts.some((c) => !acked.has(c.key))) return { applied: false, preview };
      const doc = await tx.supplierQuoteDocument.findUniqueOrThrow({
        where: { id: documentId }, select: { quoteDate: true, lines: { select: { priceQuoteId: true } } },
      });
      const ids = doc.lines.flatMap((l) => (l.priceQuoteId === null ? [] : [l.priceQuoteId]));
      const quotes = ids.length === 0 ? [] : await tx.supplierPriceQuote.findMany({
        where: { id: { in: ids }, supplierId, deletedAt: null, sourceDeliveryId: null },
        select: { id: true, effectiveFrom: true },
        orderBy: { id: "asc" },
      });
      const moving = quotes.filter((q) => q.effectiveFrom.getTime() !== date.getTime());
      if (doc.quoteDate.getTime() === date.getTime() && moving.length === 0) throw new Error("Báo giá đã ở ngày này — chọn ngày khác");
      if (doc.quoteDate.getTime() !== date.getTime()) {
        await tx.supplierQuoteDocument.update({ where: { id: documentId }, data: { quoteDate: date } });
      }
      for (const q of moving) {
        await tx.supplierPriceQuote.update({ where: { id: q.id }, data: { effectiveFrom: date, updatedAt: new Date() } });
      }
      return { applied: true, documentId, changedQuotes: moving.length };
    }, { timeout: 60_000, maxWait: 10_000 }); // ~3 round trip/dòng giá (ghi + audit)
    if (outcome.applied) {
      for (const tab of ["bao-gia", "bao-gia-thuc-nhap", "ngay", "chot-ky"]) revalidatePath(`/vat-tu-ncc/${supplierId}/${tab}`);
    }
    return outcome;
  });
}
