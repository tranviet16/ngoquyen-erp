/**
 * Cảnh báo trùng của phiếu giao hàng từ Hộp tệp AI. Mỗi trường hợp có một khóa ổn định để người duyệt tick xác
 * nhận riêng; lúc ghi, danh sách được tính lại dưới khóa NCC và so với các dấu đã tick:
 *   - `row:<id>`: dòng phiếu ngày có sẵn ở **mọi nguồn** (nhập tay, import, hộp tệp) trùng
 *     (NCC, công trình, ngày, vật tư, số lượng) với một dòng của phiếu đang duyệt;
 *   - `slip:<id>`: mục hộp tệp khác đã ghi phiếu cùng NCC, công trình và số phiếu — **ở bất kỳ ngày nào**, vì
 *     hai ảnh của cùng một phiếu có thể bị đọc ra hai ngày khác nhau.
 *
 * Không "use server": hàm nhận client (prisma hoặc transaction).
 */

import { Prisma } from "@prisma/client";
import type { InboxTx } from "./handoff-tx";

/** Tiền tố ghi chú của dòng nghiệp vụ đến từ hộp tệp (truy ngược về mục qua `#id`). */
export const INBOX_NOTE_PREFIX = "Hộp tệp AI #";

export interface DeliveryDuplicate {
  key: string;
  kind: "row" | "slip";
  /** Dòng (0-based) của phiếu đang duyệt trùng với dòng có sẵn; rỗng với `slip`. */
  lineIndexes: number[];
  /** Dòng phiếu ngày có sẵn (`row`) hoặc mục hộp tệp đã ghi phiếu (`slip`). */
  targetId: number;
  itemId: number | null;
  qty: string | null;
  /** Ngày (ISO) của phiếu đã ghi — với `slip`. */
  date: string | null;
  /** Nguồn của dòng có sẵn: nhập tay, import, hoặc ghi chú hộp tệp; tên tệp với `slip`. */
  source: string;
}

export interface DuplicateQuery {
  itemId: number;
  supplierId: number;
  projectId: number;
  date: Date;
  slipKey: string | null;
  lines: readonly { itemId: number; qty: number }[];
}

type DuplicateClient = Pick<InboxTx, "supplierDeliveryDaily" | "aiInboxFile">;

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

export async function findDeliveryDuplicates(client: DuplicateClient, q: DuplicateQuery): Promise<DeliveryDuplicate[]> {
  const itemIds = [...new Set(q.lines.map((l) => l.itemId))];
  const rows = itemIds.length === 0 ? [] : await client.supplierDeliveryDaily.findMany({
    where: { supplierId: q.supplierId, projectId: q.projectId, date: q.date, itemId: { in: itemIds }, deletedAt: null },
    select: { id: true, itemId: true, qty: true, note: true, importRunId: true },
    orderBy: { id: "asc" },
  });
  const duplicates: DeliveryDuplicate[] = [];
  for (const row of rows) {
    const lineIndexes = q.lines.flatMap((l, i) => (l.itemId === row.itemId && new Prisma.Decimal(l.qty).equals(row.qty) ? [i] : []));
    if (lineIndexes.length === 0) continue;
    duplicates.push({
      key: `row:${row.id}`, kind: "row", lineIndexes, targetId: row.id, itemId: row.itemId, qty: row.qty.toString(), date: null, source: sourceOf(row),
    });
  }
  if (q.slipKey !== null) {
    const slips = await client.aiInboxFile.findMany({
      where: {
        id: { not: q.itemId },
        handoffKind: "deliveries",
        AND: [
          { handoff: { path: ["supplierId"], equals: q.supplierId } },
          { handoff: { path: ["projectId"], equals: q.projectId } },
          { handoff: { path: ["slipKey"], equals: q.slipKey } },
        ],
      },
      select: { id: true, filename: true, handoff: true },
      orderBy: { id: "asc" },
      take: 20,
    });
    for (const s of slips) {
      const h = s.handoff && typeof s.handoff === "object" && !Array.isArray(s.handoff) ? (s.handoff as Record<string, unknown>) : {};
      duplicates.push({
        key: `slip:${s.id}`, kind: "slip", lineIndexes: [], targetId: s.id, itemId: null, qty: null,
        date: typeof h.date === "string" ? h.date : null, source: s.filename.slice(0, 120),
      });
    }
  }
  return duplicates;
}
