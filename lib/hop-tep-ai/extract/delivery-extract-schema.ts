/**
 * Kết quả đọc chi tiết phiếu giao hàng / phiếu nhập vật tư (structured output của Claude Code CLI). Mọi giá trị
 * được chép **như in** dưới dạng chuỗi có giới hạn độ dài — số và ngày do `delivery-draft.ts` parse nghiêm
 * ngặt, không bao giờ tin số AI tự tính. Kết quả là dữ liệu do tài liệu điều khiển, không thành truy vấn hay HTML.
 *
 * Module thuần (dùng được ở client và server).
 */

import { z } from "zod";

/** Số dòng tối đa của một phiếu (phiếu dài hơn: xử lý tay). */
export const MAX_DELIVERY_LINES = 100;

const text = (max: number) => z.string().max(max).nullable();

export const deliveryLineSchema = z.object({
  /** Tên vật tư như in (gồm quy cách nếu in cùng ô). */
  name: z.string().max(200),
  unit: text(30),
  qty: text(40),
  unitPrice: text(40),
  amount: text(40),
  note: text(200),
}).strict();

export const deliveryExtractSchema = z.object({
  slipNumber: text(60),
  /** Ngày trên phiếu: YYYY-MM-DD nếu đọc chắc, không thì chép như in. */
  date: text(40),
  supplierName: text(200),
  supplierTaxCode: text(20),
  /** Chữ công trình / địa điểm giao như in. */
  projectText: text(200),
  /** Người nhận hàng ký trên phiếu. */
  receiverName: text(120),
  lines: z.array(deliveryLineSchema).max(MAX_DELIVERY_LINES),
  /** Tổng tiền in ở cuối phiếu (nếu có). */
  totalAmount: text(40),
  warnings: z.array(z.string().max(200)).max(5),
}).strict();

export type DeliveryExtraction = z.infer<typeof deliveryExtractSchema>;
export type DeliveryExtractLine = z.infer<typeof deliveryLineSchema>;

/** JSON Schema gửi cho CLI (`--json-schema`). */
export const DELIVERY_EXTRACT_JSON_SCHEMA = z.toJSONSchema(deliveryExtractSchema, { target: "draft-7" }) as Record<string, unknown>;
