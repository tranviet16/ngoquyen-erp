/**
 * Các phiếu giao hàng một tệp đã ghi đang ở tình trạng nào trong sổ, cho trang của tệp đã chuyển. Bàn giao chỉ cho biết
 * đã ghi những dòng nào; còn trong sổ hay không, có giá chưa, vào công nợ chưa thì đổi theo việc của kế toán (sửa giá,
 * xóa dòng, chốt kỳ), nên được đọc thẳng từ sổ mỗi lần mở trang.
 *
 * Không phải file "use server"; quyền do nơi gọi kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { toBusinessDateUtc } from "@/lib/ledger/business-date";
import { prisma } from "@/lib/prisma";
import { monthsToCreate } from "@/lib/vat-tu-ncc/auto-monthly-period";
import { getMaterialCutoverDate } from "@/lib/vat-tu-ncc/pair-scope";
import { standardPeriodContaining, type PeriodBoundsContext, type PeriodMarker } from "@/lib/vat-tu-ncc/period-bounds";
import { loadPeriodBoundsContext } from "@/lib/vat-tu-ncc/period-lock";
import { recordedSlipsOf } from "./delivery-recorded-slips";
import type { PoolSlip, SlipRef } from "./delivery-duplicate-groups";

/**
 * Vì sao dòng có đơn giá mà chưa vào công nợ:
 *   - `no_entity`: công trình chưa gán Chủ thể;
 *   - `resave`: lưu lại dòng là vào (đã có kỳ, hoặc kỳ sẽ được tạo lúc lưu);
 *   - `later_periods`: đã có kỳ sau ngày của dòng, chưa ký; xóa các kỳ đó rồi lưu lại dòng là vào;
 *   - `signed`: có kỳ đã ký phủ ngày đó hoặc nằm sau ngày đó, nên không xóa được;
 *   - `in_opening`: ngày của dòng không sau ngày chốt số dư đầu kỳ, nên không bao giờ có kỳ;
 *   - `no_period`: chưa có kỳ cho ngày đó (vd. ngày ở tháng sau).
 */
export type WaitingReason = "no_entity" | "resave" | "later_periods" | "signed" | "in_opening" | "no_period";

interface ProjectLabel {
  id: number;
  label: string;
}

export interface RecordedSlipState {
  no: number;
  position: string | null;
  slipNumber: string | null;
  date: string;
  supplier: { id: number; name: string };
  project: ProjectLabel;
  /** Số dòng đã ghi từ tệp, và số dòng còn trong sổ phiếu ngày. */
  recordedLines: number;
  liveLines: number;
  /**
   * Trong các dòng còn lại: chưa có đơn giá; có đơn giá mà chưa vào công nợ, gom theo lý do và công trình hiện tại của
   * dòng (kế toán có thể đã chuyển dòng sang công trình khác, và cách sửa nằm ở công trình đó).
   */
  unpricedLines: number;
  waiting: { reason: WaitingReason; count: number; project: ProjectLabel }[];
  /** Dòng Thuế HĐ ghi cùng phiếu; `removed` khi đã bị xóa khỏi công nợ. */
  vat: { amount: string; invoiceNo: string | null } | "removed" | null;
}

/** Phiếu của tệp không có trong sổ: được giữ lại chờ rà soát trùng, hoặc đã bỏ qua. */
export interface AbsentSlip {
  no: number;
  position: string | null;
  slipNumber: string | null;
  /** Ngày ISO, hoặc như in khi hệ thống không hiểu được. */
  date: string | null;
  /** Chủ đã xác nhận nó là bản thừa của phiếu này. */
  keptFor: SlipRef | null;
}

export interface RecordedDelivery {
  slips: RecordedSlipState[];
  /** `copyOf`: phiếu đã ghi mà nó trùng lúc được giữ lại. */
  held: (AbsentSlip & { copyOf: SlipRef })[];
  skipped: AbsentSlip[];
}

/**
 * Lý do một dòng có giá chưa vào công nợ, theo đúng phép tự tạo kỳ lúc lưu phiếu (`monthsToCreate`): chỉ khuyên xóa kỳ sau
 * khi xóa xong thì kỳ của ngày này tạo được.
 */
function waitingReason(day: Date, ctx: PeriodBoundsContext, cutover: Date | null, currentPeriodEnd: Date): WaitingReason {
  const covering = ctx.markers.find((m) => m.from <= day && day <= m.to);
  if (covering) return covering.signed ? "signed" : "resave";
  if ((cutover && day <= cutover) || (ctx.openingAsOf && day <= ctx.openingAsOf)) return "in_opening";
  const opensWith = (markers: PeriodMarker[]) => monthsToCreate(day, { ...ctx, markers }, currentPeriodEnd).length > 0;
  if (opensWith(ctx.markers)) return "resave";
  const later = ctx.markers.filter((m) => m.from > day);
  if (later.some((m) => m.signed)) return "signed";
  return later.length > 0 && opensWith(ctx.markers.filter((m) => m.from <= day)) ? "later_periods" : "no_period";
}

type WaitingRow = { supplierId: number; projectId: number | null; date: Date };

