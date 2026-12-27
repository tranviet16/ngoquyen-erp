/**
 * Nạp mọi phiếu giao hàng của Hộp tệp AI để so phiếu ở ảnh này với phiếu ở ảnh khác: phiếu của tệp chờ duyệt, phiếu đã ghi
 * (phần còn trong sổ), phiếu giữ lại và phiếu bị bỏ qua lúc ghi; cùng các quyết định của chủ về từng cặp.
 *
 * Phiếu đã ghi mà mọi dòng đã bị xóa khỏi sổ thì không còn là phiếu trùng, như lúc kiểm trước khi ghi (`PoolFile.lost`).
 * Tệp đã ghi rồi bỏ vẫn được tính: các dòng của nó còn trong sổ, và phiếu giữ lại của nó vẫn là số liệu đã duyệt mà chưa ai
 * quyết định; muốn bỏ hẳn thì chọn không ghi ở «Rà soát trùng».
 *
 * Không "use server": hàm nhận client (prisma hoặc transaction).
 */

import type { Prisma } from "@prisma/client";
import { deliveryTargetOf, type DeliveryTarget } from "./delivery-commit-checks";
import type { NamedLine, ReadSlip } from "./delivery-cross-file-match";
import type { DuplicateDecision, PoolSlip } from "./delivery-duplicate-groups";
import { recordedSlipsOf, type HandedOffSlips } from "./delivery-recorded-slips";
import { isNumberDoubted } from "./delivery-slip-number";
import { buildDeliverySlipSet, printedLinesOf } from "./delivery-slip-set";
import { readStoredDelivery } from "./extract/delivery-extract-schema";
import type { InboxTx } from "./handoff-tx";
import { readTokenOf } from "./inbox-store";

export type SlipPoolClient = Pick<InboxTx, "aiInboxFile" | "aiSlipDuplicateDecision" | "supplierDeliveryDaily" | "item">;

/** Một phiếu như AI đọc, kèm chỗ trong ảnh. */
interface ReadPoolSlip extends ReadSlip, Pick<PoolSlip, "position" | "printedProjectText" | "doubtCount"> {}

/** Một tệp phiếu giao hàng đã ghi. */
export interface PoolFile extends HandedOffSlips {
  id: number;
  filename: string;
  /** Tệp đã bỏ thì không mở được nữa. */
  openable: boolean;
  checkedAt: Date | null;
  createdAt: Date;
  slipCount: number;
  /** Số thứ tự các phiếu đã ghi mà không còn dòng nào trong sổ. */
  lost: number[];
}

export interface SlipPool {
  slips: PoolSlip[];
  decisions: DuplicateDecision[];
  /** Các tệp đã ghi, mới nhất trước. */
  files: PoolFile[];
}

const FILE_SELECT = {
  id: true, filename: true, mimeType: true, status: true, confirmed: true, extraction: true, readStartedAt: true, checkedAt: true, createdAt: true, handoff: true,
} as const;

/** Các phiếu của một tệp như AI đọc; rỗng khi kết quả không đúng dạng phiếu giao hàng. */
function readSlipsOf(extraction: Prisma.JsonValue | null, target: DeliveryTarget | null): ReadPoolSlip[] {
  const stored = readStoredDelivery(extraction);
  if (stored === null) return [];
  // Chỉ cần chữ in, số và ngày: không gợi ý vật tư, không cần câu đếm phiếu.
  return buildDeliverySlipSet(stored, [], { severalDocuments: false, readerCopiesAll: false }).slips.map((read) => ({
    no: read.no, slipNumber: read.slipNumber || null, numberDoubted: isNumberDoubted(read.doubts, read.slipNumber, read.slipNumber),
    date: read.date ?? read.suggestedDate, printedSupplierName: read.printedSupplierName, supplierId: target?.supplierId ?? null,
    lines: printedLinesOf(read).map((l, i) => ({ ...l, name: read.lines[i].printedName })),
    position: read.position, printedProjectText: read.printedProjectText, doubtCount: read.doubts.length,
  }));
}

