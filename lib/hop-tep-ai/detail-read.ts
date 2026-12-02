/**
 * Bước đọc chi tiết của Hộp tệp AI (stage `extract`), dùng chung cho phase 5–7: sau khi chủ xác nhận loại tài
 * liệu và dự án, máy đọc (`opus`) chép số liệu theo schema của loại đó. Mỗi loại tài liệu đăng ký một
 * `DetailReader` vào `DETAIL_READERS` (phiếu giao hàng, biên bản nghiệm thu, dự toán ở `extract/`; hóa đơn dùng luồng đọc riêng của Sổ hóa đơn).
 *
 * Chuyển giai đoạn: lần đầu đổi `stage` sang `extract` và đặt lại số lượt (`readAttempts = 1`); các lần sau +1.
 * Kết quả ghi `extraction` theo compare-and-set (`finishRead`), chỉ khi còn NULL.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { bypassAudit } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { countPdfPages } from "@/lib/ai-spool/pdf-pages";
import { queueSpoolJob } from "@/lib/ai-spool/queue-job";
import { DOCUMENT_FILE } from "./classify-queue";
import { INBOX_TABLE } from "./handoff-tx";
import { inboxJobName, readingState, READING_MESSAGE, refundRead, staleBefore } from "./inbox-store";
import { MAX_READ_ATTEMPTS, type DocType } from "./inbox-types";
import { readInboxFile } from "./inbox-upload";
import { DELIVERY_READER } from "./extract/delivery-extract-prompt";
import { ACCEPTANCE_READER } from "./extract/acceptance-extract-prompt";
import { ESTIMATE_READER } from "./extract/estimate-extract-prompt";

const LOG_TAG = "[hop-tep-ai/cli]";
const DETAIL_BUDGET_USD = 1;

export interface DetailReader {
  docType: DocType;
  /** Schema của `extraction` (zod) và bản JSON Schema gửi cho CLI. */
  schema: z.ZodType;
  jsonSchema: Record<string, unknown>;
  prompt: (documentFile: string) => string;
  promptVersion: string;
  /** PDF dài hơn thì từ chối trước khi trừ lượt (máy đọc không có poppler). */
  maxPdfPages: number;
  /**
   * Câu báo khi tài liệu quá dài cho máy đọc (PDF quá số trang; lần đọc hết giờ / chạm trần chi phí / hết lượt): chỉ
   * đường khác cho loại tài liệu này. Không có thì dùng câu chung.
   */
  tooLongMessage?: string;
}

/** Lý do thất bại của máy đọc cho thấy tài liệu quá dài (thay câu chung bằng `tooLongMessage` của loại tài liệu). */
export const TOO_LONG_REASONS: ReadonlySet<string> = new Set(["timeout", "error_max_budget_usd", "error_max_turns"]);

/** Loại tài liệu có bước đọc chi tiết. */
export const DETAIL_READERS: Partial<Record<DocType, DetailReader>> = {
  delivery_slip: DELIVERY_READER,
  acceptance: ACCEPTANCE_READER,
  estimate: ESTIMATE_READER,
};

/** Loại tài liệu có bước đọc chi tiết, cho thẻ xác nhận (client không import được registry này). */
export const detailReadDocTypes = (): DocType[] => Object.keys(DETAIL_READERS) as DocType[];

export const detailReaderFor = (docType: DocType | null | undefined): DetailReader | null => (docType ? DETAIL_READERS[docType] ?? null : null);

/** Lựa chọn của chủ đã lưu (`confirmed`) — loại tài liệu nằm ở `docType`. */
export function confirmedDocType(confirmed: Prisma.JsonValue | null): DocType | null {
  if (!confirmed || typeof confirmed !== "object" || Array.isArray(confirmed)) return null;
  const docType = (confirmed as Record<string, unknown>).docType;
  return typeof docType === "string" ? (docType as DocType) : null;
}

/**
 * Giành quyền đọc chi tiết: dòng `proposed` có đúng `confirmed` mà việc được dựng theo (lần xác nhận khác chen
 * giữa thì không giành được — việc và phép kiểm kết quả luôn theo cùng một lựa chọn), chưa có `extraction`.
 * Lần đầu (còn ở `classify`) chuyển sang `extract` với lượt 1; sau đó cần còn lượt. Dòng `extracting` đã kẹt quá
 * 10 phút cũng giành lại được.
 */
