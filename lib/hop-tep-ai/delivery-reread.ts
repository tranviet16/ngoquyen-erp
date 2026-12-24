/**
 * "Đọc lại" một tệp phiếu giao hàng đã đọc chi tiết mà chưa ghi sổ: máy đọc chép lại cả tài liệu, kết quả cũ bị thay.
 * Dùng khi kết quả thiếu phiếu (đọc bằng máy đọc một phiếu mỗi tệp) hoặc sai nhiều. NCC và công trình đã xác nhận giữ
 * nguyên, số lượt đọc tính lại từ đầu.
 *
 *   extracted ──giành quyền (xóa `extraction`)──▶ extracting ──▶ extracted, hoặc proposed khi lần đọc mới hỏng
 *
 * Mọi từ chối xảy ra trước lệnh giành quyền nên kết quả cũ còn nguyên; xếp việc hỏng sau đó thì kết quả cũ được trả lại.
 * Lệnh giành quyền và dòng audit giữ kết quả cũ nằm trong một transaction (`DetailJob.replaced`).
 * Tệp đã ghi vào sổ không đọc lại được: các dòng đã ghi vẫn còn, đọc lại sẽ dẫn tới ghi hai lần.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import { bypassAudit } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { confirmedDocType, detailReaderFor, queueDetailJob, type ClaimDb } from "./detail-read";
import { INBOX_TABLE, ITEM_GONE } from "./handoff-tx";
import { READ_REPLACED, readTokenOf } from "./inbox-store";

export const REREAD_UNAVAILABLE = "Chỉ đọc lại được phiếu giao hàng đang chờ duyệt, chưa ghi vào sổ — tải lại trang";

/** Lần đọc đang lưu ở dòng, trước khi đọc lại. */
export interface StoredRead {
  confirmed: Prisma.InputJsonValue;
  extraction: Prisma.InputJsonValue;
  readAttempts: number;
  readStartedAt: Date | null;
}

/**
 * Giành quyền đọc lại và xóa kết quả cũ trong một lệnh. Dòng phải vẫn ở đúng lần đọc và lựa chọn `old`, chưa bàn giao:
 * ghi vào sổ, bỏ tệp hay một lần đọc lại khác chen trước thì không giành được.
 */
export async function claimDeliveryReread(db: ClaimDb, itemId: number, now: Date, old: StoredRead): Promise<boolean> {
  const result = await bypassAudit(() =>
    db.aiInboxFile.updateMany({
      where: {
        id: itemId, stage: "extract", status: "extracted", handoff: { equals: Prisma.DbNull },
        confirmed: { equals: old.confirmed }, readStartedAt: old.readStartedAt,
      },
      data: { status: "extracting", extraction: Prisma.DbNull, readAttempts: 1, readStartedAt: now, readError: null },
    }),
  );
  return result.count === 1;
}

/** Trả lại kết quả cũ khi không xếp được việc của lần giành quyền `now`. Ghi audit `ai_refund`. */
async function restoreRead(itemId: number, now: Date, old: StoredRead, a: { userId: string; job: string }): Promise<void> {
  const result = await bypassAudit(() =>
    prisma.aiInboxFile.updateMany({
      where: { id: itemId, stage: "extract", status: "extracting", readStartedAt: now, extraction: { equals: Prisma.DbNull } },
      data: { status: "extracted", extraction: old.extraction, readAttempts: old.readAttempts, readStartedAt: old.readStartedAt },
    }),
  );
  if (result.count !== 1) return;
  await writeAuditLog({
    tableName: INBOX_TABLE, recordId: String(itemId), action: "ai_refund", userId: a.userId,
    after: { job: a.job, stage: "extract", reason: "queue_failed", restored: true },
  });
}

/** Xếp lần đọc lại. `readToken` là dấu của lần đọc người duyệt đang nhìn. Ném Error tiếng Việt khi không xếp được. */
export async function queueDeliveryReread(itemId: number, ownerId: string, readToken: string): Promise<{ job: string }> {
  const item = await prisma.aiInboxFile.findUnique({
    where: { id: itemId },
    select: {
      status: true, mimeType: true, storedPath: true, readAttempts: true, readStartedAt: true, aiPromptVersion: true,
      confirmed: true, extraction: true, handoff: true,
    },
  });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  const reader = detailReaderFor(confirmedDocType(item.confirmed));
  if (item.status !== "extracted" || item.handoff !== null || reader?.docType !== "delivery_slip") throw new Error(REREAD_UNAVAILABLE);
  if (readTokenOf(item.readStartedAt) !== readToken) throw new Error(READ_REPLACED);

  const now = new Date();
  const old: StoredRead = {
    confirmed: item.confirmed as Prisma.InputJsonValue, extraction: item.extraction as Prisma.InputJsonValue,
    readAttempts: item.readAttempts, readStartedAt: item.readStartedAt,
  };
  return queueDetailJob({
    itemId, ownerId, reader, mimeType: item.mimeType, storedPath: item.storedPath, now, attemptsBefore: item.readAttempts, attemptsAfter: 1,
    claim: (db) => claimDeliveryReread(db, itemId, now, old),
    refund: (job) => restoreRead(itemId, now, old, { userId: ownerId, job }),
    replaced: { promptVersion: item.aiPromptVersion, readStartedAt: readToken, extraction: old.extraction },
  });
}
