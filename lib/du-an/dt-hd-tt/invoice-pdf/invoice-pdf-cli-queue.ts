/**
 * Đọc hóa đơn PDF qua máy đọc Claude Code CLI (chế độ `cli`): xếp việc vào spool, nhận kết quả, hoàn lượt.
 * Quyền (chủ, module) do server action kiểm. Không phải file "use server"; chỉ chạy ở server.
 *
 * Xếp việc theo thứ tự `.tmp` → giành quyền (compare-and-set trên dòng, +1 lượt) → rename; giành quyền hỏng thì
 * xóa `.tmp`, rename hỏng thì hoàn lượt. Tên việc mang mốc giành quyền, nên kết quả chỉ được ghi khi dòng vẫn
 * đang ở đúng lần giành quyền đó (`finishExtraction`). Nhận kết quả chỉ chạy trong action do chủ gọi, dưới
 * khóa advisory; mỗi lần nhận / hoàn lượt / xếp việc có một dòng audit, người thực hiện là chủ.
 */

import "server-only";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { bypassAudit } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { cliCallMeta, failureMessage, interpretWorkerResult } from "@/lib/ai-spool/cli-result";
import { INGEST_LOCK_KEYS, withIngestLock } from "@/lib/ai-spool/ingest-lock";
import { countPdfPages } from "@/lib/ai-spool/pdf-pages";
import { jobName, SPOOL_ROOT, type ParsedJob } from "@/lib/ai-spool/spool-paths";
import {
  isJobAlive, listDoneJobs, listStaleTmpJobs, publishTmpJob, readDoneResult, removeDoneJob, removeQueuedJob, removeTmpJob, writeTmpJob,
} from "@/lib/ai-spool/spool-store";
import { AI_MESSAGES } from "./ai-messages";
import { CLI_DOCUMENT_FILE, CLI_PROMPT, CLI_PROMPT_VERSION } from "./extraction-prompt";
import { invoiceExtractionSchema } from "./extraction-schema";
import { claimExtraction, finishExtraction, readStoredPdf, staleBefore } from "./invoice-pdf-store";

const LOG_TAG = "[du-an/hoa-don-pdf/cli]";
const TABLE = "ProjectInvoicePdf";

/** Máy đọc không có poppler: Claude Code chỉ đọc nguyên tệp PDF ≤ 10 trang. */
export const MAX_CLI_PDF_PAGES = 10;
/** Trần chi phí ước tính của một lần đọc (cờ `--max-budget-usd` của CLI). */
const MAX_BUDGET_USD = 1;

const INVOICE_JSON_SCHEMA = z.toJSONSchema(invoiceExtractionSchema, { target: "draft-7" });

export const INFRA_REFUND_MESSAGE = "AI tạm dừng khi đọc tệp này — lượt đọc đã được hoàn, bấm Đọc lại khi AI chạy lại";

export const invoiceJobName = (pdfId: number, claimedAt: Date) => jobName("invoice", pdfId, claimedAt);

/**
 * Tình trạng của một dòng `extracting`:
 *   - `waiting_worker`: còn việc trong spool (`queue/` hoặc `done/` chưa nhận) — không giành lại, không gọi là kẹt;
 *   - `running`: không còn việc nhưng chưa quá 10 phút (đang đọc bằng API, hoặc vừa giành quyền chưa rename);
 *   - `stale`: không còn việc và đã quá 10 phút — giành lại / bỏ được.
 */
export type ExtractingState = "waiting_worker" | "running" | "stale";

export async function extractingState(pdfId: number, claimedAt: Date | null, now: Date): Promise<ExtractingState> {
  if (claimedAt && SPOOL_ROOT) {
    try {
      if (await isJobAlive(invoiceJobName(pdfId, claimedAt))) return "waiting_worker";
    } catch (err) {
      // Spool không đọc được (quyền, ổ đĩa): coi như việc còn sống — không gọi là kẹt, không cho giành lại —
      // và không làm hỏng trang danh sách của mọi người.
      logErr(`kiểm việc của PDF #${pdfId}`)(err);
      return "waiting_worker";
    }
  }
  return claimedAt !== null && claimedAt >= staleBefore(now) ? "running" : "stale";
}

