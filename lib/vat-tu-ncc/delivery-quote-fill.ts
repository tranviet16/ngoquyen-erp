/**
 * "Điền giá theo báo giá" cho phiếu vật tư ngày CHƯA CÓ đơn giá của một cặp NCC × công trình (tùy chọn khoảng ngày):
 * phiếu ghi từ phiếu viết tay (Hộp tệp AI, nhập tay) không có giá thì chưa vào công nợ; báo giá đã có không tự đưa
 * vào phiếu cũ. Hai bước: xem trước (phiếu sẽ điền, tổng tiền, phiếu bỏ qua kèm lý do) rồi điền.
 *
 *   - chỉ phiếu còn sống có `unitPrice IS NULL` — KHÔNG BAO GIỜ ghi đè giá đã có; chạy lại thì không còn gì để điền;
 *   - giá = báo giá hiệu lực tại ngày phiếu (`resolveQuote`: cùng NCC × vật tư, `effectiveFrom` ≤ ngày, mới nhất, cùng
 *     ngày thì id lớn hơn) chép nguyên Decimal — `syncAutoQuote` thấy giá bằng mức đang hiệu lực nên không tạo báo
 *     giá tự tạo; thành tiền = SL × giá (Decimal, như chốt kỳ);
 *   - bỏ qua (không ném) và báo: phiếu trong kỳ đã ký / giai đoạn chuyển đổi (như sửa tay không có quyền admin bỏ qua
 *     khóa — kiểm cả chỗ của dòng công nợ nếu phiếu đã có), ĐVT phiếu khác ĐVT danh mục (giá báo giá theo ĐVT danh
 *     mục), không có báo giá hiệu lực tại ngày phiếu;
 *   - từng phiếu đi đúng đường sửa giá bằng tay (`updateDelivery`): `update` một dòng (có audit) → báo giá tự tạo →
 *     `syncDeliveryLedger` (tự tạo kỳ tháng chưa ký, ghi / cập nhật dòng `lay_hang` của phiếu).
 * Điền chạy trong một transaction dưới khóa NCC, tính lại danh sách dưới khóa và chỉ ghi khi danh sách đó trùng đúng
 * các cặp (phiếu, đơn giá) người dùng đã xem trước; khác (phiếu mới chưa giá, báo giá đổi…) thì không ghi gì và trả
 * bản xem trước mới.
 *
 * Không "use server": server action ở `delivery-actions.ts` (quyền như sửa phiếu bằng tay).
 */

import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { parseIsoDateUtc } from "@/lib/ledger/business-date";
import { isIsoDate, unitKey } from "@/lib/hop-tep-ai/delivery-draft";
import { syncAutoQuote } from "./auto-quote-sync";
import { syncDeliveryLedger } from "./delivery-lines-tx";
import { lockedKindOf, type LockedEditTx } from "./locked-delivery-edit";
import { requireProjectId } from "./pair-scope";
import { addDays } from "./period-bounds";
import { lockSuppliers } from "./period-lock";
import { resolveQuote } from "./quote-resolver";
import { isTaxItemName } from "./tax-item";

/** Khoảng ngày ISO (gồm cả hai đầu); bỏ trống = không giới hạn. */
export interface QuoteFillRange {
  from?: string;
  to?: string;
}

export type QuoteFillSkipReason = "signed_period" | "cutover_locked" | "unit_mismatch" | "no_quote";

interface FillSlip {
  deliveryId: number;
  date: string;
  itemCode: string;
  itemName: string;
  qty: string;
  unit: string;
}

export interface QuoteFillRow extends FillSlip {
  unitPrice: string;
  totalAmount: string;
  /** Ngày hiệu lực (ISO) của báo giá dùng để điền. */
  quoteEffectiveFrom: string;
}

export interface QuoteFillSkip extends FillSlip {
  reason: QuoteFillSkipReason;
  detail: string;
}

export interface QuoteFillPlan {
  rows: QuoteFillRow[];
  skipped: QuoteFillSkip[];
  /** Tổng thành tiền các phiếu sẽ điền (làm tròn tới 2 chữ số như cột lưu). */
  totalAmount: string;
}

/** Một dòng người dùng đã thấy ở bản xem trước: phiếu và đơn giá sẽ điền. */
export interface QuoteFillExpectedRow {
  deliveryId: number;
  unitPrice: string;
}

/** Kết quả điền: đã điền đúng bản xem trước, hoặc không ghi gì vì danh sách / giá đã đổi (kèm bản xem trước mới). */
export type QuoteFillOutcome =
  | ({ applied: true; filled: number } & QuoteFillPlan)
  | { applied: false; message: string; plan: QuoteFillPlan };

