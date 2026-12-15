/**
 * Kế hoạch ghi thanh toán NCC từ báo cáo đối chiếu sổ ngân hàng (`buildWritePlan`) và kế hoạch hoàn tác một lô
 * (`buildUndoPlan`). Chỉ đọc: dựng đối chiếu qua cùng ngữ cảnh với báo cáo, kiểm từng UNC chủ chọn, trả dòng sẽ ghi,
 * dòng bị chặn kèm lý do, cảnh báo cần xác nhận, kỳ đã ký phải ghi đè và một mã băm. Lúc "Ghi" / "Hoàn tác" máy chủ
 * tính lại y như vậy; mã khác nghĩa là số liệu đã đổi.
 *
 * Không phải file "use server"; quyền do action gọi kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import { MATERIAL_LEDGER_CATEGORIES } from "@/lib/payment/payment-category";
import { lockedKindOf, type LockedEditTx } from "@/lib/vat-tu-ncc/locked-delivery-edit";
import { monthsToCreate } from "@/lib/vat-tu-ncc/auto-monthly-period";
import { loadPeriodBoundsContext } from "@/lib/vat-tu-ncc/period-lock";
import { addDays, standardPeriodContaining } from "@/lib/vat-tu-ncc/period-bounds";
import { toBusinessDateUtc } from "@/lib/ledger/business-date";
import {
  amountConflicts, amountsOfSide, counterConflicts, dayDiff, digestOf, LABOR_WINDOW_DAYS, planDigest, projectOfLine,
  requiredAcknowledgements, roundRowsNear, ROUND_WINDOW_DAYS, WARNING_LABELS,
  type Acknowledgement, type BlockCode, type BlockedLine, type OverridePeriod, type PaymentRow, type PlanLine, type Reason,
  type UndoWarningCode, type WarningCode, type WriteSelection,
} from "./bank-payment-plan-pure";
import { BANK_HANDOFF_KIND } from "./handoff-bank-ledger";
import { payeeKeyOf } from "./payee-normalize";
import { loadReconcileContext } from "./reconcile-context";
import { storedRead } from "./reconcile-data";
import { STATUS_LABELS } from "./reconcile-explain";
import { reconcile } from "./reconcile-match";
import type { PaymentSide } from "./reconcile-types";

const vnd = (x: { toString(): string } | number): number => Math.round(Number(x));
const isoDay = (d: Date): string => d.toISOString().slice(0, 10);
const dayOf = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);
const dmy = (iso: string): string => iso.split("-").reverse().join("/");
const fmtVnd = (n: number): string => new Intl.NumberFormat("vi-VN").format(n);
/** Giờ Việt Nam (UTC+7) dạng dd/mm/yyyy hh:mm — cố định, không theo múi giờ máy chủ. */
const vnTime = (d: Date): string => {
  const s = new Date(d.getTime() + 7 * 3_600_000).toISOString();
  return `${dmy(s.slice(0, 10))} ${s.slice(11, 16)}`;
};

export const NOT_BANK_FILE = "Tệp chưa mở bảng đối chiếu chi NCC";
export const NO_PAYEE_FILE = "Tệp không có cột người nhận — chỉ ghi được từ «Sổ chi tiết tài khoản» có cột «Ông bà»";

const BLOCK_DETAIL: Partial<Record<BlockCode, string>> = {
  not_found: "UNC không còn trong tệp — mở lại báo cáo",
  before_cutover: "Trước mốc chuyển đổi — số dư đã chốt theo sổ đội, đối chiếu tay",
  scope_conflict: "Người nhận đã gán NCC nhưng quy tắc diễn giải loại dòng ra ngoài phạm vi — sửa quy tắc hoặc gán",
};

/** Một UNC bị chặn: dòng nào, vì sao. */
const blockedOf = (bankKey: string, p: { row: number; date: string; amount: number } | null, reasons: Reason<BlockCode>[]): BlockedLine => ({
  bankKey, excelRow: p?.row ?? null, date: p?.date ?? null, amount: p?.amount ?? null, reasons,
});

/** Kỳ tháng sẽ tự tạo cho một cặp (và số phiếu chờ sẽ vào sổ), như `ensureMonthlyPeriodFor` sẽ làm. */
export interface NewPeriods {
  supplierId: number;
  projectId: number;
  months: { from: string; to: string }[];
  slips: number;
}

