/**
 * Dữ liệu trang duyệt phiếu giao hàng: bản nháp dựng từ kết quả đọc chi tiết, NCC và dự án chủ đã xác nhận (chỉ
 * đọc), và danh mục vật tư đang dùng để gán từng dòng. Bản đang sửa chỉ nằm ở trình duyệt.
 *
 * Không phải file "use server"; quyền (chủ) do trang kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import { deliveryTargetOf } from "./delivery-commit";
import { buildDeliveryDraft, type CatalogItem, type DeliveryDraft } from "./delivery-draft";
import { deliveryExtractSchema } from "./extract/delivery-extract-schema";

export interface DeliveryReviewModel {
  itemId: number;
  draft: DeliveryDraft;
  items: CatalogItem[];
  supplier: { id: number; name: string; taxCode: string | null };
  project: { id: number; code: string; name: string };
}

/** `null` khi tệp không còn chờ duyệt phiếu, hoặc kết quả đọc / lựa chọn không đúng dạng phiếu. */
export async function getDeliveryReview(itemId: number): Promise<DeliveryReviewModel | null> {
  const row = await prisma.aiInboxFile.findFirst({
    where: { id: itemId, status: "extracted" },
    select: { confirmed: true, extraction: true },
  });
  if (!row) return null;
  const target = deliveryTargetOf(row.confirmed);
  const parsed = deliveryExtractSchema.safeParse(row.extraction);
  if (!target || !parsed.success) return null;
  const [items, supplier, project] = await Promise.all([
    prisma.item.findMany({ where: { deletedAt: null }, select: { id: true, code: true, name: true, unit: true }, orderBy: { name: "asc" } }),
    prisma.supplier.findUnique({ where: { id: target.supplierId }, select: { id: true, name: true, taxCode: true } }),
    prisma.project.findUnique({ where: { id: target.projectId }, select: { id: true, code: true, name: true } }),
  ]);
  if (!supplier || !project) return null;
  return { itemId, draft: buildDeliveryDraft(parsed.data, items), items, supplier, project };
}
