/**
 * Sort cột của ba bảng trên màn DT-TT (dt-tt-screen.tsx). Bản in (`DtTtView`, cùng khung `ReportTable`) không đi
 * qua đây nên giữ thứ tự báo cáo.
 *   - Phần I (nhóm vật tư chính → dòng dự toán): cột tiền (giá trị DT / TT, chênh, do KL, do đơn giá) xếp nhóm theo
 *     tổng nhóm và dòng trong nhóm. Cột chữ (Vật tư, ĐVT), KL và đơn giá giữ nhóm đứng yên, chỉ xếp dòng trong
 *     nhóm: cộng KL khác ĐVT hay cộng đơn giá không ra một "tổng nhóm" có nghĩa (như cột tỷ lệ L của HĐ-TT).
 *   - Phần II (A NCC, B tổ nhân công, C khoản khác): khối theo mẫu của đội, có dòng "Cộng A / B / C" và "TỔNG A + B"
 *     nằm giữa các khối, nên khối giữ chỗ ở mọi cột; đầu mối xếp trong khối của nó.
 *   - Phần III (cấp chi phí): dòng cộng (T, GT, G, Gxd) và dòng đơn (TN, VAT) đứng yên; chỉ các dòng chi tiết của cùng
 *     một khoản cộng (VL / NC / MTC; chi phí chung / nhà tạm / KL không xác định) đổi chỗ với nhau.
 * Accessor trả giá trị gốc (số chưa format; null là ô trống, xếp cuối cả hai chiều); so sánh và xếp nhóm do engine
 * chung (`stableSemanticSort`, `sortGroupedRows`) lo. Dòng tổng không đi qua đây. Module thuần, an toàn cho bundle client.
 */

import type { DtTtReport, PhanIGroup, PhanIIRow, PhanIRow } from "@/lib/du-an/dt-hd-tt/dt-tt-report";
import { phanIIIDiff } from "@/lib/du-an/dt-hd-tt/overview";
import type { PhanIIIRow } from "@/lib/du-an/dt-hd-tt/phan-iii";
import { sortGroupedRows, type GroupOrder, type GroupSortColumn } from "@/lib/table/group-sort";
import { stableSemanticSort, type SemanticKind } from "@/lib/table/semantic-compare";
import type { SortSelection } from "@/lib/table/sort-state";

/** Một cột của bảng màn hình: khóa sort, nhãn đầu cột, accessor + kind. */
export interface DtTtColumn<T, S extends GroupSortColumn<T> = GroupSortColumn<T>> {
  id: string;
  label: string;
  sort: S;
}

/** Cột Phần I, kèm cách nhóm vật tư phản ứng khi sort cột này. */
export interface PhanISortColumn extends GroupSortColumn<PhanIRow> {
  groupOrder: GroupOrder;
}

const phanI = (id: string, label: string, accessor: (row: PhanIRow) => unknown, kind: SemanticKind, groupOrder: GroupOrder): DtTtColumn<PhanIRow, PhanISortColumn> => ({
  id, label, sort: { accessor, kind, groupOrder },
});
const flat = <T>(id: string, label: string, accessor: (row: T) => unknown, kind: SemanticKind): DtTtColumn<T> => ({ id, label, sort: { accessor, kind } });
const bySortId = <T, S extends GroupSortColumn<T>>(columns: readonly DtTtColumn<T, S>[]): Readonly<Record<string, S>> =>
  Object.fromEntries(columns.map((c) => [c.id, c.sort]));

/** Phần I theo thứ tự đầu cột (cùng nhãn với bản in). */
export const PHAN_I_COLUMNS: readonly DtTtColumn<PhanIRow, PhanISortColumn>[] = [
  phanI("label", "Vật tư", (r) => r.label, "text", "fixed"),
  phanI("unit", "ĐVT", (r) => r.unit, "text", "fixed"),
  phanI("qtyDt", "KL dự toán", (r) => r.qtyDt, "number", "fixed"),
  phanI("qtyTt", "KL thực nhận", (r) => r.qtyTt, "number", "fixed"),
  phanI("priceDt", "Đơn giá DT", (r) => r.priceDt, "currency", "fixed"),
  phanI("priceTt", "Đơn giá TT (chưa VAT)", (r) => r.priceTt, "currency", "fixed"),
  phanI("valueDt", "Giá trị DT", (r) => r.valueDt, "currency", "by-aggregate"),
  phanI("valueTtExVat", "Giá trị TT (chưa VAT)", (r) => r.valueTtExVat, "currency", "by-aggregate"),
  phanI("diff", "Chênh DT − TT", (r) => r.diff, "currency", "by-aggregate"),
  phanI("diffByQty", "Do KL", (r) => r.diffByQty, "currency", "by-aggregate"),
  phanI("diffByPrice", "Do đơn giá", (r) => r.diffByPrice, "currency", "by-aggregate"),
];
export const PHAN_I_SORT_COLUMNS = bySortId(PHAN_I_COLUMNS);

