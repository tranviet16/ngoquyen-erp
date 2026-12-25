"use server";

/**
 * Hộp tệp AI: nhân viên tải tệp lên; chủ doanh nghiệp (`AI_OWNER_USER_ID`, admin đang hoạt động) cho AI đọc,
 * xác nhận đề xuất và bàn giao sang module đích. Mỗi action có đúng một guard phát hành module `hop-tep-ai`;
 * mọi thao tác dính tới AI kiểm thêm `requireAiOwner` — quyền `read` / `create` của module không đủ.
 *
 *   - tải lên: `create` (mọi chế độ AI, kể cả `off`); danh sách: nhân viên thấy tệp của mình, chủ thấy tất cả;
 *   - cho AI đọc (≤ 20 tệp), xác nhận, đọc chi tiết, đọc lại, mở lại, ghi phiếu giao hàng / nghiệm thu / dự toán / báo giá NCC, lưu vào hồ sơ dự án,
 *     nhận kết quả: chỉ chủ;
 *   - bỏ: chủ (mọi trạng thái), người tải (khi tệp chưa được xử lý).
 *
 * Action ghi trả `ActionResult` (không ném) để lý do từ chối hiện được ở production.
 */

import { revalidatePath } from "next/cache";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { isAiOwner, requireAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { readWorkerStatus, type WorkerStatusView } from "@/lib/ai-spool/worker-status";
import { ingestInvoiceResults } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-cli-queue";
import { canUserViewProject, loadActiveProjects, loadEntities } from "./candidates";
import { queueClassifyRead } from "./classify-queue";
import { detailReaderFor, queueDetailRead } from "./detail-read";
import { saveItemToProjectRecords, type RecordHandoffResult } from "./handoff-record";
import { confirmItem, confirmPayloadSchema, keepExtractedAsSummary, type ConfirmOutcome } from "./inbox-confirm";
import { ingestInboxResults } from "./inbox-ingest";
import { reopenSummary } from "./inbox-reopen";
import { inboxReadDisabledReason, itemErrorMessage, payloadErrorMessage, runInboxAction, toItemId, type ActionResult } from "./inbox-action-support";
import { notifyOwnerOfUpload } from "./inbox-notify";
import { listOwnerItems, listUploaderItems, type OwnerListing, type UploaderItemView } from "./inbox-queries";
import { discardInboxItem as discardItem, READ_REPLACED } from "./inbox-store";
import { detectExcelTemplate } from "./excel-detect";
import { contractChoices } from "./handoff-contract";
import type { ContractLite } from "./contract-rank";
import { attachInboxScan, type AttachResult } from "./inbox-scan-attach";
import type { Proposal } from "./proposal-resolve";
import { prisma } from "@/lib/prisma";
import { closeCopiedFiles } from "./duplicate-review-close";
import { DUPLICATE_REVIEW_PATH, MAX_READ_BATCH } from "./inbox-types";
import { saveInboxFile } from "./inbox-upload";
import { commitDeliveryItem, type DeliveryCommitResult } from "./delivery-commit";
import { deliveryCommitSchema, deliveryPayloadErrorMessage } from "./delivery-commit-schema";
import { queueDeliveryReread } from "./delivery-reread";
import { getDeliveryReview, type DeliveryReviewModel } from "./delivery-review-data";
import { revalidateDeliveryViews } from "@/lib/vat-tu-ncc/delivery-lines-tx";
import { acceptanceCommitSchema, commitAcceptanceItem, type AcceptanceCommitResult } from "./acceptance-commit";
import { commitEstimateItem, estimateCommitSchema, type EstimateCommitResult } from "./estimate-commit";
import { commitPriceQuoteItem, priceQuoteCommitSchema, type PriceQuoteCommitResult } from "./price-quote-commit";

const LOG_TAG = "hop-tep-ai";

function revalidateInbox(itemId?: number): void {
  revalidatePath("/hop-tep-ai");
  if (itemId !== undefined) revalidatePath(`/hop-tep-ai/${itemId}`);
}

function assertCanRead(): void {
  const reason = inboxReadDisabledReason();
  if (reason) throw new Error(reason);
}

export interface UploadOutcome {
  filename: string;
  id?: number;
  duplicate?: boolean;
  error?: string;
}

/** Tải một hoặc vài tệp (trường `file`), kèm `note` và `hintProjectId` (dự án người tải xem được). */
export async function uploadInboxFiles(formData: FormData): Promise<ActionResult<{ results: UploadOutcome[] }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "create", scope: "module" });
    const files = formData.getAll("file").filter((f): f is File => f instanceof File);
    if (files.length === 0) throw new Error("Chưa chọn tệp");
    const rawHint = formData.get("hintProjectId");
    const hintProjectId = rawHint ? toItemId(rawHint) : null;
    if (hintProjectId !== null && !(await canUserViewProject(userId, hintProjectId))) throw new Error("Dự án gợi ý không có trong danh sách của bạn");
    const note = typeof formData.get("note") === "string" ? (formData.get("note") as string) : null;

    const results: UploadOutcome[] = [];
    for (const file of files) {
      try {
        const saved = await saveInboxFile({ uploaderId: userId, file, note, hintProjectId });
        results.push({ filename: file.name, ...saved });
        if (!saved.duplicate) await notifyOwnerOfUpload(userId, saved.id);
      } catch (err) {
        results.push({ filename: file.name, error: itemErrorMessage(err, "Không lưu được tệp") });
      }
    }
    revalidateInbox();
    return { results };
  });
}

