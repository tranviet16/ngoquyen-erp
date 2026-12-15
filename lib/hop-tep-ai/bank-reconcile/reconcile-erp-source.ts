/**
 * Nạp chỉ đọc dữ liệu ERP cho bộ khớp chi ngân hàng: thanh toán vật tư (`ledger_transactions`, `thanh_toan`), trang
 * Chi tiền Dự án, quy tắc diễn giải đang hoạt động, ngày cắt và bảng tên. Không ghi gì.
 *
 *   - Cửa sổ ngày: [đầu kỳ − 40 ngày, cuối kỳ + 40 ngày] của bản đọc (UNC và thanh toán lệch ngày nhau tới ±35 ngày).
 *   - Ngày cắt = ngày thanh toán vật tư lớn nhất ≤ hôm nay trên toàn sổ (một dòng ghi ngày tương lai không đẩy nó).
 *   - Dự án của quy tắc: mọi dự án chưa xóa mềm, kể cả tạm dừng / đã xong.
 *   - Tên dự án, NCC, Chủ thể lấy cả bản đã xóa mềm, để dòng cũ luôn có tên.
 *
 * Không phải file "use server"; quyền do trang / action gọi kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { parseIsoDateUtc, toBusinessDateUtc } from "@/lib/ledger/business-date";
import { prisma } from "@/lib/prisma";
import type { BankLedgerRead } from "./bank-reconcile-types";
import type { DescriptionRule } from "./description-rules";
import type { NameRef, ProjectRef } from "./reconcile-report-types";
import type { CashPagePayment, ErpPayment, ReconcileInput } from "./reconcile-types";

const MARGIN_DAYS = 40;
const DAY_MS = 86_400_000;

export const isoDay = (d: Date): string => toBusinessDateUtc(d).toISOString().slice(0, 10);
const vnd = (x: Prisma.Decimal | number): number => Math.round(Number(x));
const shift = (iso: string, days: number) => new Date(parseIsoDateUtc(iso).getTime() + days * DAY_MS);
const strings = (v: Prisma.JsonValue): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const PAYMENT_WHERE = { ledgerType: "material", transactionType: "thanh_toan", deletedAt: null, projectId: { not: null } } as const;

type RuleRow = Prisma.BankDescriptionRuleGetPayload<{ include: { projects: true } }>;

export function toDescriptionRule(r: RuleRow): DescriptionRule {
  return {
    id: r.id, position: r.position, anyPhrases: strings(r.anyPhrases), allPhrases: strings(r.allPhrases), excludePhrases: strings(r.excludePhrases),
    outcome: r.outcome === "out_of_scope" ? "out_of_scope" : "project", label: r.label, note: r.note,
    projects: r.projects.map((p) => ({ projectId: p.projectId, related: p.related })).sort((a, b) => a.projectId - b.projectId),
  };
}

/** Quy tắc đang hoạt động theo thứ tự (vị trí, id). */
export async function loadActiveRules(): Promise<DescriptionRule[]> {
  const rows = await prisma.bankDescriptionRule.findMany({ where: { deletedAt: null }, orderBy: [{ position: "asc" }, { id: "asc" }], include: { projects: true } });
  return rows.map(toDescriptionRule);
}

export async function rulesUpdatedAt(): Promise<string | null> {
  const agg = await prisma.bankDescriptionRule.aggregate({ _max: { updatedAt: true } });
  return agg._max.updatedAt?.toISOString() ?? null;
}

export async function loadProjects(): Promise<{ refs: Record<number, ProjectRef>; liveIds: Set<number> }> {
  const rows = await prisma.project.findMany({ select: { id: true, code: true, name: true, status: true, deletedAt: true }, orderBy: { id: "asc" } });
  const refs: Record<number, ProjectRef> = {};
  for (const p of rows) refs[p.id] = { id: p.id, code: p.code, name: p.name, status: p.status, deleted: p.deletedAt !== null };
  return { refs, liveIds: new Set(rows.filter((p) => p.deletedAt === null).map((p) => p.id)) };
}

/**
 * Ngày cắt và ngày thanh toán mới nhất theo dự án, chỉ tính các dòng có ngày ≤ hôm nay và không ghi từ sổ ngân hàng:
 * ghi từ báo cáo (kể cả UNC "Sau ngày dữ liệu ERP") không dời ngày cắt, nên không làm UNC khác đổi trạng thái.
 */
