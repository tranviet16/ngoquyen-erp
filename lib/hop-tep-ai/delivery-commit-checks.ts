/**
 * Các kiểm tra của server khi ghi phiếu giao hàng từ Hộp tệp AI, tách theo hai chặng:
 *   - trước transaction, so payload với kết quả đọc đã lưu: mọi phiếu được ghi hoặc bỏ qua (`assertEverySlipHandled`), và
 *     mọi câu cần người duyệt xác nhận được tính lại ở server chứ không tin trang (`assertConfirmations`);
 *   - trong transaction, dưới khóa NCC và trước dòng ghi đầu tiên: danh mục, kỳ đối chiếu, Chủ thể (`assertSlipsWritable`).
 *
 * Tệp nhiều phiếu thì câu lỗi bắt đầu bằng "Phiếu <số thứ tự>: ".
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toBusinessDateFromInput } from "@/lib/ledger/business-date";
import { assertPeriodOpen } from "@/lib/vat-tu-ncc/period-lock";
import { MaterialScopeError, resolveMaterialEntityId } from "@/lib/vat-tu-ncc/pair-scope";
import type { DeliveryCommitPayload, DeliveryCommitSlip } from "./delivery-commit-schema";
import { taxCodeMismatch } from "./delivery-draft";
import { slipCountWarning, targetsWarning } from "./delivery-slip-set";
import { deliveryReaderCopiesAll } from "./extract/delivery-extract-prompt";
import type { StoredDelivery } from "./extract/delivery-extract-schema";
import type { InboxTx } from "./handoff-tx";

export interface DeliveryTarget {
  supplierId: number;
  projectId: number;
}

/** NCC và dự án chủ đã xác nhận cho phiếu (vai trò NCC, có id): mặc định của mọi phiếu trong tệp. */
export function deliveryTargetOf(confirmed: Prisma.JsonValue | null): DeliveryTarget | null {
  if (!confirmed || typeof confirmed !== "object" || Array.isArray(confirmed)) return null;
  const c = confirmed as Record<string, unknown>;
  const cp = c.counterparty as Record<string, unknown> | null | undefined;
  if (c.docType !== "delivery_slip" || typeof c.projectId !== "number" || cp?.role !== "supplier" || typeof cp.id !== "number") return null;
  return { supplierId: cp.id, projectId: c.projectId };
}

/** Mặc định còn dùng được: NCC hay công trình đã bị xóa thì null (người duyệt phải chọn lại). */
export async function liveDefaults(target: DeliveryTarget): Promise<{ supplierId: number | null; projectId: number | null }> {
  const [supplier, project] = await Promise.all([
    prisma.supplier.findFirst({ where: { id: target.supplierId, deletedAt: null }, select: { id: true } }),
    prisma.project.findFirst({ where: { id: target.projectId, deletedAt: null }, select: { id: true } }),
  ]);
  return { supplierId: supplier?.id ?? null, projectId: project?.id ?? null };
}

/** Bước phân loại thấy tệp gồm nhiều tài liệu riêng biệt. */
export function proposalHasSeveralDocuments(proposal: Prisma.JsonValue | null): boolean {
  return !!proposal && typeof proposal === "object" && !Array.isArray(proposal) && proposal.containsSeveralDocuments === true;
}

/** Chạy một bước của phiếu `no`; lỗi nghiệp vụ mang tên phiếu khi tệp có nhiều phiếu. */
export type SlipLabeler = <T>(no: number, step: () => Promise<T> | T) => Promise<T>;

/** `place`: thêm vào sau số thứ tự, vd. " của tệp #12", khi thao tác dính tới nhiều tệp. */
export function slipLabeler(manySlips: boolean, place = ""): SlipLabeler {
  return async (no, step) => {
    try {
      return await step();
    } catch (err) {
      if (!manySlips) throw err;
      if (err instanceof MaterialScopeError) throw new MaterialScopeError(err.code, `Phiếu ${no}${place}: ${err.message}`);
      // Chỉ lỗi nghiệp vụ (`new Error("…")`); lỗi DB và lỗi hệ thống giữ nguyên để lớp ngoài che đi.
      if (err instanceof Error && err.constructor === Error && !("code" in err)) throw new Error(`Phiếu ${no}${place}: ${err.message}`);
      throw err;
    }
  };
}

/** Mọi phiếu đã đọc phải được ghi hoặc được bỏ qua; payload không được nêu phiếu không có. */
export function assertEverySlipHandled(payload: DeliveryCommitPayload, stored: StoredDelivery): void {
  const handled = new Set([...payload.slips.map((s) => s.no), ...payload.skipped]);
  const missing = stored.slips.flatMap((_, i) => (handled.has(i + 1) ? [] : [i + 1]));
  if (missing.length > 0) throw new Error(`Phiếu ${missing.join(", ")} chưa được ghi cũng chưa được bỏ qua — tải lại trang`);
  const unknown = [...handled].find((no) => no > stored.slips.length);
  if (unknown !== undefined) throw new Error(`Tệp không có phiếu ${unknown} — tải lại trang`);
}

