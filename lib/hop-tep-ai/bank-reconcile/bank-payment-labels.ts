/**
 * Hằng số, mã lý do và kiểu dữ liệu của kế hoạch ghi thanh toán NCC từ sổ ngân hàng — dùng chung cho máy chủ và
 * giao diện (không import `node:crypto` hay Prisma, nên component client dùng được).
 */

import type { PaymentSide } from "./reconcile-types";

/** Trần dòng một lô (DB cho tới 50, nâng sau khi đo thời gian giữ khóa). */
export const MAX_BATCH_ROWS = 25;

export const PAYMENT_SIDES: readonly PaymentSide[] = ["both", "tt", "hd"];
export const SIDE_LABELS: Record<PaymentSide, string> = { both: "Cả TT và HĐ", tt: "Chỉ TT", hd: "Chỉ HĐ" };

export const BLOCK_CODES = [
  "not_found", "no_payee_file", "status", "linked", "no_cutover", "before_cutover", "no_supplier", "scope_conflict",
  "choose_project", "project_invalid", "payment_round", "same_supplier_amount", "other_supplier_amount", "counter_entry",
] as const;
export type BlockCode = (typeof BLOCK_CODES)[number];

export const WARNING_CODES = ["new_pair", "new_periods", "other_uploader", "labor_same_amount", "after_cutoff"] as const;
export type WarningCode = (typeof WARNING_CODES)[number];

/** Tên nhóm cảnh báo trên bản xem trước. */
export const WARNING_LABELS: Record<WarningCode, string> = {
  new_pair: "NCC × công trình chưa có phát sinh nào — kiểm gán người nhận và công trình",
  new_periods: "Ghi sẽ tạo kỳ đối chiếu tháng mới (và đưa phiếu chờ vào sổ) — hoàn tác lô không gỡ chúng",
  other_uploader: "Tệp do người khác tải lên",
  labor_same_amount: "Sổ nhân công có thanh toán cùng số tiền gần ngày",
  after_cutoff:
    "Sau ngày dữ liệu ERP: đội chưa nhập tới ngày này và vẫn có thể nhập tay. Báo đội các khoản đã ghi từ đây để khỏi nhập lại; khoản nhập trùng sẽ hiện cờ «nghi trùng» ở chiều ngược.",
};

/** Một dòng chủ chọn ghi: khóa UNC, công trình chủ chọn (null: theo mã / quy tắc), phía. */
export interface WriteSelection {
  bankKey: string;
  projectId: number | null;
  side: PaymentSide;
}

export interface Reason<C extends string> {
  code: C;
  detail: string;
}

/** Một dòng sẽ ghi. Tiền là VND nguyên, ngày `YYYY-MM-DD`. */
export interface PlanLine {
  bankKey: string;
  excelRow: number;
  date: string;
  amount: number;
  desc: string;
  payee: string;
  payeeKey: string;
  objectCode: string | null;
  payeeMappingId: number;
  supplierId: number;
  projectId: number;
  entityId: number;
  side: PaymentSide;
  /** Công trình lấy từ đâu: chủ chọn ở dòng, gán mã đối tượng, hay quy tắc diễn giải. */
  projectFrom: "chosen" | "code" | "rule";
  status: "missing" | "after_cutoff";
  warnings: Reason<WarningCode>[];
  /** Ngày rơi vào kỳ đã ký (sau mốc): ghi bằng ghi đè. */
  signed: boolean;
}

export interface BlockedLine {
  bankKey: string;
  excelRow: number | null;
  date: string | null;
  amount: number | null;
  reasons: Reason<BlockCode>[];
}

/** Một kỳ đã ký sẽ được đông cứng lại (ghi / hoàn tác đè lên kỳ đó hay kỳ trước nó). */
export interface OverridePeriod {
  supplierId: number;
  projectId: number;
  periodId: number;
  periodFrom: string;
  periodTo: string;
}

/** Một xác nhận: cảnh báo `warningCode` của UNC `bankKey` (ghi lô), hay của dòng đã sửa tay (hoàn tác). */
export interface Acknowledgement<C extends string = WarningCode> {
  bankKey: string;
  warningCode: C;
}

/** Cảnh báo của bản xem trước hoàn tác: dòng sổ đã sửa tay sau khi ghi. */
export const UNDO_WARNING_CODES = ["edited"] as const;
export type UndoWarningCode = (typeof UNDO_WARNING_CODES)[number];
