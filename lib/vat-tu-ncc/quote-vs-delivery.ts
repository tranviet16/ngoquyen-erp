/**
 * So báo giá (đơn đặt hàng) với thực nhập của một cặp NCC × công trình — phép tính thuần cho tab "Báo giá ↔ Thực
 * nhập" (`quote-vs-delivery-service.ts` đọc dữ liệu rồi gọi `compareQuotesWithDeliveries`).
 *
 * Mỗi dòng báo giá (vật tư V, ĐVT in U, số lượng đặt Q) của chứng từ ngày D:
 *   - đã nhập = Σ SL phiếu ngày còn sống của cặp, cùng vật tư V, ngày ≥ D, cùng ĐVT (`unitKey`: "m³" = "m3" = "khối");
 *   - "khác ĐVT": phiếu của cặp cùng vật tư, ngày ≥ D mà khác ĐVT — chỉ hiện theo từng ĐVT, không cộng (không quy đổi);
 *   - "ở công trình khác": phiếu cùng NCC, cùng vật tư, ngày ≥ D ở công trình khác — chỉ hiện, không cộng;
 *   - còn thiếu = max(Q − đã nhập, 0); nhập vượt = đã nhập − Q khi > 0; Q không đọc được → không so;
 *   - vật tư có ở chứng từ khác của cùng cặp: gắn cờ, KHÔNG phân bổ — mỗi chứng từ tính đủ tổng đã nhập của nó.
 * "Đã nhập nhưng không có trong báo giá": phiếu của cặp từ ngày báo giá sớm nhất mà vật tư không thuộc dòng nào của
 * các chứng từ, gộp theo vật tư + ĐVT — chỗ hiện các phiếu gán nhầm vật tư.
 *
 * Số lượng tính bằng Decimal (không lệch vì số thực), trả về dạng chữ số thập phân để truyền sang client.
 */

import { Prisma } from "@prisma/client";
import { unitKey } from "@/lib/hop-tep-ai/delivery-draft";

/** Trạng thái dòng: Chưa nhập / Còn thiếu / Đủ / Nhập vượt / Không đọc được SL (nhãn ở trang). */
export const QUOTE_LINE_STATUSES = ["chua_nhap", "con_thieu", "du", "nhap_vuot", "khong_doc_duoc"] as const;
export type QuoteLineStatus = (typeof QUOTE_LINE_STATUSES)[number];

export interface CompareQuoteLine {
  id: number;
  lineIndex: number;
  itemId: number;
  /** ĐVT so với phiếu: ĐVT in của dòng, không in thì ĐVT danh mục của vật tư. */
  unit: string;
  /** ĐVT danh mục của vật tư (phiếu ghi theo ĐVT này). */
  catalogUnit: string;
  /** Số lượng đặt; null = không đọc được số in. */
  quantity: Prisma.Decimal | null;
}

export interface CompareQuoteDocument {
  id: number;
  quoteDate: Date;
  lines: readonly CompareQuoteLine[];
}

export interface CompareDelivery {
  projectId: number | null;
  itemId: number;
  date: Date;
  unit: string;
  qty: Prisma.Decimal;
}

/** Tổng số lượng theo một ĐVT (ĐVT hiện như gặp đầu tiên). */
export interface UnitQty {
  unit: string;
  qty: string;
}

export interface QuoteLineComparison {
  lineId: number;
  quoted: string | null;
  delivered: string;
  remaining: string | null;
  over: string | null;
  /** Phiếu của cặp cùng vật tư nhưng khác ĐVT — không cộng vào đã nhập. */
  otherUnits: UnitQty[];
  /** Phiếu cùng NCC, cùng vật tư ở công trình khác — không cộng vào đã nhập. */
  otherProjects: UnitQty[];
  status: QuoteLineStatus;
  /** Vật tư cũng có ở chứng từ báo giá khác của cùng cặp (không phân bổ). */
  inOtherQuote: boolean;
  /**
   * ĐVT danh mục khi khác ĐVT báo giá (theo `unitKey`): phiếu ghi theo ĐVT danh mục nên nằm ở cột khác ĐVT, không quy
   * đổi; null khi cùng ĐVT.
   */
  catalogUnitDiffers: string | null;
}

export type QuoteStatusTotals = Record<QuoteLineStatus, number>;

export interface QuoteDocumentComparison {
  documentId: number;
  lines: QuoteLineComparison[];
  totals: QuoteStatusTotals;
}

export interface UnquotedDelivery {
  itemId: number;
  unit: string;
  qty: string;
  /** Ngày ISO của phiếu đầu tiên / cuối cùng. */
  firstDate: string;
  lastDate: string;
  count: number;
}

export interface QuoteVsDeliveryComparison {
  /** Theo thứ tự chứng từ đưa vào. */
  documents: QuoteDocumentComparison[];
  /** Sắp theo vật tư rồi ĐVT. */
  unquoted: UnquotedDelivery[];
}

const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const text = (d: Prisma.Decimal) => d.toFixed();