export interface WritePlan {
  itemId: number;
  fileSha256: string;
  uploader: { id: string; name: string; at: string };
  cutover: string | null;
  lines: PlanLine[];
  blocked: BlockedLine[];
  overrides: OverridePeriod[];
  acknowledgements: Acknowledgement[];
  newPeriods: NewPeriods[];
  /** Dòng sổ đã được UNC nào đó của tệp dùng (khớp hoặc liên kết): không tính là trùng khi kiểm lại trong transaction. */
  usedLedgerIds: number[];
  token: string;
}

type ReadClient = Pick<typeof prisma, "ledgerTransaction" | "supplierReconciliation" | "paymentRoundItem">;

/** Dòng `thanh_toan` vật tư (chưa xóa) cùng NCC hoặc cùng công trình, trong khoảng ngày. */
export async function loadPaymentRows(
  db: ReadClient, supplierIds: number[], projectIds: number[], from: string, to: string,
): Promise<PaymentRow[]> {
  const rows = await db.ledgerTransaction.findMany({
    where: {
      ledgerType: "material", transactionType: "thanh_toan", deletedAt: null,
      date: { gte: dayOf(from), lte: dayOf(to) },
      OR: [{ partyId: { in: supplierIds } }, { projectId: { in: projectIds } }],
    },
    select: { id: true, date: true, partyId: true, projectId: true, totalTt: true, totalHd: true, paymentRoundItemId: true },
  });
  return rows.filter((r) => r.projectId !== null).map((r) => ({
    id: r.id, date: isoDay(r.date), supplierId: r.partyId, projectId: r.projectId!, tt: vnd(r.totalTt), hd: vnd(r.totalHd),
    fromRound: r.paymentRoundItemId !== null,
  }));
}

/** Dòng đợt thanh toán chưa đóng (nháp / đã gửi / đã duyệt) của các NCC, loại ghi sổ vật tư. */
export async function loadOpenRoundItems(db: ReadClient, supplierIds: number[]) {
  return db.paymentRoundItem.findMany({
    where: {
      supplierId: { in: supplierIds }, category: { in: [...MATERIAL_LEDGER_CATEGORIES] },
      round: { status: { in: ["draft", "submitted", "approved"] }, deletedAt: null },
    },
    select: { supplierId: true, projectId: true, round: { select: { month: true, sequence: true, status: true } } },
  });
}

const ROUND_STATUS: Record<string, string> = { draft: "nháp", submitted: "đã gửi", approved: "đã duyệt" };

