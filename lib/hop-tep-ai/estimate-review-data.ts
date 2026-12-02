/**
 * Dữ liệu trang duyệt dự toán: bản nháp dựng từ kết quả đọc chi tiết, dự án chủ đã xác nhận (chỉ đọc), hạng mục đang
 * dùng của dự án, và số dòng dự toán dự án đã có (để hỏi "thêm, không thay thế"). Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Không phải file "use server"; quyền (chủ) do trang kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import type { ProjectCategoryLite } from "./acceptance-draft";
import { estimateTargetOf, liveEstimateCount } from "./estimate-commit";
import { buildEstimateDraft, type EstimateDraft } from "./estimate-draft";
import { estimateExtractSchema } from "./extract/estimate-extract-schema";

export interface EstimateReviewModel {
  itemId: number;
  draft: EstimateDraft;
  categories: ProjectCategoryLite[];
  project: { id: number; code: string; name: string };
  /** Số dòng dự toán đang dùng của dự án. */
  existingCount: number;
}

/** `null` khi tệp không còn chờ duyệt dự toán, dự án đã bị xóa, hoặc kết quả đọc / lựa chọn không đúng dạng dự toán. */
export async function getEstimateReview(itemId: number): Promise<EstimateReviewModel | null> {
  const row = await prisma.aiInboxFile.findFirst({ where: { id: itemId, status: "extracted" }, select: { confirmed: true, extraction: true } });
  if (!row) return null;
  const target = estimateTargetOf(row.confirmed);
  const parsed = estimateExtractSchema.safeParse(row.extraction);
  if (!target || !parsed.success) return null;
  const [project, categories, existingCount] = await Promise.all([
    prisma.project.findFirst({ where: { id: target.projectId, deletedAt: null }, select: { id: true, code: true, name: true } }),
    prisma.projectCategory.findMany({
      where: { projectId: target.projectId, deletedAt: null },
      select: { id: true, code: true, name: true },
      orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
    }),
    liveEstimateCount(prisma, target.projectId),
  ]);
  if (!project) return null;
  return { itemId, draft: buildEstimateDraft(parsed.data, categories), categories, project, existingCount };
}
