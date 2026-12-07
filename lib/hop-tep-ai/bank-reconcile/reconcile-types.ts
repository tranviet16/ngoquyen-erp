/**
 * Đầu vào và kết quả của bộ khớp thuần (chi ngân hàng TK 331 ↔ thanh toán NCC trong ERP). Mọi tham chiếu là id
 * (dự án, NCC, Chủ thể, dòng sổ); tên do tầng dữ liệu gắn sau. Ngày là chuỗi `YYYY-MM-DD` (ngày nghiệp vụ), tiền là
 * VND nguyên. Module thuần.
 */

import type { BankPayable } from "./bank-reconcile-types";
import type { DescriptionRule } from "./description-rules";

/** Một dòng `thanh_toan` của sổ công nợ vật tư (chưa xóa). */
export interface ErpPayment {
  id: number;
  date: string;
  projectId: number;
  supplierId: number;
  entityId: number;
  tt: number;
  hd: number;
}

/** Một dòng của trang Chi tiền Dự án có ngày và có tiền. */
export interface CashPagePayment {
  id: number;
  date: string;
  projectId: number;
  bankVnd: number;
  cashVnd: number;
}

export interface ReconcileInput {
  payables: readonly BankPayable[];
  rules: readonly DescriptionRule[];
  /** Dự án chưa xóa mềm (mọi trạng thái). */
  liveProjectIds: ReadonlySet<number>;
  erpPayments: readonly ErpPayment[];
  cashPayments: readonly CashPagePayment[];
  /** Ngày cắt: UNC sau ngày này mà chưa khớp là "Sau ngày dữ liệu ERP". */
  cutoff: string;
  /** Kỳ của chiều ngược (khoản ERP chưa dùng có ngày trong kỳ). */
  period: { from: string; to: string } | null;
  reverseEnabled: boolean;
}

export type PayableStatus =
  | "recorded"
  | "recorded_other_project"
  | "recorded_grouped"
  | "recorded_split"
  | "cash_page_only"
  | "missing"
  | "after_cutoff"
  | "out_of_scope"
  | "unclassified";

/** Lượt đã khớp dòng: 1:1, 1:1 với nhóm TT-riêng/HĐ-riêng, nhiều UNC → 1 dòng, 1 UNC → nhiều dòng, Chi tiền Dự án. */
export type MatchPass = "one_to_one" | "one_to_one_group" | "many_to_one" | "one_to_many" | "cash_page";

export interface MatchReason {
  pass: MatchPass;
  /** Cửa sổ ngày của lượt (0, 3, 10, 35). */
  window: number;
  /** Số tiền UNC (hoặc tổng) bằng TT hay HĐ của dòng sổ; với Chi tiền Dự án: cột chuyển khoản hay tiền mặt. */
  matchedBy: "tt" | "hd" | "bank" | "cash";
  /** Khớp sang công trình khác: vì cùng họ hay vì số tiền lẻ. */
  crossBy?: "family" | "odd_amount" | "unknown_project";
  /** Số UNC gộp (N:1) / số dòng sổ (1:N, nhóm TT-riêng/HĐ-riêng). */
  count?: number;
}

/** Dòng ERP đã khớp, tóm tắt cho người duyệt liếc lại. */
export interface ErpMatch {
  source: "ledger" | "cash_page";
  ids: number[];
  date: string;
  projectId: number;
  supplierId: number | null;
  entityId: number | null;
  tt: number;
  hd: number;
  /** Với Chi tiền Dự án: số tiền dòng đó. */
  amount: number;
}

export type ReconcileHint =
  | { kind: "near_amount"; ledgerIds: number[]; supplierId: number; projectId: number; date: string; amount: number; diff: number }
  | { kind: "same_day_sum"; bankTotal: number; erpTotal: number; ledgerIds: number[] }
  | { kind: "combo_cap"; supplierId: number };

export interface PayableFlags {
  /** Lệch ngày hơn 3 ngày. */
  lateGap: boolean;
  otherProject: boolean;
  grouped: boolean;
  split: boolean;
  /** Số tròn triệu mà trong cửa sổ có ≥ 2 dòng ERP cùng số: dễ khớp nhầm. */
  ambiguousRound: boolean;
}

export interface PayableResult {
  payable: BankPayable;
  status: PayableStatus;
  /** Công trình suy ra (rỗng: chưa rõ) và "cùng họ". */
  candidates: number[];
  related: number[];
  ruleId: number | null;
  note: string | null;
  /** Nhãn nhóm ngoài phạm vi. */
  outLabel: string | null;
  reason: MatchReason | null;
  gapDays: number | null;
  erp: ErpMatch | null;
  flags: PayableFlags;
  hints: ReconcileHint[];
}

/** Khoản ERP (đã gộp TT-riêng/HĐ-riêng) trong kỳ mà sổ ngân hàng không có. */
export interface ReverseItem {
  ids: number[];
  date: string;
  projectId: number;
  supplierId: number;
  entityId: number;
  tt: number;
  hd: number;
  reason:
    | { kind: "cash_page_same_amount"; cashPaymentId: number }
    | { kind: "tt_hd_other_date"; otherIds: number[] }
    | null;
}

export interface ProjectTotal {
  /** Khóa nhóm công trình suy ra: id dự án nối bằng "|" hoặc "unknown". */
  key: string;
  candidates: number[];
  byStatus: Partial<Record<PayableStatus, { count: number; amount: number }>>;
}

export interface ReconcileResult {
  rows: PayableResult[];
  reverse: ReverseItem[];
  projectTotals: ProjectTotal[];
  /** Quy tắc công trình bị bỏ qua vì không còn dự án chính. */
  skippedRuleIds: number[];
  /** Số lần bỏ tổ hợp vì vượt trần (N:1 quá 16 ứng viên, 1:N quá 12 dòng mỗi NCC). */
  comboCapHits: number;
}
