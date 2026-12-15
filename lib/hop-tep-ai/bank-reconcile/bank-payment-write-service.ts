/**
 * Ghi một lô thanh toán NCC từ báo cáo đối chiếu sổ ngân hàng, và hoàn tác một lô. Mỗi lệnh:
 *
 *   1. Ngoài transaction: dựng lại kế hoạch (`bank-payment-plan.ts`) y như lúc xem trước; mã khác, xác nhận hay danh
 *      sách kỳ ghi đè không khớp đúng → từ chối, không ghi gì.
 *   2. Trong một transaction ngắn (dưới `withUserContext` của chủ): khóa NCC của lô theo id tăng dần (không khóa toàn
 *      cục), kiểm lại từng dòng dưới khóa, rồi ghi qua `LedgerService` — cùng guard, Chủ thể, khóa kỳ và tự tạo kỳ tháng
 *      như nhập tay. Kỳ đã ký chỉ ghi đè theo danh sách máy chủ tính, rồi đông cứng lại một lần mỗi cặp.
 *
 * Audit: lô, liên kết và dòng sổ đều tạo / sửa từng dòng nên audit tự động ghi đủ. Audit tự động dùng kết nối riêng,
 * không quay lui theo transaction: lô lỗi giữa chừng thì ghi thêm MỘT dòng bù `write_rolled_back` nêu các bản ghi đã
 * quay lui. Không "use server"; quyền do action gọi kiểm.
 */

import "server-only";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withUserContext } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { LedgerService } from "@/lib/ledger/ledger-service";
import { transactionSchema } from "@/lib/cong-no-vt/schemas";
import { MATERIAL_LEDGER_PATHS } from "@/lib/cong-no-vt/material-ledger-paths";
import { lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import { getMaterialCutoverDate, resolveMaterialEntityId } from "@/lib/vat-tu-ncc/pair-scope";
import { lockedKindOf, refreezeSignedPeriodsFrom, type LockedEditTx } from "@/lib/vat-tu-ncc/locked-delivery-edit";
import { BANK_KEY_VERSION } from "./bank-payment-key";
import { releaseDeadLinks } from "./bank-payment-links";
import {
  BATCH_UNDONE, buildUndoPlan, buildWritePlan, hardBlocksOf, loadOpenRoundItems, loadPaymentRows, overridesOf,
  type BatchSideEffects, type KeptPeriod, type WritePlan,
} from "./bank-payment-plan";
import {
  acknowledgementsMatch, amountsOfSide, isDigest, overridesMatch, ROUND_WINDOW_DAYS,
  type Acknowledgement, type OverridePeriod, type PlanLine, type UndoWarningCode, type WriteSelection,
} from "./bank-payment-plan-pure";
import { objectCodeOf } from "./payee-normalize";

/** Lô chạm nhiều dòng + khóa advisory: như ghi bulk của sổ công nợ. */
const LONG_TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 } as const;
const LOG_TAG = "[hop-tep-ai/ghi-ngan-hang]";

export const PLAN_CHANGED = "Số liệu đã đổi — xem trước lại";
export const WRITTEN_ELSEWHERE = "UNC vừa được ghi ở lô khác — xem trước lại";
export const NEED_PREVIEW = "Xem trước trước khi ghi";
export const ACK_MISMATCH = "Xác nhận chưa khớp các cảnh báo của bản xem trước — xem trước lại";
export const OVERRIDE_MISMATCH = "Danh sách kỳ đã ký ghi đè chưa khớp bản xem trước — xem trước lại";
export const NOTHING_TO_WRITE = "Không có dòng nào ghi được";
/** Ghi chú của dòng sổ ghi từ sổ ngân hàng. */
export const noteOfBatch = (batchId: number) => `Ghi từ sổ ngân hàng — lô #${batchId}`;

const isoDay = (d: Date): string => d.toISOString().slice(0, 10);
const dayOf = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);
const ROUND_WINDOW_MS = ROUND_WINDOW_DAYS * 86_400_000;

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

