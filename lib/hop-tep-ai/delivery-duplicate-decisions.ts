/**
 * Quyết định của chủ về phiếu trùng, nhìn từ một tệp: phiếu nào của tệp đã có trong sổ từ tệp khác (không được ghi nữa), và cặp
 * nào đã xác nhận là hai phiếu khác nhau (không báo trùng nữa). Quy tắc hiệu lực: `resolveDecisions`.
 *
 * Không "use server": hàm nhận client (prisma hoặc transaction).
 */

import { separateKey } from "./delivery-duplicate-match";
import { recordedCopyOf, resolveDecisions, slipKey, type PoolSlip } from "./delivery-duplicate-groups";
import { recordedSlipsOf } from "./delivery-recorded-slips";
import { loadSlipPool, type SlipPoolClient } from "./delivery-slip-pool";
import type { InboxTx } from "./handoff-tx";

export const DECISIONS_CHANGED = "Quyết định ở «Rà soát trùng» vừa thay đổi — tải lại trang";

export interface FileDecisions {
  /** Phiếu của tệp trùng với phiếu khác theo quyết định của chủ → bản được giữ, có thể chưa vào sổ. */
  keptFor: ReadonlyMap<number, PoolSlip>;
  /** Phần của `keptFor` mà bản được giữ đang có trong sổ: phiếu này không được ghi nữa, và bỏ qua thì không mất lần giao. */
  copies: ReadonlyMap<number, PoolSlip>;
  /** Các bản khác của từng phiếu, ở tệp khác. */
  mates: ReadonlyMap<number, PoolSlip[]>;
  /** Các cặp với phiếu ở tệp khác là hai phiếu khác nhau (`separateKey`). */
  separate: ReadonlySet<string>;
  /** Dấu của các quyết định có nhắc tới tệp, để kiểm lại dưới khóa (`assertDecisionsUnchanged`). */
  fingerprint: string;
}

const fingerprintOf = (ids: readonly number[]): string => [...ids].sort((a, b) => a - b).join(",");

/** Không gọi trong transaction đang ghi chính tệp này: lúc đó các phiếu của nó chưa thuộc danh sách nào. */
export async function loadFileDecisions(client: SlipPoolClient, fileId: number): Promise<FileDecisions> {
  const { slips, decisions } = await loadSlipPool(client, { scope: "decided" });
  const settled = resolveDecisions(slips, decisions);
  const own = slips.filter((s) => s.fileId === fileId);
  const touching = decisions.filter((d) => d.slip.fileId === fileId || d.other.fileId === fileId);
  const mapped = <T>(valueOf: (s: PoolSlip) => T | null | undefined) => new Map(own.flatMap((s) => {
    const value = valueOf(s);
    return value === null || value === undefined ? [] : [[s.no, value] as const];
  }));
  const others = slips.filter((s) => s.fileId !== fileId);
  return {
    keptFor: mapped((s) => settled.keptFor.get(slipKey(s))), copies: mapped((s) => recordedCopyOf(settled, s)),
    mates: mapped((s) => settled.paperOf(s).filter((copy) => copy.fileId !== fileId)),
    separate: new Set(own.flatMap((s) => others.filter((o) => settled.apart(s, o)).map((o) => separateKey(s.no, o)))),
    fingerprint: fingerprintOf(touching.map((d) => d.id)),
  };
}

/**
 * Từ chối khi một bản khác của phiếu sắp ghi vừa vào sổ từ tệp khác. Gọi khi đã khóa NCC: hai lần ghi cùng một NCC chờ nhau ở
 * khóa đó, nên lần sau đọc được bàn giao của lần trước.
 */
export async function assertCopiesUnrecorded(tx: Pick<InboxTx, "aiInboxFile">, { mates }: Pick<FileDecisions, "mates">, nos: readonly number[]): Promise<void> {
  const copies = nos.flatMap((no) => mates.get(no) ?? []);
  if (copies.length === 0) return;
  const files = await tx.aiInboxFile.findMany({ where: { id: { in: copies.map((s) => s.fileId) }, handoffKind: "deliveries" }, select: { id: true, handoff: true } });
  const recorded = new Set(files.flatMap((f) => recordedSlipsOf(f.handoff).slips.map((s) => slipKey({ fileId: f.id, no: s.no }))));
  if (copies.some((s) => recorded.has(slipKey(s)))) throw new Error(DECISIONS_CHANGED);
}
/** Từ chối khi có quyết định mới hoặc vừa thu hồi kể từ lúc đọc. Gọi khi đã khóa dòng tệp: lưu quyết định cũng khóa dòng đó. */
export async function assertDecisionsUnchanged(tx: Pick<InboxTx, "aiSlipDuplicateDecision">, fileId: number, fingerprint: string): Promise<void> {
  const rows = await tx.aiSlipDuplicateDecision.findMany({ where: { revokedAt: null, OR: [{ fileId }, { otherFileId: fileId }] }, select: { id: true } });
  if (fingerprintOf(rows.map((r) => r.id)) !== fingerprint) throw new Error(DECISIONS_CHANGED);
}
