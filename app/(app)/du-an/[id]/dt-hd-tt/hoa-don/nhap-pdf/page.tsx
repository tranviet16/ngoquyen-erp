import { notFound } from "next/navigation";
import { requireModuleAccess } from "@/lib/acl/guards";
import { canAccessEntitlement } from "@/lib/acl/effective";
import { isInvoiceAiConfigured } from "@/lib/du-an/dt-hd-tt/invoice-pdf/ai-config";
import { projectReadinessMessage } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-queries";
import { listInvoicePdfs } from "@/lib/du-an/dt-hd-tt/invoice-pdf-service";
import { InvoicePdfList } from "./invoice-pdf-list";
import { UploadPanel } from "./upload-panel";

/**
 * "Nhập từ PDF" của Sổ hóa đơn: tải PDF hóa đơn đầu vào, AI đọc từng tệp, rồi duyệt từng hóa đơn ở tab mới.
 * Xem cần quyền đọc dự án; tải / đọc / bỏ cần `create`. Chưa cấu hình khóa AI hoặc công trình chưa nhận được
 * hóa đơn thì ô tải lên bị tắt kèm câu báo.
 */
export default async function NhapPdfPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isInteger(projectId) || projectId <= 0) notFound();
  const { userId } = await requireModuleAccess("du-an", {
    minLevel: "read",
    scope: { kind: "project", projectId },
  });

  const [rows, canCreate, readiness] = await Promise.all([
    listInvoicePdfs(projectId),
    canAccessEntitlement(userId, "du-an", { minLevel: "create", scope: { kind: "project", projectId } }),
    projectReadinessMessage(projectId),
  ]);
  const aiConfigured = isInvoiceAiConfigured();

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Nhập hóa đơn từ PDF</h2>
        <p className="text-sm text-muted-foreground">
          Mỗi tệp PDF chứa đúng một hóa đơn đầu vào. AI chỉ chép số trên hóa đơn; code kiểm số học, người duyệt đối chiếu với PDF rồi
          mới ghi vào Sổ hóa đơn.
        </p>
      </div>
      {canCreate && <UploadPanel projectId={projectId} disabledReason={!aiConfigured ? "Chưa cấu hình khóa AI — liên hệ quản trị" : readiness} />}
      <InvoicePdfList projectId={projectId} rows={rows} canCreate={canCreate} aiConfigured={aiConfigured} />
    </div>
  );
}