export const QUOTE_FILL_PLAN_CHANGED =
  "Danh sách phiếu hoặc đơn giá vừa thay đổi so với lúc xem trước — chưa điền gì; xem danh sách mới rồi bấm điền lại.";

const expectedSchema = z.array(z.object({
  deliveryId: z.number().int().positive(),
  unitPrice: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/),
}).strict()).max(20_000);

type FillClient = LockedEditTx & Pick<typeof prisma, "item" | "supplierPriceQuote">;

interface PlannedRow {
  id: number;
  price: Prisma.Decimal;
  total: Prisma.Decimal;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

function parseRange(range: QuoteFillRange | undefined): { gte?: Date; lt?: Date } {
  if (range !== undefined && (typeof range !== "object" || range === null)) throw new Error("Khoảng ngày không hợp lệ");
  const pick = (v: unknown, label: string): Date | undefined => {
    if (v === undefined || v === "") return undefined;
    if (typeof v !== "string" || !isIsoDate(v)) throw new Error(`${label} không hợp lệ`);
    return parseIsoDateUtc(v);
  };
  const from = pick(range?.from, "Từ ngày");
  const to = pick(range?.to, "Đến ngày");
  if (from && to && from.getTime() > to.getTime()) throw new Error("Từ ngày phải ≤ đến ngày");
  // Cận trên loại trừ (< đến ngày + 1) theo quy ước ngày nghiệp vụ.
  return { ...(from ? { gte: from } : {}), ...(to ? { lt: addDays(to, 1) } : {}) };
}

function assertSupplierId(supplierId: unknown): asserts supplierId is number {
  if (typeof supplierId !== "number" || !Number.isInteger(supplierId) || supplierId <= 0) throw new Error("Mã NCC không hợp lệ");
}

const LOCK_REASON: Record<"signed" | "cutover", { reason: QuoteFillSkipReason; detail: string }> = {
  signed: { reason: "signed_period", detail: "kỳ đã được NCC ký" },
  cutover: { reason: "cutover_locked", detail: "trước mốc chuyển đổi" },
};

/** Danh sách phiếu sẽ điền / bỏ qua của cặp; đọc bằng `client` (client transaction đã khóa NCC khi điền). */
async function planFill(client: FillClient, supplierId: number, projectId: number, range: QuoteFillRange | undefined) {
  const dateFilter = parseRange(range);
  const slips = await client.supplierDeliveryDaily.findMany({
    where: { supplierId, projectId, deletedAt: null, unitPrice: null, ...(Object.keys(dateFilter).length > 0 ? { date: dateFilter } : {}) },
    orderBy: [{ date: "asc" }, { id: "asc" }],
    select: { id: true, date: true, itemId: true, qty: true, unit: true },
  });
  const planned: PlannedRow[] = [];
  const plan: QuoteFillPlan = { rows: [], skipped: [], totalAmount: "0" };
  if (slips.length === 0) return { plan, planned };

  const itemIds = [...new Set(slips.map((s) => s.itemId))];
  const [items, quotes, events] = await Promise.all([
    client.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, code: true, name: true, unit: true } }),
    client.supplierPriceQuote.findMany({
      where: { supplierId, itemId: { in: itemIds }, deletedAt: null },
      select: { id: true, itemId: true, unitPrice: true, effectiveFrom: true },
    }),
    client.ledgerTransaction.findMany({
      where: { deliveryId: { in: slips.map((s) => s.id) }, deletedAt: null },
      select: { deliveryId: true, date: true, partyId: true, projectId: true },
    }),
  ]);
  const itemById = new Map(items.map((i) => [i.id, i]));
  const quoteList = quotes.map((q) => ({ ...q, unitPrice: Number(q.unitPrice), exact: q.unitPrice }));
  const eventOf = new Map(events.map((e) => [e.deliveryId, e]));
  // Khóa kỳ theo (NCC, công trình, ngày) — nhiều phiếu chung ngày nên nhớ kết quả.
  const lockCache = new Map<string, "signed" | "cutover" | null>();
  const lockOf = async (partyId: number, pid: number, date: Date) => {
    const key = `${partyId}|${pid}|${date.getTime()}`;
    if (!lockCache.has(key)) lockCache.set(key, await lockedKindOf(client, partyId, pid, date));
    return lockCache.get(key)!;
  };

  let total = new Prisma.Decimal(0);
  for (const s of slips) {
    const item = itemById.get(s.itemId);
    const base: FillSlip = {
      deliveryId: s.id, date: iso(s.date), itemCode: item?.code ?? `#${s.itemId}`, itemName: item?.name ?? "", qty: s.qty.toFixed(), unit: s.unit,
    };
    const event = eventOf.get(s.id);
    const lock = (await lockOf(supplierId, projectId, s.date))
      ?? (event ? await lockOf(event.partyId, requireProjectId(event.projectId, `Sự kiện của phiếu #${s.id}`), event.date) : null);
    if (lock) {
      plan.skipped.push({ ...base, ...LOCK_REASON[lock] });
      continue;
    }
    if (item && unitKey(s.unit) !== unitKey(item.unit)) {
      plan.skipped.push({ ...base, reason: "unit_mismatch", detail: `ĐVT phiếu «${s.unit}» khác ĐVT danh mục «${item.unit}» (giá báo giá theo «${item.unit}»)` });
      continue;
    }
    // Báo giá cũ của mặt hàng thuế là số thuế của một hóa đơn khác, không điền cho phiếu này.
    const quote = isTaxItemName(item?.name) ? null : resolveQuote(quoteList, s.itemId, s.date);
    if (!quote) {
      plan.skipped.push({ ...base, reason: "no_quote", detail: "không có báo giá hiệu lực tại ngày phiếu" });
      continue;
    }
    const rowTotal = s.qty.times(quote.exact);
    planned.push({ id: s.id, price: quote.exact, total: rowTotal });
    total = total.plus(money(rowTotal));
    plan.rows.push({
      ...base, unitPrice: quote.exact.toFixed(), totalAmount: money(rowTotal).toFixed(), quoteEffectiveFrom: iso(quote.effectiveFrom),
    });
  }
  plan.totalAmount = total.toFixed();
  return { plan, planned };
}

