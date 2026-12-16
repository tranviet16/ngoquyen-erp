/**
 * Bảng "Mã đối tượng → NCC" của khu gán: mỗi mã một dòng.
 *
 *   - mã của một NCC (`single`): mọi người nhận của mã là các cách viết của MỘT công ty → một ô chọn NCC cho cả mã;
 *   - mã dùng chung: có từ hai công ty trở lên, dù một công ty chiếm gần hết tiền → mở ra, chọn NCC theo từng người
 *     nhận. Không bao giờ điền hay tick một NCC cho cả mã chung: khoản của công ty kia sẽ bị ghi nhầm NCC.
 *
 * Gán vẫn lưu theo NGƯỜI NHẬN (`bank_payee_mappings`), nên một người nhận mới xuất hiện dưới mã cũ phải được chủ lưu
 * rồi mới có NCC. Gợi ý ở đây chỉ để điền sẵn ô chọn. Module thuần.
 */

import type { BankPayable } from "./bank-reconcile-types";
import { sameCompanyName, type MatchTier, type SupplierSuggestion } from "./name-similarity";
import { pairsOf, type PairSummary } from "./payee-normalize";

export interface CodeSupplierRow {
  /** Mã đối tượng đã chuẩn hóa; null: các UNC không có mã. */
  code: string | null;
  /** Mã của một NCC: chọn một lần cho cả mã. */
  single: boolean;
  /** Số công ty / người nhận khác nhau, đã gộp các cách viết cùng một tên. */
  payeeCount: number;
  count: number;
  amount: number;
  /** Từng người nhận (từng cách viết) của mã, tổng tiền giảm dần. */
  payees: (PairSummary & { payeeKey: string })[];
  /** UNC có mã mà không có người nhận: không gán được NCC. */
  noPayeeCount: number;
}

/** Gợi ý của một người nhận: theo tên ("exact"…), hay theo mã ("code": các cách viết khác của cùng mã chỉ về một NCC). */
export interface SupplierPrefill extends Omit<SupplierSuggestion, "tier"> {
  tier: MatchTier | "code";
}

export interface CodeSupplierRows {
  rows: CodeSupplierRow[];
  /** Gợi ý theo khóa người nhận; chỉ người nhận chưa gán. */
  prefills: Record<string, SupplierPrefill>;
}

const hasPayee = (p: PairSummary): p is PairSummary & { payeeKey: string } => p.payeeKey !== null;

/** Số công ty khác nhau trong các cách viết người nhận: mỗi nhóm chỉ gồm các tên đôi một cùng một công ty. */
function companyCountOf(labels: readonly string[]): number {
  const groups: string[][] = [];
  for (const label of labels) {
    const group = groups.find((g) => g.every((x) => sameCompanyName(x, label)));
    if (group) group.push(label);
    else groups.push([label]);
  }
  return groups.length;
}

/**
 * @param saved NCC đã gán theo khóa người nhận; null = đã gán "không phải NCC".
 * @param suggestions gợi ý theo tên của người nhận chưa gán.
 */
export function codeSupplierRowsOf(
  payables: readonly BankPayable[], saved: ReadonlyMap<string, number | null>, suggestions: ReadonlyMap<string, SupplierSuggestion>,
): CodeSupplierRows {
  const byCode = new Map<string, PairSummary[]>();
  for (const p of pairsOf(payables)) byCode.set(p.code ?? "", [...(byCode.get(p.code ?? "") ?? []), p]);

  /** Đích đã biết của một người nhận: id NCC, "none" (không phải NCC), hay undefined khi chưa biết. */
  const targetOf = (key: string): number | "none" | undefined =>
    (saved.has(key) ? saved.get(key) ?? "none" : suggestions.get(key)?.supplierId ?? undefined);

  const rows: CodeSupplierRow[] = [];
  const agreed = new Map<string, Set<number>>();
  for (const [code, pairs] of byCode) {
    const payees = pairs.filter(hasPayee);
    const payeeCount = companyCountOf(payees.map((p) => p.payeeLabel ?? p.payeeKey));
    const targets = new Set(payees.map((p) => targetOf(p.payeeKey)).filter((t) => t !== undefined));
    const single = code !== "" && payeeCount === 1 && targets.size <= 1;
    rows.push({
      code: code === "" ? null : code, single, payeeCount, payees,
      count: pairs.reduce((n, p) => n + p.count, 0), amount: pairs.reduce((n, p) => n + p.amount, 0),
      noPayeeCount: pairs.filter((p) => p.payeeKey === null).reduce((n, p) => n + p.count, 0),
    });
    const [target] = targets;
    if (!single || typeof target !== "number") continue;
    for (const p of payees) if (targetOf(p.payeeKey) === undefined) agreed.set(p.payeeKey, (agreed.get(p.payeeKey) ?? new Set<number>()).add(target));
  }

  const prefills: [string, SupplierPrefill][] = [...suggestions].filter(([key]) => !saved.has(key)).map(([key, s]) => {
    // Hai mã chỉ về hai NCC khác nhau thì không đoán.
    const byCodes = [...(agreed.get(key) ?? [])];
    return [key, byCodes.length === 1 ? { tier: "code", supplierId: byCodes[0], alternatives: s.alternatives } : s];
  });
  const open = (r: CodeSupplierRow) => r.payees.some((p) => !saved.has(p.payeeKey));
  rows.sort((a, b) => Number(open(b)) - Number(open(a)) || Number(b.single) - Number(a.single) || b.amount - a.amount || (a.code ?? "").localeCompare(b.code ?? "", "vi"));
  return { rows, prefills: Object.fromEntries(prefills) };
}
