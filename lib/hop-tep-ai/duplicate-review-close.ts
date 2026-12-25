/**
 * Hai việc nối tiếp quyết định «cùng tờ»:
 *   - `closeCopiedFiles`: tệp chờ duyệt mà mọi phiếu đều là bản thừa của phiếu đã có trong sổ thì không còn gì để duyệt, đóng
 *     luôn mà không ghi gì. AI thấy nhiều phiếu hơn số đã chép thì không đóng: ảnh có thể còn phiếu chưa ai xem;
 *   - `revokeDecision` («Xét lại»): thu hồi một quyết định, các phiếu hiện lại ở danh sách chờ xét. Phiếu đã bỏ qua vì quyết
 *     định đó mà tệp của nó không có phiếu nào vào sổ thì tệp được mở lại để duyệt.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import { bypassAudit, withUserContext } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { commitDeliveryItem } from "./delivery-commit";
import { proposalHasSeveralDocuments, storedCountWarning } from "./delivery-commit-checks";
import { recordedCopyOf, resolveDecisions, type PoolSlip } from "./delivery-duplicate-groups";
import { recordedSlipsOf, type HandedOffSlips } from "./delivery-recorded-slips";
import { loadSlipPool } from "./delivery-slip-pool";
import { readStoredDelivery } from "./extract/delivery-extract-schema";
import { HANDOFF_AUDIT_SELECT, HANDOFF_TX_OPTIONS, INBOX_TABLE, ITEM_GONE, lockInboxRow } from "./handoff-tx";

export const DECISION_GONE = "Quyết định này không còn hiệu lực — tải lại trang";
export const SKIPPED_FOR_GOOD = "Phiếu này đã bỏ qua lúc ghi tệp nên không còn số liệu đã duyệt để ghi lại. Nếu thật ra là phiếu khác thì nhập tay ở trang phiếu ngày của NCC.";
export const COPY_DISCARDED = "Tệp của phiếu này đã bỏ nên không mở lại được. Nếu thật ra là phiếu khác thì tải ảnh lên lại rồi duyệt như tệp mới.";

async function readsEverySlip(fileId: number): Promise<boolean> {
  const row = await prisma.aiInboxFile.findUnique({ where: { id: fileId }, select: { extraction: true, proposal: true } });
  const stored = readStoredDelivery(row?.extraction);
  return stored !== null && storedCountWarning(stored, proposalHasSeveralDocuments(row!.proposal)) === null;
}

/** Id các tệp vừa đóng. Việc chính (ghi tệp, lưu quyết định) đã xong nên lỗi ở đây chỉ ghi log: tệp vẫn chờ duyệt. */
export async function closeCopiedFiles(ownerId: string): Promise<number[]> {
  try {
    return await closeEach(ownerId);
  } catch (err) {
    console.error("[hop-tep-ai] không xét được các tệp chờ tự đóng", err instanceof Error ? err.message : err);
    return [];
  }
}

async function closeEach(ownerId: string): Promise<number[]> {
  const { slips, decisions } = await loadSlipPool(prisma, { scope: "decided" });
  const settled = resolveDecisions(slips, decisions);
  const waiting = new Map<number, PoolSlip[]>();
  for (const s of slips) if (s.state === "waiting") waiting.set(s.fileId, [...(waiting.get(s.fileId) ?? []), s]);
  const closed: number[] = [];
  for (const [fileId, own] of waiting) {
    if (own.some((s) => recordedCopyOf(settled, s) === null)) continue;
    try {
      if (!(await readsEverySlip(fileId))) continue;
      // Không phiếu nào được ghi, nên NCC và công trình của tệp không cần xác nhận.
      const nos = own.map((s) => s.no);
      const result = await commitDeliveryItem(fileId, ownerId, {
        readToken: own[0].readToken, slips: [], skipped: nos, copies: nos, held: [], countConfirmed: false, targetsConfirmed: true, acks: [],
      });
      if (result.committed) closed.push(fileId);
    } catch (err) {
      console.error(`[hop-tep-ai] không tự đóng được tệp #${fileId}`, err instanceof Error ? err.message : err);
    }
  }
  return closed;
}

/** Bàn giao không có gì trong sổ và không giữ số liệu nào: mở lại để duyệt thì không mất gì. */
export const isEmptyHandoff = ({ slips, held }: Pick<HandedOffSlips, "slips" | "held">): boolean => slips.length === 0 && held.length === 0;

/** Trả id các tệp được mở lại. */
export async function revokeDecision(ownerId: string, decisionId: number): Promise<{ reopened: number[] }> {
  const found = await prisma.aiSlipDuplicateDecision.findUnique({ where: { id: decisionId } });
  if (!found || found.revokedAt !== null) throw new Error(DECISION_GONE);
  const fileIds = [...new Set([found.fileId, found.otherFileId])].sort((a, b) => a - b);

  const reopened = await withUserContext(ownerId, () => prisma.$transaction(async (tx) => {
    /** Các tệp có phiếu của quyết định này đã bị bỏ qua lúc ghi. */
    const skippedIn: number[] = [];
    for (const id of fileIds) {
      const row = await lockInboxRow(tx, id);
      if (!row) throw new Error(ITEM_GONE);
      if (found.verdict === "different" || row.handoffKind !== "deliveries") continue;
      const handoff = recordedSlipsOf(row.handoff);
      const nos = [...(found.fileId === id ? [found.slipNo] : []), ...(found.otherFileId === id ? [found.otherSlipNo] : [])];
      if (!handoff.skipped.some((s) => nos.includes(s.no))) continue;
      if (!isEmptyHandoff(handoff)) throw new Error(SKIPPED_FOR_GOOD);
      if (row.status === "discarded") throw new Error(COPY_DISCARDED);
      skippedIn.push(id);
    }
    const revoked = await bypassAudit(() => tx.aiSlipDuplicateDecision.updateMany({
      where: { id: decisionId, revokedAt: null }, data: { revokedAt: new Date(), revokedById: ownerId },
    }));
    if (revoked.count !== 1) throw new Error(DECISION_GONE);
    for (const id of skippedIn) {
      await tx.aiInboxFile.update({
        where: { id }, data: { status: "extracted", handoffKind: null, handoff: Prisma.DbNull, checkedAt: null, checkedById: null }, select: HANDOFF_AUDIT_SELECT,
      });
    }
    return skippedIn;
  }, HANDOFF_TX_OPTIONS));

  await writeAuditLog({
    tableName: INBOX_TABLE, recordId: String(found.fileId), action: "duplicate_review_revoke", userId: ownerId,
    before: { decisionId, verdict: found.verdict, slip: { fileId: found.fileId, no: found.slipNo }, other: { fileId: found.otherFileId, no: found.otherSlipNo } },
    after: { reopened },
  }).catch((e) => console.error("[hop-tep-ai] ghi audit duplicate_review_revoke thất bại", e));
  return { reopened };
}