/** Câu từ chối đọc / bỏ khi dòng đang `extracting` mà chưa kẹt. */
export const EXTRACTING_MESSAGE: Record<Exclude<ExtractingState, "stale">, string> = {
  waiting_worker: "PDF đang chờ máy đọc — chờ kết quả",
  running: "PDF đang được đọc ở nơi khác — chờ đọc xong",
};

/** Hoàn một lượt đọc của lần giành quyền `claimedAt` (lỗi hạ tầng, hoặc xếp việc hỏng). Ghi audit `ai_refund`. */
export async function refundExtraction(
  pdfId: number, claimedAt: Date, a: { userId: string; job: string; reason: string; message?: string | null },
): Promise<boolean> {
  const result = await bypassAudit(() =>
    prisma.projectInvoicePdf.updateMany({
      where: { id: pdfId, status: "extracting", extractStartedAt: claimedAt, extraction: { equals: Prisma.DbNull }, extractAttempts: { gt: 0 } },
      data: { status: "pending", extractAttempts: { decrement: 1 }, extractError: a.message ?? null },
    }),
  );
  if (result.count !== 1) return false;
  await writeAuditLog({ tableName: TABLE, recordId: String(pdfId), action: "ai_refund", userId: a.userId, after: { job: a.job, reason: a.reason } });
  return true;
}

const logErr = (what: string) => (err: unknown) => console.error(LOG_TAG, what, err instanceof Error ? err.message : err);

/**
 * Xếp một lần đọc cho máy đọc. PDF quá 10 trang (hoặc không đọc được cấu trúc) bị từ chối trước khi giành
 * quyền — không trừ lượt. Ném Error tiếng Việt khi không xếp được.
 */
export async function queueInvoiceRead(row: { id: number; storedPath: string; extractAttempts: number }, ownerId: string): Promise<{ job: string }> {
  const pdf = await readStoredPdf(row.storedPath);
  if ((await countPdfPages(pdf)) > MAX_CLI_PDF_PAGES) throw new Error(AI_MESSAGES.tooManyPages);

  const now = new Date();
  const job = invoiceJobName(row.id, now);
  const jobJson = {
    version: 1, kind: "invoice", job, model: "opus", promptVersion: CLI_PROMPT_VERSION,
    prompt: CLI_PROMPT, schema: INVOICE_JSON_SCHEMA, document: CLI_DOCUMENT_FILE, maxBudgetUsd: MAX_BUDGET_USD,
  };
  await writeTmpJob(job, [{ name: "job.json", data: JSON.stringify(jobJson) }, { name: CLI_DOCUMENT_FILE, data: pdf }]);

  let claimed: boolean;
  try {
    claimed = await claimExtraction(row.id, now);
  } catch (err) {
    await removeTmpJob(job).catch(logErr(`dọn .tmp ${job}`));
    throw err;
  }
  if (!claimed) {
    await removeTmpJob(job).catch(logErr(`dọn .tmp ${job}`));
    throw new Error("PDF vừa đổi trạng thái — tải lại danh sách");
  }
  // Audit trước khi đưa việc ra: không có việc nào máy đọc nhận mà thiếu dòng audit (rename hỏng → thêm `ai_refund`).
  try {
    await writeAuditLog({
      tableName: TABLE, recordId: String(row.id), action: "extract", userId: ownerId,
      after: { job, attemptsBefore: row.extractAttempts, attemptsAfter: row.extractAttempts + 1 },
    });
    await publishTmpJob(job);
  } catch (err) {
    logErr(`xếp việc ${job}`)(err);
    await refundExtraction(row.id, now, { userId: ownerId, job, reason: "queue_failed" }).catch(logErr(`hoàn lượt ${job}`));
    await removeTmpJob(job).catch(logErr(`dọn .tmp ${job}`));
    throw new Error("Không xếp được việc cho máy đọc — thử lại");
  }
  return { job };
}

