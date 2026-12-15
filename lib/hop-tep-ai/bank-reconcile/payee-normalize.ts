/**
 * Người nhận ("Ông bà") và mã đối tượng của sổ ngân hàng: cách chuẩn hóa để so với bảng gán của chủ, và cách áp các
 * gán ĐÃ LƯU lên từng dòng chi TK 331. Chỉ gán đã lưu có hiệu lực: người nhận trùng tên một NCC chỉ được chọn sẵn ở ô
 * gán (`exactSupplierOf`), không bao giờ tự thành NCC của dòng — tệp có thể do nhân viên tải lên và đã sửa cột "Ông bà".
 *
 * Khóa chống ghi trùng một UNC không dùng các hàm này: đổi cách chuẩn hóa ở đây không được làm đổi khóa đó.
 * Module thuần.
 */

import type { BankPayable } from "./bank-reconcile-types";
import type { PayableParty } from "./reconcile-types";

/** Số gán tối đa của một lần lưu (server kiểm); khu gán chia lần lưu lớn hơn thành nhiều lần. */
export const MAX_MAPPING_ENTRIES = 100;

/** Tên người nhận để so: NFC, gộp khoảng trắng, bỏ dấu câu ở hai đầu, chữ thường — GIỮ DẤU tiếng Việt. */
export function payeeKeyOf(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim().replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, "").toLowerCase();
}

/** Mã đối tượng để so: NFC, bỏ mọi khoảng trắng, chữ hoa. */
export function objectCodeOf(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, "").toUpperCase();
}

/** Id NCC khi đúng một NCC (chưa xóa — nơi gọi chỉ truyền NCC còn sống) có tên chuẩn hóa trùng người nhận; ngược lại null. */
export function exactSupplierOf(payeeKey: string, suppliers: readonly { id: number; name: string }[]): number | null {
  if (payeeKey === "") return null;
  const hits = suppliers.filter((s) => payeeKeyOf(s.name) === payeeKey);
  return hits.length === 1 ? hits[0].id : null;
}

/** Gán người nhận đã lưu, phần bộ khớp cần. */
export interface PayeeMappingRef {
  id: number;
  payeeKey: string;
  outcome: "supplier" | "not_supplier";
  supplierId: number | null;
}

/** Gán mã đối tượng đã lưu, phần bộ khớp cần. */
export interface CodeMappingRef {
  id: number;
  code: string;
  outcome: "project" | "no_project";
  projectId: number | null;
}

export interface MappingRefs {
  payees: readonly PayeeMappingRef[];
  codes: readonly CodeMappingRef[];
}

/**
 * Người nhận và mã của từng dòng chi, theo các gán còn sống. Chỉ dòng có người nhận hoặc mã mới có mặt: tệp không có
 * cột người nhận (sổ tiền gửi cũ) cho bản đồ rỗng, và bộ khớp chạy y như trước.
 */
export function resolveParties(payables: readonly BankPayable[], refs: MappingRefs): Map<number, PayableParty> {
  const byKey = new Map(refs.payees.map((m) => [m.payeeKey, m]));
  const byCode = new Map(refs.codes.map((m) => [m.code, m]));
  const out = new Map<number, PayableParty>();
  for (const p of payables) {
    if (p.payee === null && p.objectCode === null) continue;
    const pm = p.payee === null ? undefined : byKey.get(payeeKeyOf(p.payee));
    const cm = p.objectCode === null ? undefined : byCode.get(objectCodeOf(p.objectCode));
    out.set(p.row, {
      supplierId: pm?.outcome === "supplier" ? pm.supplierId : null,
      payeeMappingId: pm?.id ?? null,
      notSupplier: pm?.outcome === "not_supplier",
      codeProjectId: cm?.outcome === "project" ? cm.projectId : null,
      codeNoProject: cm?.outcome === "no_project",
      codeMapped: cm !== undefined,
    });
  }
  return out;
}

