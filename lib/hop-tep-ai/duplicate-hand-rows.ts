/**
 * Trang «Rà soát trùng»: các dòng nhập tay hoặc import đúng bằng một phiếu, hoặc bằng tổng vài phiếu, mà trong đó còn phiếu chưa
 * quyết định (chờ duyệt hay đang giữ lại). Người nhập có thể đã ghi các phiếu đó trước khi có ảnh, nên chủ cần thấy trước khi
 * duyệt. Phiếu đã vào sổ hoặc đã bỏ qua hết thì dòng không còn gì để hỏi.
 *
 * Không phải file "use server"; quyền (chủ) do nơi gọi kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import { isIsoDate } from "./delivery-draft";
import { prepare, type PoolSlip } from "./delivery-duplicate-resolve";
import { loadLedgerRows } from "./delivery-duplicates";
import { paperSharesAt, partOf, waysToSum, type SharePool, type SummedPart } from "./delivery-summed-rows";

export interface HandRowView {
  /** Id dòng phiếu ngày. */
  id: number;
  date: string;
  item: string;
  unit: string;
  qty: number;
  /** "nhập tay" hoặc lần import. */
  source: string;
  supplierId: number;
  supplier: string;
  projectId: number;
  project: string;
  /** Các cách cộng ra đúng số lượng của dòng. */
  ways: SummedPart[][];
  /** Các tệp có phiếu trong các cách cộng mà còn mở được. */
  files: number[];
}

const isUndecided = (s: PoolSlip): boolean => s.state === "waiting" || s.state === "held";

/** Mới nhất trước. */
export async function findHandRows(pool: SharePool): Promise<HandRowView[]> {
  const open = pool.slips.filter((s) => isUndecided(s) && s.supplierId !== null && s.projectId !== null);
  const dates = open.flatMap((s) => prepare(s).final.lines.map((l) => l.date)).filter(isIsoDate);
  if (dates.length === 0) return [];
  const rows = (await loadLedgerRows(prisma, { fileId: 0, supplierIds: open.map((s) => s.supplierId!), dates })).filter((r) => r.recorded === null);
  const idsOf = (pick: (r: (typeof rows)[number]) => number | null) => ({ where: { id: { in: [...new Set(rows.flatMap((r) => pick(r) ?? []))] } } });
  const [items, suppliers, projects] = await Promise.all([
    prisma.item.findMany({ ...idsOf((r) => r.itemId), select: { id: true, name: true, unit: true } }),
    prisma.supplier.findMany({ ...idsOf((r) => r.supplierId), select: { id: true, name: true } }),
    prisma.project.findMany({ ...idsOf((r) => r.projectId), select: { id: true, name: true } }),
  ]);
  const byId = <T extends { id: number }>(list: readonly T[]) => new Map(list.map((x) => [x.id, x]));
  const [itemOf, supplierOf, projectOf] = [byId(items), byId(suppliers), byId(projects)];
  const openable = new Set(pool.slips.filter((s) => s.openable).map((s) => s.fileId));

  return rows.flatMap((row): HandRowView[] => {
    const item = itemOf.get(row.itemId);
    if (!item || row.projectId === null) return [];
    const papers = paperSharesAt({ ...row, itemName: item.name }, pool);
    // Bản đã vào sổ đứng đầu các bản chụp của tờ, nên tờ còn phải quyết định là tờ mà bản đầu chưa quyết định.
    const ways = waysToSum(papers, Number(row.qty), (p) => isUndecided(p.copies[0]));
    if (ways.length === 0) return [];
    const files = [...new Set(ways.flat().flatMap((p) => p.copies.map((s) => s.fileId)))].filter((id) => openable.has(id)).sort((a, b) => a - b);
    return [{
      id: row.id, date: row.date, item: item.name, unit: item.unit, qty: Number(row.qty), source: row.source,
      supplierId: row.supplierId, supplier: supplierOf.get(row.supplierId)?.name ?? `NCC #${row.supplierId}`,
      projectId: row.projectId, project: projectOf.get(row.projectId)?.name ?? `công trình #${row.projectId}`,
      ways: ways.map((way) => way.map(partOf)), files,
    }];
  }).sort((a, b) => b.date.localeCompare(a.date) || a.id - b.id);
}
