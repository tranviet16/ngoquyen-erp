/**
 * Kết quả đọc chi tiết báo giá / bảng chào giá của một nhà cung cấp vật tư (structured output của Claude Code CLI).
 * Mọi giá trị được chép **như in** dưới dạng chuỗi có giới hạn độ dài — số, %CK và ngày do `price-quote-draft.ts`
 * parse nghiêm ngặt, không bao giờ tin số AI tự tính. Kết quả là dữ liệu do tài liệu điều khiển, không thành truy vấn
 * hay HTML.
 *
 * Module thuần (dùng được ở client và server).
 */

import { z } from "zod";

/** Số dòng tối đa của một báo giá (dài hơn: nhập tay ở trang Báo giá của NCC). */
export const MAX_PRICE_QUOTE_LINES = 300;

const text = (max: number) => z.string().max(max).nullable();

export const priceQuoteLineSchema = z.object({
  /** Tên sản phẩm như in (gồm quy cách nếu in cùng ô). */
  name: text(200),
  unit: text(30),
  quantity: text(40),
  /** Đơn giá in (trước chiết khấu). */
  unitPrice: text(40),
  /** Thành tiền in trước chiết khấu ("Thành tiền"); null khi không có cột này. */
  amount: text(40),
  /** % chiết khấu in ("%CK"); null khi tài liệu không có cột chiết khấu. */
  discountPercent: text(20),
  /** Thành tiền sau chiết khấu in ("T.Tiền SCK"); null khi không có cột này. */
  amountAfterDiscount: text(40),
  note: text(200),
}).strict();

export const priceQuoteExtractSchema = z.object({
  /** Ngày của báo giá như in ("Ngày 23 tháng 11 năm 2026", "23/11/2026"). */
  quoteDate: text(60),
  quoteNumber: text(60),
  supplierName: text(200),
  supplierTaxCode: text(20),
  /** Giá in đã gồm VAT hay chưa, theo câu in trên tài liệu ("đã bao gồm VAT", "chưa bao gồm VAT", "chưa VAT"). */
  vatIncluded: z.enum(["yes", "no", "unknown"]),
  /** Thuế suất VAT như in ("8%"); null khi không in. */
  vatRate: text(20),
  /** Tổng cộng in ở cuối bảng. */
  total: text(40),
  lines: z.array(priceQuoteLineSchema).max(MAX_PRICE_QUOTE_LINES),
  warnings: z.array(z.string().max(200)).max(5),
}).strict();

export type PriceQuoteExtraction = z.infer<typeof priceQuoteExtractSchema>;
export type PriceQuoteExtractLine = z.infer<typeof priceQuoteLineSchema>;

/** JSON Schema gửi cho CLI (`--json-schema`). */
export const PRICE_QUOTE_EXTRACT_JSON_SCHEMA = z.toJSONSchema(priceQuoteExtractSchema, { target: "draft-7" }) as Record<string, unknown>;