export type InboxListing = ({ view: "owner" } & OwnerListing) | { view: "uploader"; items: UploaderItemView[] };

export async function listInboxItems(): Promise<InboxListing> {
  const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
  return (await isAiOwner(userId)) ? { view: "owner", ...(await listOwnerItems()) } : { view: "uploader", items: await listUploaderItems(userId) };
}

export interface ReadRequestOutcome {
  id: number;
  queued: boolean;
  message?: string;
}

/** Chủ cho AI phân loại tối đa 20 tệp một lần. Mỗi tệp xếp riêng; tệp lỗi không chặn tệp khác. */
export async function requestInboxRead(ids: number[]): Promise<ActionResult<{ results: ReadRequestOutcome[] }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    assertCanRead();
    if (!Array.isArray(ids) || ids.length === 0) throw new Error("Chưa chọn tệp");
    if (ids.length > MAX_READ_BATCH) throw new Error(`Mỗi lần cho AI đọc tối đa ${MAX_READ_BATCH} tệp`);
    const unique = [...new Set(ids.map((id) => toItemId(id)))];
    const [projects, entities] = await Promise.all([loadActiveProjects(), loadEntities()]);

    const results: ReadRequestOutcome[] = [];
    for (const id of unique) {
      try {
        await queueClassifyRead(id, userId, { projects, entities });
        results.push({ id, queued: true });
      } catch (err) {
        results.push({ id, queued: false, message: itemErrorMessage(err, "Không xếp được việc đọc") });
      }
    }
    revalidateInbox();
    return { results };
  });
}

export interface DetectOutcome {
  id: number;
  result: "bank_ledger" | "bank_ledger_unreadable" | "matched" | "no_template" | "unreadable" | "error";
  message?: string;
}

/**
 * Chủ nhận diện mẫu import cho tối đa 20 tệp Excel: kiểm zip, sổ kế toán, rồi so chữ ký sheet — không tốn lượt AI,
 * không chạy lúc nhân viên tải lên. Sổ kế toán hay khớp mẫu thì tệp sang "Chờ xác nhận"; không khớp thì cho AI đọc
 * bản tóm tắt được.
 */
