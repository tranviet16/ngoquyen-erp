/**
 * "Mở lại" một tệp đã đóng ở dạng "chỉ tóm tắt" (thường do xác nhận nhầm loại tài liệu): tệp về bước xác nhận với đề xuất
 * sẵn có của AI, để chủ chọn loại khác. Không tốn lượt đọc; lượt đọc chi tiết của loại chọn sau đó tính lại từ đầu.
 *
 * Chỉ mở lại được tệp chưa sinh ra gì: chưa lưu vào hồ sơ dự án (`handoff` chỉ có `kind`) và chưa có kết quả đọc chi
 * tiết. Tệp đã lưu hồ sơ thì hồ sơ vẫn còn ở dự án, mở lại sẽ để hai nơi cùng nhận một tệp.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import { bypassAudit } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { INBOX_TABLE, ITEM_GONE } from "./handoff-tx";

export const NOT_REOPENABLE = "Chỉ mở lại được tệp chỉ giữ tóm tắt, chưa lưu vào hồ sơ dự án — tải lại trang";

/** Điều kiện mở lại, dùng chung cho nút trên trang và lệnh ghi. */
const reopenableWhere = (itemId: number) => ({
  id: itemId, status: "handed_off", handoffKind: "summary_only",
  handoff: { equals: { kind: "summary_only" } }, extraction: { equals: Prisma.DbNull },
}) satisfies Prisma.AiInboxFileWhereInput;

export const canReopenItem = async (itemId: number): Promise<boolean> =>
  (await prisma.aiInboxFile.count({ where: reopenableWhere(itemId) })) === 1;

/**
 * Một lệnh compare-and-set: chen với "Lưu vào hồ sơ dự án" (khóa dòng, ghi `handoff.contractId`) thì chỉ một bên thành
 * công. Lựa chọn cũ bị xóa cùng bàn giao, và còn lại ở audit.
 */
export async function reopenSummary(itemId: number, ownerId: string): Promise<void> {
  const row = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, stage: true, readAttempts: true, handoff: true, confirmed: true } });
  if (!row || row.status === "discarded") throw new Error(ITEM_GONE);
  const result = await bypassAudit(() =>
    prisma.aiInboxFile.updateMany({
      where: reopenableWhere(itemId),
      data: {
        status: "proposed", handoffKind: null, handoff: Prisma.DbNull, confirmed: Prisma.DbNull, confirmedById: null, confirmedAt: null,
        stage: "classify", readAttempts: 0, readError: null,
      },
    }),
  );
  if (result.count !== 1) throw new Error(NOT_REOPENABLE);
  await writeAuditLog({
    tableName: INBOX_TABLE, recordId: String(itemId), action: "reopen", userId: ownerId,
    before: { status: row.status, stage: row.stage, readAttempts: row.readAttempts, handoff: row.handoff, confirmed: row.confirmed },
    after: { status: "proposed", stage: "classify", readAttempts: 0 },
  });
}
