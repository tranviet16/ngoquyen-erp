/**
 * Hằng số và nhãn của Hộp tệp AI, dùng chung cho server và giao diện (không có code server).
 * Giá trị trạng thái / giai đoạn / loại bàn giao / MIME khớp CHECK của bảng `ai_inbox_files`.
 */

export const INBOX_STATUSES = ["uploaded", "reading", "proposed", "extracting", "extracted", "handed_off", "discarded"] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];

export const INBOX_STAGES = ["classify", "extract"] as const;
export type InboxStage = (typeof INBOX_STAGES)[number];

export const HANDOFF_KINDS = [
  "invoice_pdf", "import_run", "contract_scan", "project_record", "deliveries", "acceptances", "estimates", "price_quotes",
  "bank_reconciliation", "summary_only",
] as const;
export type HandoffKind = (typeof HANDOFF_KINDS)[number];

/** Loại tài liệu AI được trả khi phân loại. `unreadable`: AI không đọc được tài liệu. */
export const AI_DOC_TYPES = [
  "invoice", "import_excel", "delivery_slip", "contract", "acceptance", "estimate", "price_quote", "other", "unreadable",
] as const;
/**
 * Mọi loại tài liệu của Hộp tệp AI. `bank_ledger` (sổ kế toán xuất từ phần mềm kế toán) chỉ sinh ra từ chữ ký của
 * tệp, không bao giờ từ AI — và AI không bao giờ đọc tệp đó.
 */
export const DOC_TYPES = [...AI_DOC_TYPES, "bank_ledger"] as const;
export type DocType = (typeof DOC_TYPES)[number];

/** Trang rà soát phiếu giao hàng trùng (chỉ chủ). */
export const DUPLICATE_REVIEW_PATH = "/hop-tep-ai/ra-soat-trung";

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const INBOX_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", XLSX_MIME] as const;
export type InboxMimeType = (typeof INBOX_MIME_TYPES)[number];

export const MAX_INBOX_BYTES = 20 * 1024 * 1024;

/** Ghi chú (`readError`) của tệp Excel đã nhận diện mà không khớp mẫu import nào — chủ cho AI đọc bản tóm tắt được. */
export const EXCEL_NO_TEMPLATE = "Không khớp mẫu import nào — có thể cho AI đọc bản tóm tắt";
export const MAX_NOTE_CHARS = 200;
export const MAX_READ_ATTEMPTS = 3;
/** Số tệp tối đa mỗi lần chủ bấm "Cho AI đọc" (giới hạn của ghế). */
export const MAX_READ_BATCH = 20;

export const DOC_TYPE_LABELS: Record<DocType, string> = {
  invoice: "Hóa đơn đầu vào",
  import_excel: "Bảng Excel theo mẫu import",
  delivery_slip: "Phiếu giao hàng",
  contract: "Hợp đồng",
  acceptance: "Biên bản nghiệm thu",
  estimate: "Dự toán",
  price_quote: "Báo giá nhà cung cấp",
  bank_ledger: "Sổ ngân hàng (phần mềm kế toán)",
  other: "Văn bản khác",
  unreadable: "Không đọc được",
};

export const HANDOFF_KIND_LABELS: Record<HandoffKind, string> = {
  invoice_pdf: "Hóa đơn — chờ duyệt ở Sổ hóa đơn",
  import_run: "Import Excel",
  contract_scan: "Bản scan hợp đồng",
  project_record: "Hồ sơ dự án",
  deliveries: "Phiếu giao hàng",
  acceptances: "Nghiệm thu",
  estimates: "Dự toán",
  price_quotes: "Báo giá NCC",
  bank_reconciliation: "Đối chiếu chi NCC",
  summary_only: "Chỉ tóm tắt",
};

/** Trạng thái nhân viên thấy (không lộ kết quả AI). */
export const UPLOADER_STATUS_LABELS: Record<InboxStatus, string> = {
  uploaded: "Chờ xử lý",
  reading: "Đang đọc",
  proposed: "Chờ chủ xác nhận",
  extracting: "Đang đọc chi tiết",
  extracted: "Chờ chủ duyệt",
  handed_off: "Đã chuyển",
  discarded: "Đã bỏ",
};

export const CONFIDENCE_LABELS = { high: "cao", medium: "vừa", low: "thấp" } as const;
export type Confidence = keyof typeof CONFIDENCE_LABELS;