export async function detectExcelTemplates(ids: number[]): Promise<ActionResult<{ results: DetectOutcome[] }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    if (!Array.isArray(ids) || ids.length === 0) throw new Error("Chưa chọn tệp");
    if (ids.length > MAX_READ_BATCH) throw new Error(`Mỗi lần nhận diện tối đa ${MAX_READ_BATCH} tệp`);
    const results: DetectOutcome[] = [];
    for (const id of [...new Set(ids.map((i) => toItemId(i)))]) {
      try {
        const r = await detectExcelTemplate(id, userId);
        results.push({ id, result: r.kind, message: r.kind === "unreadable" || r.kind === "bank_ledger_unreadable" ? r.reason : undefined });
      } catch (err) {
        results.push({ id, result: "error", message: itemErrorMessage(err, "Không nhận diện được tệp") });
      }
    }
    revalidateInbox();
    return { results };
  });
}

/**
 * Hồ sơ hợp đồng của dự án cho bản scan hợp đồng: tối đa 3 hồ sơ xếp hạng cao nhất theo đối tác chủ đang chọn,
 * số và ngày trên tài liệu (không tốn lượt AI), cùng mọi hồ sơ của dự án cho "Khác…". Chỉ chủ.
 */
export async function listContractChoices(
  itemId: number, projectId: number, counterpartyRole: string, counterpartyId: number | null,
): Promise<ActionResult<{ ranked: ContractLite[]; all: ContractLite[] }>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const item = await prisma.aiInboxFile.findUnique({ where: { id }, select: { proposal: true } });
    if (!item?.proposal) throw new Error("Tệp không còn chờ xác nhận — tải lại trang");
    const proposal = item.proposal as unknown as Proposal;
    return contractChoices(toItemId(projectId), {
      counterparty: { role: String(counterpartyRole), id: counterpartyId === null ? null : toItemId(counterpartyId) },
      printedName: proposal.counterparty.printedName, documentNumber: proposal.documentNumber, documentDate: proposal.documentDate,
    });
  });
}

/** "Gắn tệp lại": gắn bản scan vào hồ sơ đã bàn giao (không bao giờ tạo hồ sơ mới). Chỉ chủ. */
export async function retryAttachScan(itemId: number): Promise<ActionResult<AttachResult>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const result = await attachInboxScan(id, userId);
    revalidateInbox(id);
    revalidatePath(`/du-an/${result.projectId}/hop-dong/${result.contractId}`);
    return result;
  });
}

export async function confirmInboxItem(itemId: number, payload: unknown): Promise<ActionResult<{ outcome: ConfirmOutcome }>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const parsed = confirmPayloadSchema.safeParse(payload);
    if (!parsed.success) throw new Error("Lựa chọn trên thẻ không hợp lệ — tải lại trang");
    // Đọc chi tiết xếp việc cho máy đọc nên cần chế độ `cli`; hóa đơn ở chế độ khác vẫn chuyển được (chủ bấm Đọc ở Sổ hóa đơn).
    if (detailReaderFor(parsed.data.docType)) assertCanRead();
    const outcome = await confirmItem(id, userId, parsed.data);
    revalidateInbox(id);
    if (outcome.kind === "invoice") revalidatePath(`/du-an/${outcome.projectId}/dt-hd-tt/hoa-don/nhap-pdf`);
    if (outcome.kind === "import") revalidatePath("/admin/import");
    if (outcome.kind === "contract") revalidatePath(`/du-an/${outcome.projectId}/hop-dong`);
    return { outcome };
  });
}

/** Cho AI đọc chi tiết lại (sau lần đọc lỗi) một tệp đã xác nhận. */
export async function requestDetailRead(itemId: number): Promise<ActionResult> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    assertCanRead();
    await queueDetailRead(id, userId);
    revalidateInbox(id);
    return {};
  });
}

/** Cho AI đọc lại cả tệp phiếu giao hàng chưa ghi sổ; kết quả người duyệt đang nhìn (`readToken`) bị thay. Chỉ chủ. */
export async function rereadDelivery(itemId: number, readToken: string): Promise<ActionResult> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    assertCanRead();
    await queueDeliveryReread(id, userId, readToken);
    revalidateInbox(id);
    return {};
  });
}