type FileRow = Prisma.AiInboxFileGetPayload<{ select: typeof FILE_SELECT }>;

const fileFacts = (f: FileRow, slipCount: number) => ({
  fileId: f.id, filename: f.filename, slipCount, openable: f.status !== "discarded", readToken: readTokenOf(f.readStartedAt),
  checked: f.checkedAt !== null, projectId: deliveryTargetOf(f.confirmed)?.projectId ?? null, copyOf: null,
  image: f.mimeType.startsWith("image/"), pricedLines: 0, withVat: false,
});

async function liveDecisions(client: SlipPoolClient): Promise<DuplicateDecision[]> {
  const rows = await client.aiSlipDuplicateDecision.findMany({ where: { revokedAt: null }, orderBy: { id: "asc" } });
  return rows.map((d) => ({
    id: d.id, verdict: d.verdict as DuplicateDecision["verdict"],
    slip: { fileId: d.fileId, readToken: d.readToken, no: d.slipNo }, other: { fileId: d.otherFileId, readToken: d.otherReadToken, no: d.otherSlipNo },
  }));
}

/** Phiếu của các tệp đã ghi. */
async function handledSlips(client: SlipPoolClient, rows: readonly FileRow[]): Promise<{ slips: PoolSlip[]; files: PoolFile[] }> {
  const files = rows.map((f) => ({ row: f, handoff: recordedSlipsOf(f.handoff), read: readSlipsOf(f.extraction, deliveryTargetOf(f.confirmed)) }));
  const ledger = await client.supplierDeliveryDaily.findMany({
    where: { id: { in: files.flatMap((f) => f.handoff.slips.flatMap((s) => s.deliveryIds)) }, deletedAt: null },
    select: { id: true, date: true, qty: true, itemId: true, unitPrice: true },
  });
  const priced = new Set(ledger.filter((r) => r.unitPrice !== null).map((r) => r.id));
  const heldItems = files.flatMap((f) => f.handoff.held.flatMap((h) => h.reviewed.lines.map((l) => l.itemId)));
  const items = await client.item.findMany({ where: { id: { in: [...new Set([...ledger.map((r) => r.itemId), ...heldItems])] } }, select: { id: true, name: true } });
  const nameOf = new Map(items.map((i) => [i.id, i.name]));
  const lineById = new Map<number, NamedLine>(ledger.map((r) =>
    [r.id, { date: r.date.toISOString().slice(0, 10), qty: Number(r.qty), name: nameOf.get(r.itemId) ?? "" }]));

  const slips = files.flatMap(({ row, handoff, read }) => {
    const facts = fileFacts(row, read.length);
    const recordedByNo = new Map(handoff.slips.map((s) => [s.no, s]));
    const heldByNo = new Map(handoff.held.map((s) => [s.no, s]));
    const skippedNos = new Set(handoff.skipped.map((s) => s.no));
    return read.flatMap((slip): PoolSlip[] => {
      const recorded = recordedByNo.get(slip.no);
      const held = heldByNo.get(slip.no);
      if (recorded) {
        const liveLines = recorded.deliveryIds.flatMap((id) => lineById.get(id) ?? []);
        if (liveLines.length === 0) return [];
        return [{
          ...slip, ...facts, supplierId: recorded.supplierId, projectId: recorded.projectId, state: "recorded",
          pricedLines: recorded.deliveryIds.filter((id) => priced.has(id)).length, withVat: recorded.vatTransactionId !== null,
          recorded: {
            // Bàn giao một phiếu mỗi tệp không lưu điều AI nghi ngờ: tính lại từ kết quả đọc.
            slipNumber: recorded.slipNumber, numberDoubted: recorded.numberDoubted || (slip.numberDoubted && slip.slipNumber === recorded.slipNumber),
            date: recorded.date, statement: recorded.statement, totalLines: recorded.deliveryIds.length, liveLines,
          },
        }];
      }
      if (held) {

        const { reviewed } = held;
        const lines = reviewed.lines.map((l) => ({ date: l.date, qty: l.qty, name: nameOf.get(l.itemId) ?? "" }));
        return [{
          ...slip, ...facts, supplierId: reviewed.supplierId, projectId: reviewed.projectId, copyOf: held.copyOf, state: "held",
          pricedLines: reviewed.lines.filter((l) => l.unitPrice !== null).length, withVat: reviewed.vat !== null,
          recorded: {
            slipNumber: reviewed.slipNumber, numberDoubted: held.numberDoubted, date: reviewed.date, statement: held.statement,
            totalLines: lines.length, liveLines: lines,
          },
        }];
      }
      return skippedNos.has(slip.no) ? [{ ...slip, ...facts, state: "skipped", recorded: null }] : [];
    });
  });
  return {
    slips,
    files: files.map(({ row, handoff, read }) => ({
      ...handoff, id: row.id, filename: row.filename, openable: row.status !== "discarded", checkedAt: row.checkedAt, createdAt: row.createdAt,
      slipCount: read.length, lost: handoff.slips.filter((s) => !s.deliveryIds.some((id) => lineById.has(id))).map((s) => s.no),
    })),
  };
}

