/**
 * Kết quả đọc chi tiết dự toán (structured output của Claude Code CLI). Mọi giá trị được chép **như in** dưới dạng
 * chuỗi có giới hạn độ dài — số do `estimate-draft.ts` parse nghiêm ngặt. Dòng được gom theo nhóm / hạng mục in phía
 * trên (tên nhóm chỉ chép một lần, để kết quả ngắn hơn). Dự toán dài hơn 300 dòng đi qua workbook import.
 *
 * Module thuần (dùng được ở client và server).
 */

import { z } from "zod";

/** Số dòng tối đa của một dự toán đọc từ PDF / ảnh (tính sau khi tách VL / NC / MTC). */
export const MAX_ESTIMATE_LINES = 300;
export const LONG_ESTIMATE_MESSAGE = "Dự toán dài — nhập bằng workbook DT-HĐ-TT của đội ở /admin/import";

/** Phần chi phí khi bảng tách đơn giá thành vật liệu / nhân công / máy thi công. */
export const COST_KINDS = ["VL", "NC", "MTC"] as const;
export type CostKind = (typeof COST_KINDS)[number];

const text = (max: number) => z.string().max(max).nullable();

export const estimateLineSchema = z.object({
  /** Mã hiệu (mã định mức / mã vật tư) như in. */
  code: text(60),
  name: z.string().max(300),
  unit: text(30),
  qty: text(40),
  unitPrice: text(40),
  amount: text(40),
  /** Phần chi phí của dòng khi bảng tách cột VL / NC / MTC; null khi bảng chỉ có một đơn giá. */
  costKind: z.enum(COST_KINDS).nullable(),
}).strict();

export const estimateGroupSchema = z.object({
  /** Tên nhóm / hạng mục in phía trên các dòng; null khi bảng không chia nhóm. */
  name: text(200),
  lines: z.array(estimateLineSchema).max(MAX_ESTIMATE_LINES),
}).strict();

export const estimateExtractSchema = z.object({
  title: text(200),
  projectText: text(200),
  /** Dự toán có nhiều hơn số dòng tối đa — chỉ chép phần đầu. */
  truncated: z.boolean(),
  groups: z.array(estimateGroupSchema).max(100),
  totalAmount: text(40),
  warnings: z.array(z.string().max(200)).max(5),
}).strict();

export type EstimateExtraction = z.infer<typeof estimateExtractSchema>;
export type EstimateExtractLine = z.infer<typeof estimateLineSchema>;

/** JSON Schema gửi cho CLI (`--json-schema`). */
export const ESTIMATE_EXTRACT_JSON_SCHEMA = z.toJSONSchema(estimateExtractSchema, { target: "draft-7" }) as Record<string, unknown>;
