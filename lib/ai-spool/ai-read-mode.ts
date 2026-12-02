/**
 * Công tắc AI đọc tệp (`AI_READ_MODE=off|cli|api`) và "chủ" — người duy nhất được cho AI đọc.
 *
 * Chủ là đúng một tài khoản `AI_OWNER_USER_ID`, phải tồn tại, là admin và đang hoạt động; kiểm lại ở mỗi lần
 * dùng (vô hiệu hóa tài khoản là mất quyền ngay). Thiếu cấu hình → không ai là chủ. Điều khoản của ghế
 * Claude không cho nhiều người dùng chung một ghế, nên quyền module (kể cả admin khác) không bao giờ đủ.
 */

import "server-only";
import { env } from "@/lib/env";
import type { AiReadMode } from "@/lib/env-schema";
import { prisma } from "@/lib/prisma";

export type { AiReadMode };

export const NOT_OWNER_MESSAGE = "Chỉ chủ doanh nghiệp được cho AI đọc tệp";
export const AI_OFF_MESSAGE = "AI đọc tệp đang tắt — vẫn tải lên và nhập tay được";

/** Đọc lúc gọi (không chốt lúc nạp module) để đổi được trong test. */
export const aiReadMode = (): AiReadMode => env.AI_READ_MODE;

export async function isAiOwner(userId: string): Promise<boolean> {
  const ownerId = env.AI_OWNER_USER_ID;
  if (!ownerId || userId !== ownerId) return false;
  const user = await prisma.user.findUnique({ where: { id: ownerId }, select: { role: true, isActive: true } });
  return user?.role === "admin" && user.isActive === true;
}

/** `AI_OWNER_USER_ID` có đặt và trỏ tới một admin đang hoạt động (có người cho AI đọc được). */
export async function aiOwnerConfigured(): Promise<boolean> {
  const ownerId = env.AI_OWNER_USER_ID;
  return ownerId ? isAiOwner(ownerId) : false;
}

export async function requireAiOwner(userId: string): Promise<void> {
  if (!(await isAiOwner(userId))) throw new Error(NOT_OWNER_MESSAGE);
}
