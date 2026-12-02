/**
 * Cảnh báo trùng của phiếu giao hàng từ Hộp tệp AI. Mỗi trường hợp có một khóa ổn định để người duyệt tick xác
 * nhận riêng; lúc ghi, danh sách được tính lại dưới khóa NCC và so với các dấu đã tick:
 *   - `row:<id>`: dòng phiếu ngày có sẵn ở **mọi nguồn** (nhập tay, import, hộp tệp) trùng
 *     (NCC, công trình, ngày của dòng, vật tư, số lượng) với một dòng của phiếu đang duyệt;
 *   - `slip:<id>`: mục hộp tệp khác đã ghi phiếu cùng NCC, công trình và số phiếu — **ở bất kỳ ngày nào**, vì
 *     hai ảnh của cùng một phiếu có thể bị đọc ra hai ngày khác nhau;
 *   - `vat:<id>`: khi ghi thuế GTGT, dòng Thuế HĐ (`thue_hd`) chưa xóa của sổ vật tư cùng NCC, công trình, có ngày
 *     trong cùng tháng với ngày của chứng từ (thuế của cùng chứng từ có thể đã được nhập tay).
 *
 * Không "use server": hàm nhận client (prisma hoặc transaction).
 */

import { Prisma } from "@prisma/client";
import type { InboxTx } from "./handoff-tx";

/** Tiền tố ghi chú của dòng nghiệp vụ đến từ hộp tệp (truy ngược về mục qua `#id`). */
export const INBOX_NOTE_PREFIX = "Hộp tệp AI #";

export interface DeliveryDuplicate {
  key: string;
  kind: "row" | "slip" | "vat";
  /** Dòng (0-based) của phiếu đang duyệt trùng với dòng có sẵn; rỗng với `slip` và `vat`. */
  lineIndexes: number[];
  /** Dòng phiếu ngày có sẵn (`row`), mục hộp tệp đã ghi phiếu (`slip`) hoặc dòng sổ Thuế HĐ (`vat`). */
  targetId: number;
  itemId: number | null;
  qty: string | null;
  /** Ngày (ISO): của dòng phiếu ngày (`row`), của phiếu đã ghi (`slip`), của dòng Thuế HĐ (`vat`). */
  date: string | null;
  /** Tiền thuế của dòng Thuế HĐ (`vat`); null với loại khác. */
  amount: string | null;
  /** Nguồn của dòng có sẵn: nhập tay, import, hoặc ghi chú hộp tệp; tên tệp với `slip`; số hóa đơn với `vat`. */
  source: string;
}

export interface DuplicateQuery {
  itemId: number;
  supplierId: number;
  projectId: number;
  slipKey: string | null;
  /** Mỗi dòng với ngày ghi của nó (ngày nghiệp vụ UTC 00:00). */
  lines: readonly { itemId: number; qty: number; date: Date }[];
  /** Ngày của chứng từ khi có ghi thuế GTGT (kiểm Thuế HĐ trong cùng tháng); null khi không ghi thuế. */
  vatDate: Date | null;
}

type DuplicateClient = Pick<InboxTx, "supplierDeliveryDaily" | "aiInboxFile" | "ledgerTransaction">;

