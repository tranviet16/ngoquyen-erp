/**
 * Bản nháp đã duyệt → dữ liệu dòng Sổ hóa đơn (dạng `InvoiceLineInput` của đường nhập tay). `projectId` và
 * `supplierId` do server truyền vào (lấy từ dòng PDF và NCC đã khóa), không lấy từ payload.
 *
 * VAT từng dòng: dùng số in trên dòng nếu có, không thì làm tròn nửa lên (đến đồng) thành tiền × thuế suất.
 * Phần chênh của mỗi nhóm thuế suất dồn vào dòng có |thành tiền| lớn nhất của nhóm, rồi phần chênh còn lại so
 * với "Tiền thuế" in dồn vào dòng chịu thuế lớn nhất — tổng VAT lưu bằng đúng số in. `amountVnd` và `vatVnd`
 * luôn truyền tường minh.
 *
 * Dấu: hóa đơn điều chỉnh giảm (tổng in dương) → đổi dấu SL, thành tiền và VAT; đơn giá giữ dương.
 * Module thuần (chỉ import kiểu từ entry-schemas).
 */

import type { InvoiceLineInput } from "../entry-schemas";
import type { ReferencedInvoice } from "./extraction-schema";
import { CONFIRMED_KIND_LABEL, type ConfirmedKind, type InvoiceDraft } from "./draft-types";

/** Làm tròn nửa lên (xa 0) đến đồng. */
const roundDong = (x: number) => Math.sign(x) * Math.round(Math.abs(x));
const round2 = (x: number) => Math.round(x * 100) / 100;

function largestIndex(indices: readonly number[], d: InvoiceDraft): number {
  return indices.reduce((best, i) => (Math.abs(d.lines[i].amount ?? 0) > Math.abs(d.lines[best].amount ?? 0) ? i : best), indices[0]);
}

/** Tiền VAT (theo dấu như in) của từng dòng nháp, tổng bằng "Tiền thuế" in khi có thể. */
export function allocateVat(d: InvoiceDraft): number[] {
  const vat = d.lines.map((l) => {
    if (l.vatAmount !== null) return l.vatAmount;
    if (l.vatRate?.kind === "pct" && l.amount !== null) return roundDong((l.amount * l.vatRate.pct) / 100);
    return 0;
  });
  const groups = new Map<number, number[]>();
  d.lines.forEach((l, i) => {
    if (l.vatRate?.kind === "pct") groups.set(l.vatRate.pct, [...(groups.get(l.vatRate.pct) ?? []), i]);
  });
  const rows = d.vatBreakdown.filter((r) => r.rate?.kind === "pct" && r.vat !== null);
  for (const [pct, idx] of groups) {
    const row = rows.find((r) => r.rate?.kind === "pct" && r.rate.pct === pct);
    const target = row ? row.vat : rows.length === 0 && groups.size === 1 ? d.vatTotal : null;
    if (target === null) continue;
    const residual = target - idx.reduce((s, i) => s + vat[i], 0);
    vat[largestIndex(idx, d)] += residual;
  }
  const absorbing = d.lines.map((l, i) => (l.vatRate?.kind === "pct" || l.vatAmount !== null ? i : -1)).filter((i) => i >= 0);
  if (d.vatTotal !== null && absorbing.length > 0) {
    const residual = d.vatTotal - vat.reduce((s, v) => s + v, 0);
    if (Math.abs(residual) > 1e-9) vat[largestIndex(absorbing, d)] += residual;
  }
  return vat.map(round2);
}

/** Ghi chú trên dòng của hóa đơn điều chỉnh / thay thế: nêu hóa đơn gốc. */
export function adjustmentNote(kind: ConfirmedKind, ref: ReferencedInvoice | null): string | null {
  if (kind === "goc") return null;
  const label = CONFIRMED_KIND_LABEL[kind];
  if (!ref || (!ref.symbol && !ref.number)) return `${label} (không rõ hóa đơn gốc)`;
  const parts = [ref.symbol ? `ký hiệu ${[ref.formNo, ref.symbol].filter(Boolean).join("")}` : "", ref.number ? `số ${ref.number}` : "", ref.dateText ? `ngày ${ref.dateText}` : ""];
  return `${label} cho HĐ ${parts.filter(Boolean).join(" ")}`;
}

export interface LedgerLineContext {
  projectId: number;
  supplierId: number;
  confirmedKind: ConfirmedKind;
  referenced: ReferencedInvoice | null;
}

/** Dấu áp cho cả hóa đơn: điều chỉnh giảm in số dương → âm. */
export const ledgerSign = (d: InvoiceDraft, kind: ConfirmedKind): 1 | -1 => (kind === "dieu_chinh_giam" && (d.grandTotal ?? 0) > 0 ? -1 : 1);

export function toLedgerLineInputs(d: InvoiceDraft, ctx: LedgerLineContext): InvoiceLineInput[] {
  const vat = allocateVat(d);
  const sign = ledgerSign(d, ctx.confirmedKind);
  const flip = (v: number) => (v === 0 ? 0 : sign * v);
  const note = adjustmentNote(ctx.confirmedKind, ctx.referenced);
  return d.lines.map((l, i) => ({
    projectId: ctx.projectId,
    supplierId: ctx.supplierId,
    invoiceNo: d.invoiceNo,
    invoiceDate: d.invoiceDate,
    itemName: l.itemName,
    unit: l.unit,
    qty: l.qty === null ? null : flip(l.qty),
    unitPrice: l.unitPrice,
    amountVnd: flip(l.amount ?? 0),
    vatPct: l.vatRate?.kind === "pct" ? l.vatRate.pct / 100 : null,
    vatVnd: flip(vat[i]),
    note,
  }));
}
