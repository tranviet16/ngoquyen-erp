/**
 * Các phép kiểm số học của bản nháp hóa đơn (K6–K9) và kiểu chung của một mục kiểm. Dung sai tính theo đồng,
 * đúng biên thì qua, vượt biên thì trượt:
 *   K6  từng dòng có SL và đơn giá: |SL × ĐG − thành tiền| ≤ max(1, 0,5 × |SL|)
 *   K7  |Σ thành tiền − Cộng tiền hàng| ≤ 1
 *   K8  từng nhóm thuế suất: |Σ thành tiền × thuế suất − VAT in| ≤ max(1, 0,5 × số dòng);
 *       tổng bảng thuế suất = Tiền thuế ± 1; VAT in trên từng dòng = thành tiền × thuế suất ± 1
 *   K9  |Cộng tiền hàng + Tiền thuế − Tổng thanh toán| ≤ 1
 *
 * Module thuần, dùng được ở client và server.
 */

import type { DraftLine, InvoiceDraft } from "./draft-types";

export type IssueLevel = "block" | "confirm" | "warn";

export interface CheckIssue {
  code: `K${number}`;
  level: IssueLevel;
  message: string;
  /** Mã xác nhận (chỉ mục `confirm`): gắn với giá trị được xác nhận, giá trị đổi thì phải xác nhận lại. */
  ackCode?: string;
}

const EPS = 1e-6;
const fmt = (n: number) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 4 }).format(n);
const within = (diff: number, tol: number) => Math.abs(diff) <= tol + EPS;

export const formatVnd = fmt;

const lineNo = (i: number) => `Dòng ${i + 1}`;

function checkLineProducts(lines: readonly DraftLine[]): CheckIssue[] {
  const out: CheckIssue[] = [];
  lines.forEach((l, i) => {
    if (l.qty === null || l.unitPrice === null || l.amount === null) return;
    const diff = l.qty * l.unitPrice - l.amount;
    if (!within(diff, Math.max(1, 0.5 * Math.abs(l.qty)))) {
      out.push({ code: "K6", level: "block", message: `${lineNo(i)}: SL × đơn giá lệch thành tiền ${fmt(Math.abs(diff))} đ` });
    }
  });
  return out;
}

export const sumAmounts = (lines: readonly DraftLine[]) => lines.reduce((s, l) => s + (l.amount ?? 0), 0);

function checkSubtotal(d: InvoiceDraft): CheckIssue[] {
  if (d.subtotal === null) return [];
  const diff = sumAmounts(d.lines) - d.subtotal;
  return within(diff, 1) ? [] : [{ code: "K7", level: "block", message: `Tổng thành tiền các dòng lệch "Cộng tiền hàng" ${fmt(Math.abs(diff))} đ` }];
}

interface RateGroup {
  pct: number;
  sum: number;
  count: number;
}

/** Nhóm các dòng chịu thuế theo thuế suất (%). */
export function rateGroups(lines: readonly DraftLine[]): Map<number, RateGroup> {
  const groups = new Map<number, RateGroup>();
  for (const l of lines) {
    if (l.vatRate?.kind !== "pct" || l.amount === null) continue;
    const g = groups.get(l.vatRate.pct) ?? { pct: l.vatRate.pct, sum: 0, count: 0 };
    g.sum += l.amount;
    g.count += 1;
    groups.set(l.vatRate.pct, g);
  }
  return groups;
}

function checkVat(d: InvoiceDraft): CheckIssue[] {
  const groups = rateGroups(d.lines);
  const block = (message: string): CheckIssue => ({ code: "K8", level: "block", message });
  // Dòng không in thuế suất nhưng in tiền VAT: cộng nguyên số in.
  const unratedVat = d.lines.reduce((s, l) => s + (l.vatRate === null && l.vatAmount !== null ? l.vatAmount : 0), 0);
  const rows = d.vatBreakdown.filter((r) => r.vat !== null);
  const out: CheckIssue[] = [];
  // VAT in trên dòng (được dùng làm VAT lưu của dòng) phải khớp thành tiền × thuế suất của chính dòng đó.
  d.lines.forEach((l, i) => {
    if (l.vatRate?.kind !== "pct" || l.amount === null || l.vatAmount === null) return;
    const diff = (l.amount * l.vatRate.pct) / 100 - l.vatAmount;
    if (!within(diff, 1)) out.push(block(`${lineNo(i)}: VAT in trên dòng lệch thành tiền × thuế suất ${fmt(Math.abs(diff))} đ`));
  });
  if (rows.length > 0) {
    const seen = new Set<number>();
    for (const r of rows) {
      if (r.rate?.kind !== "pct") continue;
      seen.add(r.rate.pct);
      const g = groups.get(r.rate.pct) ?? { pct: r.rate.pct, sum: 0, count: 0 };
      const diff = (g.sum * g.pct) / 100 - r.vat!;
      if (!within(diff, Math.max(1, 0.5 * g.count))) out.push(block(`Thuế suất ${fmt(g.pct)}%: thành tiền × thuế suất lệch VAT in ${fmt(Math.abs(diff))} đ`));
    }
    for (const g of groups.values()) {
      if (!seen.has(g.pct) && g.sum !== 0) out.push(block(`Thuế suất ${fmt(g.pct)}% có trên dòng nhưng không có trong bảng tổng hợp thuế`));
    }
    if (d.vatTotal !== null) {
      const diff = rows.reduce((s, r) => s + r.vat!, 0) - d.vatTotal;
      if (!within(diff, 1)) out.push(block(`Tổng bảng thuế suất lệch "Tiền thuế" ${fmt(Math.abs(diff))} đ`));
    }
    return out;
  }
  if (d.vatTotal === null) return out;
  let expected = unratedVat;
  let count = 0;
  for (const g of groups.values()) {
    expected += (g.sum * g.pct) / 100;
    count += g.count;
  }
  const diff = expected - d.vatTotal;
  if (!within(diff, Math.max(1, 0.5 * count))) out.push(block(`Thành tiền × thuế suất lệch "Tiền thuế" ${fmt(Math.abs(diff))} đ`));
  return out;
}

function checkGrandTotal(d: InvoiceDraft): CheckIssue[] {
  if (d.subtotal === null || d.vatTotal === null || d.grandTotal === null) return [];
  const diff = d.subtotal + d.vatTotal - d.grandTotal;
  return within(diff, 1) ? [] : [{ code: "K9", level: "block", message: `"Cộng tiền hàng" + "Tiền thuế" lệch "Tổng thanh toán" ${fmt(Math.abs(diff))} đ` }];
}

/** K6–K9 trên bản nháp. */
export function arithmeticIssues(d: InvoiceDraft): CheckIssue[] {
  return [...checkLineProducts(d.lines), ...checkSubtotal(d), ...checkVat(d), ...checkGrandTotal(d)];
}
