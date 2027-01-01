/**
 * Khoản thuế đã ghi vào nợ thực tế (TT) của một cặp NCC × công trình trong "tháng đó" của một hóa đơn (`taxWindow`), để
 * không cộng VAT hai lần. Thuế có thể đã vào TT bằng ba đường:
 *   - dòng thuế hóa đơn: thuế tạm, hoặc hóa đơn đã cộng VAT;
 *   - phiếu Vật tư ngày có mặt hàng thuế, kể cả phiếu chưa có giá hoặc chưa vào công nợ;
 *   - dòng lấy hàng không sinh từ phiếu (import, lưới Nhập liệu) có mặt hàng thuế.
 * Dòng công nợ sinh từ phiếu bị bỏ qua để một khoản không bị nêu hai lần.
 *
 * Không "use server": hàm nhận client (prisma hoặc transaction), người gọi đã kiểm quyền.
 */

import type { Prisma } from "@prisma/client";
import type { prisma } from "@/lib/prisma";
import { formatNumber } from "@/lib/utils/format";
import { addDays, formatDmy, standardPeriodContaining } from "@/lib/vat-tu-ncc/period-bounds";
import { parseIsoDateUtc, toBusinessDateUtc } from "@/lib/ledger/business-date";
import { loadTaxItemIds } from "@/lib/vat-tu-ncc/tax-item";
import { isTaxOnlyRow, taxWindow, type DayRange } from "./supplier-invoice-rules";

export type TaxLookupClient = Pick<typeof prisma, "ledgerTransaction" | "supplierDeliveryDaily" | "item">;

export interface RecordedTax {
  /** `t{id}`: dòng công nợ; `d{id}`: phiếu ngày. */
  key: string;
  date: string;
  /** null = phiếu chưa có giá. */
  amount: number | null;
  /** Câu nêu khoản thuế, dùng ở hộp thoại nhập và ở câu hỏi trước khi ghi. */
  text: string;
}

export interface TaxLookup {
  supplierId: number;
  projectId: number;
  invoiceDate: string;
  postingDate: string;
  /** Dòng đang sửa, không tính chính nó. */
  excludeLedgerId?: number;
}

const inRanges = (ranges: readonly DayRange[]): { date: Prisma.DateTimeFilter }[] => ranges.map((r) => ({ date: { gte: r.from, lt: addDays(r.to, 1) } }));

const iso = (d: Date) => d.toISOString().slice(0, 10);