/** Số phiếu để so trùng: bỏ khoảng trắng thừa, không phân biệt hoa thường; rỗng = không có số. */
export function slipKeyOf(slipNumber: string | null | undefined): string | null {
  const key = (slipNumber ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  return key === "" ? null : key;
}

function sourceOf(row: { importRunId: number | null; note: string | null }): string {
  if (row.importRunId !== null) return `import #${row.importRunId}`;
  if (row.note?.startsWith(INBOX_NOTE_PREFIX)) return row.note.slice(0, 80);
  return "nhập tay";
}

const isoOf = (d: Date) => d.toISOString().slice(0, 10);

async function rowDuplicates(client: DuplicateClient, q: DuplicateQuery): Promise<DeliveryDuplicate[]> {
  const itemIds = [...new Set(q.lines.map((l) => l.itemId))];
  const dates = [...new Set(q.lines.map((l) => l.date.getTime()))].map((t) => new Date(t));
  if (itemIds.length === 0) return [];
  const rows = await client.supplierDeliveryDaily.findMany({
    where: { supplierId: q.supplierId, projectId: q.projectId, date: { in: dates }, itemId: { in: itemIds }, deletedAt: null },
    select: { id: true, date: true, itemId: true, qty: true, note: true, importRunId: true },
    orderBy: { id: "asc" },
  });
  const duplicates: DeliveryDuplicate[] = [];
  for (const row of rows) {
    const lineIndexes = q.lines.flatMap((l, i) =>
      l.date.getTime() === row.date.getTime() && l.itemId === row.itemId && new Prisma.Decimal(l.qty).equals(row.qty) ? [i] : [],
    );
    if (lineIndexes.length === 0) continue;
    duplicates.push({
      key: `row:${row.id}`, kind: "row", lineIndexes, targetId: row.id, itemId: row.itemId, qty: row.qty.toString(),
      date: isoOf(row.date), amount: null, source: sourceOf(row),
    });
  }
  return duplicates;
}

async function slipDuplicates(client: DuplicateClient, q: DuplicateQuery, slipKey: string): Promise<DeliveryDuplicate[]> {
  const slips = await client.aiInboxFile.findMany({
    where: {
      id: { not: q.itemId },
      handoffKind: "deliveries",
      AND: [
        { handoff: { path: ["supplierId"], equals: q.supplierId } },
        { handoff: { path: ["projectId"], equals: q.projectId } },
        { handoff: { path: ["slipKey"], equals: slipKey } },
      ],
    },
    select: { id: true, filename: true, handoff: true },
    orderBy: { id: "asc" },
    take: 20,
  });
  return slips.map((s): DeliveryDuplicate => {
    const h = s.handoff && typeof s.handoff === "object" && !Array.isArray(s.handoff) ? (s.handoff as Record<string, unknown>) : {};
    return {
      key: `slip:${s.id}`, kind: "slip", lineIndexes: [], targetId: s.id, itemId: null, qty: null,
      date: typeof h.date === "string" ? h.date : null, amount: null, source: s.filename.slice(0, 120),
    };
  });
}

async function vatDuplicates(client: DuplicateClient, q: DuplicateQuery, vatDate: Date): Promise<DeliveryDuplicate[]> {
  const monthStart = new Date(Date.UTC(vatDate.getUTCFullYear(), vatDate.getUTCMonth(), 1));
  const nextMonth = new Date(Date.UTC(vatDate.getUTCFullYear(), vatDate.getUTCMonth() + 1, 1));
  const rows = await client.ledgerTransaction.findMany({
    where: {
      ledgerType: "material", transactionType: "thue_hd", partyId: q.supplierId, projectId: q.projectId, deletedAt: null,
      date: { gte: monthStart, lt: nextMonth },
    },
    select: { id: true, date: true, amountTt: true, invoiceNo: true },
    orderBy: { id: "asc" },
    take: 20,
  });
  return rows.map((r): DeliveryDuplicate => ({
    key: `vat:${r.id}`, kind: "vat", lineIndexes: [], targetId: r.id, itemId: null, qty: null,
    date: isoOf(r.date), amount: r.amountTt.toString(), source: (r.invoiceNo ?? "").slice(0, 60),
  }));
}

export async function findDeliveryDuplicates(client: DuplicateClient, q: DuplicateQuery): Promise<DeliveryDuplicate[]> {
  return [
    ...(await rowDuplicates(client, q)),
    ...(q.slipKey !== null ? await slipDuplicates(client, q, q.slipKey) : []),
    ...(q.vatDate !== null ? await vatDuplicates(client, q, q.vatDate) : []),
  ];
}
