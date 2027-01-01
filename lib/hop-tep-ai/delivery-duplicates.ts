/**
 * Nạp dữ liệu và tính cảnh báo trùng của phiếu giao hàng từ Hộp tệp AI. Quy tắc so nằm ở `delivery-duplicate-match.ts`
 * (thuần, dùng chung với trang duyệt); lúc ghi, danh sách được tính lại dưới khóa NCC và so với các khóa đã tick.
 *
 * Phiếu đã ghi đọc từ bàn giao của các tệp khác rồi nối với dòng còn sống trong sổ: phiếu mà mọi dòng đã bị xóa thì
 * không còn là phiếu trùng. Không đọc số phiếu từ ghi chú của dòng, vì ghi chú sửa được.
 *
 * Không "use server": hàm nhận client (prisma hoặc transaction).
 */

import {
  matchDeliveryDuplicates, NO_TARGET, statementNos, type DeliveryDuplicate, type LedgerRowForMatch, type RecordedSlipRef, type ReviewedSlip,
} from "./delivery-duplicate-match";
import { certainRecordedCopies } from "./delivery-certain-copy";
import { recordedSlipsOf } from "./delivery-recorded-slips";
import { compareSlipNumbers } from "./delivery-slip-number";
import { otherSharesAt, type SharePool } from "./delivery-summed-rows";
import type { InboxTx } from "./handoff-tx";
import { loadTaxItemIds } from "@/lib/vat-tu-ncc/tax-item";

/** Tiền tố ghi chú của dòng nghiệp vụ đến từ hộp tệp (truy ngược về mục qua `#id`). */
export const INBOX_NOTE_PREFIX = "Hộp tệp AI #";

/** Một phiếu sẽ ghi. `vat`: ngày của chứng từ và số hóa đơn khi có ghi thuế GTGT; null khi không ghi thuế. */
export interface DuplicateSlipQuery extends ReviewedSlip {
  vat: { date: string; invoiceNo: string } | null;
}

type DuplicateClient = Pick<InboxTx, "supplierDeliveryDaily" | "aiInboxFile" | "ledgerTransaction">;

function sourceOf(row: { importRunId: number | null; note: string | null }): string {
  if (row.importRunId !== null) return `import #${row.importRunId}`;
  if (row.note?.startsWith(INBOX_NOTE_PREFIX)) return row.note.slice(0, 80);
  return "nhập tay";
}

const isoOf = (d: Date) => d.toISOString().slice(0, 10);
const dayOf = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** Phiếu đã ghi của các tệp khác cho những NCC này, kèm id các dòng nó đã ghi. */
async function recordedSlips(client: DuplicateClient, fileId: number, supplierIds: ReadonlySet<number>) {
  const files = await client.aiInboxFile.findMany({
    where: { id: { not: fileId }, handoffKind: "deliveries" },
    select: { id: true, filename: true, handoff: true },
    orderBy: { id: "asc" },
  });
  return files.flatMap((f) =>
    recordedSlipsOf(f.handoff).slips.filter((s) => supplierIds.has(s.supplierId)).map((slip) => ({ fileId: f.id, filename: f.filename.slice(0, 120), slip })));
}

export interface LedgerRowsQuery {
  /** Tệp đang duyệt (không tính bàn giao của chính nó). */
  fileId: number;
  supplierIds: readonly number[];
  dates: readonly string[];
  /** Chỉ lấy các vật tư này; bỏ trống thì lấy mọi vật tư trong các ngày đó. */
  itemIds?: readonly number[];
}

/**
 * Dòng phiếu ngày còn sống cần để so: các dòng của NCC vào những ngày này, cùng mọi dòng của phiếu đã ghi từ tệp khác
 * (phiếu cùng số được báo dù khác ngày).
 */
