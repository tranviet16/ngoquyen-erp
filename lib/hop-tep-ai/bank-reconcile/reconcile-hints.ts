/**
 * Sau các lượt khớp: dựng kết quả từng dòng (cờ cần xem lại, gợi ý cho dòng còn treo), danh sách chiều ngược (khoản
 * ERP trong kỳ mà sổ ngân hàng không có, kèm lý do tất định nếu có) và tổng theo công trình suy ra.
 *
 * Không tính "chênh lệch thô Σ UNC − Σ ERP" theo công trình: đội trả tiền mặt, Chủ thể khác và UNC sau ngày cắt
 * làm nó lệch ở gần mọi công trình. Module thuần.
 */

import type { BankPayable } from "./bank-reconcile-types";
import type { PartyScope } from "./payable-scope";
import type {
  ErpMatch, PayableResult, PayableStatus, ProjectTotal, ReconcileHint, ReconcileInput, ReverseItem,
} from "./reconcile-types";
import { isOdd, type CashRow, type LedgerRow, type Target, type TargetMatch } from "./reconcile-work";

const OPEN: readonly PayableStatus[] = ["missing", "after_cutoff"];

/** Công trình để tìm gợi ý: ứng viên ∪ cùng họ; null = mọi công trình (chưa rõ công trình, số tiền lẻ). */
function hintProjects(t: Target): Set<number> | null {
  const set = new Set([...t.candidates, ...t.related]);
  if (set.size === 0) return isOdd(t.p.amount) ? null : set;
  return set;
}

const inSet = (set: Set<number> | null, projectId: number) => set === null || set.has(projectId);

function hintsFor(t: Target, openTargets: readonly Target[], openLedger: readonly LedgerRow[]): ReconcileHint[] {
  const fam = hintProjects(t);
  const out: ReconcileHint[] = [];
  for (const x of openLedger) {
    const a = Math.max(x.tt, x.hd);
    if (inSet(fam, x.projectId) && Math.abs(x.day - t.day) <= 10 && a !== 0 && Math.abs(a - t.p.amount) <= 0.02 * t.p.amount) {
      out.push({ kind: "near_amount", ledgerIds: x.ids, supplierId: x.supplierId, projectId: x.projectId, date: x.date, amount: a, diff: a - t.p.amount });
    }
  }
  if (fam !== null && fam.size > 0) {
    const sameDay = openTargets.filter((o) => o.p.date === t.p.date && [...(hintProjects(o) ?? [])].some((p) => fam.has(p)));
    const near = openLedger.filter((x) => fam.has(x.projectId) && Math.abs(x.day - t.day) <= 3);
    if (sameDay.length > 1 && near.length > 0) {
      const bankTotal = sameDay.reduce((s, o) => s + o.p.amount, 0);
      const erpTotal = near.reduce((s, x) => s + Math.max(x.tt, x.hd), 0);
      if (Math.abs(bankTotal - erpTotal) <= 0.01 * bankTotal) out.push({ kind: "same_day_sum", bankTotal, erpTotal, ledgerIds: near.flatMap((x) => x.ids) });
    }
  }
  return out;
}

function erpOf(m: TargetMatch): ErpMatch {
  if (m.cash) {
    const amount = m.reason.matchedBy === "cash" ? m.cash.cashVnd : m.cash.bankVnd;
    return { source: "cash_page", ids: [m.cash.id], date: m.cash.date, projectId: m.cash.projectId, supplierId: null, entityId: null, tt: 0, hd: 0, amount };
  }
  const rows = m.ledger!;
  return {
    source: "ledger", ids: rows.flatMap((r) => r.ids), date: rows[0].date, projectId: rows[0].projectId, supplierId: rows[0].supplierId,
    entityId: rows[0].entityId, tt: rows.reduce((s, r) => s + r.tt, 0), hd: rows.reduce((s, r) => s + r.hd, 0), amount: 0,
  };
}

