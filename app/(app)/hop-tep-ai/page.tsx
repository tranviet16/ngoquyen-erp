import { AiJobPoller } from "@/components/ai/ai-job-poller";
import { AiStatusBanner } from "@/components/ai/ai-status-banner";
import { requireModuleAccess } from "@/lib/acl/guards";
import { canAccessEntitlement } from "@/lib/acl/effective";
import { aiOwnerConfigured } from "@/lib/ai-spool/ai-read-mode";
import { readWorkerStatus } from "@/lib/ai-spool/worker-status";
import { viewableActiveProjects } from "@/lib/hop-tep-ai/candidates";
import { hasPendingInvoiceJobs } from "@/lib/hop-tep-ai/inbox-queries";
import { inboxReadDisabledReason } from "@/lib/hop-tep-ai/inbox-action-support";
import { listInboxItems, syncInboxJobs } from "@/lib/hop-tep-ai/inbox-service";
import { uploaderAiNotice } from "@/lib/hop-tep-ai/uploader-ai-notice";
import { isAdmin } from "@/lib/rbac";
import { loadBankPaymentBatches } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-batch-list";
import { BankPaymentBatches } from "./[itemId]/bank-reconcile/bank-payment-batches";
import { UploaderInboxList } from "./inbox-list";
import { InboxTabs } from "./inbox-tabs";
import { InboxUploadPanel } from "./inbox-upload-panel";

/**
 * Hộp tệp AI: nhân viên tải tệp lên (PDF, ảnh, Excel) và chỉ thấy tệp của mình. Chủ doanh nghiệp
 * (`AI_OWNER_USER_ID`) thấy mọi tệp, cho AI đọc, xác nhận đề xuất ở trang từng tệp; trang của chủ tự nhận kết
 * quả máy đọc 5 giây một lần khi còn tệp chờ. Người tải (kể cả admin không phải chủ) thấy dải báo khi AI chưa
 * đọc được tệp, để "Chờ xử lý" không bị hiểu là sắp có người xử lý.
 */
export default async function HopTepAiPage() {
  const { userId, role } = await requireModuleAccess("hop-tep-ai", { minLevel: "read", scope: "module" });
  const [listing, canUpload, hintProjects] = await Promise.all([
    listInboxItems(),
    canAccessEntitlement(userId, "hop-tep-ai", { minLevel: "create", scope: "module" }),
    viewableActiveProjects(userId),
  ]);
  const readReason = inboxReadDisabledReason();
  const isOwnerView = listing.view === "owner";
  const [worker, invoicesPending] = isOwnerView && readReason === null
    ? await Promise.all([readWorkerStatus(), hasPendingInvoiceJobs()])
    : [null, false];
  // Lô ghi từ sổ ngân hàng: chỉ chủ thấy, kể cả khi tệp nguồn đã bỏ (hoàn tác theo số lô).
  const bankBatches = isOwnerView ? await loadBankPaymentBatches() : [];
  const uploaderNotice = isOwnerView
    ? null
    : uploaderAiNotice({ readReason, ownerConfigured: await aiOwnerConfigured(), isAdmin: isAdmin(role) });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Hộp tệp AI</h1>
        <p className="text-sm text-muted-foreground">
          Tải hóa đơn, hợp đồng, phiếu giao hàng, biên bản… lên một chỗ. Chủ doanh nghiệp cho AI đọc và xác nhận tệp thuộc dự án nào
          rồi chuyển sang đúng nơi xử lý. AI chỉ đề xuất — không tự ghi sổ hay dữ liệu nền.
        </p>
      </div>
      {listing.view === "owner" && (
        <AiJobPoller
          active={listing.items.some((i) => i.waitingWorker) || invoicesPending}
          sync={syncInboxJobs}
          initialMessage={worker?.message ?? readReason}
        />
      )}
      <AiStatusBanner message={uploaderNotice} />
      {canUpload && <InboxUploadPanel hintProjects={hintProjects} />}
      {listing.view === "owner"
        ? <InboxTabs items={listing.items} openDuplicateGroups={listing.openDuplicateGroups} readDisabledReason={readReason} />
        : <UploaderInboxList items={listing.items} />}
      {bankBatches.length > 0 && <BankPaymentBatches batches={bankBatches} />}
    </div>
  );
}
