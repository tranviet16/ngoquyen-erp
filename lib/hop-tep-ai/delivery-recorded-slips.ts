/**
 * Các phiếu một tệp đã ghi vào sổ, đọc từ bàn giao (`handoff`) của tệp. Hai dạng bàn giao:
 *   - dạng cũ, một phiếu mỗi tệp: `supplierId`, `projectId`, `deliveryIds`… nằm ở gốc → một phiếu số 1;
 *   - dạng nhiều phiếu: `slips[]`, `held[]` (phiếu trùng được giữ lại, không ghi) và `skipped[]` (phiếu người duyệt bỏ qua).
 *
 * Bàn giao đứng yên từ lúc ghi, còn dòng trong sổ có thể đã bị sửa hoặc xóa: nơi dùng phải nối `deliveryIds` với các
 * dòng còn sống, không coi bàn giao là tình trạng hiện tại của sổ.
 *
 * Module thuần, dùng được ở client và server.
 */

import { z } from "zod";
import { deliveryCommitSlipSchema } from "./delivery-commit-schema";

const id = z.number().int().positive();

const recordedSlipSchema = z.object({
  /** Số thứ tự phiếu (từ 1) trong kết quả đọc của tệp. */
  no: id,
  position: z.string().nullable(),
  supplierId: id,
  projectId: id,
  date: z.string(),
  slipNumber: z.string().nullable(),
  /** AI nghi ngờ số phiếu và người duyệt để nguyên cách đọc đó. */
  numberDoubted: z.boolean(),
  /** Là bảng kê liệt kê nhiều lần giao, kể cả khi chỉ một phần dòng của nó được ghi. */
  statement: z.boolean(),
  /** Dòng phiếu ngày, theo thứ tự dòng của phiếu. */
  deliveryIds: z.array(id),
  vatTransactionId: id.nullable(),
});
export type RecordedSlip = z.infer<typeof recordedSlipSchema>;

const skippedSlipSchema = z.object({
  no: id,
  position: z.string(),
  slipNumber: z.string().nullable(),
  date: z.string().nullable(),
});
export type SkippedSlip = z.infer<typeof skippedSlipSchema>;

/**
 * Phiếu giữ lại: không có dòng nào trong sổ vì là bản thừa của một phiếu đã ghi (nhận ra lúc bấm ghi, hoặc được gỡ khỏi sổ
 * lúc rà soát). Giữ đủ dữ liệu đã duyệt, nên nếu chủ thấy là phiếu khác thì ghi được ngay.
 */
const heldSlipSchema = z.object({
  no: id,
  position: z.string().nullable(),
  numberDoubted: z.boolean(),
  statement: z.boolean(),
  /** Phiếu đã ghi mà nó trùng lúc được giữ lại. */
  copyOf: z.object({ fileId: id, no: id }),
  reviewed: deliveryCommitSlipSchema,
});
export type HeldSlip = z.infer<typeof heldSlipSchema>;

const singleSlipHandoffSchema = z.object({
  supplierId: id,
  projectId: id,
  date: z.string(),
  slipNumber: z.string().nullish(),
  deliveryIds: z.array(id),
  vatTransactionId: id.nullish(),
});

/** Phần tử đúng dạng của một danh sách JSON; phần tử hỏng bị bỏ. */
function validItems<T>(raw: unknown, schema: z.ZodType<T>): T[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

export interface HandedOffSlips {
  slips: RecordedSlip[];
  held: HeldSlip[];
  skipped: SkippedSlip[];
}

/** Phiếu đã ghi, giữ lại và bị bỏ qua của một bàn giao; cả ba danh sách rỗng khi JSON không đúng dạng nào. */
export function recordedSlipsOf(handoff: unknown): HandedOffSlips {
  if (!handoff || typeof handoff !== "object" || Array.isArray(handoff)) return { slips: [], held: [], skipped: [] };
  const h = handoff as Record<string, unknown>;
  if ("slips" in h) {
    return { slips: validItems(h.slips, recordedSlipSchema), held: validItems(h.held, heldSlipSchema), skipped: validItems(h.skipped, skippedSlipSchema) };
  }
  const single = singleSlipHandoffSchema.safeParse(h);
  if (!single.success) return { slips: [], held: [], skipped: [] };
  const { slipNumber, vatTransactionId, ...rest } = single.data;
  return {
    slips: [{ no: 1, position: null, numberDoubted: false, statement: false, slipNumber: slipNumber ?? null, vatTransactionId: vatTransactionId ?? null, ...rest }],
    held: [],
    skipped: [],
  };
}

/**
 * Bàn giao để lưu, mỗi danh sách theo thứ tự phiếu. Ba trường gốc là của phiếu đầu tiên đã ghi, cho link "Mở nơi đã chuyển"
 * ở danh sách tệp; tệp không có phiếu nào trong sổ thì không có ba trường đó.
 */
export function deliveryHandoffOf({ slips, held, skipped }: HandedOffSlips) {
  const ordered = <T extends { no: number }>(list: readonly T[]): T[] => [...list].sort((a, b) => a.no - b.no);
  const recorded = ordered(slips);
  const [first] = recorded;
  return {
    ...(first ? { supplierId: first.supplierId, projectId: first.projectId, date: first.date } : {}),
    slips: recorded, held: ordered(held), skipped: ordered(skipped),
  };
}