/** Số tròn triệu mà trong ±10 ngày có ≥ 2 dòng sổ (ở công trình xét được) cùng số: dễ khớp nhầm. */
function ambiguousRound(t: Target, ledger: readonly LedgerRow[]): boolean {
  if (isOdd(t.p.amount)) return false;
  const fam = new Set([...t.candidates, ...t.related]);
  return ledger.filter((x) => (fam.size === 0 || fam.has(x.projectId)) && Math.abs(x.day - t.day) <= 10 && (x.tt === t.p.amount || x.hd === t.p.amount)).length >= 2;
}

/** Cửa sổ ngày của cờ "nghi trùng": dòng nhập tay lệch ≤ ngần này ngày với một dòng ghi từ sổ ngân hàng. */
export const SUSPECT_WINDOW_DAYS = 10;

const amountsOfRow = (x: { tt: number; hd: number }): number[] => [x.tt, x.hd].filter((a) => a !== 0);

/**
 * Lô của dòng ghi từ sổ ngân hàng gần nhất (cùng NCC, cùng số tiền TT hoặc HĐ, lệch ≤ 10 ngày) với một khoản nhập tay:
 * đội có thể đã nhập lại một khoản đã ghi từ báo cáo. Hòa thì lấy dòng id nhỏ hơn.
 */
function suspectBatchOf(x: LedgerRow, linked: readonly { row: LedgerRow; batchId: number }[]): number | null {
  const amounts = amountsOfRow(x);
  const hit = linked
    .filter(({ row }) => row.supplierId === x.supplierId && Math.abs(row.day - x.day) <= SUSPECT_WINDOW_DAYS
      && amountsOfRow(row).some((a) => amounts.includes(a)))
    .sort((a, b) => Math.abs(a.row.day - x.day) - Math.abs(b.row.day - x.day) || a.row.ids[0] - b.row.ids[0])[0];
  return hit?.batchId ?? null;
}

function reverseItems(input: ReconcileInput, ledger: readonly LedgerRow[], openLedger: readonly LedgerRow[], cash: readonly CashRow[]): ReverseItem[] {
  if (!input.reverseEnabled || !input.period) return [];
  const { from, to } = input.period;
  const links = input.bankLinks;
  const fileKeys = new Set(links.keys.values());
  const batchOf = (x: LedgerRow) => (x.ids.length === 1 ? links.ledger.get(x.ids[0]) ?? null : null);
  const linked = ledger.flatMap((row) => {
    const link = batchOf(row);
    return link ? [{ row, batchId: link.batchId }] : [];
  });
  return openLedger.filter((x) => x.date >= from && x.date <= to).map((x) => {
    const link = batchOf(x);
    const amounts = [x.tt, x.hd].filter((a) => a !== 0);
    const page = cash
      .filter((p) => p.projectId === x.projectId && Math.abs(p.day - x.day) <= 10 && (amounts.includes(p.bankVnd) || amounts.includes(p.cashVnd)))
      .sort((a, b) => Math.abs(a.day - x.day) - Math.abs(b.day - x.day) || a.id - b.id)[0];
    const ttOnly = x.tt !== 0 && x.hd === 0;
    const hdOnly = x.hd !== 0 && x.tt === 0;
    const other = ttOnly || hdOnly
      ? openLedger.find((y) => y !== x && y.supplierId === x.supplierId && y.projectId === x.projectId && Math.abs(y.day - x.day) <= 31
        && (ttOnly ? y.hd !== 0 && y.tt === 0 : y.tt !== 0 && y.hd === 0))
      : undefined;
    const reason: ReverseItem["reason"] = page
      ? { kind: "cash_page_same_amount", cashPaymentId: page.id }
      : other ? { kind: "tt_hd_other_date", otherIds: other.ids } : null;
    return {
      ids: x.ids, date: x.date, projectId: x.projectId, supplierId: x.supplierId, entityId: x.entityId, tt: x.tt, hd: x.hd, reason,
      bankBatch: link ? { batchId: link.batchId, uncInFile: fileKeys.has(link.bankKey) } : null,
      suspectBatchId: link ? null : suspectBatchOf(x, linked),
    };
  });
}

/**
 * Lô của dòng ghi từ sổ ngân hàng mà một lượt khớp thường đã dùng cho UNC khác khóa (diễn giải hay người nhận trong
 * tệp đã đổi so với lúc ghi). UNC khớp lại chính dòng của mình (liên kết có vấn đề) thì không tính: đã có `linkIssue`.
 */