export async function claimDetailRead(itemId: number, now: Date, confirmed: Prisma.InputJsonValue): Promise<boolean> {
  const base = { id: itemId, confirmed: { equals: confirmed }, extraction: { equals: Prisma.DbNull }, handoff: { equals: Prisma.DbNull } };
  const first = await bypassAudit(() =>
    prisma.aiInboxFile.updateMany({
      where: { ...base, status: "proposed", stage: "classify" },
      data: { stage: "extract", status: "extracting", readAttempts: 1, readStartedAt: now, readError: null },
    }),
  );
  if (first.count === 1) return true;
  const again = await bypassAudit(() =>
    prisma.aiInboxFile.updateMany({
      where: {
        ...base, stage: "extract", readAttempts: { lt: MAX_READ_ATTEMPTS },
        OR: [{ status: "proposed" }, { status: "extracting", readStartedAt: { lt: staleBefore(now) } }],
      },
      data: { status: "extracting", readAttempts: { increment: 1 }, readStartedAt: now, readError: null },
    }),
  );
  return again.count === 1;
}

/** Xếp một lần đọc chi tiết cho tệp đã xác nhận. Ném Error tiếng Việt khi không xếp được. */
export async function queueDetailRead(itemId: number, ownerId: string): Promise<{ job: string }> {
  const item = await prisma.aiInboxFile.findUnique({
    where: { id: itemId },
    select: { id: true, status: true, stage: true, mimeType: true, storedPath: true, readAttempts: true, readStartedAt: true, confirmed: true, handoff: true },
  });
  if (!item || item.status === "discarded" || item.handoff !== null || item.confirmed === null) throw new Error("Tệp không còn chờ đọc chi tiết");
  const confirmed = item.confirmed as Prisma.InputJsonValue;
  const reader = detailReaderFor(confirmedDocType(item.confirmed));
  if (!reader) throw new Error("Loại tài liệu này chưa có bước đọc chi tiết");
  const firstRead = item.stage === "classify";
  if (!firstRead && item.readAttempts >= MAX_READ_ATTEMPTS) throw new Error("Đã dùng hết 3 lượt đọc chi tiết — xử lý tay");
  const now = new Date();
  if (item.status === "extracting") {
    const state = await readingState(item.id, item.readStartedAt, now);
    if (state !== "stale") throw new Error(READING_MESSAGE[state]);
  } else if (item.status !== "proposed") {
    throw new Error("Tệp này đã được đọc chi tiết");
  }
  const document = DOCUMENT_FILE[item.mimeType];
  if (!document) throw new Error("Loại tệp này chưa cho AI đọc được");
  const data = await readInboxFile(item.storedPath);
  if (item.mimeType === "application/pdf" && (await countPdfPages(data)) > reader.maxPdfPages) {
    throw new Error(reader.tooLongMessage ? `PDF quá ${reader.maxPdfPages} trang — ${reader.tooLongMessage}` : `PDF quá ${reader.maxPdfPages} trang — xử lý tay`);
  }

  const job = inboxJobName(item.id, now);
  const jobJson = {
    version: 1, kind: "inbox", job, model: "opus", promptVersion: reader.promptVersion,
    prompt: reader.prompt(document), schema: reader.jsonSchema, document, maxBudgetUsd: DETAIL_BUDGET_USD,
  };
  const attemptsBefore = firstRead ? 0 : item.readAttempts;
  await queueSpoolJob({
    job, logTag: LOG_TAG,
    files: [{ name: "job.json", data: JSON.stringify(jobJson) }, { name: document, data }],
    claim: () => claimDetailRead(item.id, now, confirmed),
    changedMessage: "Tệp vừa đổi trạng thái — tải lại trang",
    audit: () => writeAuditLog({
      tableName: INBOX_TABLE, recordId: String(item.id), action: "ai_read_request", userId: ownerId,
      after: { job, stage: "extract", docType: reader.docType, attemptsBefore, attemptsAfter: attemptsBefore + 1 },
    }),
    refund: () => refundRead(item.id, "extract", now, { userId: ownerId, job, reason: "queue_failed" }),
  });
  return { job };
}