/** Lý do chặn cứng 1–3 của một dòng (mảng rỗng: không trùng). `used`: dòng sổ đã có UNC của tệp dùng. */
export function hardBlocksOf(
  line: Pick<PlanLine, "date" | "amount" | "supplierId" | "projectId">,
  payee: { payee: string | null; objectCode: string | null },
  data: {
    rows: readonly PaymentRow[];
    rounds: Awaited<ReturnType<typeof loadOpenRoundItems>>;
    used: ReadonlySet<number>;
    counter: Parameters<typeof counterConflicts>[1];
  },
): Reason<BlockCode>[] {
  const out: Reason<BlockCode>[] = [];
  const round = data.rounds.find((r) => r.supplierId === line.supplierId && r.projectId === line.projectId);
  if (round) {
    const r = round.round;
    out.push({ code: "payment_round", detail: `Đợt thanh toán ${r.month} #${r.sequence} (${ROUND_STATUS[r.status] ?? r.status}) có dòng cùng NCC × công trình — đóng đợt thay vì ghi từ ngân hàng` });
  } else {
    const near = roundRowsNear(line, data.rows);
    if (near.length > 0) out.push({ code: "payment_round", detail: `Đã có thanh toán sinh từ đợt đã đóng: ${near.map((x) => `#${x.id} ngày ${dmy(x.date)}`).join(", ")} (±${ROUND_WINDOW_DAYS} ngày)` });
  }
  const amount = amountConflicts(line, data.rows, data.used);
  if (amount.sameSupplier.length > 0) {
    out.push({ code: "same_supplier_amount", detail: `Cùng NCC đã có thanh toán ${fmtVnd(line.amount)}: ${amount.sameSupplier.map((x) => `#${x.id} ngày ${dmy(x.date)}`).join(", ")}` });
  }
  if (amount.otherSupplier.length > 0) {
    out.push({ code: "other_supplier_amount", detail: `Cùng công trình có thanh toán ${fmtVnd(line.amount)} của NCC khác: ${amount.otherSupplier.map((x) => `#${x.id} ngày ${dmy(x.date)}`).join(", ")}` });
  }
  const counter = counterConflicts({ date: line.date, amount: line.amount, ...payee }, data.counter);
  if (counter.length > 0) {
    out.push({ code: "counter_entry", detail: `Trong tệp có ${counter.map((e) => `${e.kind === "refund" ? "hoàn tiền" : "bút toán đảo"} ngày ${dmy(e.date)} (dòng ${e.row})`).join(", ")} cùng số tiền` });
  }
  return out;
}

/** Kỳ đã ký của cặp có ngày cuối ≥ `from` — đúng tập `refreezeSignedPeriodsFrom` sẽ đông cứng lại. */
async function signedFrom(db: Pick<typeof prisma, "supplierReconciliation">, supplierId: number, projectId: number, from: string): Promise<OverridePeriod[]> {
  const rows = await db.supplierReconciliation.findMany({
    where: { supplierId, projectId, deletedAt: null, signedBySupplier: true, periodTo: { gte: dayOf(from) } },
    orderBy: { periodFrom: "asc" },
    select: { id: true, periodFrom: true, periodTo: true },
  });
  return rows.map((r) => ({ supplierId, projectId, periodId: r.id, periodFrom: isoDay(r.periodFrom), periodTo: isoDay(r.periodTo) }));
}

/** Danh sách ghi đè: mỗi cặp, mọi kỳ đã ký có ngày cuối ≥ ngày sớm nhất của cặp trong `places`. */
export async function overridesOf(
  db: Pick<typeof prisma, "supplierReconciliation">, places: readonly { supplierId: number; projectId: number; date: string }[],
): Promise<OverridePeriod[]> {
  const earliest = new Map<string, { supplierId: number; projectId: number; date: string }>();
  for (const p of places) {
    const key = `${p.supplierId}|${p.projectId}`;
    const prev = earliest.get(key);
    if (!prev || p.date < prev.date) earliest.set(key, p);
  }
  const lists = await Promise.all([...earliest.values()].map((p) => signedFrom(db, p.supplierId, p.projectId, p.date)));
  return lists.flat();
}

/** Kỳ tháng `ensureMonthlyPeriodFor` sẽ tạo cho cặp khi ghi tới ngày `date`, và số phiếu chờ của các kỳ đó. */
async function newPeriodsOf(supplierId: number, projectId: number, date: string, now: Date): Promise<NewPeriods | null> {
  const ctx = await loadPeriodBoundsContext(supplierId, projectId);
  const months = monthsToCreate(dayOf(date), ctx, standardPeriodContaining(toBusinessDateUtc(now)).to);
  if (months.length === 0) return null;
  const slips = await prisma.supplierDeliveryDaily.count({
    where: {
      supplierId, projectId, deletedAt: null, unitPrice: { not: null },
      date: { gte: months[0].from, lt: addDays(months[months.length - 1].to, 1) },
      ledgerTransactions: { none: { deletedAt: null } },
    },
  });
  return { supplierId, projectId, months: months.map((m) => ({ from: isoDay(m.from), to: isoDay(m.to) })), slips };
}

/** Cặp có phát sinh chưa (dòng sổ vật tư chưa xóa hoặc số dư ban đầu). */
async function pairHasActivity(supplierId: number, projectId: number): Promise<boolean> {
  const [row, opening] = await Promise.all([
    prisma.ledgerTransaction.findFirst({ where: { ledgerType: "material", partyId: supplierId, projectId, deletedAt: null }, select: { id: true } }),
    prisma.ledgerOpeningBalance.findFirst({ where: { ledgerType: "material", partyId: supplierId, projectId }, select: { id: true } }),
  ]);
  return row !== null || opening !== null;
}

/** Dòng `thanh_toan` sổ nhân công (chưa xóa) cùng số tiền ở TT hoặc HĐ, lệch ≤ 10 ngày. */
async function laborSameAmount(lines: readonly { date: string; amount: number }[]) {
  if (lines.length === 0) return [];
  const dates = lines.map((l) => l.date).sort();
  const amounts = [...new Set(lines.map((l) => l.amount))];
  const rows = await prisma.ledgerTransaction.findMany({
    where: {
      ledgerType: "labor", transactionType: "thanh_toan", deletedAt: null,
      date: { gte: addDays(dayOf(dates[0]), -LABOR_WINDOW_DAYS), lte: addDays(dayOf(dates[dates.length - 1]), LABOR_WINDOW_DAYS) },
      OR: [{ totalTt: { in: amounts } }, { totalHd: { in: amounts } }],
    },
    select: { id: true, date: true, totalTt: true, totalHd: true },
  });
  return rows.map((r) => ({ id: r.id, date: isoDay(r.date), tt: vnd(r.totalTt), hd: vnd(r.totalHd) }));
}

interface Candidate {
  sel: WriteSelection;
  line: Omit<PlanLine, "warnings" | "signed">;
  payee: { payee: string | null; objectCode: string | null };
}

/**
 * Kế hoạch ghi cho các UNC chủ chọn trong tệp `itemId`. Ném lỗi khi tệp không phải sổ ngân hàng đã mở hay không có cột
 * người nhận; mọi lý do theo từng dòng nằm ở `blocked`.
 */
export async function buildWritePlan(itemId: number, selections: readonly WriteSelection[], ownerId: string, now = new Date()): Promise<WritePlan> {
  const item = await prisma.aiInboxFile.findUnique({
    where: { id: itemId },
    select: { id: true, status: true, handoffKind: true, extraction: true, fileSha256: true, uploaderId: true, createdAt: true },
  });
  if (!item || item.status !== "handed_off" || item.handoffKind !== BANK_HANDOFF_KIND) throw new Error(NOT_BANK_FILE);
  const stored = storedRead(item.extraction);
  if (!stored.ok) throw new Error(stored.error);
  const read = stored.read;
  if (!read.hasPayee) throw new Error(NO_PAYEE_FILE);

  const [ctx, uploaderUser] = await Promise.all([
    loadReconcileContext(read, now),
    prisma.user.findUnique({ where: { id: item.uploaderId }, select: { name: true } }),
  ]);
  const uploader = { id: item.uploaderId, name: uploaderUser?.name ?? item.uploaderId, at: vnTime(item.createdAt) };
  const result = reconcile(ctx.input);
  const rowByKey = new Map(result.rows.flatMap((r) => (r.bankKey === null ? [] : [[r.bankKey, r] as const])));
  const linkByKey = new Map(ctx.links.map((l) => [l.bankKey, l]));
  const cutover = ctx.cutover.error === null ? ctx.cutover.date : null;
  const liveProjects = ctx.projects.liveIds;

  const chosenIds = selections.flatMap((s) => (s.projectId === null ? [] : [s.projectId]));
  const candidateProjectIds = [...new Set([...chosenIds, ...result.rows.flatMap((r) => r.candidates), ...[...ctx.input.parties.values()].flatMap((p) => (p.codeProjectId === null ? [] : [p.codeProjectId]))])];
  const entities = new Map((await prisma.project.findMany({ where: { id: { in: candidateProjectIds } }, select: { id: true, entityId: true } })).map((p) => [p.id, p.entityId]));

  const blocked: BlockedLine[] = [];
  const candidates: Candidate[] = [];
  for (const sel of selections) {
    const row = rowByKey.get(sel.bankKey);
    if (!row) {
      blocked.push(blockedOf(sel.bankKey, null, [{ code: "not_found", detail: BLOCK_DETAIL.not_found! }]));
      continue;
    }
    const p = row.payable;
    const block = (code: BlockCode, detail: string) => blocked.push(blockedOf(sel.bankKey, p, [{ code, detail }]));
    const link = linkByKey.get(sel.bankKey);
    if (link) {
      block("linked", row.linkIssue === null
        ? `Đã ghi ở lô #${link.batchId}`
        : `Đã ghi ở lô #${link.batchId} nhưng dòng sổ #${link.ledgerTransactionId} không còn khớp — kiểm ở sổ công nợ hoặc hoàn tác lô`);
      continue;
    }
    if (row.status !== "missing" && row.status !== "after_cutoff") {
      block("status", `Trạng thái «${STATUS_LABELS[row.status]}» — chỉ ghi UNC «${STATUS_LABELS.missing}» hoặc «${STATUS_LABELS.after_cutoff}»`);
      continue;
    }
    if (cutover === null) {
      block("no_cutover", ctx.cutover.error ?? "Chưa có mốc chuyển đổi sổ công nợ vật tư — chưa ghi được");
      continue;
    }
    if (p.date <= cutover) {
      block("before_cutover", BLOCK_DETAIL.before_cutover!);
      continue;
    }
    const party = ctx.input.parties.get(p.row);
    if (!party || party.notSupplier || party.supplierId === null || party.payeeMappingId === null || p.payee === null) {
      block("no_supplier", party?.notSupplier ? "Người nhận đã gán «không phải NCC»" : "Người nhận chưa gán NCC");
      continue;
    }
    if (row.scopeConflict) {
      block("scope_conflict", BLOCK_DETAIL.scope_conflict!);
      continue;
    }
    const project = projectOfLine(sel.projectId, row, party);
    if (project === null) {
      block("choose_project", row.projectConflict ? "Mã đối tượng và quy tắc cho hai công trình khác nhau — chọn công trình" : "Chưa rõ công trình — chọn công trình");
      continue;
    }
    const entityId = entities.get(project.projectId);
    if (!liveProjects.has(project.projectId) || entityId === undefined) {
      block("project_invalid", "Công trình đã xóa");
      continue;
    }
    if (entityId === null) {
      block("project_invalid", "Công trình chưa gán Chủ thể");
      continue;
    }
    candidates.push({
      sel,
      payee: { payee: p.payee, objectCode: p.objectCode },
      line: {
        bankKey: sel.bankKey, excelRow: p.row, date: p.date, amount: p.amount, desc: p.desc, payee: p.payee, payeeKey: payeeKeyOf(p.payee),
        objectCode: p.objectCode, payeeMappingId: party.payeeMappingId, supplierId: party.supplierId, projectId: project.projectId,
        projectFrom: project.from, entityId, side: sel.side, status: row.status,
      },
    });
  }

  // Dòng sổ "đã dùng" (không tính vào chặn trùng số tiền): dòng UNC của tệp này đã khớp, và dòng ghi từ ngân hàng cho
  // chính UNC của tệp này. Dòng ghi cho UNC không có trong tệp vẫn tính: khóa UNC có thể đã trôi (diễn giải bị sửa).
  const fileKeys = new Set(ctx.input.bankLinks.keys.values());
  const usedLedgerIds = [...new Set([
    ...result.rows.flatMap((r) => (r.erp?.source === "ledger" ? r.erp.ids : [])),
    ...[...ctx.input.bankLinks.ledger].flatMap(([ledgerId, link]) => (fileKeys.has(link.bankKey) ? [ledgerId] : [])),
  ])].sort((a, b) => a - b);
  const used = new Set(usedLedgerIds);
  const lines: PlanLine[] = [];
  const newPeriods: NewPeriods[] = [];
  if (candidates.length > 0) {
    const supplierIds = [...new Set(candidates.map((c) => c.line.supplierId))];
    const projectIds = [...new Set(candidates.map((c) => c.line.projectId))];
    const dates = candidates.map((c) => c.line.date).sort();
    const from = isoDay(addDays(dayOf(dates[0]), -ROUND_WINDOW_DAYS));
    const to = isoDay(addDays(dayOf(dates[dates.length - 1]), ROUND_WINDOW_DAYS));
    const pairs = [...new Map(candidates.map((c) => [`${c.line.supplierId}|${c.line.projectId}`, c.line])).values()];
    const latestOfPair = (s: number, pr: number) => candidates.filter((c) => c.line.supplierId === s && c.line.projectId === pr).map((c) => c.line.date).sort().at(-1)!;
    const [rows, rounds, labor, activity, periods, signed] = await Promise.all([
      loadPaymentRows(prisma, supplierIds, projectIds, from, to),
      loadOpenRoundItems(prisma, supplierIds),
      laborSameAmount(candidates.map((c) => c.line)),
      Promise.all(pairs.map(async (x) => [`${x.supplierId}|${x.projectId}`, await pairHasActivity(x.supplierId, x.projectId)] as const)),
      Promise.all(pairs.map((x) => newPeriodsOf(x.supplierId, x.projectId, latestOfPair(x.supplierId, x.projectId), now))),
      Promise.all(candidates.map((c) => lockedKindOf(prisma, c.line.supplierId, c.line.projectId, dayOf(c.line.date)))),
    ]);
    const active = new Map(activity);
    for (const np of periods) if (np) newPeriods.push(np);

    candidates.forEach((c, i) => {
      const hard = hardBlocksOf(c.line, c.payee, { rows, rounds, used, counter: read.counterEntries });
      if (signed[i] === "cutover") hard.unshift({ code: "before_cutover", detail: BLOCK_DETAIL.before_cutover! });
      if (hard.length > 0) {
        blocked.push(blockedOf(c.sel.bankKey, { row: c.line.excelRow, date: c.line.date, amount: c.line.amount }, hard));
        return;
      }
      const warnings: Reason<WarningCode>[] = [];
      const warn = (code: WarningCode, detail: string) => warnings.push({ code, detail });
      if (!active.get(`${c.line.supplierId}|${c.line.projectId}`)) warn("new_pair", WARNING_LABELS.new_pair);
      const np = newPeriods.find((x) => x.supplierId === c.line.supplierId && x.projectId === c.line.projectId);
      if (np && c.line.date >= np.months[0].from) {
        warn("new_periods", `Tạo kỳ ${np.months.map((m) => `${dmy(m.from)}–${dmy(m.to)}`).join(", ")}; đưa ${np.slips} phiếu chờ vào sổ`);
      }
      if (uploader.id !== ownerId) warn("other_uploader", `Tải lên bởi ${uploader.name} lúc ${uploader.at}`);
      const laborHits = labor.filter((x) => (x.tt === c.line.amount || x.hd === c.line.amount) && dayDiff(x.date, c.line.date) <= LABOR_WINDOW_DAYS);
      if (laborHits.length > 0) warn("labor_same_amount", `Sổ nhân công: ${laborHits.map((x) => `#${x.id} ngày ${dmy(x.date)}`).join(", ")}`);
      if (c.line.status === "after_cutoff") warn("after_cutoff", `Sau ngày dữ liệu ERP (${ctx.cutoff === null ? "—" : dmy(ctx.cutoff)})`);
      lines.push({ ...c.line, warnings, signed: signed[i] === "signed" });
    });
  }

  lines.sort((a, b) => a.excelRow - b.excelRow);
  blocked.sort((a, b) => (a.excelRow ?? 0) - (b.excelRow ?? 0));
  const overrides = await overridesOf(prisma, lines);
  const acknowledgements = requiredAcknowledgements(lines);
  const token = planDigest({ lines, blocked, overrides, extra: { itemId, sha: item.fileSha256, cutover, newPeriods } });
  return { itemId, fileSha256: item.fileSha256, uploader, cutover, lines, blocked, overrides, acknowledgements, newPeriods, usedLedgerIds, token };
}

// ── Hoàn tác ──────────────────────────────────────────────────────────────────

export interface UndoLine {
  linkId: number;
  bankKey: string;
  excelRow: number;
  ledgerTransactionId: number;
  /** Ảnh chụp lúc ghi. */
  date: string;
  amount: number;
  side: PaymentSide;
  supplierId: number;
  projectId: number;
  /** Dòng sổ lúc này (đã xóa mềm: null). */
  current: { date: string; supplierId: number; projectId: number | null; tt: number; hd: number } | null;
  /** delete: xóa mềm dòng sổ rồi nhả liên kết; release: dòng đã xóa ở nơi khác, chỉ nhả liên kết. */
  action: "delete" | "release";
  /** Dòng đã sửa tay sau khi ghi (khác ảnh chụp): phải xác nhận. */
  edited: boolean;
  /** Dòng nay rơi vào kỳ đã ký: xóa bằng ghi đè. */
  signed: boolean;
}

export interface KeptPeriod {
  supplierId: number;
  projectId: number;
  periodId: number;
  periodFrom: string;
  periodTo: string;
}

/** Ghi phụ của một lô, lưu ở `BankPaymentBatch.sideEffects`. */
export interface BatchSideEffects {
  createdPeriods: KeptPeriod[];
  slipEventIds: number[];
  refrozenPeriodIds: number[];
}

export interface UndoPlan {
  batchId: number;
  inboxFile: { id: number; filename: string; discarded: boolean };
  lines: UndoLine[];
  overrides: OverridePeriod[];
  acknowledgements: Acknowledgement<UndoWarningCode>[];
  keptPeriods: KeptPeriod[];
  keptSlipEvents: number;
  token: string;
}

export const BATCH_UNDONE = (id: number) => `Lô #${id} đã hoàn tác`;

export function sideEffectsOf(json: unknown): BatchSideEffects {
  const x = (json ?? {}) as Partial<BatchSideEffects>;
  return {
    createdPeriods: Array.isArray(x.createdPeriods) ? x.createdPeriods : [],
    slipEventIds: Array.isArray(x.slipEventIds) ? x.slipEventIds : [],
    refrozenPeriodIds: Array.isArray(x.refrozenPeriodIds) ? x.refrozenPeriodIds : [],
  };
}

type UndoClient = LockedEditTx & Pick<typeof prisma, "bankPaymentBatch" | "bankPaymentLink">;

/**
 * Kế hoạch hoàn tác lô `batchId`: chỉ đọc liên kết và dòng sổ (không đọc bản đọc của tệp, tệp có thể đã bỏ). Gọi lại
 * trong transaction hoàn tác (dưới khóa) với `db` là client transaction.
 */
export async function buildUndoPlan(batchId: number, db: UndoClient = prisma as UndoClient): Promise<UndoPlan> {
  const batch = await db.bankPaymentBatch.findUnique({
    where: { id: batchId },
    select: { id: true, undoneAt: true, sideEffects: true, inboxFile: { select: { id: true, filename: true, status: true } } },
  });
  if (!batch) throw new Error(`Lô #${batchId} không tồn tại`);
  if (batch.undoneAt !== null) throw new Error(BATCH_UNDONE(batchId));
  const links = await db.bankPaymentLink.findMany({
    where: { batchId, releasedAt: null },
    orderBy: { excelRow: "asc" },
    select: {
      id: true, bankKey: true, excelRow: true, bankDate: true, amount: true, side: true, supplierId: true, projectId: true, ledgerTransactionId: true,
      ledgerTransaction: { select: { ledgerType: true, transactionType: true, date: true, partyId: true, projectId: true, totalTt: true, totalHd: true, status: true, deletedAt: true } },
    },
  });
  const lines: UndoLine[] = [];
  for (const l of links) {
    const x = l.ledgerTransaction;
    const amount = vnd(l.amount);
    const side = l.side as PaymentSide;
    const date = isoDay(l.bankDate);
    const base = { linkId: l.id, bankKey: l.bankKey, excelRow: l.excelRow, ledgerTransactionId: l.ledgerTransactionId, date, amount, side, supplierId: l.supplierId, projectId: l.projectId };
    if (x.deletedAt !== null) {
      lines.push({ ...base, current: null, action: "release", edited: false, signed: false });
      continue;
    }
    const current = { date: isoDay(x.date), supplierId: x.partyId, projectId: x.projectId, tt: vnd(x.totalTt), hd: vnd(x.totalHd) };
    const want = amountsOfSide(side, amount);
    // Dòng được ghi ở trạng thái `pending`; đã duyệt / đã trả sau đó cũng tính là đã sửa (phải xác nhận trước khi xóa).
    const edited = x.ledgerType !== "material" || x.transactionType !== "thanh_toan" || current.date !== date || x.status !== "pending"
      || current.supplierId !== l.supplierId || current.projectId !== l.projectId || current.tt !== want.tt || current.hd !== want.hd;
    if (current.projectId === null) throw new Error(`Dòng sổ #${l.ledgerTransactionId} không có công trình — xóa tay ở sổ công nợ`);
    const kind = await lockedKindOf(db, current.supplierId, current.projectId, x.date);
    if (kind === "cutover") throw new Error(`Dòng sổ #${l.ledgerTransactionId} nay thuộc giai đoạn chuyển đổi — không hoàn tác được, xóa tay ở sổ công nợ`);
    lines.push({ ...base, current, action: "delete", edited, signed: kind === "signed" });
  }
  const deletes = lines.filter((l) => l.action === "delete" && l.current !== null);
  const overrides = await overridesOf(db, deletes.map((l) => ({ supplierId: l.current!.supplierId, projectId: l.current!.projectId!, date: l.current!.date })));
  const acknowledgements = lines.filter((l) => l.edited).map((l) => ({ bankKey: l.bankKey, warningCode: "edited" as const }));
  const effects = sideEffectsOf(batch.sideEffects);
  const token = digestOf({
    batchId,
    lines: lines.map((l) => [l.linkId, l.action, l.edited, l.signed, l.current]),
    overrides: overrides.map((o) => o.periodId).sort((a, b) => a - b),
  });
  return {
    batchId,
    inboxFile: { id: batch.inboxFile.id, filename: batch.inboxFile.filename, discarded: batch.inboxFile.status === "discarded" },
    lines, overrides, acknowledgements, keptPeriods: effects.createdPeriods, keptSlipEvents: effects.slipEventIds.length, token,
  };
}