/**
 * Chuẩn bị bỏ một dòng `extracting`: việc đang chờ máy đọc thì rút `queue/<job>` trước (máy đọc kiểm lại
 * thư mục trước khi chạy). Kết quả đã nằm ở `done/` không chặn việc bỏ: lượt nhận sau thấy dòng đã đổi
 * trạng thái thì bỏ qua kết quả. Trả mốc giành quyền được phép bỏ (để transaction bỏ kiểm lại dưới khóa).
 */
export async function releaseExtractingForDiscard(pdfId: number, claimedAt: Date | null, now: Date): Promise<Date | null> {
  const state = await extractingState(pdfId, claimedAt, now);
  if (state === "running") throw new Error("PDF đang được đọc — chờ đọc xong (hoặc 10 phút) rồi bỏ");
  if (state === "waiting_worker" && claimedAt) await removeQueuedJob(invoiceJobName(pdfId, claimedAt));
  return claimedAt;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const asJson = (v: unknown) => (v == null ? Prisma.DbNull : (v as Prisma.InputJsonValue));
const isMissing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === "ENOENT";

/** PostgreSQL jsonb không nhận ký tự NUL, mà chữ chép từ PDF hay có: bỏ đi trước khi kiểm và ghi. */
function stripNul(value: unknown): unknown {
  if (typeof value === "string") return value.includes("\u0000") ? value.replaceAll("\u0000", "") : value;
  if (Array.isArray(value)) return value.map(stripNul);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripNul(v)]));
  return value;
}

/** Đọc `result.json`. Chưa có → `null` (máy đọc chưa publish xong). Có mà không đọc được (quá cỡ, liên kết, sai loại) → `undefined`. */
async function readResultText(job: string): Promise<string | null | undefined> {
  try {
    return await readDoneResult(job);
  } catch (err) {
    if (isMissing(err)) return null;
    logErr(`đọc kết quả ${job}`)(err);
    return undefined;
  }
}

/**
 * Nhận một kết quả. Trả công trình của dòng khi kết quả được ghi; `null` khi chưa đủ tệp hoặc dòng đã đổi.
 * Kết quả không bao giờ nhận được (tệp hỏng, kết quả AI không ghi được vào DB) thành lỗi đọc có trừ lượt và
 * được dọn, để dòng không bị giữ mãi ở "Đang chờ máy đọc". Lỗi DB thoáng qua thì để lại cho lượt sau.
 */