type Pair = { supplierId: number; projectId: number };
const pairKey = (p: Pair) => `${p.supplierId}|${p.projectId}`;
const pairsOf = (places: readonly Pair[]): Pair[] =>
  [...new Map(places.map((p) => [pairKey(p), { supplierId: p.supplierId, projectId: p.projectId }])).values()];

/** Ngày sớm nhất của mỗi cặp có kỳ ghi đè — nơi bắt đầu đông cứng lại. */
function refreezeStarts(overrides: readonly OverridePeriod[], places: readonly (Pair & { date: string })[]): (Pair & { date: string })[] {
  const withOverride = new Set(overrides.map(pairKey));
  const earliest = new Map<string, Pair & { date: string }>();
  for (const p of places) {
    if (!withOverride.has(pairKey(p))) continue;
    const prev = earliest.get(pairKey(p));
    if (!prev || p.date < prev.date) earliest.set(pairKey(p), p);
  }
  return [...earliest.values()];
}

function revalidateLedger(supplierIds: Iterable<number>, itemId: number | null): void {
  for (const p of MATERIAL_LEDGER_PATHS) revalidatePath(p);
  for (const id of new Set(supplierIds)) revalidatePath(`/vat-tu-ncc/${id}`, "layout");
  revalidatePath("/hop-tep-ai");
  if (itemId !== null) revalidatePath(`/hop-tep-ai/${itemId}`);
}

/** Client transaction đủ cho ghi / hoàn tác lô (Pick cấu trúc vì client đã `$extends`). */
type Tx = LockedEditTx & Pick<
  typeof prisma,
  "bankPaymentLink" | "bankPaymentBatch" | "paymentRoundItem" | "bankPayeeMapping" | "bankObjectCodeMapping"
>;

/**
 * Kiểm lại từng dòng dưới khóa NCC (không dựng lại cả đối chiếu): UNC chưa có liên kết sống, chặn 1–2 vẫn rỗng (bỏ
 * các dòng sổ kế hoạch đã ghi nhận là đã dùng), gán người nhận / mã chưa đổi, Chủ thể và khóa kỳ như lúc xem trước.
 */
async function recheckUnderLock(tx: Tx, plan: WritePlan): Promise<void> {
  const keys = plan.lines.map((l) => l.bankKey);
  const live = await tx.bankPaymentLink.findFirst({
    where: { bankKey: { in: keys }, releasedAt: null, ledgerTransaction: { deletedAt: null } }, select: { id: true },
  });
  if (live) throw new Error(WRITTEN_ELSEWHERE);

  const supplierIds = [...new Set(plan.lines.map((l) => l.supplierId))];
  const projectIds = [...new Set(plan.lines.map((l) => l.projectId))];
  const dates = plan.lines.map((l) => l.date).sort();
  const from = isoDay(new Date(dayOf(dates[0]).getTime() - ROUND_WINDOW_MS));
  const to = isoDay(new Date(dayOf(dates[dates.length - 1]).getTime() + ROUND_WINDOW_MS));
  const [rows, rounds] = await Promise.all([loadPaymentRows(tx, supplierIds, projectIds, from, to), loadOpenRoundItems(tx, supplierIds)]);
  const used = new Set(plan.usedLedgerIds);

  for (const line of plan.lines) {
    const hard = hardBlocksOf(line, { payee: line.payee, objectCode: line.objectCode }, { rows, rounds, used, counter: [] });
    if (hard.length > 0) throw new Error(`Dòng Excel ${line.excelRow}: ${hard[0].detail} — xem trước lại`);
    const mapping = await tx.bankPayeeMapping.findFirst({
      where: { id: line.payeeMappingId, deletedAt: null, outcome: "supplier", supplierId: line.supplierId }, select: { id: true },
    });
    if (!mapping) throw new Error(PLAN_CHANGED);
    if (line.projectFrom === "code") {
      const code = await tx.bankObjectCodeMapping.findFirst({
        where: { code: objectCodeOf(line.objectCode ?? ""), deletedAt: null, outcome: "project", projectId: line.projectId }, select: { id: true },
      });
      if (!code) throw new Error(PLAN_CHANGED);
    }
    if ((await resolveMaterialEntityId(tx, line.projectId)) !== line.entityId) throw new Error(PLAN_CHANGED);
    const kind = await lockedKindOf(tx, line.supplierId, line.projectId, dayOf(line.date));
    if (kind === "cutover" || (kind === "signed") !== line.signed) throw new Error(PLAN_CHANGED);
  }
  if (!overridesMatch(await overridesOf(tx, plan.lines), plan.overrides)) throw new Error(PLAN_CHANGED);
}