/** Gộp số lượng theo ĐVT (`unitKey`), giữ ĐVT viết như lần gặp đầu. */
function byUnit(rows: readonly CompareDelivery[]): UnitQty[] {
  const groups = new Map<string, { unit: string; qty: Prisma.Decimal }>();
  for (const r of rows) {
    const key = unitKey(r.unit);
    const g = groups.get(key);
    groups.set(key, g ? { unit: g.unit, qty: g.qty.plus(r.qty) } : { unit: r.unit, qty: r.qty });
  }
  return [...groups.values()].map((g) => ({ unit: g.unit, qty: text(g.qty) }));
}

export function lineStatus(quoted: Prisma.Decimal | null, delivered: Prisma.Decimal): QuoteLineStatus {
  if (quoted === null) return "khong_doc_duoc";
  if (delivered.isZero() && quoted.gt(0)) return "chua_nhap";
  const cmp = delivered.comparedTo(quoted);
  return cmp < 0 ? "con_thieu" : cmp === 0 ? "du" : "nhap_vuot";
}

function compareLine(
  line: CompareQuoteLine,
  quoteDate: Date,
  projectId: number,
  deliveries: readonly CompareDelivery[],
  inOtherQuote: boolean,
): QuoteLineComparison {
  const since = deliveries.filter((d) => d.itemId === line.itemId && d.date.getTime() >= quoteDate.getTime());
  const pair = since.filter((d) => d.projectId === projectId);
  const key = unitKey(line.unit);
  const delivered = pair.filter((d) => unitKey(d.unit) === key).reduce((s, d) => s.plus(d.qty), ZERO);
  const quoted = line.quantity;
  return {
    lineId: line.id,
    quoted: quoted === null ? null : text(quoted),
    delivered: text(delivered),
    remaining: quoted === null ? null : text(delivered.gte(quoted) ? ZERO : quoted.minus(delivered)),
    over: quoted !== null && delivered.gt(quoted) ? text(delivered.minus(quoted)) : null,
    otherUnits: byUnit(pair.filter((d) => unitKey(d.unit) !== key)),
    otherProjects: byUnit(since.filter((d) => d.projectId !== projectId)),
    status: lineStatus(quoted, delivered),
    inOtherQuote,
    catalogUnitDiffers: unitKey(line.catalogUnit) === key ? null : line.catalogUnit,
  };
}

/**
 * So các chứng từ báo giá còn sống của cặp (NCC, `projectId`) với phiếu ngày còn sống của NCC. `deliveries` gồm phiếu
 * của NCC ở mọi công trình (từ ngày báo giá sớm nhất là đủ); phiếu trước ngày của từng chứng từ không được tính.
 */
export function compareQuotesWithDeliveries(
  projectId: number,
  documents: readonly CompareQuoteDocument[],
  deliveries: readonly CompareDelivery[],
): QuoteVsDeliveryComparison {
  const docsOfItem = new Map<number, Set<number>>();
  for (const doc of documents) {
    for (const l of doc.lines) docsOfItem.set(l.itemId, (docsOfItem.get(l.itemId) ?? new Set()).add(doc.id));
  }

  const compared = documents.map((doc): QuoteDocumentComparison => {
    const totals = Object.fromEntries(QUOTE_LINE_STATUSES.map((s) => [s, 0])) as QuoteStatusTotals;
    const lines = [...doc.lines]
      .sort((a, b) => a.lineIndex - b.lineIndex)
      .map((l) => compareLine(l, doc.quoteDate, projectId, deliveries, (docsOfItem.get(l.itemId)?.size ?? 0) > 1));
    for (const l of lines) totals[l.status]++;
    return { documentId: doc.id, lines, totals };
  });

  const earliest = documents.reduce<number | null>((min, d) => (min === null || d.quoteDate.getTime() < min ? d.quoteDate.getTime() : min), null);
  const groups = new Map<string, { itemId: number; unit: string; qty: Prisma.Decimal; first: number; last: number; count: number }>();
  if (earliest !== null) {
    for (const d of deliveries) {
      if (d.projectId !== projectId || d.date.getTime() < earliest || docsOfItem.has(d.itemId)) continue;
      const key = `${d.itemId}|${unitKey(d.unit)}`;
      const t = d.date.getTime();
      const g = groups.get(key);
      groups.set(key, g
        ? { ...g, qty: g.qty.plus(d.qty), first: Math.min(g.first, t), last: Math.max(g.last, t), count: g.count + 1 }
        : { itemId: d.itemId, unit: d.unit, qty: d.qty, first: t, last: t, count: 1 });
    }
  }
  const unquoted = [...groups.values()]
    .sort((a, b) => a.itemId - b.itemId || a.unit.localeCompare(b.unit, "vi"))
    .map((g) => ({ itemId: g.itemId, unit: g.unit, qty: text(g.qty), firstDate: iso(new Date(g.first)), lastDate: iso(new Date(g.last)), count: g.count }));

  return { documents: compared, unquoted };
}
