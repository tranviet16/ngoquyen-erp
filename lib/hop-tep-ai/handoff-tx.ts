/**
 * Khung bàn giao của Hộp tệp AI: MỌI lần ghi sang module đích (phase 2–7) đi qua `withInboxHandoff`. Tất cả
 * chạy trong một `prisma.$transaction` (timeout 60 giây) dưới `withUserContext(ownerId)`:
 *
 *   1. `SELECT … FROM ai_inbox_files WHERE id = $1 FOR UPDATE`;
 *   2. kiểm `status` đúng giá trị mong đợi và `handoff IS NULL` — sai thì từ chối, chưa ghi gì;
 *   3. LỆNH GHI ĐẦU TIÊN: `status = handed_off`, `handoff = {kind, pending: true}`, cùng `confirmed` của chủ;
 *   4. `fn(tx)`: kiểm tra và ghi dữ liệu nghiệp vụ, trả về các id;
 *   5. ghi các id đó vào `handoff`.
 *
 * Hai lần xác nhận song song: lần sau chờ khóa dòng, rồi thấy `handed_off` và bị từ chối — chỉ bàn giao một lần.
 * Audit của `update` / `create` ghi trên kết nối riêng (không rollback cùng transaction), nên lỗi sau lần ghi
 * đầu thì ghi thêm audit bù `commit_failed`. Bước có I/O tệp nằm NGOÀI khung (bước riêng, thử lại được theo id
 * đã lưu).
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { withUserContext } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import type { HandoffKind, InboxStatus } from "./inbox-types";

export const HANDOFF_TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 } as const;
export const INBOX_TABLE = "AiInboxFile";
export const ITEM_GONE = "Tệp không còn trong Hộp tệp AI — tải lại trang";
export const HANDOFF_STALE = "Tệp vừa được xử lý ở nơi khác — tải lại trang";

/** Client của transaction trên client có audit (không phải `Prisma.TransactionClient` gốc). */
export type InboxTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Cột của dòng được khóa (không kèm đề xuất / kết quả AI dài). */
export interface LockedInboxRow {
  id: number;
  status: InboxStatus;
  handoff: Prisma.JsonValue | null;
  handoffKind: string | null;
  confirmed: Prisma.JsonValue | null;
  uploaderId: string;
  storedPath: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  confirmedAt: Date | null;
  readStartedAt: Date | null;
}

/**
 * Ảnh sau (`afterJson`) của dòng audit `update` chỉ gồm các cột này. Ảnh trước do extension audit tự đọc nên vẫn
 * là cả dòng (gồm đề xuất của AI) — chấp nhận được: đề xuất là dữ liệu chủ đã thấy, không có bí mật.
 */
export const HANDOFF_AUDIT_SELECT = { id: true, status: true, handoffKind: true, handoff: true, confirmedById: true, confirmedAt: true } as const;

export async function lockInboxRow(tx: Pick<InboxTx, "$queryRaw">, itemId: number): Promise<LockedInboxRow | null> {
  const rows = await tx.$queryRaw<LockedInboxRow[]>`
    SELECT id, status, handoff, "handoffKind", confirmed, "uploaderId", "storedPath", filename, "mimeType", "sizeBytes", "confirmedAt", "readStartedAt"
    FROM ai_inbox_files WHERE id = ${itemId} FOR UPDATE`;
  return rows[0] ?? null;
}

export interface InboxHandoffArgs {
  itemId: number;
  ownerId: string;
  /** Trạng thái dòng phải có lúc khóa. */
  expect: readonly InboxStatus[];
  kind: HandoffKind;
  /** Lựa chọn chủ đã xác nhận (ghi cùng lệnh ghi đầu tiên). */
  confirmed: Prisma.InputJsonValue;
  /** Thời hạn transaction khác mặc định (vd. bàn giao import chạy cả bước xem trước bên trong). */
  timeoutMs?: number;
}

/** Ghi audit bù khi transaction hỏng sau lần ghi đầu (audit của lần ghi đó đã nằm lại ở kết nối riêng). */
export async function auditHandoffFailed(itemId: number, ownerId: string, err: unknown): Promise<void> {
  const reason = err instanceof Error ? err.message.slice(0, 300) : "lỗi không rõ";
  await writeAuditLog({ tableName: INBOX_TABLE, recordId: String(itemId), action: "commit_failed", userId: ownerId, after: { reason } })
    .catch((e) => console.error("[hop-tep-ai] ghi audit bù commit_failed thất bại", e));
}

export async function withInboxHandoff<T extends Record<string, Prisma.InputJsonValue | null>>(
  args: InboxHandoffArgs, fn: (tx: InboxTx, row: LockedInboxRow) => Promise<T>,
): Promise<T> {
  let firstWriteDone = false;
  try {
    return await withUserContext(args.ownerId, () =>
      prisma.$transaction(async (tx) => {
        const row = await lockInboxRow(tx, args.itemId);
        if (!row) throw new Error(ITEM_GONE);
        if (!args.expect.includes(row.status) || row.handoff !== null) throw new Error(HANDOFF_STALE);

        await tx.aiInboxFile.update({
          where: { id: args.itemId },
          data: {
            status: "handed_off", handoffKind: args.kind, handoff: { kind: args.kind, pending: true },
            confirmed: args.confirmed, confirmedById: args.ownerId, confirmedAt: new Date(),
          },
          select: HANDOFF_AUDIT_SELECT,
        });
        firstWriteDone = true;

        const ids = await fn(tx, row);
        await tx.aiInboxFile.update({ where: { id: args.itemId }, data: { handoff: { kind: args.kind, ...ids } }, select: HANDOFF_AUDIT_SELECT });
        return ids;
      }, args.timeoutMs ? { ...HANDOFF_TX_OPTIONS, timeout: args.timeoutMs } : HANDOFF_TX_OPTIONS),
    );
  } catch (err) {
    if (firstWriteDone) await auditHandoffFailed(args.itemId, args.ownerId, err);
    throw err;
  }
}
