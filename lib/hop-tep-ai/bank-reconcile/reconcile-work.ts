/**
 * Trạng thái làm việc của một lần khớp (UNC, dòng sổ đã gộp, dòng Chi tiền Dự án) và các hàm nhỏ dùng chung giữa
 * các lượt. Dòng ERP mang cờ `used` để mỗi dòng chỉ được dùng một lần. Module thuần.
 */

import type { BankPayable } from "./bank-reconcile-types";
import type { CashPagePayment, ErpPayment, MatchReason, PayableStatus, ReconcileHint } from "./reconcile-types";

export const dayNumber = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;
export const isOdd = (amount: number): boolean => amount % 1_000_000 !== 0;

/** Một khoản của sổ công nợ sau khi gộp dòng TT-riêng / HĐ-riêng cùng NCC × dự án × ngày. */
export interface LedgerRow {
  ids: number[];
  date: string;
  day: number;
  projectId: number;
  supplierId: number;
  entityId: number;
  tt: number;
  hd: number;
  used: boolean;
}

export interface CashRow extends CashPagePayment {
  day: number;
  used: boolean;
}

export interface TargetMatch {
  status: PayableStatus;
  reason: MatchReason;
  gap: number;
  ledger: LedgerRow[] | null;
  cash: CashRow | null;
  /** UNC có NCC (gán người nhận) mà khớp dòng sổ của NCC khác. */
  otherSupplier: boolean;
  /** Khớp qua liên kết ghi từ sổ ngân hàng: lô đã ghi. */
  batchId?: number;
}

/** Một UNC trong phạm vi đối chiếu. `known` = có công trình suy ra. */
export interface Target {
  p: BankPayable;
  day: number;
  candidates: number[];
  related: number[];
  known: boolean;
  /** NCC theo gán người nhận đã lưu: các lượt thử dòng sổ của NCC này trước. */
  supplierId: number | null;
  match: TargetMatch | null;
  hints: ReconcileHint[];
}

/** UNC có NCC mà một trong các dòng sổ đã khớp thuộc NCC khác. */
export const otherSupplierOf = (t: Pick<Target, "supplierId">, rows: readonly Pick<LedgerRow, "supplierId">[]): boolean =>
  t.supplierId !== null && rows.some((r) => r.supplierId !== t.supplierId);

/**
 * Gộp dòng chỉ-TT và chỉ-HĐ cùng NCC × dự án × ngày thành một khoản (TT = tổng TT, HĐ = tổng HĐ). Kết quả sắp theo
 * ngày rồi id — `ledgerWindow` dựa vào thứ tự này. Dòng trong `excludeIds` (ghi từ sổ ngân hàng) đứng riêng, không
 * gộp với dòng nào: gộp sẽ cho một UNC khác dùng chung cờ `used` với nó.
 */
export function mergeLedger(payments: readonly ErpPayment[], excludeIds: ReadonlySet<number> = new Set()): LedgerRow[] {
  const sorted = [...payments].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
  const rows: LedgerRow[] = sorted.map((x) => ({
    ids: [x.id], date: x.date, day: dayNumber(x.date), projectId: x.projectId, supplierId: x.supplierId, entityId: x.entityId,
    tt: x.tt, hd: x.hd, used: false,
  }));
  const merged = new Set<LedgerRow>();
  const groups = new Map<string, LedgerRow[]>();
  for (const r of rows) {
    if (excludeIds.has(r.ids[0])) continue;
    const key = `${r.supplierId}|${r.projectId}|${r.date}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const group of groups.values()) {
    const ttOnly = group.filter((r) => r.tt !== 0 && r.hd === 0);
    const hdOnly = group.filter((r) => r.hd !== 0 && r.tt === 0);
    if (ttOnly.length === 0 || hdOnly.length === 0) continue;
    const head = ttOnly[0];
    head.ids = [...ttOnly, ...hdOnly].flatMap((r) => r.ids);
    head.tt = ttOnly.reduce((s, r) => s + r.tt, 0);
    head.hd = hdOnly.reduce((s, r) => s + r.hd, 0);
    for (const r of [...ttOnly.slice(1), ...hdOnly]) merged.add(r);
  }
  return rows.filter((r) => !merged.has(r));
}

/** Chỉ số dòng đầu tiên có ngày ≥ `day` (sổ đã sắp theo ngày). */
function firstOnOrAfter(ledger: readonly LedgerRow[], day: number): number {
  let lo = 0;
  let hi = ledger.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ledger[mid].day < day) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Các dòng sổ lệch ngày ≤ `window` so với `day`. `ledger` phải sắp theo ngày (như `mergeLedger` trả về); thứ tự
 * giữ nguyên, nên duyệt phần này cho cùng kết quả (kể cả khi hòa) như duyệt cả sổ rồi lọc theo cửa sổ.
 */
export function ledgerWindow(ledger: readonly LedgerRow[], day: number, window: number): readonly LedgerRow[] {
  return ledger.slice(firstOnOrAfter(ledger, day - window), firstOnOrAfter(ledger, day + window + 1));
}

/** Số tiền so được của một hoặc nhiều dòng sổ: tổng TT và tổng HĐ (bỏ số 0). */
export function amountsOf(rows: readonly LedgerRow[]): { tt: number; hd: number } {
  return { tt: rows.reduce((s, r) => s + r.tt, 0), hd: rows.reduce((s, r) => s + r.hd, 0) };
}

/** Số tiền bằng TT hay HĐ của các dòng; null khi không bằng. */
export function matchedBy(amount: number, rows: readonly LedgerRow[]): "tt" | "hd" | null {
  const { tt, hd } = amountsOf(rows);
  if (tt !== 0 && tt === amount) return "tt";
  if (hd !== 0 && hd === amount) return "hd";
  return null;
}

/**
 * Tổ hợp chập `k` đầu tiên (theo thứ tự từ điển của chỉ số, như `itertools.combinations`) thỏa `ok`; null khi
 * không có.
 */
export function firstCombination<T>(items: readonly T[], k: number, ok: (combo: T[]) => boolean): T[] | null {
  const idx = Array.from({ length: k }, (_, i) => i);
  if (k > items.length) return null;
  for (;;) {
    const combo = idx.map((i) => items[i]);
    if (ok(combo)) return combo;
    let i = k - 1;
    while (i >= 0 && idx[i] === items.length - k + i) i--;
    if (i < 0) return null;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}
