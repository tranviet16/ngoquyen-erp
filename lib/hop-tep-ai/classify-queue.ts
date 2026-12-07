/**
 * Xếp việc phân loại của Hộp tệp AI cho máy đọc (chế độ `cli`): chép tài liệu vào spool (PDF cắt còn 5 trang
 * đầu bằng pdf-lib — giới hạn trong prompt không đủ; ảnh gửi nguyên), prompt kèm ứng viên ERP, model `sonnet`.
 * Giao thức chung `queueSpoolJob`: `.tmp` → giành quyền (+1 lượt) → audit `ai_read_request` → rename, có hoàn lượt.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { countPdfPages, firstPdfPages } from "@/lib/ai-spool/pdf-pages";
import { queueSpoolJob } from "@/lib/ai-spool/queue-job";
import {
  buildClassifyPrompt, CLASSIFY_MODEL, CLASSIFY_PDF_PAGES, CLASSIFY_PROMPT_VERSION, MAX_CLASSIFY_PROMPT_CHARS, type EntityCandidate, type ProjectCandidate,
} from "./classify-prompt";
import { CLASSIFY_JSON_SCHEMA } from "./classify-schema";
import { INBOX_TABLE } from "./handoff-tx";
import { claimClassifyRead, inboxJobName, readingState, READING_MESSAGE, refundRead } from "./inbox-store";
import { MAX_READ_ATTEMPTS, XLSX_MIME } from "./inbox-types";
import { readInboxFile } from "./inbox-upload";
import { inspectExcel } from "./excel-detect";
import { workbookToCsv } from "./excel-to-csv";

const LOG_TAG = "[hop-tep-ai/cli]";
/** Trần chi phí ước tính của một lần phân loại (cờ `--max-budget-usd`). */
const CLASSIFY_BUDGET_USD = 0.5;

/** Tên tệp tài liệu trong thư mục việc, theo MIME (máy đọc chỉ nhận tên do app đặt). */
export const DOCUMENT_FILE: Record<string, string> = {
  "application/pdf": "tai-lieu.pdf", "image/jpeg": "tai-lieu.jpg", "image/png": "tai-lieu.png",
};

export interface ClassifyCandidates {
  projects: readonly ProjectCandidate[];
  entities: readonly EntityCandidate[];
}

export const BANK_LEDGER_NOT_FOR_AI = "Tệp là sổ kế toán — bấm Nhận diện mẫu, không gửi cho AI";

/** Tên tệp tài liệu khi gửi bản tóm tắt CSV của một workbook Excel. */
export const EXCEL_SUMMARY_FILE = "tai-lieu.csv";

interface ClassifyDocument {
  document: string;
  data: Buffer;
  trimmed: boolean;
  excelSummary: boolean;
}

/**
 * Tài liệu gửi cho máy đọc (mọi từ chối đều xảy ra trước khi trừ lượt):
 *   - PDF quá 5 trang thì cắt; PDF hỏng / có mật khẩu bị từ chối;
 *   - Excel: kiểm zip và chữ ký lại ngay lúc này — sổ kế toán (kể cả thiếu cột) hay khớp mẫu import thì không cho
 *     AI đọc (dùng "Nhận diện mẫu"; sổ kế toán chứa dòng tiền công ty, không bao giờ gửi cho AI), không khớp thì gửi
 *     bản tóm tắt CSV (CLI không đọc được .xlsx).
 */
async function classifyDocument(mimeType: string, storedPath: string): Promise<ClassifyDocument> {
  if (mimeType === XLSX_MIME) {
    const inspection = await inspectExcel(storedPath);
    if (inspection.kind === "bank_ledger" || inspection.kind === "bank_ledger_unreadable") throw new Error(BANK_LEDGER_NOT_FOR_AI);
    if (inspection.kind === "matched") throw new Error("Tệp khớp mẫu import — bấm Nhận diện mẫu, không cần AI");
    if (inspection.kind === "unreadable") throw new Error(inspection.reason);
    const csv = workbookToCsv(inspection.workbook);
    if (!csv.text.trim()) throw new Error("Workbook trống — không có gì để AI đọc");
    return { document: EXCEL_SUMMARY_FILE, data: Buffer.from(csv.text, "utf8"), trimmed: csv.truncated, excelSummary: true };
  }
  const document = DOCUMENT_FILE[mimeType];
  if (!document) throw new Error("Loại tệp này chưa cho AI đọc được");
  const buf = await readInboxFile(storedPath);
  if (mimeType !== "application/pdf" || (await countPdfPages(buf)) <= CLASSIFY_PDF_PAGES) return { document, data: buf, trimmed: false, excelSummary: false };
  return { document, data: await firstPdfPages(buf, CLASSIFY_PDF_PAGES), trimmed: true, excelSummary: false };
}

/** Xếp một lần phân loại. Ném Error tiếng Việt khi không xếp được (tệp không đọc được, hết lượt, đổi trạng thái). */
export async function queueClassifyRead(itemId: number, ownerId: string, candidates: ClassifyCandidates): Promise<{ job: string }> {
  const item = await prisma.aiInboxFile.findUnique({
    where: { id: itemId },
    select: { id: true, status: true, stage: true, mimeType: true, storedPath: true, readAttempts: true, readStartedAt: true, note: true, hintProject: { select: { id: true, code: true, name: true } } },
  });
  if (!item || item.status === "discarded") throw new Error("Tệp không còn trong Hộp tệp AI");
  if (item.stage !== "classify" || (item.status !== "uploaded" && item.status !== "reading")) throw new Error("Tệp này đã được AI đọc");
  if (item.readAttempts >= MAX_READ_ATTEMPTS) throw new Error("Đã dùng hết 3 lượt đọc — bỏ tệp này hoặc xử lý tay");
  const now = new Date();
  if (item.status === "reading") {
    const state = await readingState(item.id, item.readStartedAt, now);
    if (state !== "stale") throw new Error(READING_MESSAGE[state]);
  }
  const { document, data, trimmed, excelSummary } = await classifyDocument(item.mimeType, item.storedPath);

  const job = inboxJobName(item.id, now);
  const prompt = buildClassifyPrompt({
    documentFile: document, trimmed, excelSummary, projects: candidates.projects, entities: candidates.entities,
    hintProject: item.hintProject, note: item.note,
  });
  if (prompt.length > MAX_CLASSIFY_PROMPT_CHARS) throw new Error("Danh sách dự án / chủ thể quá dài để gửi cho AI — liên hệ quản trị");
  const jobJson = {
    version: 1, kind: "inbox", job, model: CLASSIFY_MODEL, promptVersion: CLASSIFY_PROMPT_VERSION,
    prompt, schema: CLASSIFY_JSON_SCHEMA, document, maxBudgetUsd: CLASSIFY_BUDGET_USD,
  };
  await queueSpoolJob({
    job, logTag: LOG_TAG,
    files: [{ name: "job.json", data: JSON.stringify(jobJson) }, { name: document, data }],
    claim: () => claimClassifyRead(item.id, now),
    changedMessage: "Tệp vừa đổi trạng thái — tải lại trang",
    audit: () => writeAuditLog({
      tableName: INBOX_TABLE, recordId: String(item.id), action: "ai_read_request", userId: ownerId,
      after: { job, stage: "classify", attemptsBefore: item.readAttempts, attemptsAfter: item.readAttempts + 1, trimmed },
    }),
    refund: () => refundRead(item.id, "classify", now, { userId: ownerId, job, reason: "queue_failed" }),
  });
  return { job };
}