/**
 * Dữ liệu mới của trang duyệt phiếu giao hàng (danh mục, báo giá, dòng sổ để so sánh) cho nút "Tải lại danh mục": trang tự
 * nhận kết quả, nên mất kết nối thì bản đang sửa vẫn còn (tải lại cả trang thì mất). Tệp đã đọc lại thì từ chối: bản đang
 * sửa là của kết quả cũ. Chỉ chủ.
 */
export async function reloadDeliveryReview(itemId: number, readToken: string): Promise<ActionResult<{ model: DeliveryReviewModel }>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const model = await getDeliveryReview(id);
    if (!model) throw new Error("Tệp này không còn chờ duyệt phiếu — tải lại trang");
    if (model.readToken !== readToken) throw new Error(READ_REPLACED);
    return { model };
  });
}

/**
 * Ghi mọi phiếu giao hàng đã duyệt của tệp vào sổ phiếu ngày, mỗi phiếu vào NCC và công trình của nó, mỗi dòng vào ngày
 * của nó, kèm dòng Thuế HĐ khi người duyệt chọn ghi thuế GTGT (cả tệp một transaction). Có trường hợp trùng chưa tick
 * xác nhận thì không ghi gì và trả danh sách trùng. Chỉ chủ.
 */
export async function commitDeliverySlip(itemId: number, payload: unknown): Promise<ActionResult<DeliveryCommitResult>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const parsed = deliveryCommitSchema.safeParse(payload);
    if (!parsed.success) throw new Error(deliveryPayloadErrorMessage(parsed.error, payload));
    const result = await commitDeliveryItem(id, userId, parsed.data);
    if (result.committed) {
      // Phiếu vừa vào sổ có thể là bản được giữ của mọi phiếu ở một tệp khác: tệp đó không còn gì để duyệt.
      for (const closed of await closeCopiedFiles(userId)) revalidateInbox(closed);
      revalidateInbox(id);
      revalidatePath(DUPLICATE_REVIEW_PATH);
      for (const supplierId of new Set(result.slips.map((s) => s.supplierId))) revalidateDeliveryViews(supplierId);
      // Dòng Thuế HĐ: tab Thanh toán và đối chiếu của NCC (như đường nhập tay của Công nợ vật tư).
      const taxed = result.slips.filter((s) => s.vatTransactionId !== null);
      for (const supplierId of new Set(taxed.map((s) => s.supplierId))) revalidatePath(`/vat-tu-ncc/${supplierId}`, "layout");
    }
    return result;
  });
}

/**
 * Ghi biên bản nghiệm thu đã duyệt thành các dòng nghiệm thu của dự án (cả biên bản một transaction). Có dòng trùng
 * chưa tick xác nhận thì không ghi gì và trả danh sách trùng. Không tự tạo hồ sơ dự án. Chỉ chủ.
 */
export async function commitAcceptances(itemId: number, payload: unknown): Promise<ActionResult<AcceptanceCommitResult>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const parsed = acceptanceCommitSchema.safeParse(payload);
    if (!parsed.success) throw new Error(payloadErrorMessage(parsed.error, "Dữ liệu biên bản không hợp lệ — tải lại trang"));
    const result = await commitAcceptanceItem(id, userId, parsed.data);
    if (result.committed) {
      revalidateInbox(id);
      // Tab Nghiệm thu và số CĐT ở trang chi tiết hợp đồng của dự án.
      revalidatePath(`/du-an/${result.projectId}`, "layout");
    }
    return result;
  });
}

/**
 * Ghi dự toán đã duyệt thành các dòng dự toán của dự án (cả dự toán một transaction). Dự án đã có dòng dự toán mà
 * chưa tick "thêm, không thay thế" thì không ghi gì và trả số dòng đang có. Không tự tạo hồ sơ dự án. Chỉ chủ.
 */
