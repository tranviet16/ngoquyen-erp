/**
 * Danh sách chung các lô ghi từ sổ ngân hàng (mọi tệp, kể cả tệp đã bỏ), mới nhất trước. Hiện trên mọi báo cáo sổ
 * ngân hàng và trang Hộp tệp AI của chủ; hoàn tác theo số lô. Chỉ đọc; không "use server" — quyền do trang / action
 * gọi kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";

export const BATCH_LIST_LIMIT = 200;

export interface BankPaymentBatchView {
  id: number;
  createdAt: string;
  createdBy: string;
  inboxFile: { id: number; filename: string; discarded: boolean };
  rowCount: number;
  totalAmount: number;
  adminOverride: boolean;
  undone: { at: string; by: string } | null;
}

export async function loadBankPaymentBatches(): Promise<BankPaymentBatchView[]> {
  const rows = await prisma.bankPaymentBatch.findMany({
    orderBy: { id: "desc" },
    take: BATCH_LIST_LIMIT,
    select: {
      id: true, createdAt: true, createdById: true, rowCount: true, totalAmount: true, adminOverride: true, undoneAt: true, undoneById: true,
      inboxFile: { select: { id: true, filename: true, status: true } },
    },
  });
  const userIds = [...new Set(rows.flatMap((r) => [r.createdById, ...(r.undoneById ? [r.undoneById] : [])]))];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    createdBy: users.get(r.createdById) ?? r.createdById,
    inboxFile: { id: r.inboxFile.id, filename: r.inboxFile.filename, discarded: r.inboxFile.status === "discarded" },
    rowCount: r.rowCount,
    totalAmount: Math.round(Number(r.totalAmount)),
    adminOverride: r.adminOverride,
    undone: r.undoneAt === null ? null : { at: r.undoneAt.toISOString(), by: users.get(r.undoneById ?? "") ?? r.undoneById ?? "" },
  }));
}

/** Tên NCC và công trình của các kỳ ghi đè (bản xem trước hoàn tác hiện được ở cả trang Hộp tệp AI). */
export async function overrideNamesOf(overrides: readonly { supplierId: number; projectId: number }[]): Promise<{ suppliers: Record<number, string>; projects: Record<number, string> }> {
  if (overrides.length === 0) return { suppliers: {}, projects: {} };
  const [suppliers, projects] = await Promise.all([
    prisma.supplier.findMany({ where: { id: { in: [...new Set(overrides.map((o) => o.supplierId))] } }, select: { id: true, name: true } }),
    prisma.project.findMany({ where: { id: { in: [...new Set(overrides.map((o) => o.projectId))] } }, select: { id: true, code: true, name: true } }),
  ]);
  return {
    suppliers: Object.fromEntries(suppliers.map((s) => [s.id, s.name])),
    projects: Object.fromEntries(projects.map((p) => [p.id, `${p.code} — ${p.name}`])),
  };
}

/** Số lô còn sống (chưa hoàn tác) ghi từ một tệp — câu nhắc khi bỏ tệp. */
export async function liveBatchCountOf(inboxFileId: number): Promise<number> {
  return prisma.bankPaymentBatch.count({ where: { inboxFileId, undoneAt: null } });
}
