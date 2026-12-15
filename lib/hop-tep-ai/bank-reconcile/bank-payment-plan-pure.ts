/**
 * Phần thuần của kế hoạch ghi thanh toán NCC từ báo cáo đối chiếu sổ ngân hàng: hằng số, mã lý do chặn / cảnh báo,
 * công trình của một UNC, phía TT/HĐ, các phép so trùng (cùng NCC cùng số tiền, NCC khác cùng công trình, bút toán
 * đảo), mã băm của kế hoạch, và so danh sách xác nhận / ghi đè với danh sách máy chủ tính lại.
 *
 * Máy chủ (`bank-payment-plan.ts`) nạp dữ liệu rồi gọi các hàm ở đây; lúc "Ghi" tính lại y như lúc xem trước, nên mã
 * băm khác nhau nghĩa là số liệu đã đổi. Module thuần (server: dùng `node:crypto`).
 */

import { createHash } from "node:crypto";
import type { BankCounterEntry } from "./bank-reconcile-types";
import { codeNormOf, payeeNormOf } from "./bank-payment-key";
import type { PayableParty, PayableResult, PaymentSide } from "./reconcile-types";
import type { Acknowledgement, OverridePeriod, PlanLine, BlockedLine } from "./bank-payment-labels";

export * from "./bank-payment-labels";

/** Dòng `thanh_toan` sinh từ đợt thanh toán đã đóng, cùng NCC × công trình, lệch ≤ ngần này ngày: chặn. */
export const ROUND_WINDOW_DAYS = 35;
/** Cùng NCC có `thanh_toan` cùng số tiền, lệch ≤ ngần này ngày (mọi công trình): chặn. */
export const SAME_SUPPLIER_WINDOW_DAYS = 10;
/** Cùng công trình có `thanh_toan` của NCC khác cùng số tiền, lệch ≤ ngần này ngày: chặn. */
export const OTHER_SUPPLIER_WINDOW_DAYS = 3;
/** Hoàn tiền / bút toán đảo cùng số tiền trong tệp, lệch ≤ ngần này ngày: chặn. */
export const COUNTER_WINDOW_DAYS = 35;
/** Sổ nhân công có `thanh_toan` cùng số tiền, lệch ≤ ngần này ngày: cảnh báo. */
export const LABOR_WINDOW_DAYS = 10;


const DAY_MS = 86_400_000;
export const dayDiff = (a: string, b: string): number => Math.round(Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS);

/**
 * Công trình ghi của một UNC: chủ chọn ở dòng → mã đối tượng đã gán → quy tắc diễn giải cho đúng một công trình. Mã và
 * quy tắc mâu thuẫn, hay quy tắc cho nhiều công trình mà không có mã, thì phải chọn.
 */
export function projectOfLine(
  chosen: number | null, row: Pick<PayableResult, "candidates" | "projectConflict">, party: PayableParty | undefined,
): { projectId: number; from: PlanLine["projectFrom"] } | null {
  if (chosen !== null) return { projectId: chosen, from: "chosen" };
  if (row.projectConflict) return null;
  if (party?.codeProjectId != null) return { projectId: party.codeProjectId, from: "code" };
  return row.candidates.length === 1 ? { projectId: row.candidates[0], from: "rule" } : null;
}

/** Số tiền TT / HĐ của dòng sổ theo phía. */
export function amountsOfSide(side: PaymentSide, amount: number): { tt: number; hd: number } {
  if (side === "tt") return { tt: amount, hd: 0 };
  if (side === "hd") return { tt: 0, hd: amount };
  return { tt: amount, hd: amount };
}

/** Một dòng `thanh_toan` vật tư (chưa xóa) để so trùng. */
export interface PaymentRow {
  id: number;
  date: string;
  supplierId: number;
  projectId: number;
  tt: number;
  hd: number;
  /** Sinh từ đợt thanh toán đã đóng. */
  fromRound: boolean;
}

const sameAmount = (x: Pick<PaymentRow, "tt" | "hd">, amount: number) => x.tt === amount || x.hd === amount;

/**
 * Dòng sổ làm UNC này bị chặn vì có thể đã ghi theo đường khác, trừ các dòng đã được UNC nào của tệp dùng (khớp hay
 * liên kết): cùng NCC cùng số tiền ±10 ngày (mọi công trình), và NCC khác cùng công trình cùng số tiền ±3 ngày.
 */
