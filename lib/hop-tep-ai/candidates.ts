/**
 * Ứng viên lấy từ ERP cho bước phân loại (gửi vào prompt) và cho bước dựng đề xuất (lọc id, khớp NCC / đội).
 * "Đang hoạt động": dự án `status = active` chưa xóa; chủ thể, NCC, đội chưa xóa.
 *
 * Không phải file "use server"; chỉ chạy ở server.
 */

import "server-only";
import { getViewableProjectIds } from "@/lib/acl/effective";
import { resolveContractor } from "@/lib/import/conflict-resolver";
import { prisma } from "@/lib/prisma";
import type { Classification } from "./classify-schema";
import type { EntityCandidate, ProjectCandidate } from "./classify-prompt";
import type { ResolveContext } from "./proposal-resolve";

const ACTIVE_PROJECT = { deletedAt: null, status: "active" } as const;

export async function loadActiveProjects(): Promise<(ProjectCandidate & { entityId: number | null })[]> {
  return prisma.project.findMany({
    where: ACTIVE_PROJECT,
    select: { id: true, code: true, name: true, ownerInvestor: true, entityId: true },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
  });
}

export async function loadEntities(): Promise<EntityCandidate[]> {
  return prisma.entity.findMany({ where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } });
}

/** Dự án người dùng xem được, trong số dự án đang hoạt động (danh sách gợi ý của form tải lên). */
export async function viewableActiveProjects(userId: string): Promise<{ id: number; code: string; name: string }[]> {
  const viewable = await getViewableProjectIds(userId);
  if (viewable.kind === "none") return [];
  return prisma.project.findMany({
    where: { ...ACTIVE_PROJECT, ...(viewable.kind === "subset" ? { id: { in: viewable.ids } } : {}) },
    select: { id: true, code: true, name: true },
    orderBy: [{ code: "asc" }, { id: "asc" }],
  });
}

export async function canUserViewProject(userId: string, projectId: number): Promise<boolean> {
  const viewable = await getViewableProjectIds(userId);
  return viewable.kind === "all" || (viewable.kind === "subset" && viewable.ids.includes(projectId));
}

/** Ngữ cảnh lọc / khớp cho một kết quả phân loại của tệp do `uploaderId` tải lên. */
export async function loadResolveContext(
  item: { uploaderId: string; hintProjectId: number | null }, ai: Classification,
): Promise<ResolveContext> {
  const [projects, entities, suppliers, uploaderCanView, contractorMatches] = await Promise.all([
    prisma.project.findMany({ where: ACTIVE_PROJECT, select: { id: true } }),
    prisma.entity.findMany({ where: { deletedAt: null }, select: { id: true } }),
    ai.counterparty.role === "supplier"
      ? prisma.supplier.findMany({ where: { deletedAt: null }, select: { id: true, name: true, taxCode: true } })
      : Promise.resolve([]),
    item.hintProjectId === null ? Promise.resolve(false) : canUserViewProject(item.uploaderId, item.hintProjectId),
    ai.counterparty.role === "contractor" && ai.counterparty.printedName
      ? resolveContractor(ai.counterparty.printedName).then((r) => r.candidates.map((c) => ({ id: c.id, score: c.score })))
      : Promise.resolve(null),
  ]);
  return {
    projectIds: new Set(projects.map((p) => p.id)),
    entityIds: new Set(entities.map((e) => e.id)),
    suppliers,
    contractorMatches,
    hint: { projectId: item.hintProjectId, uploaderCanView },
  };
}
