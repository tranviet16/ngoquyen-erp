/**
 * Điều chủ chọn cho một nhóm ở «Rà soát trùng», gửi từ trang. Nhóm được gọi bằng khóa và dấu của nó lúc mở trang: nhóm đã
 * khác thì server từ chối thay vì áp lựa chọn cũ lên dữ liệu mới.
 *
 * Module thuần, dùng được ở client và server.
 */

import { z } from "zod";

const id = z.number().int().positive().max(2_147_483_647);
const slipRef = z.object({ fileId: id, no: z.number().int().positive().max(1000) }).strict();
/** Nhóm lớn hơn từng này không phải một tờ phiếu chụp nhiều lần. */
const MAX_GROUP = 100;
const group = { groupKey: z.string().max(4000), fingerprint: z.string().max(100) };

export const duplicateVerdictSchema = z.discriminatedUnion("kind", [
  /**
   * Chia mọi phiếu của nhóm: `keep` được giữ và `same` là bản thừa của nó; `different` là những phiếu khác. `keep` null khi
   * mọi phiếu đều khác nhau.
   */
  z.object({
    kind: z.literal("decide"), ...group, keep: slipRef.nullable(), same: z.array(slipRef).max(MAX_GROUP), different: z.array(slipRef).max(MAX_GROUP),
    /** Khóa các điều đã tick khi ghi một phiếu giữ lại (`RecordWarning`). */
    acks: z.array(z.string().max(80)).max(200),
  }).strict(),
  /** Phiếu giữ lại mà bản đã ghi không còn trong sổ: chủ không muốn ghi. */
  z.object({ kind: z.literal("skip"), ...group, slip: slipRef }).strict(),
]);
export type DuplicateVerdict = z.infer<typeof duplicateVerdictSchema>;
export type DecideVerdict = Extract<DuplicateVerdict, { kind: "decide" }>;

/** Mỗi nhóm một transaction, nên một lần bấm chỉ nhận từng này nhóm. */
export const MAX_CERTAIN_GROUPS = 200;
/** Các nhóm chắc chắn đang hiện, xác nhận một lần. */
export const certainGroupsSchema = z.array(z.object(group).strict()).min(1).max(MAX_CERTAIN_GROUPS);
export type CertainGroupRef = z.infer<typeof certainGroupsSchema>[number];
