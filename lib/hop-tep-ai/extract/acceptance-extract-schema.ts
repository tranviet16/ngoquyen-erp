/**
 * Kết quả đọc chi tiết biên bản nghiệm thu (structured output của Claude Code CLI). Mọi giá trị được chép **như
 * in** dưới dạng chuỗi có giới hạn độ dài — số, ngày và kết quả do `acceptance-draft.ts` parse nghiêm ngặt. Kết
 * quả là dữ liệu do tài liệu điều khiển, không thành truy vấn hay HTML.
 *
 * Module thuần (dùng được ở client và server).
 */

import { z } from "zod";

/** Số dòng tối đa của một biên bản (dài hơn: xử lý tay). */
export const MAX_ACCEPTANCE_LINES = 100;

const text = (max: number) => z.string().max(max).nullable();

export const acceptanceLineSchema = z.object({
  /** Nội dung / công việc được nghiệm thu như in. */
  checkItem: z.string().max(300),
  /** Hạng mục / nhóm công việc in trên biên bản (nếu có). */
  category: text(200),
  /** Khối lượng hoặc tỷ lệ hoàn thành như in, kèm đơn vị. */
  quantity: text(60),
  /** Giá trị nghiệm thu với chủ đầu tư. */
  amountCdt: text(40),
  /** Giá trị nội bộ / giao khoán (nếu biên bản có). */
  amountInternal: text(40),
  /** Kết luận như in ("Đạt", "Không đạt", "Đạt, yêu cầu sửa"…). */
  result: text(80),
  defectCount: text(10),
  note: text(200),
}).strict();

export const acceptanceExtractSchema = z.object({
  /** Đợt / số biên bản nghiệm thu. */
  batch: text(60),
  /** Ngày nghiệm thu: YYYY-MM-DD nếu đọc chắc, không thì chép như in. */
  date: text(40),
  /** Người / đơn vị nghiệm thu (tư vấn giám sát, đại diện CĐT). */
  inspector: text(120),
  projectText: text(200),
  lines: z.array(acceptanceLineSchema).max(MAX_ACCEPTANCE_LINES),
  totalAmountCdt: text(40),
  warnings: z.array(z.string().max(200)).max(5),
}).strict();

export type AcceptanceExtraction = z.infer<typeof acceptanceExtractSchema>;

/** JSON Schema gửi cho CLI (`--json-schema`). */
export const ACCEPTANCE_EXTRACT_JSON_SCHEMA = z.toJSONSchema(acceptanceExtractSchema, { target: "draft-7" }) as Record<string, unknown>;
