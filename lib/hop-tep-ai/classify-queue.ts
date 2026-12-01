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

/** Tài liệu gửi cho máy đọc: PDF quá 5 trang thì cắt; PDF hỏng / có mật khẩu bị từ chối trước khi trừ lượt. */
async function classifyDocument(mimeType: string, storedPath: string): Promise<{ data: Buffer; trimmed: boolean }> {
  const buf = await readInboxFile(storedPath);
  if (mimeType !== "application/pdf") return { data: buf, trimmed: false };
  if ((await countPdfPages(buf)) <= CLASSIFY_PDF_PAGES) return { data: buf, trimmed: false };
  return { data: await firstPdfPages(buf, CLASSIFY_PDF_PAGES), trimmed: true };
}

/** Xếp một lần phân loại. Ném Error tiếng Việt khi không xếp được (tệp không đọc được, hết lượt, đổi trạng thái). */
export async function queueClassifyRead(itemId: number, ownerId: string, candidates: ClassifyCandidates): Promise<{ job: string }> {
  const item = await prisma.aiInboxFile.findUnique({
    where: { id: itemId },
    select: { id: true, status: true, stage: true, mimeType: true, storedPath: true, readAttempts: true, readStartedAt: true, note: true, hintProject: { select: { id: true, code: true, name: true } } },
  });
  if (!item || item.status === "discarded") throw new Error("Tệp không còn trong Hộp tệp AI");
  if (item.mimeType === XLSX_MIME) throw new Error("Tệp Excel chờ hỗ trợ — chưa cho AI đọc được");
  if (item.stage !== "classify" || (item.status !== "uploaded" && item.status !== "reading")) throw new Error("Tệp này đã được AI đọc");
  if (item.readAttempts >= MAX_READ_ATTEMPTS) throw new Error("Đã dùng hết 3 lượt đọc — bỏ tệp này hoặc xử lý tay");
  const now = new Date();
  if (item.status === "reading") {
    const state = await readingState(item.id, item.readStartedAt, now);
    if (state !== "stale") throw new Error(READING_MESSAGE[state]);
  }
  const document = DOCUMENT_FILE[item.mimeType];
  if (!document) throw new Error("Loại tệp này chưa cho AI đọc được");
  const { data, trimmed } = await classifyDocument(item.mimeType, item.storedPath);

  const job = inboxJobName(item.id, now);
  const prompt = buildClassifyPrompt({
    documentFile: document, trimmed, projects: candidates.projects, entities: candidates.entities,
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
