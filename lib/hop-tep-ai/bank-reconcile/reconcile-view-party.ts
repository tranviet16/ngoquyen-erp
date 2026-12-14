/**
 * Phần người nhận / NCC / mã đối tượng của trang "Đối chiếu chi NCC" và bản Excel (chỉ khi tệp có cột người nhận):
 * chữ của các cột, nhóm dòng chưa ghi nhận theo NCC, và số UNC chưa có NCC / chưa rõ công trình. Module thuần.
 */

import { objectCodeOf } from "./payee-normalize";
import type { NameRef } from "./reconcile-report-types";
import type { PayableResult } from "./reconcile-types";
import { nameOf, type CountAmount } from "./reconcile-view";

export const NO_SUPPLIER_LABEL = "Chưa gán NCC";

/** Cột "NCC" theo gán người nhận: tên NCC, "Không phải NCC", "Chưa gán NCC", hay "—" khi dòng không có người nhận. */
export function supplierText(r: PayableResult, suppliers: Readonly<Record<number, NameRef>>): string {
  if (r.supplierId !== null) return nameOf(r.supplierId, suppliers, "NCC");
  if (r.payeeMappingId !== null) return "Không phải NCC";
  return r.payable.payee === null ? "—" : NO_SUPPLIER_LABEL;
}

/** Cột "Mã": mã đối tượng của dòng, kèm "(mã chưa gán)" khi chủ chưa gán mã đó. */
export function codeText(r: PayableResult, mappedCodes: ReadonlySet<string>): string {
  const code = r.payable.objectCode;
  if (code === null) return "—";
  return mappedCodes.has(objectCodeOf(code)) ? code : `${code} (mã chưa gán)`;
}

export const mappedCodesOf = (mapping: { codes: readonly { code: string }[] } | null): Set<string> =>
  new Set(mapping?.codes.map((c) => c.code) ?? []);

export interface SupplierGroup {
  key: string;
  supplierId: number | null;
  label: string;
  rows: PayableResult[];
  amount: number;
}

/** Nhóm dòng theo NCC đã gán (tên A→Z); nhóm "Chưa gán NCC" xếp cuối. */
export function groupBySupplier(rows: readonly PayableResult[], suppliers: Readonly<Record<number, NameRef>>): SupplierGroup[] {
  const groups = new Map<string, SupplierGroup>();
  for (const r of rows) {
    const key = r.supplierId === null ? "none" : String(r.supplierId);
    const g = groups.get(key) ?? {
      key, supplierId: r.supplierId, label: r.supplierId === null ? NO_SUPPLIER_LABEL : nameOf(r.supplierId, suppliers, "NCC"), rows: [], amount: 0,
    };
    g.rows.push(r);
    g.amount += r.payable.amount;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) =>
    a.key === "none" ? 1 : b.key === "none" ? -1 : a.label.localeCompare(b.label, "vi") || (a.supplierId ?? 0) - (b.supplierId ?? 0));
}

const inScope = (r: PayableResult) => r.status !== "out_of_scope" && r.status !== "unclassified";

/** UNC trong phạm vi chưa có NCC (theo gán) và chưa rõ công trình. */
export function partyCounts(rows: readonly PayableResult[]): { noSupplier: CountAmount; unknownProject: CountAmount } {
  const noSupplier = { count: 0, amount: 0 };
  const unknownProject = { count: 0, amount: 0 };
  for (const r of rows) {
    if (!inScope(r)) continue;
    if (r.supplierId === null) {
      noSupplier.count++;
      noSupplier.amount += r.payable.amount;
    }
    if (r.candidates.length === 0) {
      unknownProject.count++;
      unknownProject.amount += r.payable.amount;
    }
  }
  return { noSupplier, unknownProject };
}