export async function loadLedgerRows(client: DuplicateClient, q: LedgerRowsQuery): Promise<LedgerRowForMatch[]> {
  const supplierIds = [...new Set(q.supplierIds)];
  const recorded = await recordedSlips(client, q.fileId, new Set(supplierIds));
  const rows = await client.supplierDeliveryDaily.findMany({
    where: {
      supplierId: { in: supplierIds }, deletedAt: null,
      OR: [
        { id: { in: recorded.flatMap((r) => r.slip.deliveryIds) } },
        { date: { in: [...new Set(q.dates)].map(dayOf) }, ...(q.itemIds ? { itemId: { in: [...new Set(q.itemIds)] } } : {}) },
      ],
    },
    select: { id: true, supplierId: true, projectId: true, date: true, itemId: true, qty: true, note: true, importRunId: true },
    orderBy: { id: "asc" },
  });

  const rowById = new Map(rows.map((r) => [r.id, r]));
  const refByRow = new Map<number, RecordedSlipRef>();
  for (const { fileId, filename, slip } of recorded) {
    const live = slip.deliveryIds.flatMap((id) => rowById.get(id) ?? []);
    const ref: RecordedSlipRef = {
      fileId, filename, no: slip.no, slipNumber: slip.slipNumber, numberDoubted: slip.numberDoubted, date: slip.date, projectId: slip.projectId,
      totalLines: slip.deliveryIds.length, liveLines: live.length,
      statement: slip.statement || new Set(live.map((r) => r.date.getTime())).size > 1,
    };
    for (const row of live) refByRow.set(row.id, ref);
  }
  return rows.map((r) => ({
    id: r.id, supplierId: r.supplierId, projectId: r.projectId, date: isoOf(r.date), itemId: r.itemId, qty: r.qty.toString(),
    source: sourceOf(r), recorded: refByRow.get(r.id) ?? null,
  }));
}

/**
 * Kèm vào mỗi dòng nhập tay hoặc import các tờ phiếu khác ở đúng chỗ của nó (`LedgerRowForMatch.others`), để nhận ra dòng gộp
 * nhiều phiếu nằm ở nhiều ảnh.
 */
export async function withOtherShares(
  client: Pick<InboxTx, "item">, rows: readonly LedgerRowForMatch[], pool: SharePool, fileId: number,
): Promise<LedgerRowForMatch[]> {
  const itemIds = [...new Set(rows.flatMap((r) => (r.recorded === null ? [r.itemId] : [])))];
  if (itemIds.length === 0) return [...rows];
  const items = await client.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, name: true } });
  const nameOf = new Map(items.map((i) => [i.id, i.name]));
  return rows.map((r) => (r.recorded !== null ? r : { ...r, others: otherSharesAt({ ...r, itemName: nameOf.get(r.itemId) ?? "" }, pool, fileId) }));
}

/** Có dòng nhập tay hoặc import nào ở đúng chỗ của một dòng sắp ghi không: có thì mới cần nạp phiếu của các ảnh khác. */
const meetsHandRow = (slips: readonly ReviewedSlip[], rows: readonly LedgerRowForMatch[]): boolean =>
  rows.some((r) => r.recorded === null && slips.some((s) =>
    s.supplierId === r.supplierId && s.projectId === r.projectId && s.lines.some((l) => l.date === r.date && l.itemId === r.itemId)));

/**
 * Thuế chưa xóa cùng NCC, công trình, cùng tháng với chứng từ, đã cộng vào nợ thực tế: dòng Thuế HĐ (theo ngày ghi sổ hoặc
 * ngày hóa đơn), phiếu ngày hoặc dòng lấy hàng nhập tay có mặt hàng thuế. Hóa đơn không cộng VAT vào nợ thực tế thì không tính.
 */
async function vatDuplicates(client: DuplicateClient & Pick<InboxTx, "item">, slip: DuplicateSlipQuery, vatDate: string): Promise<DeliveryDuplicate[]> {
  const day = dayOf(vatDate);
  const month = {
    gte: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1)),
    lt: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1)),
  };
  const taxItemIds = await loadTaxItemIds(client);
  const rows = await client.ledgerTransaction.findMany({
    where: {
      ledgerType: "material", partyId: slip.supplierId, projectId: slip.projectId, deletedAt: null, totalTt: { gt: 0 },
      OR: [
        { transactionType: "thue_hd", OR: [{ date: month }, { invoiceDate: month }] },
        // Dòng sinh từ phiếu thì nêu chính phiếu đó ở dưới.
        { transactionType: "lay_hang", deliveryId: null, itemId: { in: taxItemIds }, date: month },
      ],
    },
    select: { id: true, date: true, totalTt: true, invoiceNo: true, transactionType: true },
    orderBy: { id: "asc" },
    take: 20,
  });
  const taxSlips = await client.supplierDeliveryDaily.findMany({
    where: { supplierId: slip.supplierId, projectId: slip.projectId, deletedAt: null, itemId: { in: taxItemIds }, date: month },
    select: { id: true, date: true, unitPrice: true, totalAmount: true },
    orderBy: { id: "asc" },
    take: 20,
  });
  const base = { ...NO_TARGET, kind: "vat" as const, at: [{ no: slip.no, lineIndexes: [] }], projectId: slip.projectId };
  return [
    ...rows.map((r) => ({
      ...base, key: `vat:${slip.no}:${r.id}`, targetId: r.id, date: isoOf(r.date), amount: r.totalTt.toString(),
      source: (r.invoiceNo ?? "").slice(0, 60), ...(r.transactionType === "lay_hang" ? { taxFrom: "item" as const } : {}),
    })),
    ...taxSlips.map((s) => ({
      ...base, key: `vat:${slip.no}:d${s.id}`, targetId: s.id, date: isoOf(s.date), taxFrom: "slip" as const,
      amount: s.unitPrice === null || s.totalAmount === null ? null : s.totalAmount.toString(),
    })),
  ];
}

