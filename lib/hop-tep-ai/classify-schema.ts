/**
 * Kết quả phân loại máy đọc trả về (structured output của Claude Code CLI). Mọi chuỗi và mảng đều có giới hạn
 * độ dài — kết quả là dữ liệu do tài liệu điều khiển, không bao giờ thành truy vấn, đường dẫn hay HTML.
 * Id trong kết quả chỉ là đề xuất: `proposal-resolve.ts` loại mọi id ngoài tập ứng viên.
 */

import { z } from "zod";
import { AI_DOC_TYPES } from "./inbox-types";

const confidence = z.enum(["high", "medium", "low"]);
const evidence = z.array(z.string().max(200)).max(3);
const idOrNull = z.number().int().positive().nullable();
const text = (max: number) => z.string().max(max).nullable();

export const classifySchema = z.object({
  /** Không có `bank_ledger`: loại đó chỉ đến từ chữ ký tệp. */
  docType: z.enum(AI_DOC_TYPES),
  docTypeConfidence: confidence,
  project: z.object({
    id: idOrNull,
    confidence,
    evidence,
    alternatives: z.array(z.number().int().positive()).max(3),
  }).strict(),
  entity: z.object({ id: idOrNull, confidence, evidence }).strict(),
  counterparty: z.object({
    role: z.enum(["supplier", "contractor", "owner", "none"]),
    printedName: text(200),
    printedTaxCode: text(20),
    evidence,
  }).strict(),
  documentDate: text(40),
  documentNumber: text(60),
  containsSeveralDocuments: z.boolean(),
  summary: z.string().max(600),
  warnings: z.array(z.string().max(200)).max(5),
}).strict();

export type Classification = z.infer<typeof classifySchema>;

/** JSON Schema gửi cho CLI (`--json-schema`). */
export const CLASSIFY_JSON_SCHEMA = z.toJSONSchema(classifySchema, { target: "draft-7" });
