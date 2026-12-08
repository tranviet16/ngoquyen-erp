/**
 * Hai lượt khớp tổ hợp của bộ đối chiếu (đúng thứ tự và cách chọn của lần đối chiếu một lần):
 *
 *   - N:1 — nhiều UNC cùng công trình cộng lại bằng một dòng sổ: ±3 ngày; tới ±35 ngày khi số tiền dòng sổ lẻ.
 *     Tổ hợp 2–4 UNC; quá 16 UNC ứng viên thì bỏ qua dòng sổ đó (đếm vào `comboCapHits`).
 *   - 1:N — một UNC bằng tổng 2–5 dòng sổ cùng NCC, cùng công trình, ±3 ngày. Quá 12 dòng một NCC thì bỏ tổ hợp
 *     của NCC đó cho UNC này, ghi gợi ý "xem tay" và đếm.
 *
 * UNC chưa rõ công trình không vào hai lượt này (cộng ngẫu nhiên các số dễ trùng). Module thuần.
 */

import { amountsOf, firstCombination, isOdd, matchedBy, type LedgerRow, type Target } from "./reconcile-work";

export const MANY_TO_ONE_MAX_CANDIDATES = 16;
export const ONE_TO_MANY_MAX_ROWS = 12;

export function manyToOnePass(targets: readonly Target[], ledger: readonly LedgerRow[]): number {
  let capHits = 0;
  for (const window of [3, 35]) {
    for (const x of ledger.filter((l) => !l.used)) {
      const { tt, hd } = amountsOf([x]);
      if (window > 3 && !((tt !== 0 && isOdd(tt)) || (hd !== 0 && isOdd(hd)))) continue;
      const cands = targets.filter((t) => !t.match && t.known && t.candidates.includes(x.projectId) && Math.abs(t.day - x.day) <= window);
      if (cands.length > MANY_TO_ONE_MAX_CANDIDATES) {
        capHits++;
        continue;
      }
      for (const k of [2, 3, 4]) {
        const combo = firstCombination(cands, k, (c) => matchedBy(c.reduce((s, t) => s + t.p.amount, 0), [x]) !== null);
        if (!combo) continue;
        x.used = true;
        const by = matchedBy(combo.reduce((s, t) => s + t.p.amount, 0), [x])!;
        for (const t of combo) {
          t.match = {
            status: "recorded_grouped", gap: Math.abs(t.day - x.day), ledger: [x], cash: null,
            reason: { pass: "many_to_one", window, matchedBy: by, count: combo.length },
          };
        }
        break;
      }
    }
  }
  return capHits;
}

export function oneToManyPass(targets: readonly Target[], ledger: readonly LedgerRow[]): number {
  let capHits = 0;
  for (const t of targets.filter((x) => !x.match)) {
    if (!t.known) continue;
    const bySupplier = new Map<number, LedgerRow[]>();
    for (const x of ledger) {
      if (x.used || !t.candidates.includes(x.projectId) || Math.abs(x.day - t.day) > 3) continue;
      bySupplier.set(x.supplierId, [...(bySupplier.get(x.supplierId) ?? []), x]);
    }
    for (const [supplierId, rows] of bySupplier) {
      if (rows.length > ONE_TO_MANY_MAX_ROWS) {
        capHits++;
        t.hints.push({ kind: "combo_cap", supplierId });
        continue;
      }
      let hit: LedgerRow[] | null = null;
      for (let k = 2; k <= Math.min(5, rows.length) && !hit; k++) {
        hit = firstCombination(rows, k, (c) => matchedBy(t.p.amount, c) !== null);
      }
      if (!hit) continue;
      for (const r of hit) r.used = true;
      t.match = {
        status: "recorded_split", gap: Math.max(...hit.map((r) => Math.abs(r.day - t.day))), ledger: hit, cash: null,
        reason: { pass: "one_to_many", window: 3, matchedBy: matchedBy(t.p.amount, hit)!, count: hit.length },
      };
      break;
    }
  }
  return capHits;
}
