/**
 * Bộ khớp thuần, tất định: các dòng chi ngân hàng TK 331 ↔ thanh toán NCC trong ERP. Port của lần đối chiếu một lần
 * đã chứng minh trên dữ liệu thật (07/12/2026), giữ đúng thứ tự lượt và cách chọn:
 *
 *   1. 1:1 cùng công trình, cửa sổ 0 → 3 → 10 ngày, số tiền bằng TT hoặc HĐ (kèm nhánh nhóm TT-riêng/HĐ-riêng);
 *      rồi khác công trình ±3 ngày, chỉ khi số tiền lẻ hoặc dự án ERP "cùng họ";
 *   2. N:1 và 3. 1:N (`reconcile-combo-passes.ts`);
 *   4. trang Chi tiền Dự án (cột chuyển khoản với UNC, tiền mặt với PC), 0 → 3 → 10 ngày;
 *   5. còn lại: "Chưa ghi nhận" nếu ngày ≤ ngày cắt, ngược lại "Sau ngày dữ liệu ERP".
 *
 * Khác bản một lần có chủ đích: dòng chưa rõ công trình chỉ tự khớp khi số tiền lẻ và lệch ≤ 3 ngày (không vào
 * lượt tổ hợp); dòng có cách viết lạ mà có quy tắc công trình thì vào phạm vi; 1:N có trần 12 dòng mỗi NCC.
 * Mỗi dòng ERP chỉ dùng một lần; đầu vào được sắp trước (UNC theo ngày, dòng Excel; ERP theo ngày, id), nên
 * đổi thứ tự đầu vào không đổi kết quả.
 */

import { inferProject, prepareRules } from "./description-rules";
import { manyToOnePass, oneToManyPass } from "./reconcile-combo-passes";
import { buildResults } from "./reconcile-hints";
import type { ReconcileInput, ReconcileResult } from "./reconcile-types";
import { dayNumber, isOdd, ledgerWindow, matchedBy, mergeLedger, type CashRow, type LedgerRow, type Target } from "./reconcile-work";

function eligible(t: Target, x: LedgerRow, same: boolean): boolean {
  if (x.used) return false;
  if (!t.known) return same;
  const inProject = t.candidates.includes(x.projectId);
  return same ? inProject : !inProject && (isOdd(t.p.amount) || t.related.includes(x.projectId));
}

/** Dòng sổ (hoặc nhóm TT-riêng/HĐ-riêng cùng NCC × dự án × ngày) gần ngày nhất có số tiền bằng UNC. */
function tryMatchLedger(t: Target, ledger: readonly LedgerRow[], window: number, same: boolean): { gap: number; rows: LedgerRow[]; group: boolean } | null {
  // Mọi dòng của một nhóm cùng ngày, nên nhóm nằm trọn trong hoặc ngoài cửa sổ: chỉ cần duyệt phần trong cửa sổ.
  const near = ledgerWindow(ledger, t.day, window).filter((x) => eligible(t, x, same));
  let best: { gap: number; rows: LedgerRow[]; group: boolean } | null = null;
  for (const x of near) {
    const gap = Math.abs(x.day - t.day);
    if (matchedBy(t.p.amount, [x]) && (best === null || gap < best.gap)) best = { gap, rows: [x], group: false };
  }
  if (best) return best;
  const groups = new Map<string, LedgerRow[]>();
  for (const x of near) {
    const key = `${x.supplierId}|${x.projectId}|${x.date}`;
    const group = groups.get(key);
    if (group) group.push(x);
    else groups.set(key, [x]);
  }
  for (const rows of groups.values()) {
    const gap = Math.abs(rows[0].day - t.day);
    if (rows.length > 1 && matchedBy(t.p.amount, rows) && (best === null || gap < best.gap)) best = { gap, rows, group: true };
  }
  return best;
}

function oneToOnePass(targets: readonly Target[], ledger: readonly LedgerRow[]): void {
  for (const [window, same] of [[0, true], [3, true], [10, true], [3, false]] as const) {
    for (const t of targets) {
      if (t.match) continue;
      // Chưa rõ công trình: chỉ số tiền lẻ, lệch ≤ 3 ngày, với mọi công trình.
      if (!t.known && (!same || window > 3 || !isOdd(t.p.amount))) continue;
      const hit = tryMatchLedger(t, ledger, window, same);
      if (!hit) continue;
      for (const r of hit.rows) r.used = true;
      const cross = t.known && !same;
      t.match = {
        status: cross ? "recorded_other_project" : "recorded", gap: hit.gap, ledger: hit.rows, cash: null,
        reason: {
          pass: hit.group ? "one_to_one_group" : "one_to_one", window, matchedBy: matchedBy(t.p.amount, hit.rows)!,
          ...(hit.group ? { count: hit.rows.length } : {}),
          ...(cross ? { crossBy: t.related.includes(hit.rows[0].projectId) ? "family" as const : "odd_amount" as const } : {}),
          ...(!t.known ? { crossBy: "unknown_project" as const } : {}),
        },
      };
    }
  }
}

function cashAmountMatches(t: Target, p: CashRow): "bank" | "cash" | null {
  if (t.p.channel !== "cash" && p.bankVnd === t.p.amount) return "bank";
  if (t.p.channel !== "bank" && p.cashVnd === t.p.amount) return "cash";
  return null;
}

function cashPagePass(targets: readonly Target[], cash: readonly CashRow[]): void {
  for (const window of [0, 3, 10]) {
    for (const t of targets) {
      if (t.match || (!t.known && (window > 3 || !isOdd(t.p.amount)))) continue;
      let best: { gap: number; p: CashRow; by: "bank" | "cash" } | null = null;
      for (const p of cash) {
        if (p.used || (t.known && !t.candidates.includes(p.projectId))) continue;
        const gap = Math.abs(p.day - t.day);
        const by = cashAmountMatches(t, p);
        if (by && gap <= window && (best === null || gap < best.gap)) best = { gap, p, by };
      }
      if (!best) continue;
      best.p.used = true;
      t.match = { status: "cash_page_only", gap: best.gap, ledger: null, cash: best.p, reason: { pass: "cash_page", window, matchedBy: best.by } };
    }
  }
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  const ruleSet = prepareRules(input.rules, input.liveProjectIds);
  const payables = [...input.payables].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.row - b.row));
  const scopes = payables.map((p) => inferProject(p.desc, ruleSet));
  const targets: Target[] = [];
  payables.forEach((p, i) => {
    const s = scopes[i];
    if (s.kind !== "in_scope") return;
    targets.push({ p, day: dayNumber(p.date), candidates: s.candidates, related: s.related, known: s.candidates.length > 0, match: null, hints: [] });
  });
  const ledger = mergeLedger(input.erpPayments);
  const cash: CashRow[] = [...input.cashPayments]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id))
    .map((c) => ({ ...c, day: dayNumber(c.date), used: false }));

  oneToOnePass(targets, ledger);
  let comboCapHits = manyToOnePass(targets, ledger);
  comboCapHits += oneToManyPass(targets, ledger);
  cashPagePass(targets, cash);

  return { ...buildResults({ input, payables, scopes, targets, ledger, cash }), skippedRuleIds: ruleSet.skippedRuleIds, comboCapHits };
}
