/**
 * Bước đọc chi tiết của Hộp tệp AI (stage `extract`): sau khi chủ xác nhận loại tài liệu (và dự án / NCC khi loại đó
 * cần), máy đọc (`opus`) chép số liệu theo schema của loại đó. Mỗi loại tài liệu đăng ký một `DetailReader` vào
 * `DETAIL_READERS` (phiếu giao hàng, biên bản nghiệm thu, dự toán, báo giá NCC ở `extract/`; hóa đơn dùng luồng đọc
 * riêng của Sổ hóa đơn).
 *
 * Tài liệu gửi đi: PDF / JPG / PNG nguyên tệp; Excel chỉ với loại bật `readsExcel` — kiểm zip, đọc cả workbook rồi
 * gửi bản CSV theo trần đọc chi tiết (`workbookBufferToDetailCsv`), bị cắt thì prompt nói rõ.
 *
 * Chuyển giai đoạn: lần đầu đổi `stage` sang `extract` và đặt lại số lượt (`readAttempts = 1`); các lần sau +1.
 * Kết quả ghi `extraction` theo compare-and-set (`finishRead`), chỉ khi còn NULL. Tệp đã có kết quả chỉ được đọc lại
 * qua `delivery-reread.ts` (xóa kết quả cũ ngay trong lệnh giành quyền), dùng chung `queueDetailJob`.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { bypassAudit } from "@/lib/async-context";
import { prisma } from "@/lib/prisma";
import { countPdfPages } from "@/lib/ai-spool/pdf-pages";
import { queueSpoolJob } from "@/lib/ai-spool/queue-job";
import { DOCUMENT_FILE, EXCEL_SUMMARY_FILE } from "./classify-queue";
import { workbookBufferToDetailCsv } from "./excel-to-csv";
import { INBOX_TABLE, type InboxTx } from "./handoff-tx";
import { inboxJobName, readingState, READING_MESSAGE, refundRead, staleBefore } from "./inbox-store";
import { MAX_READ_ATTEMPTS, XLSX_MIME, type DocType } from "./inbox-types";
import { readInboxFile } from "./inbox-upload";
import { DELIVERY_READER } from "./extract/delivery-extract-prompt";
import { ACCEPTANCE_READER } from "./extract/acceptance-extract-prompt";
import { ESTIMATE_READER } from "./extract/estimate-extract-prompt";
import { PRICE_QUOTE_READER } from "./extract/price-quote-extract-prompt";

const LOG_TAG = "[hop-tep-ai/cli]";
const DETAIL_BUDGET_USD = 1;

/** Tài liệu gửi cho máy đọc, để prompt nói đúng về tệp. */
export interface DetailPromptContext {
  /** Tài liệu là bản CSV của một workbook Excel. */
  excel: boolean;
  /** Bản CSV đã bị cắt (quá số sheet / dòng / cột / dung lượng của trần đọc chi tiết). */
  truncated: boolean;
}

export interface DetailReader {
  docType: DocType;
  /** Schema của `extraction` (zod) và bản JSON Schema gửi cho CLI. */
  schema: z.ZodType;
  jsonSchema: Record<string, unknown>;
  prompt: (documentFile: string, context: DetailPromptContext) => string;
  promptVersion: string;
  /** PDF dài hơn thì từ chối trước khi trừ lượt (máy đọc không có poppler). */
  maxPdfPages: number;
  /** Đọc được tệp Excel (gửi bản CSV của cả workbook). Chỉ loại tài liệu bật cờ này mới nhận Excel. */
  readsExcel?: boolean;
  /**
   * Câu báo khi tài liệu quá dài cho máy đọc (PDF quá số trang; lần đọc hết giờ / chạm trần chi phí / hết lượt): chỉ
   * đường khác cho loại tài liệu này. Không có thì dùng câu chung.
   */
  tooLongMessage?: string;
  /**
   * Kết quả đúng dạng nhưng không chép được gì. Đây là lần đọc lỗi (đọc lại được), không phải kết quả để lưu:
   * `extraction` chỉ ghi được một lần. Có câu báo riêng thay câu chung "không đúng mẫu".
   */
  emptyResult?: { matches: (output: unknown) => boolean; message: string };
}

/** Lý do thất bại của máy đọc cho thấy tài liệu quá dài (thay câu chung bằng `tooLongMessage` của loại tài liệu). */
export const TOO_LONG_REASONS: ReadonlySet<string> = new Set(["timeout", "error_max_budget_usd", "error_max_turns"]);