export interface PayeeSummary {
  key: string;
  /** Cách viết đầu tiên gặp trong tệp. */
  label: string;
  count: number;
  amount: number;
}

export interface CodeSummary {
  code: string;
  count: number;
  amount: number;
}

const byAmount = <T extends { amount: number }>(rows: Map<string, T>, label: (x: T) => string): T[] =>
  [...rows.values()].sort((a, b) => b.amount - a.amount || label(a).localeCompare(label(b), "vi"));

/** Người nhận của các dòng chi: số UNC và tổng tiền mỗi người, tổng tiền giảm dần. */
export function payeesOf(payables: readonly BankPayable[]): PayeeSummary[] {
  const out = new Map<string, PayeeSummary>();
  for (const p of payables) {
    if (p.payee === null) continue;
    const key = payeeKeyOf(p.payee);
    if (key === "") continue;
    const s = out.get(key) ?? { key, label: p.payee, count: 0, amount: 0 };
    s.count++;
    s.amount += p.amount;
    out.set(key, s);
  }
  return byAmount(out, (s) => s.label);
}

/** Mã đối tượng của các dòng chi: số UNC và tổng tiền mỗi mã, tổng tiền giảm dần. */
export function codesOf(payables: readonly BankPayable[]): CodeSummary[] {
  const out = new Map<string, CodeSummary>();
  for (const p of payables) {
    if (p.objectCode === null) continue;
    const code = objectCodeOf(p.objectCode);
    if (code === "") continue;
    const s = out.get(code) ?? { code, count: 0, amount: 0 };
    s.count++;
    s.amount += p.amount;
    out.set(code, s);
  }
  return byAmount(out, (s) => s.code);
}

/** Một cặp (mã đối tượng × người nhận) phân biệt của các dòng chi. */
/** Một UNC của cặp: để chủ đọc nội dung chuyển khoản (diễn giải) khi quyết định gán. */
export interface PairItem {
  /** Dòng Excel. */
  row: number;
  date: string;
  voucher: string;
  amount: number;
  desc: string;
}

export interface PairSummary {
  /** Mã đối tượng đã chuẩn hóa; null khi dòng không có mã. */
  code: string | null;
  /** Khóa người nhận; null khi dòng không có người nhận. */
  payeeKey: string | null;
  /** Cách viết người nhận đầu tiên gặp trong tệp (cùng nhãn với `payeesOf`); null khi không có người nhận. */
  payeeLabel: string | null;
  count: number;
  amount: number;
  /** Các UNC của cặp, theo ngày rồi dòng Excel. */
  items: PairItem[];
}

/** Các cặp (mã × người nhận) của các dòng chi: số UNC, tổng tiền và từng UNC mỗi cặp, tổng tiền giảm dần. Dòng không có cả hai bị bỏ. */
export function pairsOf(payables: readonly BankPayable[]): PairSummary[] {
  const labels = new Map<string, string>();
  const out = new Map<string, PairSummary>();
  for (const p of payables) {
    const code = p.objectCode === null ? "" : objectCodeOf(p.objectCode);
    const key = p.payee === null ? "" : payeeKeyOf(p.payee);
    if (code === "" && key === "") continue;
    if (p.payee !== null && key !== "" && !labels.has(key)) labels.set(key, p.payee);
    const id = `${code}\u0000${key}`;
    const s = out.get(id) ?? {
      code: code || null, payeeKey: key || null, payeeLabel: key ? labels.get(key) ?? null : null, count: 0, amount: 0, items: [],
    };
    s.count++;
    s.amount += p.amount;
    s.items.push({ row: p.row, date: p.date, voucher: p.voucher, amount: p.amount, desc: p.desc });
    out.set(id, s);
  }
  for (const s of out.values()) s.items.sort((a, b) => a.date.localeCompare(b.date) || a.row - b.row);
  return byAmount(out, (s) => `${s.code ?? ""} ${s.payeeLabel ?? ""}`);
}
