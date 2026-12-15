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

/**
 * Người nhận và mã đối tượng của một UNC, theo các gán chủ đã lưu (`payee-normalize.ts` → `resolveParties`). Chỉ dòng
 * có người nhận hoặc mã mới có mặt trong `ReconcileInput.parties`.
 */
export interface PayableParty {
  /** NCC theo gán người nhận đã lưu; null: chưa gán, hoặc "không phải NCC". */
  supplierId: number | null;
  /** Gán người nhận đã áp (để biết dòng nào chịu ảnh hưởng khi sửa gán). */
  payeeMappingId: number | null;
  /** Người nhận đã gán "không phải NCC". */
  notSupplier: boolean;
  /** Công trình theo gán mã đối tượng; null: không có mã, mã chưa gán, hoặc "không mang công trình". */
  codeProjectId: number | null;
  /** Mã đã gán "không mang công trình". */
  codeNoProject: boolean;
  /** Mã có gán đã lưu (công trình hoặc "không mang công trình"). */
  codeMapped: boolean;
}

/** Phía của dòng sổ đã ghi từ một UNC: cả TT và HĐ, chỉ TT, chỉ HĐ. */
export type PaymentSide = "tt" | "hd" | "both";

/** Liên kết còn hợp lệ của một UNC (dòng sổ vẫn đúng như lúc ghi). */
export interface BankLinkRef {
  batchId: number;
  ledgerId: number;
  side: PaymentSide;
}

/** Vì sao liên kết sống của một UNC không được dùng: dòng sổ đã bị sửa, hay người nhận / mã của UNC khác ảnh chụp. */
export type LinkIssue = "edited" | "mismatch";

/**
 * Các UNC đã ghi từ sổ ngân hàng (`bank-payment-links.ts`). Rỗng (`NO_BANK_LINKS`) cho đúng kết quả như khi chưa có
 * tính năng ghi.
 */
export interface BankLinkInput {
  /** Khóa UNC (`bank-payment-key.ts`) theo dòng Excel. */
  keys: ReadonlyMap<number, string>;
  /** Liên kết còn hợp lệ, theo khóa UNC: UNC đó là "Đã ghi sổ" qua liên kết, trước mọi lượt khớp. */
  valid: ReadonlyMap<string, BankLinkRef>;
  /** Khóa có liên kết sống nhưng không còn hợp lệ: UNC đi qua các lượt khớp thường. */
  issues: ReadonlyMap<string, LinkIssue>;
  /** Mọi dòng sổ của lát ERP có liên kết sống (hợp lệ hay không): id dòng → lô và khóa UNC. Không gộp TT/HĐ. */
  ledger: ReadonlyMap<number, { batchId: number; bankKey: string }>;
}

export const NO_BANK_LINKS: BankLinkInput = { keys: new Map(), valid: new Map(), issues: new Map(), ledger: new Map() };

export interface ReconcileInput {
  payables: readonly BankPayable[];
  bankLinks: BankLinkInput;
  /** Người nhận / mã đã gán theo `payable.row`; rỗng (tệp không có người nhận, hay chưa gán gì) = khớp như trước. */
  parties: ReadonlyMap<number, PayableParty>;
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

/**
 * Lượt đã khớp dòng: liên kết ghi từ sổ ngân hàng, 1:1, 1:1 với nhóm TT-riêng/HĐ-riêng, nhiều UNC → 1 dòng, 1 UNC →
 * nhiều dòng, Chi tiền Dự án.
 */
export type MatchPass = "bank_link" | "one_to_one" | "one_to_one_group" | "many_to_one" | "one_to_many" | "cash_page";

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
  /** NCC theo gán người nhận đã lưu (null: chưa gán, "không phải NCC", hay tệp không có người nhận). */
  supplierId: number | null;
  payeeMappingId: number | null;
  /** UNC có NCC mà khớp dòng sổ của NCC khác (không có dòng nào của chính NCC đó). */
  otherSupplier: boolean;
  /** Công trình lấy từ mã đối tượng, quy tắc diễn giải hay cả hai; null khi chưa rõ hoặc ngoài phạm vi. */
  projectSource: "code" | "rule" | "both" | null;
  /** Mã và quy tắc cho hai công trình khác nhau: ứng viên là hợp hai bên. */
  projectConflict: boolean;
  /** Người nhận đã gán NCC nhưng quy tắc ngoài phạm vi của chủ loại dòng. */
  scopeConflict: boolean;
  /** Khóa UNC độc lập tệp. */
  bankKey: string | null;
  /** Lô đã ghi UNC này (khớp qua liên kết còn hợp lệ). */
  batchId: number | null;
  /** UNC có liên kết sống mà không dùng được. */
  linkIssue: LinkIssue | null;
  /**
   * Lượt khớp thường dùng một dòng sổ ghi từ sổ ngân hàng của UNC khác khóa (diễn giải hay người nhận trong tệp đã
   * đổi so với lúc ghi): lô của dòng đó.
   */
  matchedBatchId: number | null;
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
  /**
   * Dòng ghi từ sổ ngân hàng mà không UNC nào của tệp dùng: lô của dòng, và tệp có UNC cùng khóa không (có: UNC đó
   * không còn khớp dòng này; không: tệp này không có UNC đó).
   */
  bankBatch: { batchId: number; uncInFile: boolean } | null;
  /** Dòng nhập tay cùng NCC, cùng số tiền, lệch ≤ 10 ngày với một dòng ghi từ sổ ngân hàng: lô của dòng kia. */
  suspectBatchId: number | null;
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
