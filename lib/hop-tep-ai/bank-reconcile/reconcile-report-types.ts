/**
 * View model của trang "Đối chiếu chi NCC" và bản Excel: kết quả bộ khớp (chỉ id) kèm bảng tên do tầng dữ liệu gắn.
 * Chỉ kiểu, dùng chung cho server và giao diện.
 */

import type { BankBookKind, BankLedgerRead, LedgerEncoding } from "./bank-reconcile-types";
import type { CodeSupplierRows } from "./code-supplier-rows";
import type { ContentGroups } from "./content-groups";
import type { RuleOutcome } from "./description-rules";
import type { ReconcileResult } from "./reconcile-types";

export interface ProjectRef {
  id: number;
  code: string;
  name: string;
  status: string;
  deleted: boolean;
}

export interface NameRef {
  id: number;
  name: string;
  deleted: boolean;
}

/** Một quy tắc diễn giải như chủ thấy ở bảng quy tắc. */
export interface RuleView {
  id: number;
  position: number;
  anyPhrases: string[];
  allPhrases: string[];
  excludePhrases: string[];
  outcome: RuleOutcome;
  label: string | null;
  note: string | null;
  projects: { projectId: number; related: boolean }[];
  /** Quy tắc công trình không còn dự án chính nào (đã xóa mềm): bị bỏ qua khi khớp. */
  skipped: boolean;
}

/** Gán người nhận còn sống. Tên NCC tra ở `suppliers`. */
export interface PayeeMappingView {
  id: number;
  payeeKey: string;
  /** Cách viết lần đầu lưu, để hiện. */
  payeeLabel: string;
  outcome: "supplier" | "not_supplier";
  supplierId: number | null;
  note: string | null;
  updatedAt: string;
}

/**
 * Bảng "Mã đối tượng → NCC": chỉ có khi tệp có cột người nhận. `prefills` chỉ để điền sẵn ô chọn, không bao giờ có
 * hiệu lực trước khi chủ lưu.
 */
export interface MappingPanelData extends CodeSupplierRows {
  /** Mọi gán còn sống, dùng chung mọi tệp. */
  payees: PayeeMappingView[];
  /** NCC chưa xóa mềm, để chọn. */
  supplierOptions: { id: number; name: string }[];
}

export interface BankReconcileReport {
  item: { id: number; filename: string };
  ledger: {
    bookKind: BankBookKind;
    /** Sổ phủ mọi tài khoản ngân hàng (có chiều ngược). */
    wholeBook: boolean;
    /** Tệp có cột người nhận ("Ông bà"). */
    hasPayee: boolean;
    encoding: LedgerEncoding;
    title: string;
    periodFrom: string | null;
    periodTo: string | null;
    rowCount: number;
    payableCount: number;
    refundCount: number;
    reversalCount: number;
    skippedCount: number;
    totals: BankLedgerRead["totals"];
    accountSummary: BankLedgerRead["accountSummary"];
  };
  /** Ngày thanh toán vật tư mới nhất trong ERP (≤ hôm nay); null khi ERP chưa có khoản nào. */
  cutoff: string | null;
  /** Ngày thanh toán vật tư mới nhất theo từng dự án (≤ hôm nay). */
  latestByProject: Record<number, string>;
  /** Chiều ngược (ERP có, sổ không có) chỉ có nghĩa với sổ phủ mọi tài khoản ngân hàng. */
  reverseEnabled: boolean;
  /**
   * Mốc chuyển đổi công nợ vật tư (ISO, bao gồm): UNC chưa khớp có ngày ≤ mốc tách sang mục chỉ xem. null khi chưa có
   * mốc hoặc mốc lỗi (`cutoverError`) — khi đó không tách.
   */
  cutover: string | null;
  cutoverError: string | null;
  /** Bảng "Nội dung → Công trình": các UNC gom theo cụm từ của diễn giải. */
  content: ContentGroups;
  /** Các dự án còn sống cùng tiền tố mã của từng dự án, ghi kèm quy tắc mới để khớp chéo. */
  projectFamilies: Record<number, number[]>;
  /** Bảng "Mã đối tượng → NCC"; null khi tệp không có cột người nhận. */
  mapping: MappingPanelData | null;
  result: ReconcileResult;
  projects: Record<number, ProjectRef>;
  suppliers: Record<number, NameRef>;
  entities: Record<number, NameRef>;
  rules: RuleView[];
  /** Lần sửa quy tắc gần nhất (ISO), để biết báo cáo đã tính theo quy tắc nào. */
  rulesUpdatedAt: string | null;
  /** Đã có tệp sổ cùng loại phủ kỳ dài hơn, mở sau. */
  newerFile: { id: number; filename: string } | null;
}

export type BankReconcileLoad =
  | { ok: true; report: BankReconcileReport }
  | { ok: false; error: string; canReread: boolean };