export const PHAN_II_COLUMNS: readonly DtTtColumn<PhanIIRow>[] = [
  flat<PhanIIRow>("name", "Đầu mối", (r) => r.name, "text"),
  flat<PhanIIRow>("dtExVat", "Dự toán chưa VAT", (r) => r.dtExVat, "currency"),
  flat<PhanIIRow>("dtInclVat", "Dự toán gồm VAT", (r) => r.dtInclVat, "currency"),
  flat<PhanIIRow>("actual", "Thực tế gồm VAT", (r) => r.actual, "currency"),
  flat<PhanIIRow>("diff", "Chênh DT − TT", (r) => r.diff, "currency"),
];
export const PHAN_II_SORT_COLUMNS = bySortId(PHAN_II_COLUMNS);

export const PHAN_III_COLUMNS: readonly DtTtColumn<PhanIIIRow>[] = [
  flat<PhanIIIRow>("label", "Khoản mục chi phí", (r) => r.label, "text"),
  flat<PhanIIIRow>("rate", "Tỷ lệ", (r) => r.rate, "number"),
  flat<PhanIIIRow>("estimate", "Dự toán", (r) => r.estimate, "currency"),
  flat<PhanIIIRow>("actual", "Thực tế", (r) => r.actual, "currency"),
  // Cùng phép tính với ô (và bản in): trống khi chưa có thực tế.
  flat<PhanIIIRow>("diff", "Chênh DT − TT", phanIIIDiff, "currency"),
];
export const PHAN_III_SORT_COLUMNS = bySortId(PHAN_III_COLUMNS);

/**
 * Khối của từng dòng Phần III. Dòng chi tiết chung khối với các dòng cùng cộng vào một dòng cộng; dòng cộng và dòng
 * đơn là khối riêng, nên ở thứ tự nhóm cố định chúng không bao giờ đổi chỗ.
 */
const PHAN_III_BLOCK: Readonly<Record<PhanIIIRow["key"], string>> = {
  vl: "direct-items", nc: "direct-items", mtc: "direct-items", direct: "direct",
  general: "indirect-items", tempHousing: "indirect-items", unmeasured: "indirect-items", indirect: "indirect",
  income: "income", beforeTax: "beforeTax", vat: "vat", total: "total",
};

/** Nhóm Phần I theo thứ tự hiện; mỗi nhóm giữ khóa / tên / tổng, chỉ thay mảng dòng. `default` trả đúng mảng vào. */
export function sortPhanIGroups(groups: readonly PhanIGroup[], sort: SortSelection): readonly PhanIGroup[] {
  if (sort.mode === "default") return groups;
  const col = PHAN_I_SORT_COLUMNS[sort.col];
  if (col === undefined) return groups;

  const groupOf = new Map<PhanIRow, PhanIGroup>();
  for (const g of groups) for (const r of g.rows) groupOf.set(r, g);
  const sorted = sortGroupedRows(
    groups.flatMap((g) => g.rows),
    { groupPath: (r) => [String(groupOf.get(r)?.groupCodeId)], column: col, mode: sort.mode, groupOrder: col.groupOrder },
  );

  const regrouped = new Map<PhanIGroup, PhanIRow[]>();
  for (const r of sorted) {
    const g = groupOf.get(r);
    if (g === undefined) continue;
    const rows = regrouped.get(g);
    if (rows) rows.push(r);
    else regrouped.set(g, [r]);
  }
  // Nhóm không có dòng (báo cáo hiện không tạo) không có gì để xếp: giữ lại ở cuối thay vì làm mất nhóm.
  const empty = groups.filter((g) => !regrouped.has(g));
  return [...[...regrouped].map(([g, rows]) => ({ ...g, rows })), ...empty];
}

/** Phần II với đầu mối mỗi khối A / B / C đã xếp; khối và mọi tổng giữ nguyên. `default` trả đúng đối tượng vào. */
export function sortPhanII(phanII: DtTtReport["phanII"], sort: SortSelection): DtTtReport["phanII"] {
  if (sort.mode === "default") return phanII;
  const col = PHAN_II_SORT_COLUMNS[sort.col];
  if (col === undefined) return phanII;
  const mode = sort.mode;
  const inBlock = (rows: readonly PhanIIRow[]) => stableSemanticSort(rows, col.accessor, mode, col.kind);
  return { ...phanII, a: inBlock(phanII.a), b: inBlock(phanII.b), c: inBlock(phanII.c) };
}

/** Dòng Phần III theo thứ tự hiện: chỉ dòng chi tiết trong cùng khoản cộng đổi chỗ. `default` trả đúng mảng vào. */
export function sortPhanIIIRows(rows: readonly PhanIIIRow[], sort: SortSelection): readonly PhanIIIRow[] {
  if (sort.mode === "default") return rows;
  const col = PHAN_III_SORT_COLUMNS[sort.col];
  if (col === undefined) return rows;
  return sortGroupedRows(rows, { groupPath: (r) => [PHAN_III_BLOCK[r.key]], column: col, mode: sort.mode, groupOrder: "fixed" });
}
