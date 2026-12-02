import { notFound } from "next/navigation";
import { AiJobPoller } from "@/components/ai/ai-job-poller";
import { AiStatusBanner } from "@/components/ai/ai-status-banner";
import { requireModuleAccess } from "@/lib/acl/guards";
import { canAccessEntitlement } from "@/lib/acl/effective";
import { isAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { readWorkerStatus } from "@/lib/ai-spool/worker-status";
import { invoiceReadMode } from "@/lib/du-an/dt-hd-tt/invoice-pdf/ai-config";
import { projectReadinessMessage } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-queries";
import { listInvoicePdfs, syncInvoiceAiJobs } from "@/lib/du-an/dt-hd-tt/invoice-pdf-service";
import { InvoicePdfList } from "./invoice-pdf-list";
import { UploadPanel } from "./upload-panel";

/**
 * "Nhập từ PDF" của Sổ hóa đơn: tải PDF hóa đơn đầu vào, chủ doanh nghiệp cho AI đọc, rồi duyệt từng hóa đơn ở
 * tab mới. Xem cần quyền đọc dự án; tải / bỏ cần `create` (chạy ở mọi chế độ AI). Chỉ chủ (`AI_OWNER_USER_ID`)
 * bấm đọc được; ở chế độ máy đọc (`cli`) trang của chủ tự nhận kết quả 5 giây một lần khi còn PDF chờ.
 */
export default async function NhapPdfPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isInteger(projectId) || projectId <= 0) notFound();
  const { userId } = await requireModuleAccess("du-an", {
    minLevel: "read",
    scope: { kind: "project", projectId },
  });

  const [rows, canCreate, readiness, isOwner] = await Promise.all([
    listInvoicePdfs(projectId),
    canAccessEntitlement(userId, "du-an", { minLevel: "create", scope: { kind: "project", projectId } }),
    projectReadinessMessage(projectId),
    isAiOwner(userId),
  ]);
  const { mode, disabledReason } = invoiceReadMode();
  const canRead = isOwner && canCreate && disabledReason === null;
  const worker = canRead && mode === "cli" ? await readWorkerStatus() : null;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Nhập hóa đơn từ PDF</h2>
        <p className="text-sm text-muted-foreground">
          Mỗi tệp PDF chứa đúng một hóa đơn đầu vào. Chủ doanh nghiệp cho AI đọc; AI chỉ chép số trên hóa đơn, code kiểm số học,
          người duyệt đối chiếu với PDF rồi mới ghi vào Sổ hóa đơn.
        </p>
      </div>
      {isOwner ? (
        <AiJobPoller
          active={rows.some((r) => r.waitingWorker)}
          sync={syncInvoiceAiJobs.bind(null, projectId)}
          initialMessage={worker?.message ?? disabledReason}
        />
      ) : (
        <AiStatusBanner message={mode === "off" ? disabledReason : null} />
      )}
      {canCreate && <UploadPanel projectId={projectId} disabledReason={readiness} readMode={canRead ? mode : null} />}
      <InvoicePdfList projectId={projectId} rows={rows} canCreate={canCreate} canRead={canRead} />
    </div>
  );
}