export function amountConflicts(
  line: Pick<PlanLine, "date" | "amount" | "supplierId" | "projectId">, rows: readonly PaymentRow[], used: ReadonlySet<number>,
): { sameSupplier: PaymentRow[]; otherSupplier: PaymentRow[] } {
  const open = rows.filter((x) => !used.has(x.id) && sameAmount(x, line.amount));
  return {
    sameSupplier: open.filter((x) => x.supplierId === line.supplierId && dayDiff(x.date, line.date) <= SAME_SUPPLIER_WINDOW_DAYS),
    otherSupplier: open.filter((x) => x.supplierId !== line.supplierId && x.projectId === line.projectId && dayDiff(x.date, line.date) <= OTHER_SUPPLIER_WINDOW_DAYS),
  };
}

/** Dòng sinh từ đợt thanh toán đã đóng, cùng NCC × công trình, lệch ≤ 35 ngày. */
export const roundRowsNear = (line: Pick<PlanLine, "date" | "supplierId" | "projectId">, rows: readonly PaymentRow[]): PaymentRow[] =>
  rows.filter((x) => x.fromRound && x.supplierId === line.supplierId && x.projectId === line.projectId && dayDiff(x.date, line.date) <= ROUND_WINDOW_DAYS);

/** Hoàn tiền / bút toán đảo trong tệp cùng số tiền, cùng người nhận hoặc cùng mã, lệch ≤ 35 ngày. */
export function counterConflicts(
  p: { date: string; amount: number; payee: string | null; objectCode: string | null }, entries: readonly BankCounterEntry[],
): BankCounterEntry[] {
  const payee = payeeNormOf(p.payee);
  const code = codeNormOf(p.objectCode);
  return entries.filter((e) => e.amount === p.amount && dayDiff(e.date, p.date) <= COUNTER_WINDOW_DAYS
    && ((payee !== "" && payeeNormOf(e.payee) === payee) || (code !== "" && codeNormOf(e.objectCode) === code)));
}

/** Danh sách xác nhận máy chủ đòi: mọi cảnh báo của mọi dòng sẽ ghi. */
export const requiredAcknowledgements = (lines: readonly PlanLine[]): Acknowledgement[] =>
  lines.flatMap((l) => l.warnings.map((w) => ({ bankKey: l.bankKey, warningCode: w.code })));

const ackKey = (a: Acknowledgement<string>) => `${a.bankKey}\u0000${a.warningCode}`;
const overrideKey = (o: Pick<OverridePeriod, "supplierId" | "projectId" | "periodId">) => `${o.supplierId}|${o.projectId}|${o.periodId}`;

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((k) => y.has(k)) && a.length === x.size && b.length === y.size;
}

/** Danh sách xác nhận gửi lên bằng đúng (không thiếu, không thừa, không lặp) danh sách máy chủ tính lại. */
export const acknowledgementsMatch = <C extends string>(sent: readonly Acknowledgement<C>[], required: readonly Acknowledgement<C>[]): boolean =>
  sameSet(sent.map(ackKey), required.map(ackKey));

/** Danh sách kỳ ghi đè gửi lên bằng đúng danh sách máy chủ tính lại. */
export const overridesMatch = (
  sent: readonly Pick<OverridePeriod, "supplierId" | "projectId" | "periodId">[], required: readonly OverridePeriod[],
): boolean => sameSet(sent.map(overrideKey), required.map(overrideKey));

/** sha256 hex của một giá trị JSON (thứ tự khóa do người gọi cố định). */
export const digestOf = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");

const byKey = (a: { bankKey: string }, b: { bankKey: string }) => (a.bankKey < b.bankKey ? -1 : a.bankKey > b.bankKey ? 1 : 0);

/** Mã băm của kế hoạch đã chuẩn hóa (sắp theo khóa), để lúc ghi biết số liệu còn y như lúc xem trước. */
export function planDigest(parts: { lines: readonly PlanLine[]; blocked: readonly BlockedLine[]; overrides: readonly OverridePeriod[]; extra?: unknown }): string {
  const lines = [...parts.lines].sort(byKey).map((l) => [
    l.bankKey, l.supplierId, l.payeeMappingId, l.projectId, l.projectFrom, l.entityId, l.side, l.date, l.amount, l.signed,
    l.warnings.map((w) => `${w.code}:${w.detail}`).sort(),
  ]);
  const blocked = [...parts.blocked].sort(byKey).map((b) => [b.bankKey, b.reasons.map((r) => r.code).sort()]);
  const overrides = [...parts.overrides].map(overrideKey).sort();
  return digestOf({ lines, blocked, overrides, extra: parts.extra ?? null });
}

export const isDigest = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
