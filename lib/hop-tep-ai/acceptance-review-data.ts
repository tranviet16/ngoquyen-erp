/**
 * Dữ liệu trang duyệt biên bản nghiệm thu: bản nháp dựng từ kết quả đọc chi tiết, dự án chủ đã xác nhận (chỉ đọc),
 * đối tác chủ đã xác nhận (quyết định giá trị in là giá trị CĐT hay giá trị nội bộ), và hạng mục đang dùng của dự án.
 * Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Không phải file "use server"; quyền (chủ) do trang kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { acceptanceTargetOf } from "./acceptance-commit";
import { buildAcceptanceDraft, type AcceptanceDraft, type AcceptanceSide, type ProjectCategoryLite } from "./acceptance-draft";
import { acceptanceExtractSchema } from "./extract/acceptance-extract-schema";

export interface AcceptanceReviewModel {
  itemId: number;
  draft: AcceptanceDraft;
  categories: ProjectCategoryLite[];
  project: { id: number; code: string; name: string };
  /** Chữ công trình in trên biên bản (đối chiếu với dự án đã chọn). */
  printedProject: string | null;
  side: AcceptanceSide;
  /** Đối tác chủ đã xác nhận: đội thi công (tên) hoặc chủ đầu tư / không rõ. */
  counterparty: { role: string; name: string | null };
}

/** Đối tác đã xác nhận trên thẻ (vai trò và id). */
function confirmedCounterparty(confirmed: Prisma.JsonValue | null): { role: string; id: number | null } {
  const c = confirmed && typeof confirmed === "object" && !Array.isArray(confirmed) ? (confirmed as Record<string, unknown>) : {};
  const cp = c.counterparty && typeof c.counterparty === "object" ? (c.counterparty as Record<string, unknown>) : {};
  return { role: typeof cp.role === "string" ? cp.role : "none", id: typeof cp.id === "number" ? cp.id : null };
}

/** `null` khi tệp không còn chờ duyệt biên bản, dự án đã bị xóa, hoặc kết quả đọc / lựa chọn không đúng dạng biên bản. */
export async function getAcceptanceReview(itemId: number): Promise<AcceptanceReviewModel | null> {
  const row = await prisma.aiInboxFile.findFirst({ where: { id: itemId, status: "extracted" }, select: { confirmed: true, extraction: true } });
  if (!row) return null;
  const target = acceptanceTargetOf(row.confirmed);
  const parsed = acceptanceExtractSchema.safeParse(row.extraction);
  if (!target || !parsed.success) return null;
  const cp = confirmedCounterparty(row.confirmed);
  // Biên bản với đội thi công: giá trị in là giá trị nội bộ (công ty trả đội), không phải giá trị với CĐT.
  const side: AcceptanceSide = cp.role === "contractor" ? "crew" : "owner";
  const [project, categories, crew] = await Promise.all([
    prisma.project.findFirst({ where: { id: target.projectId, deletedAt: null }, select: { id: true, code: true, name: true } }),
    prisma.projectCategory.findMany({
      where: { projectId: target.projectId, deletedAt: null },
      select: { id: true, code: true, name: true },
      orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
    }),
    cp.role === "contractor" && cp.id !== null ? prisma.contractor.findUnique({ where: { id: cp.id }, select: { name: true } }) : null,
  ]);
  if (!project) return null;
  return {
    itemId, draft: buildAcceptanceDraft(parsed.data, categories, side), categories, project,
    printedProject: parsed.data.projectText, side, counterparty: { role: cp.role, name: crew?.name ?? null },
  };
}
