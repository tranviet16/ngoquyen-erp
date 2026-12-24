/**
 * Vòng đời đọc của một tệp trong Hộp tệp AI. Mọi lần đổi trạng thái là compare-and-set
 * (`bypassAudit(updateMany({ where: { id, status, … } }))`) và có dòng audit riêng, người thực hiện là chủ:
 *
 *   classify: uploaded ──giành quyền──▶ reading ──kết quả──▶ proposed  (hoàn lượt / lỗi → uploaded)
 *   extract:  proposed ──giành quyền──▶ extracting ──kết quả──▶ extracted (hoàn lượt / lỗi → proposed)
 *             extracted ──đọc lại──▶ extracting (`delivery-reread.ts`, chỉ phiếu giao hàng chưa ghi sổ)
 *
 * `readAttempts` đếm lượt của giai đoạn hiện tại (đặt lại khi sang `extract` và khi đọc lại). `proposal` và `extraction`
 * chỉ được ghi khi còn NULL. Tên việc `inbox-<id>-<readStartedAt>` mang mốc giành quyền, nên kết quả chỉ được ghi
 * khi dòng vẫn ở đúng lần giành quyền đó.
 *
 * Không phải file "use server"; quyền do server action kiểm.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import { bypassAudit } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { jobName, SPOOL_ROOT } from "@/lib/ai-spool/spool-paths";
import { isJobAlive, removeQueuedJob } from "@/lib/ai-spool/spool-store";
import { INBOX_TABLE } from "./handoff-tx";
import { MAX_READ_ATTEMPTS, type InboxStatus } from "./inbox-types";

const LOG_TAG = "[hop-tep-ai]";
/** Lần đọc ở `reading` / `extracting` mà không còn việc trong spool quá mốc này thì được giành lại / bỏ. */
export const STALE_READ_MS = 10 * 60 * 1000;
export const staleBefore = (now: Date) => new Date(now.getTime() - STALE_READ_MS);

export const inboxJobName = (itemId: number, claimedAt: Date) => jobName("inbox", itemId, claimedAt);

/**
 * Dấu của lần đọc đã cho ra kết quả đang lưu. Trang duyệt giữ dấu này và gửi kèm khi ghi: tệp được đọc lại sau khi mở
 * trang thì dấu khác, nên số liệu của lần đọc cũ không ghi vào sổ được.
 */
export const readTokenOf = (claimedAt: Date | null): string => claimedAt?.toISOString() ?? "";
export const READ_REPLACED = "Tệp đã được AI đọc lại sau khi bạn mở trang này — tải lại trang để duyệt kết quả mới";

export const INFRA_REFUND_MESSAGE = "AI tạm dừng khi đọc tệp này — lượt đọc đã được hoàn, cho đọc lại khi AI chạy lại";

/** Trạng thái đang đọc của từng giai đoạn và trạng thái trở về khi hoàn lượt / đọc lỗi. */
export const READING_STATUS = { classify: "reading", extract: "extracting" } as const;
export const BEFORE_READ_STATUS = { classify: "uploaded", extract: "proposed" } as const;
export type ReadStage = keyof typeof READING_STATUS;

/**
 * Giành quyền đọc phân loại: còn lượt, chưa có đề xuất, đang `uploaded` hoặc `reading` đã kẹt. Tệp Excel cũng
 * giành được — nơi xếp việc đã kiểm lại là tệp không khớp mẫu import (khớp mẫu thì không bao giờ tốn lượt AI).
 */
export async function claimClassifyRead(itemId: number, now: Date): Promise<boolean> {
  const result = await bypassAudit(() =>
    prisma.aiInboxFile.updateMany({
      where: {
        id: itemId, stage: "classify", proposal: { equals: Prisma.DbNull }, readAttempts: { lt: MAX_READ_ATTEMPTS },
        OR: [{ status: "uploaded" }, { status: "reading", readStartedAt: { lt: staleBefore(now) } }],
      },
      data: { status: "reading", readStartedAt: now, readAttempts: { increment: 1 }, readError: null },
    }),
  );
  return result.count === 1;
}

/** Ghi kết quả của lần đọc `claimedAt` ở giai đoạn `stage` — chỉ khi chưa bị lần đọc khác thu hồi. */
export async function finishRead(
  itemId: number, stage: ReadStage, claimedAt: Date, data: Prisma.AiInboxFileUpdateManyMutationInput,
): Promise<boolean> {
  const written = stage === "classify" ? { proposal: { equals: Prisma.DbNull } } : { extraction: { equals: Prisma.DbNull } };
  const result = await bypassAudit(() =>
    prisma.aiInboxFile.updateMany({ where: { id: itemId, stage, status: READING_STATUS[stage], readStartedAt: claimedAt, ...written }, data }),
  );
  return result.count === 1;
}