function matchedBatchOf(m: TargetMatch | null, key: string | null, input: ReconcileInput): number | null {
  if (!m?.ledger || m.reason.pass === "bank_link") return null;
  for (const id of m.ledger.flatMap((r) => r.ids)) {
    const link = input.bankLinks.ledger.get(id);
    if (link && link.bankKey !== key) return link.batchId;
  }
  return null;
}

const projectKey = (candidates: readonly number[]) => (candidates.length > 0 ? candidates.join("|") : "unknown");

export function buildResults(a: {
  input: ReconcileInput; payables: readonly BankPayable[]; scopes: readonly PartyScope[]; targets: readonly Target[];
  ledger: readonly LedgerRow[]; cash: readonly CashRow[];
}): { rows: PayableResult[]; reverse: ReverseItem[]; projectTotals: ProjectTotal[] } {
  const statusOf = (t: Target): PayableStatus => t.match?.status ?? (t.p.date <= a.input.cutoff ? "missing" : "after_cutoff");
  const openLedger = a.ledger.filter((x) => !x.used);
  const openTargets = a.targets.filter((t) => OPEN.includes(statusOf(t)));
  const byPayable = new Map(a.targets.map((t) => [t.p, t]));

  const rows: PayableResult[] = a.payables.map((p, i) => {
    const scope = a.scopes[i];
    const party = a.input.parties.get(p.row);
    const bankKey = a.input.bankLinks.keys.get(p.row) ?? null;
    const base = {
      payable: p, candidates: [] as number[], related: [] as number[], ruleId: null as number | null, note: null as string | null,
      outLabel: null as string | null, reason: null, gapDays: null, erp: null, hints: [] as ReconcileHint[],
      flags: { lateGap: false, otherProject: false, grouped: false, split: false, ambiguousRound: false },
      supplierId: party?.supplierId ?? null, payeeMappingId: party?.payeeMappingId ?? null, otherSupplier: false,
      projectSource: null, projectConflict: false, scopeConflict: false,
      bankKey, batchId: null, linkIssue: bankKey === null ? null : a.input.bankLinks.issues.get(bankKey) ?? null, matchedBatchId: null,
    };
    if (scope.kind === "out_of_scope") {
      return { ...base, status: "out_of_scope", ruleId: scope.ruleId, outLabel: scope.label, scopeConflict: scope.scopeConflict };
    }
    if (scope.kind === "unclassified") return { ...base, status: "unclassified" };
    const t = byPayable.get(p)!;
    const status = statusOf(t);
    const m = t.match;
    return {
      ...base, status, candidates: t.candidates, related: t.related, ruleId: scope.ruleId, note: scope.note,
      projectSource: scope.projectSource, projectConflict: scope.projectConflict, otherSupplier: m?.otherSupplier ?? false,
      batchId: m?.batchId ?? null, matchedBatchId: matchedBatchOf(m, bankKey, a.input),
      reason: m?.reason ?? null, gapDays: m?.gap ?? null, erp: m ? erpOf(m) : null,
      hints: [...t.hints, ...(OPEN.includes(status) ? hintsFor(t, openTargets, openLedger) : [])],
      flags: {
        lateGap: (m?.gap ?? 0) > 3, otherProject: status === "recorded_other_project", grouped: status === "recorded_grouped",
        split: status === "recorded_split", ambiguousRound: m?.ledger ? ambiguousRound(t, a.ledger) : false,
      },
    };
  });

  const totals = new Map<string, ProjectTotal>();
  for (const t of a.targets) {
    const key = projectKey(t.candidates);
    const total = totals.get(key) ?? { key, candidates: t.candidates, byStatus: {} };
    const s = statusOf(t);
    const cell = total.byStatus[s] ?? { count: 0, amount: 0 };
    cell.count++;
    cell.amount += t.p.amount;
    total.byStatus[s] = cell;
    totals.set(key, total);
  }
  const projectTotals = [...totals.values()].sort((x, y) => (x.key === "unknown" ? 1 : y.key === "unknown" ? -1 : x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  return { rows, reverse: reverseItems(a.input, a.ledger, openLedger, a.cash), projectTotals };
}
