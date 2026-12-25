/**
 * Nạp các phiếu giao hàng để báo sớm phiếu có ở nhiều tệp (quy tắc so: `delivery-cross-file-match.ts`): tệp chờ duyệt được
 * so với các tệp chờ duyệt khác và với các tệp đã ghi, kể cả phiếu bị bỏ qua lúc ghi.
 *
 * Phiếu đã ghi mà mọi dòng đã bị xóa khỏi sổ thì không còn là phiếu trùng, như lúc kiểm trước khi ghi. Tệp đã ghi rồi bỏ
 * vẫn được tính: các dòng của nó còn trong sổ.
 *
 * Không phải file "use server"; quyền (chủ) do nơi gọi kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { deliveryTargetOf } from "./delivery-commit-checks";
import { crossFileMatcher, type CrossFileHint, type NamedLine, type OtherSlip, type ReadSlip } from "./delivery-cross-file-match";
import { recordedSlipsOf } from "./delivery-recorded-slips";
import { isNumberDoubted } from "./delivery-slip-number";
import { buildDeliverySlipSet, printedLinesOf } from "./delivery-slip-set";
import { readStoredDelivery } from "./extract/delivery-extract-schema";

/**
 * Số tệp đã ghi gần nhất được so. Ảnh chụp lại thường tới cùng đợt; phiếu trùng với tệp cũ hơn vẫn bị bắt lúc ghi, vì phép
 * kiểm đó đọc mọi tệp đã ghi.
 */
const RECENT_RECORDED_FILES = 300;

const FILE_SELECT = { id: true, filename: true, status: true, confirmed: true, extraction: true } as const;

/** Các phiếu của một tệp như AI đọc; rỗng khi kết quả không đúng dạng phiếu giao hàng. */
function readSlipsOf(extraction: Prisma.JsonValue | null, supplierId: number | null): ReadSlip[] {
  const stored = readStoredDelivery(extraction);
  if (stored === null) return [];
  // Chỉ cần chữ in, số và ngày: không gợi ý vật tư, không cần câu đếm phiếu.
  return buildDeliverySlipSet(stored, [], { severalDocuments: false, readerCopiesAll: false }).slips.map((read) => ({
    no: read.no, slipNumber: read.slipNumber || null, numberDoubted: isNumberDoubted(read.doubts, read.slipNumber, read.slipNumber),
    date: read.date ?? read.suggestedDate, printedSupplierName: read.printedSupplierName, supplierId,
    lines: printedLinesOf(read).map((l, i) => ({ ...l, name: read.lines[i].printedName })),
  }));
}

/** Phiếu của các tệp đã ghi: phần còn trong sổ, và phần đã bị bỏ qua. */
async function handledSlips(): Promise<OtherSlip[]> {
  const files = (await prisma.aiInboxFile.findMany({
    where: { handoffKind: "deliveries" }, select: { ...FILE_SELECT, handoff: true }, orderBy: { id: "desc" }, take: RECENT_RECORDED_FILES,
  })).map((f) => ({ ...f, handoff: recordedSlipsOf(f.handoff) }));
  const rows = await prisma.supplierDeliveryDaily.findMany({
    where: { id: { in: files.flatMap((f) => f.handoff.slips.flatMap((s) => s.deliveryIds)) }, deletedAt: null },
    select: { id: true, date: true, qty: true, itemId: true },
  });
  const items = await prisma.item.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.itemId))] } }, select: { id: true, name: true } });
  const nameOf = new Map(items.map((i) => [i.id, i.name]));
  const lineById = new Map<number, NamedLine>(rows.map((r) =>
    [r.id, { date: r.date.toISOString().slice(0, 10), qty: Number(r.qty), name: nameOf.get(r.itemId) ?? "" }]));

  return files.flatMap((f) => {
    const slips = readSlipsOf(f.extraction, deliveryTargetOf(f.confirmed)?.supplierId ?? null);
    const recordedByNo = new Map(f.handoff.slips.map((s) => [s.no, s]));
    const skippedNos = new Set(f.handoff.skipped.map((s) => s.no));
    const file = { fileId: f.id, filename: f.filename, slipCount: slips.length, openable: f.status !== "discarded" };
    return slips.flatMap((slip): OtherSlip[] => {
      const recorded = recordedByNo.get(slip.no);
      if (!recorded) return skippedNos.has(slip.no) ? [{ ...slip, ...file, state: "skipped", recorded: null }] : [];
      const liveLines = recorded.deliveryIds.flatMap((id) => lineById.get(id) ?? []);
      if (liveLines.length === 0) return [];
      return [{
        ...slip, ...file, supplierId: recorded.supplierId, state: "recorded",
        recorded: {
          slipNumber: recorded.slipNumber, numberDoubted: recorded.numberDoubted, date: recorded.date, statement: recorded.statement,
          totalLines: recorded.deliveryIds.length, liveLines,
        },
      }];
    });
  });
}

export interface FileHints {
  slipCount: number;
  hints: CrossFileHint[];
}

/** Báo trùng của các tệp phiếu giao hàng chờ duyệt, theo id tệp; `itemId` thì chỉ của tệp đó. */
export async function loadCrossFileHints(itemId?: number): Promise<Map<number, FileHints>> {
  const waiting = (await prisma.aiInboxFile.findMany({
    where: { status: "extracted", confirmed: { path: ["docType"], equals: "delivery_slip" } }, select: FILE_SELECT, orderBy: { id: "asc" },
  })).map((f) => ({ id: f.id, filename: f.filename, slips: readSlipsOf(f.extraction, deliveryTargetOf(f.confirmed)?.supplierId ?? null) }));
  const reviewed = waiting.filter((f) => itemId === undefined || f.id === itemId);
  if (reviewed.length === 0) return new Map();

  const handled = await handledSlips();
  const waitingSlips = waiting.flatMap((f) => f.slips.map((slip): OtherSlip => (
    { ...slip, fileId: f.id, filename: f.filename, slipCount: f.slips.length, openable: true, state: "waiting", recorded: null })));
  const hintsFor = crossFileMatcher([...handled, ...waitingSlips]);
  return new Map(reviewed.map((f) => [f.id, { slipCount: f.slips.length, hints: hintsFor(f.id, f.slips) }]));
}
