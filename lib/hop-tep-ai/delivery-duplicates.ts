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
import type { InboxTx } from "./handoff-tx";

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

/** Dòng Thuế HĐ chưa xóa cùng NCC, công trình, cùng tháng với chứng từ: thuế đó có thể đã được nhập tay. */
async function vatDuplicates(client: DuplicateClient, slip: DuplicateSlipQuery, vatDate: string): Promise<DeliveryDuplicate[]> {
  const day = dayOf(vatDate);
  const rows = await client.ledgerTransaction.findMany({
    where: {
      ledgerType: "material", transactionType: "thue_hd", partyId: slip.supplierId, projectId: slip.projectId, deletedAt: null,
      date: {
        gte: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1)),
        lt: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1)),
      },
    },
    select: { id: true, date: true, amountTt: true, invoiceNo: true },
    orderBy: { id: "asc" },
    take: 20,
  });
  return rows.map((r) => ({
    ...NO_TARGET, key: `vat:${slip.no}:${r.id}`, kind: "vat", at: [{ no: slip.no, lineIndexes: [] }],
    targetId: r.id, date: isoOf(r.date), projectId: slip.projectId, amount: r.amountTt.toString(), source: (r.invoiceNo ?? "").slice(0, 60),
  }));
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

/** `separate`: các cặp chủ đã xác nhận là hai phiếu khác nhau. */
export async function findDeliveryDuplicates(
  client: DuplicateClient, q: { fileId: number; slips: readonly DuplicateSlipQuery[]; separate: ReadonlySet<string> },
): Promise<DeliveryDuplicateCheck> {
  const lines = q.slips.flatMap((s) => s.lines);
  const rows = await loadLedgerRows(client, {
    fileId: q.fileId, supplierIds: q.slips.map((s) => s.supplierId), dates: lines.map((l) => l.date), itemIds: lines.map((l) => l.itemId),
  });
  const copies = certainRecordedCopies(q.slips, rows, q.separate);
  const toWrite = q.slips.filter((s) => !copies.has(s.no));
  const vat: DeliveryDuplicate[] = [];
  for (const slip of toWrite) if (slip.vat !== null) vat.push(...(await vatDuplicates(client, slip, slip.vat.date)));
  return {
    copies, duplicates: [...matchDeliveryDuplicates(toWrite, rows, q.separate), ...vatPairs(toWrite), ...vat], statements: statementNos(q.slips, rows),
  };
}
