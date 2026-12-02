/**
 * Kiểu của bản nháp hóa đơn: kết quả AI đã parse thành số, là thứ người duyệt sửa và gửi lên khi ghi sổ.
 * Số giữ đúng dấu như in (riêng dòng chiết khấu in số dương đã được đổi thành âm); dấu của hóa đơn điều chỉnh
 * giảm chỉ áp lúc chuyển thành dòng sổ (`draft-to-ledger-lines.ts`).
 *
 * Module thuần, dùng được ở client và server.
 */

import type { VatRate } from "./parse-vn-number";

export type { VatRate };

/** Loại hóa đơn người duyệt xác nhận — quyết định dấu, không theo nhãn của AI. */
export const CONFIRMED_KINDS = ["goc", "dieu_chinh_tang", "dieu_chinh_giam", "thay_the"] as const;
export type ConfirmedKind = (typeof CONFIRMED_KINDS)[number];

export const CONFIRMED_KIND_LABEL: Record<ConfirmedKind, string> = {
  goc: "Hóa đơn gốc",
  dieu_chinh_tang: "Điều chỉnh tăng",
  dieu_chinh_giam: "Điều chỉnh giảm",
  thay_the: "Hóa đơn thay thế",
};

/** Số dòng tối đa một hóa đơn được đọc và ghi một lần (K5). */
export const MAX_LINES = 100;

export const DRAFT_LINE_KINDS = ["hang_hoa", "chiet_khau", "khuyen_mai"] as const;
export type DraftLineKind = (typeof DRAFT_LINE_KINDS)[number];

export interface DraftLine {
  /** Vị trí dòng trong kết quả AI; `null` = dòng người duyệt thêm. */
  srcIndex: number | null;
  itemName: string;
  unit: string;
  qty: number | null;
  unitPrice: number | null;
  /** Thành tiền chưa VAT; `null` khi chưa có (K3 / K5 chặn). */
  amount: number | null;
  vatRate: VatRate | null;
  /** Tiền VAT in trên dòng (nếu hóa đơn in theo dòng). */
  vatAmount: number | null;
  lineKind: DraftLineKind;
}

/** Một dòng của bảng tổng hợp theo thuế suất (nếu hóa đơn có in). */
export interface DraftVatRow {
  srcIndex: number | null;
  rate: VatRate | null;
  taxable: number | null;
  vat: number | null;
}

export interface InvoiceDraft {
  /** MST bên bán như in (khóa chuẩn do server tính). */
  sellerTaxCode: string;
  formNo: string | null;
  /** Ký hiệu như in. */
  symbol: string;
  /** Số hóa đơn như in — dòng sổ lưu đúng chuỗi này. */
  invoiceNo: string;
  /** Ngày hóa đơn ISO `YYYY-MM-DD`. */
  invoiceDate: string | null;
  /** Cộng tiền hàng (chưa VAT) in trên hóa đơn. */
  subtotal: number | null;
  /** Tiền thuế GTGT in trên hóa đơn. */
  vatTotal: number | null;
  /** Tổng tiền thanh toán in trên hóa đơn. */
  grandTotal: number | null;
  lines: DraftLine[];
  vatBreakdown: DraftVatRow[];
}

/** Ô AI có in chữ mà code không đọc ra số / ngày — phải gõ lại (K3). */
export interface InvalidField {
  /** `line` / `vatRow`: theo `srcIndex`; `header`: trường của phần đầu. */
  scope: "header" | "line" | "vatRow";
  srcIndex: number | null;
  field: string;
  text: string;
}