export async function loadCutoff(now = new Date()): Promise<{ cutoff: string | null; latestByProject: Record<number, string> }> {
  const where = { ...PAYMENT_WHERE, date: { lt: shift(isoDay(now), 1) }, bankPaymentLink: { is: null } };
  const groups = await prisma.ledgerTransaction.groupBy({ by: ["projectId"], where, _max: { date: true } });
  const latestByProject: Record<number, string> = {};
  let cutoff: string | null = null;
  for (const g of groups) {
    if (g.projectId === null || !g._max.date) continue;
    const day = isoDay(g._max.date);
    latestByProject[g.projectId] = day;
    if (cutoff === null || day > cutoff) cutoff = day;
  }
  return { cutoff, latestByProject };
}

export interface ErpSlice {
  erpPayments: ErpPayment[];
  cashPayments: CashPagePayment[];
}

/** Thanh toán vật tư và dòng Chi tiền Dự án trong cửa sổ của bản đọc. */
export async function loadErpSlice(read: Pick<BankLedgerRead, "periodFrom" | "periodTo">): Promise<ErpSlice> {
  if (read.periodFrom === null || read.periodTo === null) return { erpPayments: [], cashPayments: [] };
  const date = { gte: shift(read.periodFrom, -MARGIN_DAYS), lt: shift(read.periodTo, MARGIN_DAYS + 1) };
  const [ledger, cash] = await Promise.all([
    prisma.ledgerTransaction.findMany({
      where: { ...PAYMENT_WHERE, date },
      select: { id: true, date: true, projectId: true, partyId: true, entityId: true, totalTt: true, totalHd: true },
    }),
    prisma.projectCashPayment.findMany({
      where: { deletedAt: null, date, OR: [{ bankVnd: { gt: 0 } }, { cashVnd: { gt: 0 } }] },
      select: { id: true, date: true, projectId: true, bankVnd: true, cashVnd: true },
    }),
  ]);
  return {
    erpPayments: ledger.map((x) => ({
      id: x.id, date: isoDay(x.date), projectId: x.projectId!, supplierId: x.partyId, entityId: x.entityId, tt: vnd(x.totalTt), hd: vnd(x.totalHd),
    })),
    cashPayments: cash.map((x) => ({ id: x.id, date: isoDay(x.date!), projectId: x.projectId, bankVnd: vnd(x.bankVnd), cashVnd: vnd(x.cashVnd) })),
  };
}

/**
 * Đầu vào bộ khớp cho một bản đọc (chưa gồm quy tắc). Ngày cắt null (ERP trống) thì mọi UNC là "Sau ngày dữ liệu".
 * Nơi gọi đi qua `loadReconcileContext` để báo cáo và xem trước quy tắc dựng cùng một đầu vào.
 */
export function reconcileInputOf(
  read: BankLedgerRead, slice: ErpSlice, cutoff: string | null, liveIds: ReadonlySet<number>, parties: ReconcileInput["parties"],
  bankLinks: ReconcileInput["bankLinks"],
): Omit<ReconcileInput, "rules"> {
  return {
    payables: read.payables, parties, bankLinks, liveProjectIds: liveIds, erpPayments: slice.erpPayments, cashPayments: slice.cashPayments,
    cutoff: cutoff ?? "0000-01-01",
    period: read.periodFrom !== null && read.periodTo !== null ? { from: read.periodFrom, to: read.periodTo } : null,
    reverseEnabled: read.wholeBook,
  };
}

/** Tên NCC (kể cả đã xóa mềm) của các id cần hiện. */
export async function loadSupplierNames(ids: Iterable<number>): Promise<Record<number, NameRef>> {
  const list = [...new Set(ids)];
  const rows = list.length === 0 ? [] : await prisma.supplier.findMany({ where: { id: { in: list } }, select: { id: true, name: true, deletedAt: true } });
  return Object.fromEntries(rows.map((s) => [s.id, { id: s.id, name: s.name, deleted: s.deletedAt !== null }]));
}

export async function loadEntityNames(): Promise<Record<number, NameRef>> {
  const rows = await prisma.entity.findMany({ select: { id: true, name: true, deletedAt: true } });
  return Object.fromEntries(rows.map((e) => [e.id, { id: e.id, name: e.name, deleted: e.deletedAt !== null }]));
}