/** Lý do của từng dòng, tra kỳ và số dư đầu kỳ một lần cho mỗi cặp NCC × công trình. */
async function reasonFinder(rows: readonly WaitingRow[], hasEntity: (projectId: number | null) => boolean): Promise<(row: WaitingRow) => WaitingReason> {
  const pairKey = (r: WaitingRow) => `${r.supplierId}|${r.projectId}`;
  const pairs = new Map(rows.flatMap((r) => (hasEntity(r.projectId) ? [[pairKey(r), { supplierId: r.supplierId, projectId: r.projectId! }] as const] : [])));
  if (pairs.size === 0) return () => "no_entity";
  const [cutover, contexts] = await Promise.all([
    getMaterialCutoverDate(prisma),
    Promise.all([...pairs].map(async ([key, p]) => [key, await loadPeriodBoundsContext(p.supplierId, p.projectId)] as const)),
  ]);
  const contextOf = new Map(contexts);
  const currentPeriodEnd = standardPeriodContaining(toBusinessDateUtc(new Date())).to;
  return (row) => {
    const ctx = contextOf.get(pairKey(row));
    return ctx ? waitingReason(toBusinessDateUtc(row.date), ctx, cutover, currentPeriodEnd) : "no_entity";
  };
}

/**
 * Tình trạng các phiếu của một bàn giao phiếu giao hàng; null khi bàn giao không đọc được phiếu nào. `keptFor`: phiếu của tệp
 * đã xác nhận là bản thừa → phiếu được giữ.
 */
export async function loadRecordedDelivery(
  handoff: Prisma.JsonValue | null, keptFor: ReadonlyMap<number, PoolSlip> = new Map(),
): Promise<RecordedDelivery | null> {
  const { slips, held, skipped } = recordedSlipsOf(handoff);
  if (slips.length + held.length + skipped.length === 0) return null;
  const keptRef = (no: number): SlipRef | null => {
    const kept = keptFor.get(no);
    return kept ? { fileId: kept.fileId, no: kept.no } : null;
  };
  const taxIds = slips.flatMap((s) => s.vatTransactionId ?? []);
  const [rows, taxes, suppliers] = await Promise.all([
    prisma.supplierDeliveryDaily.findMany({
      where: { id: { in: slips.flatMap((s) => s.deliveryIds) }, deletedAt: null },
      select: { id: true, supplierId: true, projectId: true, date: true, unitPrice: true, ledgerTransactions: { where: { deletedAt: null }, select: { id: true }, take: 1 } },
    }),
    prisma.ledgerTransaction.findMany({ where: { id: { in: taxIds }, deletedAt: null }, select: { id: true, totalTt: true, invoiceNo: true } }),
    prisma.supplier.findMany({ where: { id: { in: slips.map((s) => s.supplierId) } }, select: { id: true, name: true } }),
  ]);
  /** Có đơn giá mà chưa vào công nợ. */
  const isWaiting = (r: (typeof rows)[number]) => r.unitPrice !== null && r.ledgerTransactions.length === 0;
  const waitingRows = rows.filter(isWaiting);
  const projects = await prisma.project.findMany({
    where: { id: { in: [...slips.map((s) => s.projectId), ...waitingRows.flatMap((r) => r.projectId ?? [])] } },
    select: { id: true, code: true, name: true, entityId: true },
  });

  const rowById = new Map(rows.map((r) => [r.id, r]));
  const taxById = new Map(taxes.map((t) => [t.id, t]));
  const supplierName = new Map(suppliers.map((s) => [s.id, s.name]));
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const projectLabel = (id: number): ProjectLabel => {
    const project = projectById.get(id);
    return { id, label: project ? `${project.code} — ${project.name}` : `Công trình #${id}` };
  };
  const vatState = (id: number | null): RecordedSlipState["vat"] => {
    if (id === null) return null;
    const tax = taxById.get(id);
    return tax ? { amount: tax.totalTt.toString(), invoiceNo: tax.invoiceNo } : "removed";
  };
  const reasonOf = await reasonFinder(waitingRows, (id) => id !== null && projectById.get(id)?.entityId != null);

  return {
    held: held.map((h) => ({
      no: h.no, position: h.position, slipNumber: h.reviewed.slipNumber, date: h.reviewed.date, keptFor: keptRef(h.no), copyOf: h.copyOf,
    })),
    skipped: skipped.map((s) => ({ ...s, position: s.position || null, keptFor: keptRef(s.no) })),
    slips: slips.map((s) => {
      const live = s.deliveryIds.flatMap((id) => rowById.get(id) ?? []);
      const waiting: RecordedSlipState["waiting"] = [];
      for (const row of live.filter(isWaiting)) {
        const reason = reasonOf(row);
        const projectId = row.projectId ?? s.projectId;
        const group = waiting.find((g) => g.reason === reason && g.project.id === projectId);
        if (group) group.count += 1;
        else waiting.push({ reason, count: 1, project: projectLabel(projectId) });
      }
      return {
        no: s.no, position: s.position || null, slipNumber: s.slipNumber, date: s.date,
        supplier: { id: s.supplierId, name: supplierName.get(s.supplierId) ?? `NCC #${s.supplierId}` },
        project: projectLabel(s.projectId),
        recordedLines: s.deliveryIds.length, liveLines: live.length,
        unpricedLines: live.filter((r) => r.unitPrice === null).length, waiting,
        vat: vatState(s.vatTransactionId),
      };
    }),
  };
}
