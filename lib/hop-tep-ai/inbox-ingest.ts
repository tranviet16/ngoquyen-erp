/**
 * Nhận kết quả máy đọc của Hộp tệp AI (chỉ trong action đồng bộ do chủ gọi, dưới khóa advisory `inbox`).
 * Giai đoạn của dòng quyết định schema: `classify` → `classifySchema` rồi `resolveProposal` (lọc id, khớp NCC /
 * đội) → `proposed`; `extract` → schema của loại tài liệu đã xác nhận → `extracted`.
 *
 *   - `infra`: hoàn lượt (audit `ai_refund`), về trạng thái trước khi đọc;
 *   - kết quả không hợp lệ / lỗi tài liệu / không rõ: lỗi đọc có trừ lượt, về trạng thái trước khi đọc;
 *   - mọi lần ghi là compare-and-set theo mốc giành quyền; ghi được thì thêm audit `ai_result`.
 *
 * Không phải file "use server".
 */

import "server-only";
import { Prisma } from "@prisma/client";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { cliCallMeta, failureMessage } from "@/lib/ai-spool/cli-result";
import { ingestDoneJobs, readJobResult, sha256Text, stripNul } from "@/lib/ai-spool/ingest-loop";
import type { ParsedJob } from "@/lib/ai-spool/spool-paths";
import { removeDoneJob } from "@/lib/ai-spool/spool-store";
import { loadResolveContext } from "./candidates";
import { classifySchema } from "./classify-schema";
import { confirmedDocType, detailReaderFor, TOO_LONG_REASONS } from "./detail-read";
import { INBOX_TABLE } from "./handoff-tx";
import { BEFORE_READ_STATUS, finishRead, INFRA_REFUND_MESSAGE, refundRead, type ReadStage } from "./inbox-store";
import { resolveProposal } from "./proposal-resolve";
import { restrictExcelAiProposal } from "./excel-proposal";
import { XLSX_MIME } from "./inbox-types";

const LOG_TAG = "[hop-tep-ai/cli]";
const asJson = (v: unknown) => (v == null ? Prisma.DbNull : (v as Prisma.InputJsonValue));

type Success = { data: Prisma.AiInboxFileUpdateManyMutationInput } | { failure: string; message?: string };

/** Dựng phần ghi của một kết quả `ok`: đề xuất (classify) hoặc kết quả đọc chi tiết (extract). */
async function successData(
  stage: ReadStage, row: { uploaderId: string; hintProjectId: number | null; confirmed: Prisma.JsonValue | null; mimeType: string }, output: unknown,
): Promise<Success> {
  if (stage === "classify") {
    const parsed = classifySchema.safeParse(output);
    if (!parsed.success) return { failure: "bad_output" };
    const resolved = resolveProposal(parsed.data, await loadResolveContext(row, parsed.data));
    // Excel không khớp mẫu: AI chỉ đọc bản tóm tắt CSV, kết quả chỉ được là văn bản khác / không đọc được.
    const proposal = row.mimeType === XLSX_MIME ? restrictExcelAiProposal(resolved) : resolved;
    return { data: { status: "proposed", proposal: proposal as Prisma.InputJsonValue, readError: null } };
  }
  const reader = detailReaderFor(confirmedDocType(row.confirmed));
  if (!reader) return { failure: "no_reader" };
  const parsed = reader.schema.safeParse(output);
  if (!parsed.success) {
    return reader.emptyResult?.matches(output) ? { failure: "empty_result", message: reader.emptyResult.message } : { failure: "bad_output" };
  }
  return { data: { status: "extracted", extraction: parsed.data as Prisma.InputJsonValue, readError: null } };
}

/** Nhận một kết quả. Trả 1 khi ghi được vào dòng; `null` khi chưa đủ tệp hoặc dòng đã đổi. */
async function ingestOne(job: ParsedJob, ownerId: string): Promise<1 | null> {
  const read = await readJobResult(job.name, LOG_TAG);
  if (read === null) return null;
  const row = await prisma.aiInboxFile.findUnique({
    where: { id: job.rowId }, select: { stage: true, uploaderId: true, hintProjectId: true, confirmed: true, mimeType: true },
  });
  if (!row) {
    await removeDoneJob(job.name);
    return null;
  }
  const stage = row.stage as ReadStage;
  const { rawText, verdict, result } = read;
  const claimedAt = new Date(job.claimedAtMs);
  const meta = cliCallMeta(verdict.json);
  const metaData = {
    aiModel: meta.aiModel, aiPromptVersion: result?.promptVersion ?? null, aiRequestId: meta.aiRequestId,
    aiStopReason: meta.aiStopReason, aiUsage: asJson(stripNul(meta.aiUsage)),
  };
  let cls: string = verdict.cls;
  let reason = verdict.reason;
  // Đọc chi tiết hết giờ / chạm trần chi phí: loại tài liệu có đường khác (vd. dự toán dài → workbook) thì chỉ đường đó.
  const tooLong = stage === "extract" && reason !== null && TOO_LONG_REASONS.has(reason)
    ? detailReaderFor(confirmedDocType(row.confirmed))?.tooLongMessage ?? null : null;
  let ownMessage: string | null = tooLong;
  const failed = (): Prisma.AiInboxFileUpdateManyMutationInput =>
    ({ ...metaData, status: BEFORE_READ_STATUS[stage], readError: ownMessage ?? failureMessage({ ...verdict, reason }) });

  let applied: boolean;
  if (verdict.cls === "infra") {
    applied = await refundRead(job.rowId, stage, claimedAt, { userId: ownerId, job: job.name, reason, message: INFRA_REFUND_MESSAGE });
  } else if (verdict.cls === "ok") {
    const success = await successData(stage, row, stripNul(verdict.json?.structured_output));
    if ("data" in success) {
      try {
        applied = await finishRead(job.rowId, stage, claimedAt, { ...metaData, ...success.data });
      } catch (err) {
        // Hợp lệ theo zod mà DB từ chối: ghi thành lỗi đọc. Lỗi DB thật thì lần ghi dưới cũng hỏng và việc được giữ lại.
        console.error(LOG_TAG, `ghi kết quả ${job.name}`, err instanceof Error ? err.message : err);
        cls = "doc_failure";
        reason = "bad_output";
        applied = await finishRead(job.rowId, stage, claimedAt, failed());
      }
    } else {
      cls = "doc_failure";
      reason = success.failure;
      ownMessage = success.message ?? null;
      applied = await finishRead(job.rowId, stage, claimedAt, failed());
    }
  } else {
    applied = await finishRead(job.rowId, stage, claimedAt, failed());
  }

  if (applied) {
    await writeAuditLog({
      tableName: INBOX_TABLE, recordId: String(job.rowId), action: "ai_result", userId: ownerId,
      after: { job: job.name, stage, class: cls, reason, resultSha256: rawText === undefined ? null : sha256Text(rawText) },
    });
  } else {
    console.warn(LOG_TAG, `${job.name}: dòng đã đổi trạng thái — bỏ kết quả`);
  }
  await removeDoneJob(job.name);
  return applied ? 1 : null;
}

/** Nhận mọi kết quả của Hộp tệp AI trong `done/`. Trả số dòng vừa đổi. */
export async function ingestInboxResults(ownerId: string): Promise<number> {
  return (await ingestDoneJobs("inbox", LOG_TAG, (job) => ingestOne(job, ownerId))).length;
}
