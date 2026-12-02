/**
 * Thông báo `hop_tep_ai_upload` cho chủ (`AI_OWNER_USER_ID`): mỗi đợt tải một thông báo. Một "đợt" là các lần tải
 * của cùng một người không cách nhau quá 10 phút — tệp đầu tiên của đợt gửi thông báo, các tệp sau thì không.
 * Chủ tự tải thì không báo. Lỗi thông báo chỉ ghi log, không làm hỏng việc tải lên.
 *
 * Không phải file "use server".
 */

import "server-only";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { createNotification } from "@/lib/notification/notification-service";

export const UPLOAD_BATCH_GAP_MS = 10 * 60 * 1000;

export async function notifyOwnerOfUpload(uploaderId: string, itemId: number, now = new Date()): Promise<void> {
  try {
    const ownerId = env.AI_OWNER_USER_ID;
    if (!ownerId || ownerId === uploaderId) return;
    const earlier = await prisma.aiInboxFile.findFirst({
      where: { uploaderId, id: { not: itemId }, createdAt: { gte: new Date(now.getTime() - UPLOAD_BATCH_GAP_MS) } },
      select: { id: true },
    });
    if (earlier) return;
    const uploader = await prisma.user.findUnique({ where: { id: uploaderId }, select: { name: true } });
    await createNotification({
      userId: ownerId, type: "hop_tep_ai_upload", title: "Tệp mới trong Hộp tệp AI",
      body: `${uploader?.name ?? "Nhân viên"} vừa tải tệp lên Hộp tệp AI`, link: "/hop-tep-ai",
    });
  } catch (err) {
    console.error("[hop-tep-ai] gửi thông báo tải lên thất bại", err instanceof Error ? err.message : err);
  }
}
