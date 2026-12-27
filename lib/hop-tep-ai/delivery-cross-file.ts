/**
 * Báo sớm phiếu có ở nhiều tệp (quy tắc so: `delivery-cross-file-match.ts`): tệp chờ duyệt được so với các tệp chờ duyệt
 * khác và với các tệp đã ghi, kể cả phiếu giữ lại và phiếu bị bỏ qua lúc ghi. Chủ đã xác nhận ở «Rà soát trùng» thì thôi báo
 * hai tờ khác nhau, và thôi báo các bản thừa của một phiếu đang có trong sổ.
 *
 * Không phải file "use server"; quyền (chủ) do nơi gọi kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import { crossFileMatcher, type CrossFileHint } from "./delivery-cross-file-match";
import { recordedCopyOf, reviewDuplicates, slipKey, type PoolSlip } from "./delivery-duplicate-groups";
import { loadSlipPool, type SlipPoolClient } from "./delivery-slip-pool";
import type { SharePool } from "./delivery-summed-rows";

export interface FileHints {
  slipCount: number;
  hints: CrossFileHint[];
}

export interface CrossFileNotices {
  /** Báo trùng của các tệp phiếu giao hàng chờ duyệt, theo id tệp. */
  hintsByFile: Map<number, FileHints>;
  /** Số nhóm phiếu đang chờ chủ rà soát. */
  openGroups: number;
  /** Các phiếu đã nạp, để tìm dòng sổ nhập gộp mà không phải nạp lại. */
  pool: SharePool;
}

/** Phiếu của mọi tệp chờ duyệt, các tệp đã ghi gần nhất và các tệp `fileIds`, cùng quan hệ giữa chúng. */
export async function loadSharePool(client: SlipPoolClient, fileIds: readonly number[] = []) {
  const { slips, decisions } = await loadSlipPool(client, { scope: "recent", fileIds });
  return { slips, review: reviewDuplicates(slips, decisions) };
}

export async function loadCrossFileNotices(): Promise<CrossFileNotices> {
  const pool = await loadSharePool(prisma);
  const { slips, review: { groups, settled } } = pool;
  const hintsFor = crossFileMatcher(slips.filter((s) => recordedCopyOf(settled, s) === null));
  const byKey = new Map(slips.map((s) => [slipKey(s), s]));
  const waiting = new Map<number, PoolSlip[]>();
  for (const s of slips) if (s.state === "waiting") waiting.set(s.fileId, [...(waiting.get(s.fileId) ?? []), s]);
  const hintsByFile = new Map([...waiting].map(([fileId, own]) => {
    const undecided = own.filter((s) => recordedCopyOf(settled, s) === null);
    const hints = hintsFor(fileId, undecided)
      .filter((h) => !settled.apart(byKey.get(slipKey({ fileId, no: h.no }))!, byKey.get(slipKey({ fileId: h.fileId, no: h.otherNo ?? 1 }))!));
    return [fileId, { slipCount: own.length, hints }];
  }));
  return { hintsByFile, openGroups: groups.length, pool };
}