/**
 * Hai phiếu của cùng ảnh đều ghi thuế: cùng số hóa đơn, hoặc cùng công trình và tháng như quy tắc với dòng đã có trong sổ
 * (hai phiếu này chưa phiếu nào vào sổ nên `vatDuplicates` không thấy).
 */
function vatPairs(slips: readonly DuplicateSlipQuery[]): DeliveryDuplicate[] {
  const taxed = slips.flatMap(({ vat, ...slip }) => (vat ? [{ ...slip, vat }] : [])).sort((a, b) => a.no - b.no);
  return taxed.flatMap((a, i) => taxed.slice(i + 1).flatMap((b): DeliveryDuplicate[] => {
    if (a.supplierId !== b.supplierId) return [];
    const sameInvoice = compareSlipNumbers(a.vat.invoiceNo, b.vat.invoiceNo) === "same";
    const sameMonth = a.projectId === b.projectId && a.vat.date.slice(0, 7) === b.vat.date.slice(0, 7);
    if (!sameInvoice && !sameMonth) return [];
    return [{
      ...NO_TARGET, key: `vatpair:${a.no}:${b.no}`, kind: "vatpair", at: [{ no: a.no, lineIndexes: [] }, { no: b.no, lineIndexes: [] }],
      source: sameInvoice ? a.vat.invoiceNo.slice(0, 60) : "",
    }];
  }));
}

export interface DeliveryDuplicateCheck {
  /** Phiếu chắc chắn là bản chụp lại → phiếu đã ghi của nó: được giữ lại, không ghi và không báo trùng. */
  copies: ReadonlyMap<number, RecordedSlipRef>;
  /** Cảnh báo trùng của các phiếu còn lại. */
  duplicates: DeliveryDuplicate[];
  /** Số thứ tự những phiếu là bảng kê (lưu vào bàn giao cho các lần so sau). */
  statements: ReadonlySet<number>;
}

export interface DuplicatesQuery {
  fileId: number;
  slips: readonly DuplicateSlipQuery[];
  /** Các cặp chủ đã xác nhận là hai phiếu khác nhau. */
  separate: ReadonlySet<string>;
  /** Phiếu của mọi ảnh, chỉ nạp khi sổ có dòng nhập tay ở đúng chỗ của phiếu sắp ghi. */
  loadPool: () => Promise<SharePool>;
}

export async function findDeliveryDuplicates(client: DuplicateClient & Pick<InboxTx, "item">, q: DuplicatesQuery): Promise<DeliveryDuplicateCheck> {
  const lines = q.slips.flatMap((s) => s.lines);
  const found = await loadLedgerRows(client, {
    fileId: q.fileId, supplierIds: q.slips.map((s) => s.supplierId), dates: lines.map((l) => l.date), itemIds: lines.map((l) => l.itemId),
  });
  const rows = meetsHandRow(q.slips, found) ? await withOtherShares(client, found, await q.loadPool(), q.fileId) : found;
  const copies = certainRecordedCopies(q.slips, rows, q.separate);
  const toWrite = q.slips.filter((s) => !copies.has(s.no));
  const vat: DeliveryDuplicate[] = [];
  for (const slip of toWrite) if (slip.vat !== null) vat.push(...(await vatDuplicates(client, slip, slip.vat.date)));
  return {
    copies, duplicates: [...matchDeliveryDuplicates(toWrite, rows, q.separate), ...vatPairs(toWrite), ...vat], statements: statementNos(q.slips, rows),
  };
}
