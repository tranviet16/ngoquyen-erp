/**
 * Vòng nhận kết quả máy đọc dùng chung cho mọi loại việc: dọn `.tmp` cũ, rồi (chỉ khi `done/` có việc của loại
 * đó) giữ khóa advisory của loại việc và xử lý từng việc, cũ nhất trước. Một việc lỗi không chặn việc khác;
 * việc biến mất giữa chừng (lượt nhận khác đã xử lý) bỏ qua. Lượt nhận khác đang giữ khóa → bỏ qua lượt này.
 *
 * Kèm các bước đọc kết quả an toàn: đọc `result.json` có giới hạn cỡ, bỏ ký tự NUL trước khi ghi jsonb.
 */

import "server-only";
import { createHash } from "node:crypto";
import { interpretWorkerResult, type CliVerdict, type WorkerResult } from "./cli-result";
import { INGEST_LOCK_KEYS, withIngestLock } from "./ingest-lock";
import { SPOOL_ROOT, type JobKind, type ParsedJob } from "./spool-paths";
import { listDoneJobs, listStaleTmpJobs, readDoneResult, removeTmpJob } from "./spool-store";

/** `.tmp` của lần xếp việc bị ngắt quá một giờ trước thì dọn (giữ bản sao tài liệu trong spool). */
const STALE_TMP_MS = 60 * 60 * 1000;

export const isMissing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === "ENOENT";
export const sha256Text = (s: string) => createHash("sha256").update(s).digest("hex");
const logErr = (tag: string, what: string) => (err: unknown) => console.error(tag, what, err instanceof Error ? err.message : err);

/** PostgreSQL jsonb không nhận ký tự NUL, mà chữ chép từ tài liệu hay có: bỏ đi trước khi kiểm và ghi. */
export function stripNul(value: unknown): unknown {
  if (typeof value === "string") return value.includes("\u0000") ? value.replaceAll("\u0000", "") : value;
  if (Array.isArray(value)) return value.map(stripNul);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripNul(v)]));
  return value;
}

/** Kết quả đã đọc của một việc. `rawText === undefined`: có tệp nhưng không đọc được (quá cỡ, liên kết, sai loại). */
export interface ReadResult {
  rawText: string | undefined;
  verdict: CliVerdict;
  result: WorkerResult | null;
}

/**
 * Đọc và phân lớp `result.json`. Chưa có → `null` (máy đọc chưa publish xong). Có mà không đọc được → lớp
 * `unknown` / `bad_result_file`: thành lỗi đọc có trừ lượt và được dọn, để dòng không bị giữ mãi.
 */
export async function readJobResult(job: string, logTag: string): Promise<ReadResult | null> {
  let rawText: string | null | undefined;
  try {
    rawText = await readDoneResult(job);
  } catch (err) {
    if (isMissing(err)) return null;
    logErr(logTag, `đọc kết quả ${job}`)(err);
    rawText = undefined;
  }
  if (rawText === null) return null;
  if (rawText === undefined) return { rawText, verdict: { cls: "unknown", reason: "bad_result_file", json: null }, result: null };
  return { rawText, ...interpretWorkerResult(rawText) };
}

async function cleanStaleTmpJobs(kind: JobKind, now: Date, logTag: string): Promise<void> {
  try {
    for (const job of await listStaleTmpJobs(kind, new Date(now.getTime() - STALE_TMP_MS))) await removeTmpJob(job);
  } catch (err) {
    logErr(logTag, "dọn .tmp cũ")(err);
  }
}

/**
 * Nhận mọi việc `kind` trong `done/`. `handle` trả giá trị khi kết quả được ghi vào dòng, `null` khi bỏ qua
 * (chưa đủ tệp, dòng đã đổi). Trả các giá trị khác `null`.
 */
export async function ingestDoneJobs<T>(kind: JobKind, logTag: string, handle: (job: ParsedJob) => Promise<T | null>): Promise<T[]> {
  if (!SPOOL_ROOT) return [];
  await cleanStaleTmpJobs(kind, new Date(), logTag);
  // Trang tự gọi 5 giây một lần: không mở transaction giữ khóa khi chưa có kết quả nào.
  if ((await listDoneJobs(kind)).length === 0) return [];
  const res = await withIngestLock(INGEST_LOCK_KEYS[kind], async () => {
    const out: T[] = [];
    for (const job of await listDoneJobs(kind)) {
      try {
        const value = await handle(job);
        if (value !== null) out.push(value);
      } catch (err) {
        if (!isMissing(err)) logErr(logTag, `nhận ${job.name} thất bại`)(err);
      }
    }
    return out;
  });
  return res.ran ? res.value : [];
}
