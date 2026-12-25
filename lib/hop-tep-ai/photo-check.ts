/**
 * Dấu «Đã kiểm tra và duyệt» của một ảnh phiếu giao hàng: ảnh đã ghi xong, và mọi phiếu của nó hoặc còn trong sổ, hoặc đã
 * được xác nhận là bản thừa của một phiếu đang có trong sổ. Ba mức:
 *   - `ready`: đánh dấu được, kể cả đánh dấu cả đợt;
 *   - `attention`: có phiếu không vào sổ mà phần mềm không thấy bản nào khác: chủ đọc lý do rồi đánh dấu từng ảnh;
 *   - `blocked`: còn phiếu giữ lại hay nhóm trùng chưa xét.
 * Mức được tính lại mỗi lần mở trang, nên ảnh đã đánh dấu mà sau đó thay đổi thì lý do hiện ngay cạnh dấu.
 *
 * Module thuần, dùng được ở client và server.
 */

import { slipKey, type DuplicateReview, type PoolSlip, type SettledDecisions, type SlipRef } from "./delivery-duplicate-groups";
import type { PoolFile } from "./delivery-slip-pool";

export type PhotoStatus = "ready" | "attention" | "blocked";

export interface PhotoCheck {
  fileId: number;
  filename: string;
  slipCount: number;
  /** Số phiếu của ảnh còn dòng trong sổ. */
  recorded: number;
  status: PhotoStatus;
  /** Điều chủ cần biết về từng phiếu không có trong sổ. */
  reasons: string[];
  /** ISO; null khi chưa đánh dấu. */
  checkedAt: string | null;
}

const nameOf = (s: SlipRef) => `phiếu ${s.no} của tệp #${s.fileId}`;

export function checkPhoto(
  file: Pick<PoolFile, "id" | "filename" | "slipCount" | "slips" | "held" | "skipped" | "lost" | "checkedAt">,
  { groups, settled, relatives }: Pick<DuplicateReview, "groups" | "relatives"> & { settled: Pick<SettledDecisions, "keptFor"> },
): PhotoCheck {
  const blocked: string[] = [];
  const attention: string[] = [];
  const notes: string[] = [];
  const keptOf = (no: number): PoolSlip | undefined => settled.keptFor.get(slipKey({ fileId: file.id, no }));
  const inLedger = (no: number): PoolSlip | undefined => (relatives.get(slipKey({ fileId: file.id, no })) ?? []).find((s) => s.state === "recorded");

  const open = new Set(groups.flatMap((g) => g.open).filter((s) => s.fileId === file.id).map((s) => s.no));
  for (const no of [...open].sort((a, b) => a - b)) blocked.push(`Phiếu ${no} đang chờ rà soát trùng`);
  const uncovered = [
    ...file.held.map((s) => ({ no: s.no, text: "được giữ lại, chưa vào sổ" })), ...file.skipped.map((s) => ({ no: s.no, text: "đã bỏ qua lúc ghi" })),
    ...file.lost.map((no) => ({ no, text: "đã ghi nhưng không còn dòng nào trong sổ" })),
  ].filter((s) => !open.has(s.no)).sort((a, b) => a.no - b.no);
  for (const { no, text } of uncovered) {
    const kept = keptOf(no);
    if (kept) {
      const where = kept.state === "recorded" ? "" : ", phiếu đó chưa vào sổ";
      (where ? blocked : notes).push(`Phiếu ${no} trùng với ${nameOf(kept)}${where}`);
      continue;
    }
    const like = inLedger(no);
    (like ? notes : attention).push(`Phiếu ${no} ${text}${like ? `; giống ${nameOf(like)}, phiếu đó có trong sổ` : ", không thấy bản nào khác trong sổ"}`);
  }
  return {
    fileId: file.id, filename: file.filename, slipCount: file.slipCount, recorded: file.slips.length - file.lost.length,
    status: blocked.length > 0 ? "blocked" : attention.length > 0 ? "attention" : "ready",
    reasons: [...blocked, ...attention, ...notes], checkedAt: file.checkedAt?.toISOString() ?? null,
  };
}