/**
 * Số tệp đã ghi gần nhất được so ở phạm vi `recent`. Ảnh chụp lại thường tới cùng đợt; phiếu trùng với tệp cũ hơn vẫn bị bắt
 * lúc ghi và ở trang rà soát, vì hai nơi đó đọc mọi tệp đã ghi.
 */
const RECENT_RECORDED_FILES = 300;

/**
 * Lấy các tệp nào:
 *   - `all`: mọi tệp chờ duyệt và mọi tệp đã ghi (trang rà soát);
 *   - `recent`: chỉ các tệp đã ghi gần nhất, cho câu báo sớm chạy mỗi lần mở danh sách;
 *   - `decided`: chỉ các tệp có mặt trong một quyết định còn hiệu lực.
 * Hai phạm vi sau lấy thêm các tệp nêu ở `fileIds`.
 * Tệp có mặt trong quyết định luôn được lấy, để quyết định đó không bị coi là hết hiệu lực.
 */
export type PoolScope = "all" | "recent" | "decided";

export async function loadSlipPool(client: SlipPoolClient, { scope, fileIds = [] }: { scope: PoolScope; fileIds?: readonly number[] }): Promise<SlipPool> {
  // Tuần tự: client có thể là một transaction.
  const decisions = await liveDecisions(client);
  const decidedIds = [...new Set([...fileIds, ...decisions.flatMap((d) => [d.slip.fileId, d.other.fileId])])];
  if (scope === "decided" && decidedIds.length === 0) return { slips: [], decisions, files: [] };
  const only = scope === "decided" ? { id: { in: decidedIds } } : {};

  const waiting = await client.aiInboxFile.findMany({
    where: { ...only, status: "extracted", confirmed: { path: ["docType"], equals: "delivery_slip" } }, select: FILE_SELECT, orderBy: { id: "asc" },
  });
  const recorded = await client.aiInboxFile.findMany({
    where: { ...only, handoffKind: "deliveries" }, select: FILE_SELECT, orderBy: { id: "desc" }, ...(scope === "recent" ? { take: RECENT_RECORDED_FILES } : {}),
  });
  if (scope === "recent" && recorded.length === RECENT_RECORDED_FILES) {
    const loaded = new Set([...waiting, ...recorded].map((f) => f.id));
    const older = decidedIds.filter((id) => !loaded.has(id));
    if (older.length > 0) {
      recorded.push(...await client.aiInboxFile.findMany({ where: { id: { in: older }, handoffKind: "deliveries" }, select: FILE_SELECT, orderBy: { id: "desc" } }));
    }
  }
  const handled = await handledSlips(client, recorded);
  const waitingSlips = waiting.flatMap((f) => {
    const read = readSlipsOf(f.extraction, deliveryTargetOf(f.confirmed));
    return read.map((slip): PoolSlip => ({ ...slip, ...fileFacts(f, read.length), state: "waiting", recorded: null }));
  });
  return { slips: [...handled.slips, ...waitingSlips], decisions, files: handled.files };
}
