"use server";

/**
 * "Nhập hóa đơn từ PDF" của Sổ hóa đơn: tải PDF, đọc bằng AI, xem / duyệt, ghi vào sổ, hoàn tác, bỏ.
 *
 * Quyền theo công trình, công trình luôn lấy từ dòng PDF trong DB (`projectId` client gửi chỉ để đối chiếu —
 * PDF của công trình khác nhận câu "không còn trong công trình này"):
 *   - xem danh sách / trang duyệt: `read`;
 *   - tải lên, bỏ, ghi vào sổ: `create` (như thêm dòng tay) — tải lên chạy ở mọi chế độ AI, kể cả `off`;
 *   - cho AI đọc và nhận kết quả máy đọc: `create` + đúng tài khoản chủ (`requireAiOwner`). Chế độ `cli` xếp
 *     việc cho máy đọc Claude Code CLI (kết quả nhận ở `syncInvoiceAiJobs`, trang tự gọi 5 giây một lần);
 *     chế độ `api` đọc ngay bằng SDK;
 *   - hoàn tác: `edit` (như xóa dòng);
 *   - lưu MST vào NCC / đổi NCC đã tự khớp: chỉ admin đang hoạt động (kiểm thêm khi ghi).
 * Chỉ bước đọc gọi AI; ghi, hoàn tác và bỏ dựng lại mọi thứ từ kết quả đã lưu.
 *
 * Action ghi trả `ActionResult` (không ném) để lý do từ chối hiện được ở production.
 */

