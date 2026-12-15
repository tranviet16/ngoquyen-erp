/**
 * Dữ liệu tổng hợp cho test bộ khớp chi ngân hàng: ba dự án (Đông và Tây cùng họ, Nam riêng), quy tắc theo tên khu,
 * NCC đánh số `NCC #n`, số tiền giả. Có bộ sinh ngẫu nhiên có hạt giống cho test tất định và hiệu năng.
 */
import type { BankPayable } from "../bank-reconcile/bank-reconcile-types";
import type { DescriptionRule } from "../bank-reconcile/description-rules";
import { reconcile } from "../bank-reconcile/reconcile-match";
import { NO_BANK_LINKS, type CashPagePayment, type ErpPayment, type ReconcileInput, type ReconcileResult } from "../bank-reconcile/reconcile-types";

export const EAST = 1;
export const WEST = 2;
export const SOUTH = 3;

const projectRule = (id: number, phrase: string, main: number, related: number[] = []): DescriptionRule => ({
  id, position: id, anyPhrases: [phrase], allPhrases: [], excludePhrases: [], outcome: "project", label: null, note: null,
  projects: [{ projectId: main, related: false }, ...related.map((projectId) => ({ projectId, related: true }))],
});

export const RULES: DescriptionRule[] = [
  projectRule(1, "khu đông", EAST, [WEST]),
  projectRule(2, "khu tây", WEST, [EAST]),
  projectRule(3, "khu nam", SOUTH),
];

let excelRow = 10;
/** Một UNC trả NCC; `where` là tên khu trong diễn giải ("" = chưa rõ công trình). */
export function unc(date: string, amount: number, where = "khu đông", over: Partial<BankPayable> = {}): BankPayable {
  excelRow++;
  return { row: excelRow, date, voucher: `UNC${excelRow}`, channel: "bank", tk: "33105", amount, desc: `Trả tiền vật tư NCC #1 ${where}`.trim(), payee: null, objectCode: null, ...over };
}

export const erp = (id: number, date: string, projectId: number, tt: number, hd = tt, supplierId = 1): ErpPayment => ({
  id, date, projectId, supplierId, entityId: 1, tt, hd,
});

export const cashPage = (id: number, date: string, projectId: number, bankVnd: number, cashVnd = 0): CashPagePayment => ({
  id, date, projectId, bankVnd, cashVnd,
});

export function run(
  payables: BankPayable[], erpPayments: ErpPayment[], cashPayments: CashPagePayment[] = [], over: Partial<ReconcileInput> = {},
): ReconcileResult {
  return reconcile({
    payables, parties: new Map(), bankLinks: NO_BANK_LINKS, rules: RULES, liveProjectIds: new Set([EAST, WEST, SOUTH]), erpPayments, cashPayments,
    cutoff: "2026-06-30", period: { from: "2026-01-01", to: "2026-06-30" }, reverseEnabled: true, ...over,
  });
}

export const rowOf = (res: ReconcileResult, p: BankPayable) => res.rows.find((r) => r.payable.row === p.row)!;

/** Bộ sinh số giả tất định (LCG). */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export function shuffle<T>(items: readonly T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const AREAS = ["khu an", "khu bình", "khu cát", "khu dương", "khu hòa", "khu khánh", "khu lâm", "khu minh"];

/** Bộ quy tắc của dữ liệu sinh: một quy tắc mỗi khu; khu 1–2 và 3–4 cùng họ. */
export const GENERATED_RULES: DescriptionRule[] = AREAS.map((phrase, i) => {
  const id = i + 1;
  const sibling = id <= 4 ? (id % 2 === 1 ? id + 1 : id - 1) : null;
  return projectRule(id, phrase, id, sibling ? [sibling] : []);
});

const isoDay = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);

/** Dữ liệu ngẫu nhiên giống thực tế: phần lớn dòng sổ là bản sao lệch ngày của UNC, phần còn lại ngẫu nhiên. */
export function generated(nUnc: number, nErp: number, seed: number): ReconcileInput {
  const rand = seeded(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const amount = () => (rand() < 0.3 ? int(1, 200) * 1_000_000 : int(1, 200) * 1_000_000 + int(1, 999) * 1_000);
  const payables: BankPayable[] = Array.from({ length: nUnc }, (_, i) => {
    const area = int(0, AREAS.length - 1);
    const roll = rand();
    const desc = roll < 0.05 ? "Nộp tiền điện tháng" : roll < 0.15 ? `Trả tiền vật tư NCC #${int(1, 50)}` : `Trả tiền vật tư ${AREAS[area]} NCC #${int(1, 50)}`;
    return { row: 10 + i, date: isoDay(int(0, 330)), voucher: `UNC${i}`, channel: rand() < 0.9 ? "bank" : "cash", tk: "33105", amount: amount(), desc, payee: null, objectCode: null };
  });
  const erpPayments: ErpPayment[] = Array.from({ length: nErp }, (_, i) => {
    const src = rand() < 0.6 ? payables[int(0, nUnc - 1)] : null;
    const projectId = int(1, AREAS.length);
    const date = src ? isoDay(Math.min(340, Math.max(0, (Date.parse(src.date) - Date.UTC(2026, 0, 1)) / 86_400_000 + int(-2, 12)))) : isoDay(int(0, 330));
    const a = src?.amount ?? amount();
    return { id: 1000 + i, date, projectId, supplierId: int(1, 50), entityId: 1, tt: a, hd: rand() < 0.2 ? Math.round(a * 1.1) : a };
  });
  const cashPayments: CashPagePayment[] = Array.from({ length: Math.ceil(nErp / 10) }, (_, i) => ({
    id: 5000 + i, date: isoDay(int(0, 330)), projectId: int(1, AREAS.length), bankVnd: rand() < 0.7 ? amount() : 0, cashVnd: rand() < 0.5 ? amount() : 0,
  }));
  return {
    payables, parties: new Map(), bankLinks: NO_BANK_LINKS, rules: GENERATED_RULES, liveProjectIds: new Set(AREAS.map((_, i) => i + 1)), erpPayments, cashPayments,
    cutoff: "2026-11-15", period: { from: "2026-01-01", to: "2026-11-30" }, reverseEnabled: true,
  };
}
