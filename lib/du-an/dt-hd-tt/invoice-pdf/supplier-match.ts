/**
 * Khớp NCC theo MST trên hóa đơn (không theo tên). Hai phía đều so bằng `normalizeMst`.
 *
 * - Đúng một NCC đang hoạt động khớp chính xác → tự chọn và khóa (chỉ admin đổi được, kèm K13).
 * - Nhiều NCC khớp chính xác → người duyệt chọn một trong số đó.
 * - MST chi nhánh (13 chữ số mà 10 chữ số đầu bằng MST 10 chữ số của NCC, hoặc ngược lại) → các NCC đó là
 *   ứng viên; MST khác nhau nên chọn NCC nào cũng phải xác nhận K13.
 * - Không NCC nào khớp → chọn NCC đang hoạt động bất kỳ; chỉ admin được lưu MST vào NCC chưa có MST.
 *
 * Module thuần: danh sách NCC do server đưa vào (chỉ NCC đang hoạt động).
 */

import { normalizeMst } from "@/lib/import/adapters/du-an-dt-hd-tt/read-mapping-sheets";

export interface SupplierLite {
  id: number;
  name: string;
  taxCode: string | null;
}

export type SupplierMatch =
  | { kind: "exact"; supplierId: number }
  | { kind: "multiple"; candidateIds: number[] }
  | { kind: "branch"; candidateIds: number[] }
  | { kind: "none" };

/** Hai MST dạng chuẩn là trụ sở / chi nhánh của nhau. */
export function isBranchOf(a: string, b: string): boolean {
  if (a.length === 13 && b.length === 10) return a.slice(0, 10) === b;
  if (a.length === 10 && b.length === 13) return b.slice(0, 10) === a;
  return false;
}

/** MST (dạng chuẩn) của NCC; chuỗi rỗng khi NCC chưa có MST. */
export const supplierMst = (s: Pick<SupplierLite, "taxCode">): string => normalizeMst(s.taxCode ?? "");

export function matchSupplierByMst(invoiceTaxCode: string | null, suppliers: readonly SupplierLite[]): SupplierMatch {
  const mst = normalizeMst(invoiceTaxCode ?? "");
  if (!mst) return { kind: "none" };
  const exact = suppliers.filter((s) => supplierMst(s) === mst).map((s) => s.id);
  if (exact.length === 1) return { kind: "exact", supplierId: exact[0] };
  if (exact.length > 1) return { kind: "multiple", candidateIds: exact };
  const branch = suppliers.filter((s) => {
    const own = supplierMst(s);
    return own !== "" && isBranchOf(mst, own);
  });
  if (branch.length > 0) return { kind: "branch", candidateIds: branch.map((s) => s.id) };
  return { kind: "none" };
}

/**
 * NCC người duyệt được chọn. Admin chọn tự do. Người khác: khớp duy nhất → đúng NCC đó (đã khóa); khớp nhiều
 * → một trong số đó; chi nhánh / không khớp → NCC đang hoạt động bất kỳ (MST khác thì K13 bắt xác nhận).
 */
export function isChoiceAllowed(match: SupplierMatch, chosenId: number | null, isAdmin: boolean): boolean {
  if (chosenId === null) return false;
  if (isAdmin) return true;
  if (match.kind === "exact") return chosenId === match.supplierId;
  if (match.kind === "multiple") return match.candidateIds.includes(chosenId);
  return true;
}