/** Xem trước (không ghi): phiếu sẽ điền, tổng tiền, phiếu bỏ qua kèm lý do. */
export async function previewQuoteFill(supplierId: number, projectId: number, range?: QuoteFillRange): Promise<QuoteFillPlan> {
  assertSupplierId(supplierId);
  const pid = requireProjectId(projectId);
  return (await planFill(prisma, supplierId, pid, range)).plan;
}

/** Danh sách tính dưới khóa trùng đúng các cặp (phiếu, đơn giá) của bản xem trước. */
function samePlan(planned: readonly PlannedRow[], expected: readonly QuoteFillExpectedRow[]): boolean {
  const priceOf = new Map(expected.map((e) => [e.deliveryId, e.unitPrice]));
  if (priceOf.size !== expected.length || planned.length !== expected.length) return false;
  return planned.every((p) => {
    const price = priceOf.get(p.id);
    return price !== undefined && p.price.equals(new Prisma.Decimal(price));
  });
}

/**
 * Điền giá theo báo giá cho phiếu chưa có giá của cặp, trong một transaction dưới khóa NCC — chỉ khi danh sách tính
 * dưới khóa trùng `expected` (các dòng của bản xem trước người dùng đã thấy); không thì không ghi gì.
 */
export async function applyQuoteFill(
  supplierId: number,
  projectId: number,
  range: QuoteFillRange | undefined,
  expected: readonly QuoteFillExpectedRow[],
): Promise<QuoteFillOutcome> {
  assertSupplierId(supplierId);
  const pid = requireProjectId(projectId);
  const seen = expectedSchema.safeParse(expected);
  if (!seen.success) throw new Error("Bản xem trước không hợp lệ — bấm Xem trước lại");
  return prisma.$transaction(async (tx): Promise<QuoteFillOutcome> => {
    await lockSuppliers(tx, [supplierId]);
    // Tính lại dưới khóa: phiếu vừa được nhập giá / xóa / thêm, kỳ vừa được ký, báo giá vừa đổi → khác bản xem trước.
    const { plan, planned } = await planFill(tx, supplierId, pid, range);
    if (!samePlan(planned, seen.data)) return { applied: false, message: QUOTE_FILL_PLAN_CHANGED, plan };
    for (const row of planned) {
      const updated = await tx.supplierDeliveryDaily.update({
        where: { id: row.id, supplierId, unitPrice: null },
        data: { unitPrice: row.price, totalAmount: row.total, updatedAt: new Date() },
      });
      await syncAutoQuote(tx, updated.id, updated);
      await syncDeliveryLedger(tx, updated);
    }
    return { applied: true, ...plan, filled: planned.length };
  }, { timeout: 120_000, maxWait: 10_000 }); // ~15 round trip/phiếu (ghi + audit + sổ công nợ)
}
