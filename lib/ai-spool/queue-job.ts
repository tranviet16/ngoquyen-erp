/**
 * Xếp một việc vào spool theo giao thức chung (hóa đơn PDF, Hộp tệp AI): ghi `queue/.tmp-<job>` → giành quyền
 * trên dòng gốc (compare-and-set, +1 lượt) → audit → rename thành `queue/<job>`.
 *
 *   - giành quyền hỏng hay dòng vừa đổi trạng thái: xóa `.tmp`, không trừ lượt;
 *   - audit hoặc rename hỏng: hoàn lượt (nơi gọi ghi `ai_refund`) rồi xóa `.tmp`.
 *
 * Audit ghi trước rename, nên không việc nào máy đọc thấy được mà thiếu dòng audit. Quyền do nơi gọi kiểm.
 */

import "server-only";
import { publishTmpJob, removeTmpJob, writeTmpJob, type JobFile } from "./spool-store";

export const QUEUE_FAILED_MESSAGE = "Không xếp được việc cho máy đọc — thử lại";

export interface QueueSpoolJobArgs {
  job: string;
  files: JobFile[];
  /** Giành quyền trên dòng gốc; `false` khi dòng đã đổi trạng thái. */
  claim: () => Promise<boolean>;
  /** Câu báo khi giành quyền không được. */
  changedMessage: string;
  /** Dòng audit của lần giành quyền (ai bấm, lượt thứ mấy). */
  audit: () => Promise<void>;
  /** Hoàn lượt khi audit hoặc rename hỏng. */
  refund: () => Promise<unknown>;
  logTag: string;
}

export async function queueSpoolJob(a: QueueSpoolJobArgs): Promise<void> {
  const log = (what: string) => (err: unknown) => console.error(a.logTag, `${what} ${a.job}`, err instanceof Error ? err.message : err);
  await writeTmpJob(a.job, a.files);

  let claimed: boolean;
  try {
    claimed = await a.claim();
  } catch (err) {
    await removeTmpJob(a.job).catch(log("dọn .tmp"));
    throw err;
  }
  if (!claimed) {
    await removeTmpJob(a.job).catch(log("dọn .tmp"));
    throw new Error(a.changedMessage);
  }
  try {
    await a.audit();
    await publishTmpJob(a.job);
  } catch (err) {
    log("xếp việc")(err);
    await a.refund().catch(log("hoàn lượt"));
    await removeTmpJob(a.job).catch(log("dọn .tmp"));
    throw new Error(QUEUE_FAILED_MESSAGE);
  }
}