async function findTaxes(client: TaxLookupClient, q: TaxLookup, ranges: readonly DayRange[]): Promise<RecordedTax[]> {
  const taxItemIds = await loadTaxItemIds(client);
  const pair = { projectId: q.projectId, deletedAt: null };
  const ledgerPair = { ...pair, ledgerType: "material", partyId: q.supplierId, totalTt: { gt: 0 } };
  const select = { id: true, date: true, totalTt: true, totalHd: true, invoiceNo: true, transactionType: true } as const;
  const [ledgerRows, slips] = await Promise.all([
    client.ledgerTransaction.findMany({
      where: {
        ...ledgerPair,
        ...(q.excludeLedgerId !== undefined ? { id: { not: q.excludeLedgerId } } : {}),
        OR: [
          { transactionType: "thue_hd", OR: [...inRanges(ranges), ...ranges.map((r) => ({ invoiceDate: { gte: r.from, lt: addDays(r.to, 1) } }))] },
          { transactionType: "lay_hang", deliveryId: null, itemId: { in: taxItemIds }, OR: inRanges(ranges) },
        ],
      },
      select,
      orderBy: [{ date: "asc" }, { id: "asc" }],
    }),
    client.supplierDeliveryDaily.findMany({
      where: { ...pair, supplierId: q.supplierId, itemId: { in: taxItemIds }, OR: inRanges(ranges) },
      select: { id: true, date: true, unitPrice: true, totalAmount: true },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    }),
  ]);
  const onDay = (d: Date) => `ngày ${formatDmy(toBusinessDateUtc(d))}`;
  return [
    ...ledgerRows.map((r) => {
      const amount = Number(r.totalTt);
      const no = r.invoiceNo ? ` số «${r.invoiceNo}»` : "";
      const source = r.transactionType === "lay_hang" ? "dòng lấy hàng mặt hàng thuế"
        : isTaxOnlyRow({ totalTt: amount, totalHd: Number(r.totalHd) }) ? `dòng thuế${no}` : `hóa đơn${no} đã cộng VAT`;
      return { key: `t${r.id}`, date: iso(r.date), amount, text: `${formatNumber(amount)} đ ${onDay(r.date)} (${source})` };
    }),
    ...slips.map((s) => {
      const amount = s.unitPrice === null || s.totalAmount === null ? null : Number(s.totalAmount);
      return { key: `d${s.id}`, date: iso(s.date), amount, text: `${amount === null ? "chưa có giá" : `${formatNumber(amount)} đ`} ${onDay(s.date)} (phiếu Thuế GTGT)` };
    }),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

/** Các khoản thuế đã ghi trong tháng của hóa đơn. */
export const loadRecordedTaxes = (client: TaxLookupClient, q: TaxLookup): Promise<RecordedTax[]> =>
  findTaxes(client, q, taxWindow(q.invoiceDate, q.postingDate));

/**
 * Điều chỉ nhắc, không hỏi: tiền hàng đã gồm VAT trong nợ thực tế, và thuế ở kỳ liền trước (có thể là thuế của hóa đơn này
 * được ghi sớm).
 */
export async function loadTaxReminders(client: TaxLookupClient, q: TaxLookup, known: readonly RecordedTax[]): Promise<string[]> {
  const ranges = taxWindow(q.invoiceDate, q.postingDate);
  const previous = standardPeriodContaining(addDays(standardPeriodContaining(parseIsoDateUtc(q.postingDate)).from, -1));
  const [withVat, earlier] = await Promise.all([
    client.ledgerTransaction.aggregate({
      where: { ledgerType: "material", transactionType: "lay_hang", partyId: q.supplierId, projectId: q.projectId, deletedAt: null, vatTt: { gt: 0 }, OR: inRanges(ranges) },
      _sum: { vatTt: true },
    }),
    findTaxes(client, q, [previous]),
  ]);
  const seen = new Set(known.map((t) => t.key));
  const vat = Number(withVat._sum.vatTt ?? 0);
  return [
    ...(vat > 0 ? [`Hàng lấy trong tháng đã gồm ${formatNumber(vat)} đ VAT trong nợ thực tế.`] : []),
    ...earlier.filter((t) => !seen.has(t.key)).map((t) => `Kỳ trước đã ghi thuế ${t.text}.`),
  ];
}

/** Hóa đơn hoặc dòng thuế đã cộng VAT vào nợ thực tế, kèm các ngày (ISO, gồm hai đầu) mà phiếu thuế rơi vào thì có thể trùng. */
export interface AddedVatNotice {
  id: number;
  text: string;
  ranges: { from: string; to: string }[];
}

export async function loadAddedVatNotices(client: Pick<typeof prisma, "ledgerTransaction">, supplierId: number, projectId: number): Promise<AddedVatNotice[]> {
  const rows = await client.ledgerTransaction.findMany({
    where: { ledgerType: "material", transactionType: "thue_hd", partyId: supplierId, projectId, deletedAt: null, totalTt: { gt: 0 } },
    select: { id: true, date: true, invoiceDate: true, invoiceNo: true, totalTt: true, totalHd: true },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  return rows.map((r) => {
    const [amount, posting] = [Number(r.totalTt), iso(toBusinessDateUtc(r.date))];
    const name = `${isTaxOnlyRow({ totalTt: amount, totalHd: Number(r.totalHd) }) ? "Dòng thuế" : "Hóa đơn"} ${r.invoiceNo ?? `#${r.id}`}`;
    return {
      id: r.id,
      text: `${name} đã cộng VAT ${formatNumber(amount)} đ vào nợ thực tế.`,
      ranges: taxWindow(r.invoiceDate ? iso(toBusinessDateUtc(r.invoiceDate)) : posting, posting).map((d) => ({ from: iso(d.from), to: iso(d.to) })),
    };
  });
}
