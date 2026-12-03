/**
 * Cảnh báo trùng của báo giá NCC từ Hộp tệp AI: báo giá đang dùng (`supplier_price_quotes`, chưa xóa, ở mọi nguồn —
 * nhập tay, tự tạo từ phiếu, hộp tệp) cùng NCC, cùng vật tư và **cùng ngày hiệu lực** với một dòng sắp ghi. Cùng ngày thì
 * dòng ghi sau (id lớn hơn) lặng lẽ thắng ở bước tự điền giá, nên người duyệt phải tick từng trường hợp (`quote:<id>`).
 * Lúc ghi, danh sách được tính lại dưới khóa NCC và so với các dấu đã tick.
 *
 * Không "use server": hàm nhận client (prisma hoặc transaction).
 */

import type { InboxTx } from "./handoff-tx";

export interface QuoteDuplicate {
  /** `quote:<id>` — khóa người duyệt tick. */
  key: string;
  quoteId: number;
  itemId: number;
  /** Dòng (0-based, theo kết quả đọc) gán vật tư này. */
  lineIndexes: number[];
  unitPrice: string;
  note: string | null;
}

export interface QuoteDuplicateQuery {
  supplierId: number;
  /** Ngày hiệu lực (ngày nghiệp vụ UTC 00:00). */
  effectiveFrom: Date;
  /** Dòng gán vật tư có sẵn (vật tư mới chưa có báo giá nào). */
  lines: readonly { lineIndex: number; itemId: number }[];
}

type DuplicateClient = Pick<InboxTx, "supplierPriceQuote">;

export async function findQuoteDuplicates(client: DuplicateClient, q: QuoteDuplicateQuery): Promise<QuoteDuplicate[]> {
  const itemIds = [...new Set(q.lines.map((l) => l.itemId))];
  if (itemIds.length === 0) return [];
  const rows = await client.supplierPriceQuote.findMany({
    where: { supplierId: q.supplierId, itemId: { in: itemIds }, effectiveFrom: q.effectiveFrom, deletedAt: null },
    select: { id: true, itemId: true, unitPrice: true, note: true },
    orderBy: { id: "asc" },
  });
  return rows.map((r) => ({
    key: `quote:${r.id}`, quoteId: r.id, itemId: r.itemId,
    lineIndexes: q.lines.filter((l) => l.itemId === r.itemId).map((l) => l.lineIndex),
    unitPrice: r.unitPrice.toString(), note: r.note?.slice(0, 120) ?? null,
  }));
}