/** Hoàn một lượt đọc của lần giành quyền `claimedAt` (lỗi hạ tầng, hoặc xếp việc hỏng). Ghi audit `ai_refund`. */
export async function refundRead(
  itemId: number, stage: ReadStage, claimedAt: Date, a: { userId: string; job: string; reason: string; message?: string | null },
): Promise<boolean> {
  const result = await bypassAudit(() =>
    prisma.aiInboxFile.updateMany({
      where: { id: itemId, stage, status: READING_STATUS[stage], readStartedAt: claimedAt, readAttempts: { gt: 0 } },
      data: { status: BEFORE_READ_STATUS[stage], readAttempts: { decrement: 1 }, readError: a.message ?? null },
    }),
  );
  if (result.count !== 1) return false;
  await writeAuditLog({ tableName: INBOX_TABLE, recordId: String(itemId), action: "ai_refund", userId: a.userId, after: { job: a.job, stage, reason: a.reason } });
  return true;
}

/**
 * Tình trạng của một dòng đang đọc: `waiting_worker` (còn việc trong spool — không giành lại, không gọi là kẹt;
 * spool lỗi cũng coi là còn), `running` (không còn việc, chưa quá 10 phút), `stale` (giành lại / bỏ được).
 */
export type ReadingState = "waiting_worker" | "running" | "stale";

export async function readingState(itemId: number, claimedAt: Date | null, now: Date): Promise<ReadingState> {
  if (claimedAt && SPOOL_ROOT) {
    try {
      if (await isJobAlive(inboxJobName(itemId, claimedAt))) return "waiting_worker";
    } catch (err) {
      console.error(LOG_TAG, `kiểm việc của tệp #${itemId}`, err instanceof Error ? err.message : err);
      return "waiting_worker";
    }
  }
  return claimedAt !== null && claimedAt >= staleBefore(now) ? "running" : "stale";
}

export const READING_MESSAGE: Record<Exclude<ReadingState, "stale">, string> = {
  waiting_worker: "Tệp đang chờ máy đọc — chờ kết quả",
  running: "Tệp vừa được xếp đọc — chờ một lát",
};

const READING_STATUSES: readonly InboxStatus[] = ["reading", "extracting"];

/**
 * Bỏ một tệp. Chủ bỏ được ở mọi trạng thái (kể cả đã chuyển — dòng ở module đích giữ nguyên); người tải lên chỉ
 * bỏ được khi tệp còn `uploaded`. Tệp đang chờ máy đọc thì rút việc khỏi `queue/` trước; kết quả đến muộn bị bỏ
 * qua vì dòng đã đổi trạng thái.
 */
export async function discardInboxItem(itemId: number, actor: { userId: string; isOwner: boolean }, now: Date): Promise<void> {
  const row = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, uploaderId: true, readStartedAt: true, handoffKind: true } });
  if (!row || row.status === "discarded") throw new Error("Tệp không còn trong Hộp tệp AI — tải lại trang");
  if (!actor.isOwner && !(row.uploaderId === actor.userId && row.status === "uploaded")) {
    throw new Error("Chỉ bỏ được tệp của mình khi tệp chưa được xử lý");
  }
  const status = row.status as InboxStatus;
  if (READING_STATUSES.includes(status)) {
    const state = await readingState(itemId, row.readStartedAt, now);
    if (state === "running") throw new Error("Tệp đang được xếp đọc — chờ một lát (hoặc 10 phút) rồi bỏ");
    if (state === "waiting_worker" && row.readStartedAt) await removeQueuedJob(inboxJobName(itemId, row.readStartedAt));
  }
  // Compare-and-set theo trạng thái (và mốc giành quyền) vừa đọc: dòng đổi giữa chừng thì báo tải lại. Bản đọc của
  // sổ ngân hàng chứa dòng tiền công ty: bỏ tệp thì xóa luôn bản đọc.
  const clearLedger = row.handoffKind === "bank_reconciliation";
  const result = await bypassAudit(() =>
    prisma.aiInboxFile.updateMany({
      where: { id: itemId, status, readStartedAt: row.readStartedAt, handoffKind: row.handoffKind },
      data: { status: "discarded", discardedAt: now, ...(clearLedger ? { extraction: Prisma.DbNull } : {}) },
    }),
  );
  if (result.count !== 1) throw new Error("Tệp vừa đổi trạng thái — tải lại trang");
  await writeAuditLog({ tableName: INBOX_TABLE, recordId: String(itemId), action: "discard", userId: actor.userId, before: { status }, after: { status: "discarded" } });
}