async function ingestOne(job: ParsedJob, ownerId: string): Promise<number | null> {
  const rawText = await readResultText(job.name);
  if (rawText === null) return null;
  const { verdict, result } = rawText === undefined
    ? { verdict: { cls: "unknown" as const, reason: "bad_result_file", json: null }, result: null }
    : interpretWorkerResult(rawText);
  const claimedAt = new Date(job.claimedAtMs);
  const meta = cliCallMeta(verdict.json);
  const metaData = {
    aiModel: meta.aiModel, aiPromptVersion: result?.promptVersion ?? null, aiRequestId: meta.aiRequestId,
    aiStopReason: meta.aiStopReason, aiUsage: asJson(stripNul(meta.aiUsage)),
  };
  let cls: string = verdict.cls;
  let reason = verdict.reason;
  const failed = (): Prisma.ProjectInvoicePdfUpdateManyMutationInput => ({ ...metaData, status: "pending", extractError: failureMessage({ ...verdict, reason }) });
  let applied: boolean;
  if (verdict.cls === "infra") {
    applied = await refundExtraction(job.rowId, claimedAt, { userId: ownerId, job: job.name, reason, message: INFRA_REFUND_MESSAGE });
  } else if (verdict.cls === "ok") {
    const parsed = invoiceExtractionSchema.safeParse(stripNul(verdict.json?.structured_output));
    if (parsed.success) {
      try {
        applied = await finishExtraction(job.rowId, claimedAt, {
          ...metaData, status: "extracted", extraction: parsed.data as unknown as Prisma.InputJsonValue, extractedAt: new Date(), extractError: null,
        });
      } catch (err) {
        // Kết quả hợp lệ theo zod mà DB từ chối (giá trị lạ): ghi thành lỗi đọc. Lỗi DB thật thì lần ghi lỗi dưới đây
        // cũng hỏng, ném ra, và việc được giữ cho lượt sau.
        logErr(`ghi kết quả ${job.name}`)(err);
        cls = "doc_failure";
        reason = "bad_output";
        applied = await finishExtraction(job.rowId, claimedAt, failed());
      }
    } else {
      cls = "doc_failure";
      reason = "bad_output";
      applied = await finishExtraction(job.rowId, claimedAt, failed());
    }
  } else {
    applied = await finishExtraction(job.rowId, claimedAt, failed());
  }
  let projectId: number | null = null;
  if (applied) {
    await writeAuditLog({
      tableName: TABLE, recordId: String(job.rowId), action: "ai_result", userId: ownerId,
      after: { job: job.name, class: cls, reason, resultSha256: rawText === undefined ? null : sha256(rawText) },
    });
    projectId = (await prisma.projectInvoicePdf.findUnique({ where: { id: job.rowId }, select: { projectId: true } }))?.projectId ?? null;
  } else {
    console.warn(LOG_TAG, `${job.name}: dòng đã đổi trạng thái — bỏ kết quả`);
  }
  await removeDoneJob(job.name);
  return projectId;
}

/** `.tmp` của lần xếp việc bị ngắt quá một giờ trước thì dọn (giữ bản sao PDF trong spool). */
const STALE_TMP_MS = 60 * 60 * 1000;

async function cleanStaleTmpJobs(now: Date): Promise<void> {
  try {
    for (const job of await listStaleTmpJobs("invoice", new Date(now.getTime() - STALE_TMP_MS))) await removeTmpJob(job);
  } catch (err) {
    logErr("dọn .tmp cũ")(err);
  }
}

export interface IngestSummary {
  processed: number;
  /** Công trình có dòng vừa đổi (để làm mới trang). */
  projectIds: number[];
}

/**
 * Nhận mọi kết quả hóa đơn trong `done/`, cũ nhất trước. Mỗi việc chạy riêng: một việc lỗi không chặn việc
 * khác; việc biến mất giữa chừng (lượt nhận khác đã xử lý) bỏ qua. Lượt nhận khác đang giữ khóa → bỏ qua.
 */
export async function ingestInvoiceResults(ownerId: string): Promise<IngestSummary> {
  if (!SPOOL_ROOT) return { processed: 0, projectIds: [] };
  await cleanStaleTmpJobs(new Date());
  // Trang tự gọi 5 giây một lần: không mở transaction giữ khóa khi chưa có kết quả nào.
  if ((await listDoneJobs("invoice")).length === 0) return { processed: 0, projectIds: [] };
  const res = await withIngestLock(INGEST_LOCK_KEYS.invoice, async () => {
    const projectIds = new Set<number>();
    let processed = 0;
    for (const job of await listDoneJobs("invoice")) {
      try {
        const projectId = await ingestOne(job, ownerId);
        if (projectId !== null) {
          processed++;
          projectIds.add(projectId);
        }
      } catch (err) {
        if (!isMissing(err)) logErr(`nhận ${job.name} thất bại`)(err);
      }
    }
    return { processed, projectIds: [...projectIds] };
  });
  return res.ran ? res.value : { processed: 0, projectIds: [] };
}
