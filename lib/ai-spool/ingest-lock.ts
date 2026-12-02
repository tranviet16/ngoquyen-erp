/**
 * Khóa nhận kết quả của máy đọc: một lần nhận cho mỗi loại việc tại một thời điểm, dù chủ mở nhiều tab (mỗi
 * tab tự làm mới 5 giây). Dùng `pg_try_advisory_xact_lock` trong một transaction giữ suốt lượt nhận — khóa
 * gắn với đúng kết nối của transaction đó và tự nhả khi transaction kết thúc, kể cả khi lỗi. Không lấy được
 * khóa thì bỏ qua lượt này (lượt sau sẽ nhận).
 *
 * `fn` ghi bằng client toàn cục (kết nối khác): mỗi lần ghi kết quả vẫn là compare-and-set riêng, khóa chỉ
 * tránh hai lượt nhận chạy chồng và ghi audit trùng.
 */

import "server-only";
import { prisma } from "@/lib/prisma";

const LOCK_NAMESPACE = 0x4e51_4149; // "NQAI"

export const INGEST_LOCK_KEYS = { invoice: 1, inbox: 2 } as const;

export type IngestLockResult<T> = { ran: true; value: T } | { ran: false };

export async function withIngestLock<T>(key: number, fn: () => Promise<T>): Promise<IngestLockResult<T>> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK_NAMESPACE}::int, ${key}::int) AS locked`;
    if (!rows[0]?.locked) return { ran: false } as const;
    return { ran: true, value: await fn() } as const;
  }, { timeout: 120_000, maxWait: 10_000 });
}
