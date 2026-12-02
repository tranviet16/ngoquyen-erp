import { notFound } from "next/navigation";
import { requireModuleAccess } from "@/lib/acl/guards";
import { canAccessEntitlement } from "@/lib/acl/effective";
import { getInvoicePdfReview } from "@/lib/du-an/dt-hd-tt/invoice-pdf-service";
import { InvoicePdfReview } from "./invoice-pdf-review";

/**
 * Trang duyệt một PDF hóa đơn: bản nháp dựng lại từ kết quả AI đã lưu (không gọi AI). Xem cần quyền đọc dự án;
 * ghi / bỏ cần `create`; hoàn tác cần `edit`. PDF của công trình khác → 404.
 */
export default async function InvoicePdfReviewPage({ params }: { params: Promise<{ id: string; pdfId: string }> }) {
  const { id, pdfId: rawPdfId } = await params;
  const projectId = Number(id);
  const pdfId = Number(rawPdfId);
  if (!Number.isInteger(projectId) || projectId <= 0 || !Number.isInteger(pdfId) || pdfId <= 0) notFound();
  const { userId } = await requireModuleAccess("du-an", {
    minLevel: "read",
    scope: { kind: "project", projectId },
  });

  const [model, canCreate, canEdit] = await Promise.all([
    getInvoicePdfReview(pdfId, projectId),
    canAccessEntitlement(userId, "du-an", { minLevel: "create", scope: { kind: "project", projectId } }),
    canAccessEntitlement(userId, "du-an", { minLevel: "edit", scope: { kind: "project", projectId } }),
  ]);
  if (!model) notFound();

  return <InvoicePdfReview projectId={projectId} model={model} canCreate={canCreate} canEdit={canEdit} />;
}
