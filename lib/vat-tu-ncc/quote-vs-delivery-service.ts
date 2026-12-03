"use server";

/**
 * Tab "Báo giá ↔ Thực nhập" của cặp NCC × công trình (chỉ đọc): mỗi chứng từ báo giá còn sống của cặp là một đơn
 * đặt hàng; so từng dòng với phiếu vật tư ngày (phép tính ở `quote-vs-delivery.ts`), kèm các phiếu của cặp có vật tư
 * không thuộc báo giá nào. Quyền: đọc module vat-tu-ncc như các tab khác.
 */

import { prisma } from "@/lib/prisma";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { requireProjectId } from "./pair-scope";
import {
  compareQuotesWithDeliveries, type QuoteLineComparison, type QuoteStatusTotals, type UnquotedDelivery,
} from "./quote-vs-delivery";

export interface QuoteLineView extends QuoteLineComparison {
  lineIndex: number;
  itemId: number;
  itemCode: string;
  itemName: string;
  printedName: string;
  /** ĐVT so với phiếu: ĐVT in, không in thì ĐVT danh mục. */
  unit: string;
}

export interface QuoteDocumentView {
  id: number;
  /** Ngày báo giá (ngày giá có hiệu lực), ISO. */
  quoteDate: string;
  quoteNumber: string | null;
  /** Tệp Hộp tệp AI đã ghi báo giá; null khi không từ hộp tệp. */
  inboxFileId: number | null;
  lines: QuoteLineView[];
  totals: QuoteStatusTotals;
}

export interface UnquotedDeliveryView extends UnquotedDelivery {
  itemCode: string;
  itemName: string;
}

export interface QuoteVsDeliveryView {
  /** Mới nhất trước. */
  documents: QuoteDocumentView[];
  unquoted: UnquotedDeliveryView[];
  /** Ngày báo giá sớm nhất (ISO) — mốc của bảng "không có trong báo giá"; null khi cặp chưa có báo giá. */
  since: string | null;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export async function getQuoteVsDelivery(supplierId: number, projectId: number): Promise<QuoteVsDeliveryView> {
  await requireReleasedModuleRequest("vat-tu-ncc");
  if (typeof supplierId !== "number" || !Number.isInteger(supplierId) || supplierId <= 0) throw new Error("Mã NCC không hợp lệ");
  const pid = requireProjectId(projectId);

  const docs = await prisma.supplierQuoteDocument.findMany({
    where: { supplierId, projectId: pid, deletedAt: null },
    orderBy: [{ quoteDate: "desc" }, { id: "desc" }],
    select: {
      id: true, quoteDate: true, quoteNumber: true, inboxFileId: true,
      lines: {
        orderBy: { lineIndex: "asc" },
        select: { id: true, lineIndex: true, itemId: true, printedName: true, quantity: true, unit: true, item: { select: { code: true, name: true, unit: true } } },
      },
    },
  });
  if (docs.length === 0) return { documents: [], unquoted: [], since: null };

  const earliest = new Date(Math.min(...docs.map((d) => d.quoteDate.getTime())));
  const quotedItemIds = [...new Set(docs.flatMap((d) => d.lines.map((l) => l.itemId)))];
  // Phiếu của cặp (bảng "không có trong báo giá") + phiếu cùng NCC của các vật tư đã báo giá ở mọi công trình.
  const deliveries = await prisma.supplierDeliveryDaily.findMany({
    where: {
      supplierId, deletedAt: null, date: { gte: earliest },
      OR: [{ projectId: pid }, ...(quotedItemIds.length > 0 ? [{ itemId: { in: quotedItemIds } }] : [])],
    },
    select: { projectId: true, itemId: true, date: true, unit: true, qty: true },
  });

  const unitOf = (l: (typeof docs)[number]["lines"][number]) => l.unit?.trim() || l.item.unit;
  const comparison = compareQuotesWithDeliveries(
    pid,
    docs.map((d) => ({
      id: d.id, quoteDate: d.quoteDate,
      lines: d.lines.map((l) => ({
        id: l.id, lineIndex: l.lineIndex, itemId: l.itemId, unit: unitOf(l), catalogUnit: l.item.unit, quantity: l.quantity,
      })),
    })),
    deliveries,
  );

  const unquotedItems = comparison.unquoted.length > 0
    ? await prisma.item.findMany({ where: { id: { in: [...new Set(comparison.unquoted.map((u) => u.itemId))] } }, select: { id: true, code: true, name: true } })
    : [];
  const itemById = new Map(unquotedItems.map((i) => [i.id, i]));

  return {
    documents: docs.map((d, i) => {
      const compared = comparison.documents[i];
      const lineById = new Map(d.lines.map((l) => [l.id, l]));
      return {
        id: d.id,
        quoteDate: iso(d.quoteDate),
        quoteNumber: d.quoteNumber,
        inboxFileId: d.inboxFileId,
        totals: compared.totals,
        lines: compared.lines.map((c) => {
          const l = lineById.get(c.lineId)!;
          return { ...c, lineIndex: l.lineIndex, itemId: l.itemId, itemCode: l.item.code, itemName: l.item.name, printedName: l.printedName, unit: unitOf(l) };
        }),
      };
    }),
    unquoted: comparison.unquoted
      .map((u) => ({ ...u, itemCode: itemById.get(u.itemId)?.code ?? `#${u.itemId}`, itemName: itemById.get(u.itemId)?.name ?? "" }))
      .sort((a, b) => a.itemCode.localeCompare(b.itemCode, "vi") || a.unit.localeCompare(b.unit, "vi")),
    since: iso(earliest),
  };
}