/** Loại tài liệu có bước đọc chi tiết. */
export const DETAIL_READERS: Partial<Record<DocType, DetailReader>> = {
  delivery_slip: DELIVERY_READER,
  acceptance: ACCEPTANCE_READER,
  estimate: ESTIMATE_READER,
  price_quote: PRICE_QUOTE_READER,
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

/**
 * Tài liệu gửi cho máy đọc chi tiết (mọi từ chối xảy ra trước khi trừ lượt): PDF quá số trang của loại tài liệu bị
 * từ chối; Excel chỉ với loại `readsExcel` — bản CSV của cả workbook sau khi kiểm zip.
 */
async function detailDocument(
  reader: DetailReader, mimeType: string, storedPath: string,
): Promise<{ document: string; data: Buffer; context: DetailPromptContext }> {
  if (mimeType === XLSX_MIME) {
    if (!reader.readsExcel) throw new Error("Loại tài liệu này chưa đọc chi tiết được từ tệp Excel");
    const csv = workbookBufferToDetailCsv(await readInboxFile(storedPath));
    return { document: EXCEL_SUMMARY_FILE, data: Buffer.from(csv.text, "utf8"), context: { excel: true, truncated: csv.truncated } };
  }
  const document = DOCUMENT_FILE[mimeType];
  if (!document) throw new Error("Loại tệp này chưa cho AI đọc được");
  const data = await readInboxFile(storedPath);
  if (mimeType === "application/pdf" && (await countPdfPages(data)) > reader.maxPdfPages) {
    throw new Error(reader.tooLongMessage ? `PDF quá ${reader.maxPdfPages} trang — ${reader.tooLongMessage}` : `PDF quá ${reader.maxPdfPages} trang — xử lý tay`);
  }
  return { document, data, context: { excel: false, truncated: false } };
}

/** Client ghi lệnh giành quyền: `prisma`, hoặc transaction khi lệnh đó phải đi cùng dòng audit. */
export type ClaimDb = Pick<InboxTx, "aiInboxFile">;

/** Một lần đọc chi tiết sắp xếp vào hàng đợi. */
export interface DetailJob {
  itemId: number;
  ownerId: string;
  reader: DetailReader;
  mimeType: string;
  storedPath: string;
  /** Mốc giành quyền: nằm trong tên việc và ở `readStartedAt` của dòng. */
  now: Date;
  attemptsBefore: number;
  attemptsAfter: number;
  claim: (db: ClaimDb) => Promise<boolean>;
  /** Trả dòng về như trước khi giành quyền, khi audit hay lần xếp việc hỏng. */
  refund: (job: string) => Promise<unknown>;
  /**
   * Kết quả đọc bị lần đọc này thay. Lệnh giành quyền xóa nó khỏi dòng và audit giữ bản còn lại duy nhất, nên hai lệnh
   * đi trong một transaction: ứng dụng dừng ở bất kỳ lúc nào thì kết quả cũ vẫn ở dòng hoặc ở audit.
   */
  replaced?: Prisma.InputJsonObject;
}

/** Chuẩn bị tài liệu (mọi từ chối về tệp xảy ra ở đây, trước khi giành quyền) rồi xếp việc cho máy đọc. */
export async function queueDetailJob(a: DetailJob): Promise<{ job: string }> {
  const { document, data, context } = await detailDocument(a.reader, a.mimeType, a.storedPath);
  const job = inboxJobName(a.itemId, a.now);
  const jobJson = {
    version: 1, kind: "inbox", job, model: "opus", promptVersion: a.reader.promptVersion,
    prompt: a.reader.prompt(document, context), schema: a.reader.jsonSchema, document, maxBudgetUsd: DETAIL_BUDGET_USD,
  };
  const request = {
    tableName: INBOX_TABLE, recordId: String(a.itemId), action: "ai_read_request", userId: a.ownerId,
    ...(a.replaced ? { beforeJson: a.replaced } : {}),
    afterJson: {
      job, stage: "extract", docType: a.reader.docType, attemptsBefore: a.attemptsBefore, attemptsAfter: a.attemptsAfter,
      ...(a.replaced ? { reread: true } : {}),
      // Bản CSV của Excel gửi đi có bị cắt không — ghi một lần ở đây, trang duyệt đọc lại (`excelDetailTruncated`).
      ...(context.excel ? { excelTruncated: context.truncated } : {}),
    },
  };
  const claimWithAudit = () => prisma.$transaction(async (tx) => {
    if (!(await a.claim(tx))) return false;
    await tx.auditLog.create({ data: request });
    return true;
  });
  await queueSpoolJob({
    job, logTag: LOG_TAG,
    files: [{ name: "job.json", data: JSON.stringify(jobJson) }, { name: document, data }],
    claim: a.replaced ? claimWithAudit : () => a.claim(prisma),
    changedMessage: "Tệp vừa đổi trạng thái — tải lại trang",
    audit: async () => { if (!a.replaced) await prisma.auditLog.create({ data: request }); },
    refund: () => a.refund(job),
  });
  return { job };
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
  const attemptsBefore = firstRead ? 0 : item.readAttempts;
  return queueDetailJob({
    itemId, ownerId, reader, mimeType: item.mimeType, storedPath: item.storedPath, now, attemptsBefore, attemptsAfter: attemptsBefore + 1,
    claim: () => claimDetailRead(itemId, now, confirmed),
    refund: (job) => refundRead(itemId, "extract", now, { userId: ownerId, job, reason: "queue_failed" }),
  });
}

/**
 * Bản CSV của Excel gửi cho lần đọc chi tiết gần nhất có bị cắt không, theo audit `ai_read_request` ghi lúc xếp việc
 * (không đọc lại workbook). `null` khi không có lần xếp việc nào ghi điều này.
 */
export async function excelDetailTruncated(itemId: number): Promise<boolean | null> {
  const last = await prisma.auditLog.findFirst({
    where: { tableName: INBOX_TABLE, recordId: String(itemId), action: "ai_read_request", afterJson: { path: ["stage"], equals: "extract" } },
    orderBy: { createdAt: "desc" },
    select: { afterJson: true },
  });
  const after = last?.afterJson;
  const flag = after && typeof after === "object" && !Array.isArray(after) ? (after as Record<string, unknown>).excelTruncated : undefined;
  return typeof flag === "boolean" ? flag : null;
}
