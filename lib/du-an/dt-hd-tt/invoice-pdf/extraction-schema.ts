/**
 * Hình dạng kết quả AI đọc một PDF hóa đơn đầu vào. AI chỉ CHÉP: mọi số và ngày là chuỗi đúng như in, code
 * mới parse (`parse-vn-number.ts`). Schema không đặt ràng buộc độ dài hay khoảng giá trị — giới hạn nằm ở
 * các phép kiểm (`invoice-pdf-checks.ts`), để một kết quả "lạ" vẫn được lưu nguyên văn rồi bị chặn có lý do.
 *
 * Mọi trường đều bắt buộc có mặt (giá trị có thể `null`) để dùng được làm structured output.
 * Module thuần, dùng được ở client và server.
 */

import { z } from "zod";

export const LINE_KINDS = ["hang_hoa", "chiet_khau", "khuyen_mai", "ghi_chu"] as const;
export const INVOICE_NATURES = ["goc", "dieu_chinh", "thay_the"] as const;
export const ADJUST_DIRECTIONS = ["tang", "giam", "thong_tin"] as const;

export type LineKind = (typeof LINE_KINDS)[number];
export type InvoiceNature = (typeof INVOICE_NATURES)[number];

/** Chuỗi đúng như in; `null` khi hóa đơn không in giá trị đó. */
const printed = z.string().nullable();

export const extractionLineSchema = z.object({
  itemName: printed,
  unit: printed,
  qtyText: printed,
  unitPriceText: printed,
  amountText: printed,
  vatRateText: printed,
  vatAmountText: printed,
  lineKind: z.enum(LINE_KINDS),
});

export const referencedInvoiceSchema = z.object({
  formNo: printed,
  symbol: printed,
  number: printed,
  dateText: printed,
});

export const vatBreakdownRowSchema = z.object({
  rateText: printed,
  taxableText: printed,
  vatText: printed,
});

export const invoiceExtractionSchema = z.object({
  isInvoice: z.boolean(),
  invoiceCount: z.number(),
  currency: printed,
  /** Nguyên văn dòng tiêu đề hóa đơn (để người duyệt đối chiếu loại hóa đơn). */
  titleText: printed,
  invoiceNature: z.enum(INVOICE_NATURES).nullable(),
  adjustDirection: z.enum(ADJUST_DIRECTIONS).nullable(),
  referencedInvoice: referencedInvoiceSchema.nullable(),
  sellerName: printed,
  sellerTaxCode: printed,
  buyerName: printed,
  buyerTaxCode: printed,
  formNo: printed,
  symbol: printed,
  number: printed,
  dateText: printed,
  lines: z.array(extractionLineSchema),
  subtotalText: printed,
  vatTotalText: printed,
  grandTotalText: printed,
  otherChargesText: printed,
  amountInWords: printed,
  vatBreakdown: z.array(vatBreakdownRowSchema),
  /** Chỗ AI không đọc chắc, kể cả chữ có vẻ ẩn hoặc mâu thuẫn với phần nhìn thấy. */
  uncertain: z.array(z.string()),
});

export type InvoiceExtraction = z.infer<typeof invoiceExtractionSchema>;
export type ExtractionLine = z.infer<typeof extractionLineSchema>;
export type ReferencedInvoice = z.infer<typeof referencedInvoiceSchema>;