import { prisma } from "@/lib/prisma";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { writeAuditLog } from "@/lib/audit";
import { entryIdSchema } from "./entry-schemas";
import { rowGone, runEntryAction, type ActionResult } from "./entry-action-result";
import { revalidateEntryBook } from "./entry-write-guards";
import { requireAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { readWorkerStatus, type WorkerStatusView } from "@/lib/ai-spool/worker-status";
import { invoiceReadMode } from "./invoice-pdf/ai-config";
import { commitPayloadSchema } from "./invoice-pdf/commit-payload-schema";
import {
  EXTRACTING_MESSAGE, extractingState, ingestInvoiceResults, queueInvoiceRead, releaseExtractingForDiscard,
} from "./invoice-pdf/invoice-pdf-cli-queue";
import { commitReviewedInvoice, discardPdf, PDF_STATUS_MESSAGE, undoCommittedInvoice, type CommitOutcome } from "./invoice-pdf/invoice-pdf-commit";
import { assertProjectReadyForInvoices, listInvoicePdfRows, type InvoicePdfListRow } from "./invoice-pdf/invoice-pdf-queries";
import { buildReviewModel, type InvoicePdfReviewModel } from "./invoice-pdf/invoice-pdf-review-model";
import { claimExtraction, MAX_EXTRACT_ATTEMPTS, runClaimedExtraction, saveInvoicePdf } from "./invoice-pdf/invoice-pdf-store";

const LOG_TAG = "du-an.dt-hd-tt.hoa-don-pdf";
const PDF_GONE = rowGone("PDF hóa đơn");

function toId(value: unknown, message = PDF_GONE): number {
  const parsed = entryIdSchema.safeParse(typeof value === "string" ? Number(value) : value);
  if (!parsed.success) throw new Error(message);
  return parsed.data;
}

/** Dòng PDF của đúng công trình client đang xem (công trình lấy từ DB). */
async function pdfInProject(pdfId: unknown, claimedProjectId: unknown) {
  const id = toId(pdfId);
  const projectId = toId(claimedProjectId);
  const row = await prisma.projectInvoicePdf.findUnique({ where: { id }, select: { id: true, projectId: true, storedPath: true, status: true, extractAttempts: true, extractStartedAt: true, extraction: true } });
  if (!row || row.projectId !== projectId) throw new Error(PDF_GONE);
  return row;
}

function revalidatePdfPages(projectId: number): void {
  revalidateEntryBook(projectId, "hoa-don");
}

export async function uploadInvoicePdf(formData: FormData): Promise<ActionResult<{ id: number; duplicate: boolean }>> {
  return runEntryAction(LOG_TAG, async () => {
    const projectId = toId(formData.get("projectId"), "Công trình không hợp lệ");
    const { userId } = await requireReleasedModuleRequest("du-an", { minLevel: "create", scope: { kind: "project", projectId } });
    const file = formData.get("file");
    if (!(file instanceof File)) throw new Error("Chưa chọn tệp");
    const result = await saveInvoicePdf({
      projectId, uploaderId: userId, file,
      // Kiểm công trình trước khi ghi tệp: không lưu PDF cho công trình không nhận được hóa đơn.
      beforeWrite: () => assertProjectReadyForInvoices(prisma, projectId),
    });
    revalidatePdfPages(projectId);
    return result;
  });
}

/** Kết quả bấm "Đọc": `queued` — đã xếp việc cho máy đọc (chế độ `cli`), kết quả về sau. */
export type ExtractActionResult = { extracted: boolean; queued?: boolean; message?: string };

export async function extractInvoicePdf(pdfId: number, projectId: number): Promise<ActionResult<ExtractActionResult>> {
  return runEntryAction(LOG_TAG, async () => {
    const row = await pdfInProject(pdfId, projectId);
    const { userId } = await requireReleasedModuleRequest("du-an", { minLevel: "create", scope: { kind: "project", projectId: row.projectId } });
    await requireAiOwner(userId);
    const { mode, disabledReason } = invoiceReadMode();
    if (disabledReason) throw new Error(disabledReason);
    if (row.extraction !== null) throw new Error("PDF này đã đọc xong — mở trang duyệt");
    if (row.status === "committed" || row.status === "discarded") throw new Error(PDF_STATUS_MESSAGE[row.status]);
    if (row.extractAttempts >= MAX_EXTRACT_ATTEMPTS) throw new Error("Đã dùng hết 3 lượt đọc — bỏ PDF này hoặc nhập tay");
    await assertProjectReadyForInvoices(prisma, row.projectId);
    const now = new Date();
    if (row.status === "extracting") {
      const state = await extractingState(row.id, row.extractStartedAt, now);
      if (state !== "stale") throw new Error(EXTRACTING_MESSAGE[state]);
    }
    if (mode === "cli") {
      await queueInvoiceRead(row, userId);
      revalidatePdfPages(row.projectId);
      return { extracted: false, queued: true };
    }
    if (!(await claimExtraction(row.id, now))) throw new Error("PDF vừa đổi trạng thái — tải lại danh sách");
    // Đổi trạng thái giành quyền đọc đi qua bypassAudit — ghi riêng ai đã bấm đọc (mỗi lượt một dòng).
    await writeAuditLog({ tableName: "ProjectInvoicePdf", recordId: String(row.id), action: "extract", userId, after: { attempt: row.extractAttempts + 1 } });
    const outcome = await runClaimedExtraction(row.id, row.storedPath, now);
    revalidatePdfPages(row.projectId);
    return outcome.ok ? { extracted: true } : { extracted: false, message: outcome.message };
  });
}

/**
 * Nhận kết quả máy đọc (mọi công trình — chủ là admin) rồi trả trạng thái máy đọc. Chỉ chủ; trang danh sách
 * gọi 5 giây một lần khi còn PDF chờ máy đọc. Không bao giờ chạy lúc dựng trang.
 */
export async function syncInvoiceAiJobs(projectId: number): Promise<ActionResult<{ processed: number; worker: WorkerStatusView }>> {
  return runEntryAction(LOG_TAG, async () => {
    const scopeId = toId(projectId, "Công trình không hợp lệ");
    const { userId } = await requireReleasedModuleRequest("du-an", { minLevel: "read", scope: { kind: "project", projectId: scopeId } });
    await requireAiOwner(userId);
    const { processed, projectIds } = await ingestInvoiceResults(userId);
    for (const id of projectIds) revalidatePdfPages(id);
    return { processed, worker: await readWorkerStatus() };
  });
}

export async function listInvoicePdfs(projectId: number): Promise<InvoicePdfListRow[]> {
  const scopeId = toId(projectId, "Công trình không hợp lệ");
  await requireReleasedModuleRequest("du-an", { minLevel: "read", scope: { kind: "project", projectId: scopeId } });
  return listInvoicePdfRows(scopeId);
}

/** Mô hình trang duyệt; `null` khi PDF không thuộc công trình. */
export async function getInvoicePdfReview(pdfId: number, projectId: number): Promise<InvoicePdfReviewModel | null> {
  const id = toId(pdfId);
  const scopeId = toId(projectId);
  const { userId } = await requireReleasedModuleRequest("du-an", { minLevel: "read", scope: { kind: "project", projectId: scopeId } });
  const owner = await prisma.projectInvoicePdf.findUnique({ where: { id }, select: { projectId: true } });
  if (!owner || owner.projectId !== scopeId) return null;
  return buildReviewModel(id, userId);
}

export async function commitInvoicePdf(pdfId: number, projectId: number, payload: unknown): Promise<ActionResult<CommitOutcome>> {
  return runEntryAction(LOG_TAG, async () => {
    const row = await pdfInProject(pdfId, projectId);
    const { userId } = await requireReleasedModuleRequest("du-an", { minLevel: "create", scope: { kind: "project", projectId: row.projectId } });
    const parsed = commitPayloadSchema.safeParse(payload);
    if (!parsed.success) throw new Error("Dữ liệu ghi sổ không hợp lệ — tải lại trang duyệt");
    const outcome = await commitReviewedInvoice({ pdfId: row.id, projectId: row.projectId, userId, payload: parsed.data });
    if (outcome.committed) revalidatePdfPages(row.projectId);
    return outcome;
  });
}

export async function undoInvoicePdf(pdfId: number, projectId: number): Promise<ActionResult<{ removed: number }>> {
  return runEntryAction(LOG_TAG, async () => {
    const row = await pdfInProject(pdfId, projectId);
    await requireReleasedModuleRequest("du-an", { minLevel: "edit", scope: { kind: "project", projectId: row.projectId } });
    const result = await undoCommittedInvoice(row.id, row.projectId);
    revalidatePdfPages(row.projectId);
    return result;
  });
}

export async function discardInvoicePdf(pdfId: number, projectId: number): Promise<ActionResult> {
  return runEntryAction(LOG_TAG, async () => {
    const row = await pdfInProject(pdfId, projectId);
    await requireReleasedModuleRequest("du-an", { minLevel: "create", scope: { kind: "project", projectId: row.projectId } });
    const released = row.status === "extracting" ? await releaseExtractingForDiscard(row.id, row.extractStartedAt, new Date()) : null;
    await discardPdf(row.id, row.projectId, released);
    revalidatePdfPages(row.projectId);
    return {};
  });
}