/** Kỳ đối chiếu (chưa xóa) của các cặp. */
async function periodsOf(tx: Tx, pairs: readonly Pair[]): Promise<KeptPeriod[]> {
  const rows = await tx.supplierReconciliation.findMany({
    where: { deletedAt: null, OR: pairs.map((p) => ({ supplierId: p.supplierId, projectId: p.projectId })) },
    select: { id: true, supplierId: true, projectId: true, periodFrom: true, periodTo: true },
  });
  return rows.map((r) => ({ supplierId: r.supplierId, projectId: r.projectId!, periodId: r.id, periodFrom: isoDay(r.periodFrom), periodTo: isoDay(r.periodTo) }));
}

/** Dòng lấy hàng sinh từ phiếu chờ của các kỳ vừa tạo (`ensureMonthlyPeriodFor`). */
async function slipEventsOf(tx: Tx, periods: readonly KeptPeriod[]): Promise<number[]> {
  if (periods.length === 0) return [];
  const rows = await tx.ledgerTransaction.findMany({
    where: {
      ledgerType: "material", transactionType: "lay_hang", deliveryId: { not: null }, deletedAt: null,
      OR: periods.map((p) => ({ partyId: p.supplierId, projectId: p.projectId, date: { gte: dayOf(p.periodFrom), lte: dayOf(p.periodTo) } })),
    },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  return rows.map((r) => r.id);
}

/** Đầu vào dòng sổ (parse bằng schema của nhập tay; Chủ thể truyền trước khi parse, trạng thái mặc định). */
function ledgerInputOf(line: PlanLine, batchId: number) {
  const amounts = amountsOfSide(line.side, line.amount);
  return transactionSchema.parse({
    date: line.date, transactionType: "thanh_toan", entityId: line.entityId, partyId: line.supplierId, projectId: line.projectId,
    amountTt: String(amounts.tt), vatPctTt: "0", amountHd: String(amounts.hd), vatPctHd: "0",
    content: line.desc, note: noteOfBatch(batchId),
  });
}

export interface CommitWriteInput {
  itemId: number;
  selections: readonly WriteSelection[];
  token: unknown;
  acknowledged: readonly Acknowledgement[];
  overrideLocked: readonly Pick<OverridePeriod, "supplierId" | "projectId" | "periodId">[];
  ownerId: string;
}

/** Ghi lô. Trả id lô và số dòng đã ghi. */
export async function commitWritePlan(input: CommitWriteInput, now = new Date()): Promise<{ batchId: number; rowCount: number }> {
  if (!isDigest(input.token)) throw new Error(NEED_PREVIEW);
  const plan = await buildWritePlan(input.itemId, input.selections, input.ownerId, now);
  if (plan.token !== input.token) throw new Error(PLAN_CHANGED);
  if (plan.lines.length === 0) throw new Error(NOTHING_TO_WRITE);
  if (!acknowledgementsMatch(input.acknowledged, plan.acknowledgements)) throw new Error(ACK_MISMATCH);
  if (!overridesMatch(input.overrideLocked, plan.overrides)) throw new Error(OVERRIDE_MISMATCH);

  const startedAt = new Date();
  let batchId: number | null = null;
  const ledgerIds: number[] = [];
  let lockedAt = 0;
  let written: { batchId: number; rowCount: number };
  try {
    written = await withUserContext(input.ownerId, () => prisma.$transaction(async (tx: Tx) => {
      const pairs = pairsOf(plan.lines);
      await lockSuppliers(tx, pairs.map((p) => p.supplierId));
      lockedAt = performance.now();
      const cutover = await getMaterialCutoverDate(tx);
      if (cutover === null || isoDay(cutover) !== plan.cutover) throw new Error(PLAN_CHANGED);
      await recheckUnderLock(tx, plan);
      const before = new Set((await periodsOf(tx, pairs)).map((p) => p.periodId));

      const batch = await tx.bankPaymentBatch.create({
        data: {
          inboxFileId: plan.itemId, fileSha256: plan.fileSha256, uploaderId: plan.uploader.id, createdById: input.ownerId,
          rowCount: plan.lines.length, totalAmount: plan.lines.reduce((s, l) => s + l.amount, 0), adminOverride: plan.overrides.length > 0,
        },
        select: { id: true },
      });
      batchId = batch.id;
      // Nhả liên kết chết sau khi có lô: lỗi từ đây đều có dòng audit bù (audit tự động của lệnh nhả không quay lui).
      await releaseDeadLinks(plan.lines.map((l) => l.bankKey), tx);
      // Instance ghi đè tạo cục bộ: chỉ dòng rơi vào kỳ đã ký (đã kiểm lại dưới khóa) mới dùng.
      const normal = new LedgerService("material");
      const override = new LedgerService("material", { adminOverride: true });
      for (const line of plan.lines) {
        const row = await (line.signed ? override : normal).create(ledgerInputOf(line, batch.id), tx);
        ledgerIds.push(row.id);
        await tx.bankPaymentLink.create({
          data: {
            batchId: batch.id, bankKey: line.bankKey, keyVersion: BANK_KEY_VERSION, bankDate: dayOf(line.date), amount: line.amount,
            excelRow: line.excelRow, payeeKey: line.payeeKey, objectCode: line.objectCode === null ? null : objectCodeOf(line.objectCode),
            payeeMappingId: line.payeeMappingId, supplierId: line.supplierId, projectId: line.projectId, side: line.side,
            ledgerTransactionId: row.id,
          },
          select: { id: true },
        });
      }

      const createdPeriods = (await periodsOf(tx, pairs)).filter((p) => !before.has(p.periodId));
      for (const start of refreezeStarts(plan.overrides, plan.lines)) {
        const ids = plan.lines.filter((l) => pairKey(l) === pairKey(start)).map((l) => ledgerIds[plan.lines.indexOf(l)]);
        await refreezeSignedPeriodsFrom(tx, start.supplierId, start.projectId, dayOf(start.date), {
          reason: `Ghi từ sổ ngân hàng lô #${batch.id}: dòng ${ids.map((id) => `#${id}`).join(", ")}`, adminUserId: input.ownerId,
        });
      }
      const sideEffects: BatchSideEffects = {
        createdPeriods, slipEventIds: await slipEventsOf(tx, createdPeriods), refrozenPeriodIds: plan.overrides.map((o) => o.periodId),
      };
      await tx.bankPaymentBatch.update({ where: { id: batch.id }, data: { sideEffects: sideEffects as unknown as Prisma.InputJsonValue }, select: { id: true } });
      return { batchId: batch.id, rowCount: plan.lines.length };
    }, LONG_TX_OPTIONS));
  } catch (err) {
    if (batchId !== null) {
      // Audit tự động của các bản ghi đã quay lui vẫn còn (kết nối riêng): dòng bù nêu đúng những gì không còn.
      await writeAuditLog({
        tableName: "bank_payment_batches", recordId: String(batchId), action: "write_rolled_back", userId: input.ownerId,
        after: {
          inboxFileId: plan.itemId, rowCount: plan.lines.length, startedAt: startedAt.toISOString(), endedAt: new Date().toISOString(),
          rolledBackLedgerIds: ledgerIds, error: err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500),
        },
      }).catch((auditErr) => console.error(`${LOG_TAG} không ghi được audit bù của lô #${batchId}`, auditErr));
    }
    if (isUniqueViolation(err)) throw new Error(WRITTEN_ELSEWHERE);
    throw err;
  }
  console.info(`${LOG_TAG} lô #${written.batchId}: ${written.rowCount} dòng, giữ khóa NCC ${Math.round(performance.now() - lockedAt)} ms`);
  revalidateLedger(plan.lines.map((l) => l.supplierId), plan.itemId);
  return written;
}

export interface CommitUndoInput {
  batchId: number;
  token: unknown;
  acknowledged: readonly Acknowledgement<UndoWarningCode>[];
  overrideLocked: readonly Pick<OverridePeriod, "supplierId" | "projectId" | "periodId">[];
  ownerId: string;
}

/** Hoàn tác lô: xóa mềm các dòng sổ còn sống, nhả liên kết, đánh dấu lô. Kỳ tháng lô đã tạo được giữ lại. */
export async function commitUndoPlan(input: CommitUndoInput): Promise<{ batchId: number; deleted: number; released: number }> {
  if (!isDigest(input.token)) throw new Error(NEED_PREVIEW);
  const plan = await buildUndoPlan(input.batchId);
  if (plan.token !== input.token) throw new Error(PLAN_CHANGED);
  if (!acknowledgementsMatch(input.acknowledged, plan.acknowledgements)) throw new Error(ACK_MISMATCH);
  if (!overridesMatch(input.overrideLocked, plan.overrides)) throw new Error(OVERRIDE_MISMATCH);

  const now = new Date();
  await withUserContext(input.ownerId, () => prisma.$transaction(async (tx: Tx) => {
    const locked = await tx.$queryRaw<{ undoneAt: Date | null }[]>`
      SELECT "undoneAt" FROM bank_payment_batches WHERE id = ${input.batchId} FOR UPDATE`;
    if (locked.length === 0) throw new Error(`Lô #${input.batchId} không tồn tại`);
    if (locked[0].undoneAt !== null) throw new Error(BATCH_UNDONE(input.batchId));
    await lockSuppliers(tx, plan.lines.flatMap((l) => [l.supplierId, ...(l.current ? [l.current.supplierId] : [])]));
    // Dưới khóa: dòng sổ vẫn như lúc xem trước (NCC hiện tại của dòng nằm trong tập vừa khóa).
    const again = await buildUndoPlan(input.batchId, tx);
    if (again.token !== plan.token) throw new Error(PLAN_CHANGED);

    const normal = new LedgerService("material");
    const override = new LedgerService("material", { adminOverride: true });
    for (const line of plan.lines) {
      if (line.action === "delete") await (line.signed ? override : normal).softDelete(line.ledgerTransactionId, tx);
      await tx.bankPaymentLink.update({
        where: { id: line.linkId }, data: { releasedAt: now, releaseReason: line.action === "delete" ? "undo" : "ledger_deleted" }, select: { id: true },
      });
    }
    await tx.bankPaymentBatch.update({ where: { id: input.batchId }, data: { undoneAt: now, undoneById: input.ownerId }, select: { id: true } });
    const places = plan.lines.flatMap((l) => (l.action === "delete" && l.current ? [{ supplierId: l.current.supplierId, projectId: l.current.projectId!, date: l.current.date }] : []));
    for (const start of refreezeStarts(plan.overrides, places)) {
      await refreezeSignedPeriodsFrom(tx, start.supplierId, start.projectId, dayOf(start.date), {
        reason: `Hoàn tác lô #${input.batchId} ghi từ sổ ngân hàng`, adminUserId: input.ownerId,
      });
    }
  }, LONG_TX_OPTIONS));
  revalidateLedger(plan.lines.flatMap((l) => [l.supplierId, ...(l.current ? [l.current.supplierId] : [])]), null);
  return {
    batchId: input.batchId,
    deleted: plan.lines.filter((l) => l.action === "delete").length,
    released: plan.lines.filter((l) => l.action === "release").length,
  };
}