/** Câu báo số phiếu AI thấy khác số phiếu đã chép, tính lại từ kết quả đọc đã lưu; null khi khớp. */
export const storedCountWarning = (stored: StoredDelivery, severalDocuments: boolean): string | null => slipCountWarning({
  slipsSeen: stored.slipsSeen, copied: stored.slips.length, legacy: stored.legacy, severalDocuments, readerCopiesAll: deliveryReaderCopiesAll(),
});

export async function assertConfirmations(
  payload: DeliveryCommitPayload, stored: StoredDelivery,
  { target, severalDocuments, labelled, held }: {
    target: DeliveryTarget; severalDocuments: boolean; labelled: SlipLabeler; held: Pick<ReadonlySet<number>, "has">;
  },
): Promise<void> {
  const toWrite = payload.slips.filter((s) => !held.has(s.no));
  const countWarning = storedCountWarning(stored, severalDocuments);
  if (countWarning !== null && !payload.countConfirmed) throw new Error(`Chưa xác nhận số phiếu của tệp: ${countWarning}`);

  const defaults = await liveDefaults(target);
  const chosen = new Map(toWrite.map((s) => [s.no, s]));
  const suppliers = await prisma.supplier.findMany({ where: { deletedAt: null }, select: { id: true, name: true, taxCode: true } });
  const targets = targetsWarning(stored.slips.map((printed, i) => {
    const { supplierId, projectId } = chosen.get(i + 1) ?? defaults;
    return {
      no: i + 1, skipped: !chosen.has(i + 1), printedSupplierName: printed.supplierName, printedProjectText: printed.projectText, supplierId, projectId,
    };
  }), suppliers);
  if (targets !== null && !payload.targetsConfirmed) throw new Error(`Chưa xác nhận NCC và công trình của các phiếu: ${targets} (Không thấy câu này trên trang thì bấm «Tải lại danh mục»; vẫn không thấy thì tải lại trang và duyệt lại tệp.)`);

  const taxCodeOf = new Map(suppliers.map((s) => [s.id, s.taxCode]));
  for (const slip of toWrite) {
    const mismatch = taxCodeMismatch(stored.slips[slip.no - 1].supplierTaxCode, taxCodeOf.get(slip.supplierId) ?? null);
    if (mismatch && !slip.taxCodeConfirmed) {
      await labelled(slip.no, () => { throw new Error("MST in trên phiếu khác MST của NCC đã chọn — tick xác nhận trước khi ghi (không thấy ô tick thì bấm «Tải lại danh mục»)"); });
    }
  }
}

/** Dữ liệu danh mục đọc dưới khóa, dùng khi ghi. */
export interface WritableFacts {
  unitOf: ReadonlyMap<number, string>;
  /** Chủ thể của công trình có ghi thuế. */
  vatEntityOf: ReadonlyMap<number, number>;
}

/** Mọi từ chối xảy ra ở đây, trước dòng ghi đầu tiên. Gọi khi đã khóa mọi NCC. */
export async function assertSlipsWritable(
  tx: InboxTx, slips: readonly DeliveryCommitSlip[], { confirmedProjectId, labelled }: { confirmedProjectId: number; labelled: SlipLabeler },
): Promise<WritableFacts> {
  const itemIds = [...new Set(slips.flatMap((s) => s.lines.map((l) => l.itemId)))];
  const suppliers = await tx.supplier.findMany({ where: { id: { in: slips.map((s) => s.supplierId) }, deletedAt: null }, select: { id: true } });
  const projects = await tx.project.findMany({ where: { id: { in: slips.map((s) => s.projectId) }, deletedAt: null }, select: { id: true, status: true } });
  const items = await tx.item.findMany({ where: { id: { in: itemIds }, deletedAt: null }, select: { id: true, unit: true } });
  const supplierIds = new Set(suppliers.map((s) => s.id));
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const unitOf = new Map(items.map((i) => [i.id, i.unit]));
  const vatEntityOf = new Map<number, number>();
  const openPeriods = new Set<string>();

  for (const slip of slips) {
    await labelled(slip.no, async () => {
      if (!supplierIds.has(slip.supplierId)) throw new Error("NCC đã chọn không còn trong danh mục — chọn NCC khác");
      const project = projectById.get(slip.projectId);
      if (!project) throw new Error("Công trình đã chọn không còn — chọn công trình khác");
      // Công trình chủ đã xác nhận cho tệp vẫn ghi được sau khi đóng, như trước; chọn riêng cho phiếu thì phải đang hoạt động.
      if (project.status !== "active" && project.id !== confirmedProjectId) throw new Error("Công trình đã chọn không còn hoạt động — chọn công trình khác");
      if (slip.vat && !vatEntityOf.has(slip.projectId)) vatEntityOf.set(slip.projectId, await resolveMaterialEntityId(tx, slip.projectId));
      for (const date of [...slip.lines.map((l) => l.date), ...(slip.vat ? [slip.date] : [])]) {
        const key = `${slip.supplierId}:${slip.projectId}:${date}`;
        if (openPeriods.has(key)) continue;
        await assertPeriodOpen(slip.supplierId, slip.projectId, toBusinessDateFromInput(date), tx);
        openPeriods.add(key);
      }
      if (slip.lines.some((l) => !unitOf.has(l.itemId))) throw new Error("Có vật tư không còn trong danh mục — bấm «Tải lại danh mục» rồi gán lại");
    });
  }
  return { unitOf, vatEntityOf };
}