export async function commitEstimates(itemId: number, payload: unknown): Promise<ActionResult<EstimateCommitResult>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const parsed = estimateCommitSchema.safeParse(payload);
    if (!parsed.success) throw new Error(payloadErrorMessage(parsed.error, "Dữ liệu dự toán không hợp lệ — tải lại trang"));
    const result = await commitEstimateItem(id, userId, parsed.data);
    if (result.committed) {
      revalidateInbox(id);
      // Tab Dự toán, Định mức, Dự toán điều chỉnh và Cân đối VT của dự án.
      revalidatePath(`/du-an/${result.projectId}`, "layout");
    }
    return result;
  });
}

/**
 * Ghi báo giá NCC đã duyệt vào trang Báo giá của NCC (giá trước VAT, sau chiết khấu), tạo vật tư mới cho dòng chủ tick
 * "Tạo vật tư mới" (cả báo giá một transaction). Có báo giá cùng ngày hiệu lực chưa tick xác nhận thì không ghi gì và
 * trả danh sách. Chỉ chủ.
 */
export async function commitPriceQuote(itemId: number, payload: unknown): Promise<ActionResult<PriceQuoteCommitResult>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const parsed = priceQuoteCommitSchema.safeParse(payload);
    if (!parsed.success) throw new Error(payloadErrorMessage(parsed.error, "Dữ liệu báo giá không hợp lệ — tải lại trang"));
    const result = await commitPriceQuoteItem(id, userId, parsed.data);
    if (result.committed) {
      revalidateInbox(id);
      // Trang Báo giá của NCC, giá tự điền ở phiếu ngày / chốt kỳ (như `createPriceQuote`), và tab so báo giá với thực nhập.
      for (const tab of ["bao-gia", "ngay", "chot-ky", "bao-gia-thuc-nhap"]) revalidatePath(`/vat-tu-ncc/${result.supplierId}/${tab}`);
      if (result.createdItemIds.length > 0) {
        revalidatePath("/master-data/items");
        revalidatePath("/master-data");
      }
    }
    return result;
  });
}

/** Tệp đã đọc chi tiết mà không ghi dòng nào: giữ dạng "chỉ tóm tắt" (sau đó lưu vào hồ sơ dự án được). Chỉ chủ. */
export async function keepAsSummary(itemId: number, readToken: string): Promise<ActionResult> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    await keepExtractedAsSummary(id, userId, readToken);
    revalidateInbox(id);
    return {};
  });
}

/** Tệp chỉ giữ tóm tắt, chưa lưu vào hồ sơ dự án: đưa về bước xác nhận để chọn lại loại tài liệu. Chỉ chủ. */
export async function reopenSummaryItem(itemId: number): Promise<ActionResult> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    await reopenSummary(id, userId);
    revalidateInbox(id);
    return {};
  });
}

export async function saveToProjectRecords(itemId: number): Promise<ActionResult<RecordHandoffResult>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const result = await saveItemToProjectRecords(id, userId);
    revalidateInbox(id);
    revalidatePath(`/du-an/${result.projectId}/hop-dong`);
    return result;
  });
}

export async function discardInboxItem(itemId: number): Promise<ActionResult> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await discardItem(id, { userId, isOwner: await isAiOwner(userId) }, new Date());
    revalidateInbox(id);
    return {};
  });
}

/**
 * Nhận kết quả máy đọc rồi trả trạng thái máy đọc. Chỉ chủ; trang gọi 5 giây một lần khi còn việc chờ. Nhận cả
 * kết quả hóa đơn (gồm hóa đơn vừa chuyển từ hộp tệp), để chủ không phải mở trang Nhập từ PDF của từng dự án.
 */
export async function syncInboxJobs(): Promise<ActionResult<{ processed: number; worker: WorkerStatusView }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const processed = await ingestInboxResults(userId);
    const invoices = await ingestInvoiceResults(userId);
    if (processed > 0) revalidateInbox();
    for (const projectId of invoices.projectIds) revalidatePath(`/du-an/${projectId}/dt-hd-tt/hoa-don/nhap-pdf`);
    return { processed: processed + invoices.processed, worker: await readWorkerStatus() };
  });
}
