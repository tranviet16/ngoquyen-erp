"use server";

/**
 * "Đổi ngày báo giá" của một chứng từ báo giá (tab "Báo giá ↔ Thực nhập"): đổi ngày chứng từ cùng ngày hiệu lực của
 * mọi dòng giá còn sống gắn với các dòng của nó (`priceQuoteId`), trong một transaction dưới khóa NCC
 * (`lockSuppliers`). Ghi từng dòng một (`update` có audit tự động; `updateMany` thì không). Báo giá tự tạo từ phiếu ngày
 * (`sourceDeliveryId`) không bao giờ gắn với chứng từ nên không bị đụng tới. Giá đã ghi trên phiếu ngày KHÔNG đổi.
 *
 * Xem trước (quyền đọc): bao nhiêu dòng giá đổi ngày, và bao nhiêu phiếu ngày của cặp sẽ tra ra giá báo khác sau khi
 * đổi (chỉ để biết). Đổi ngày (quyền sửa vat-tu-ncc, như sửa một dòng ở trang Báo giá). Trả `ActionResult` (không ném)
 * để lý do từ chối hiện được ở production.
 */

import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { isIsoDate } from "@/lib/hop-tep-ai/delivery-draft";
import { parseIsoDateUtc } from "@/lib/ledger/business-date";
import { runAction, type ActionResult } from "./action-result";
import { lockSuppliers } from "./period-lock";
import { resolveQuote } from "./quote-resolver";

const LOG_TAG = "vat-tu-ncc.quote-document-date-actions";
const DOCUMENT_GONE = "Báo giá không còn — tải lại trang";

export interface QuoteDateChangePreview {
  documentId: number;
  currentDate: string;
  newDate: string;
  /** Dòng giá (supplier_price_quotes) sẽ đổi ngày hiệu lực. */
  quoteRows: number;
  /** Phiếu ngày của cặp sẽ tra ra giá báo khác sau khi đổi (giá đã ghi trên phiếu không đổi). */
  affectedSlips: number;
}

type ReadClient = Pick<typeof prisma, "supplierQuoteDocument" | "supplierPriceQuote">;

function parseNewDate(newDate: unknown): Date {
  if (typeof newDate !== "string" || !isIsoDate(newDate)) throw new Error("Chọn ngày báo giá mới (dd/mm/yyyy)");
  return parseIsoDateUtc(newDate);
}

function assertIds(supplierId: unknown, documentId: unknown): asserts supplierId is number {
  for (const v of [supplierId, documentId]) {
    if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) throw new Error("Báo giá không hợp lệ — tải lại trang");
  }
}

/** Chứng từ còn sống của NCC cùng các dòng giá còn sống gắn với nó (không gồm báo giá tự tạo từ phiếu). */
async function loadDocument(client: ReadClient, supplierId: number, documentId: number) {
  const doc = await client.supplierQuoteDocument.findFirst({
    where: { id: documentId, supplierId, deletedAt: null },
    select: { id: true, supplierId: true, projectId: true, quoteDate: true, lines: { select: { priceQuoteId: true } } },
  });
  if (!doc) throw new Error(DOCUMENT_GONE);
  const ids = doc.lines.flatMap((l) => (l.priceQuoteId === null ? [] : [l.priceQuoteId]));
  const quotes = ids.length === 0 ? [] : await client.supplierPriceQuote.findMany({
    where: { id: { in: ids }, supplierId, deletedAt: null, sourceDeliveryId: null },
    select: { id: true, itemId: true, effectiveFrom: true },
    orderBy: { id: "asc" },
  });
  return { doc, quotes };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

async function previewChange(supplierId: number, documentId: number, date: Date): Promise<QuoteDateChangePreview> {
  const { doc, quotes } = await loadDocument(prisma, supplierId, documentId);
  const moving = new Set(quotes.filter((q) => q.effectiveFrom.getTime() !== date.getTime()).map((q) => q.id));
  const itemIds = [...new Set(quotes.map((q) => q.itemId))];
  let affectedSlips = 0;
  if (moving.size > 0) {
    const [all, slips] = await Promise.all([
      prisma.supplierPriceQuote.findMany({
        where: { supplierId, itemId: { in: itemIds }, deletedAt: null },
        select: { id: true, itemId: true, unitPrice: true, effectiveFrom: true },
      }),
      prisma.supplierDeliveryDaily.findMany({
        where: { supplierId, projectId: doc.projectId, itemId: { in: itemIds }, deletedAt: null },
        select: { itemId: true, date: true },
      }),
    ]);
    const before = all.map((q) => ({ ...q, unitPrice: Number(q.unitPrice), exact: q.unitPrice }));
    const after = before.map((q) => (moving.has(q.id) ? { ...q, effectiveFrom: date } : q));
    const priceKey = (q: { exact: Prisma.Decimal } | null) => (q === null ? "—" : q.exact.toFixed());
    for (const s of slips) {
      if (priceKey(resolveQuote(before, s.itemId, s.date)) !== priceKey(resolveQuote(after, s.itemId, s.date))) affectedSlips++;
    }
  }
  return { documentId, currentDate: iso(doc.quoteDate), newDate: iso(date), quoteRows: moving.size, affectedSlips };
}

export async function previewQuoteDateChangeAction(
  supplierId: number,
  documentId: number,
  newDate: string,
): Promise<ActionResult<{ preview: QuoteDateChangePreview }>> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("vat-tu-ncc");
    assertIds(supplierId, documentId);
    return { preview: await previewChange(supplierId, documentId, parseNewDate(newDate)) };
  });
}

export async function changeQuoteDateAction(
  supplierId: number,
  documentId: number,
  newDate: string,
): Promise<ActionResult<{ documentId: number; changedQuotes: number }>> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("vat-tu-ncc", { minLevel: "edit", scope: "module" });
    assertIds(supplierId, documentId);
    const date = parseNewDate(newDate);
    const changedQuotes = await prisma.$transaction(async (tx) => {
      await lockSuppliers(tx, [supplierId]);
      const { doc, quotes } = await loadDocument(tx, supplierId, documentId);
      if (doc.quoteDate.getTime() === date.getTime() && quotes.every((q) => q.effectiveFrom.getTime() === date.getTime())) {
        throw new Error("Báo giá đã ở ngày này — chọn ngày khác");
      }
      if (doc.quoteDate.getTime() !== date.getTime()) {
        await tx.supplierQuoteDocument.update({ where: { id: doc.id }, data: { quoteDate: date } });
      }
      let changed = 0;
      for (const q of quotes) {
        if (q.effectiveFrom.getTime() === date.getTime()) continue;
        await tx.supplierPriceQuote.update({ where: { id: q.id }, data: { effectiveFrom: date, updatedAt: new Date() } });
        changed++;
      }
      return changed;
    }, { timeout: 60_000, maxWait: 10_000 }); // ~3 round trip/dòng giá (ghi + audit)
    for (const tab of ["bao-gia", "bao-gia-thuc-nhap", "ngay", "chot-ky"]) revalidatePath(`/vat-tu-ncc/${supplierId}/${tab}`);
    return { documentId, changedQuotes };
  });
}
