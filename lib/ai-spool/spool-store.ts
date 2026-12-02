/**
 * Thao tác tệp trên thư mục spool (xem `spool-paths.ts`). Mọi thư mục / tệp được `lstat` trước khi dùng và bị
 * từ chối nếu là liên kết (symlink, junction — Node báo junction là symlink): máy đọc có quyền ghi spool, nên
 * app không bao giờ đi theo liên kết nó đặt vào. Đọc tệp luôn có giới hạn cỡ.
 *
 * Ghi việc theo thứ tự: `queue/.tmp-<job>/` (máy đọc bỏ qua tên `.tmp-`) → nơi gọi giành quyền trên DB →
 * rename thành `queue/<job>`; nơi gọi bù khi một bước hỏng. Chỉ chạy ở server.
 */

import "server-only";
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { parseJobName, spoolPath, spoolRoot, statusFilePath, type ParsedJob } from "./spool-paths";

export const MAX_RESULT_BYTES = 2.5 * 1024 * 1024;
export const MAX_STATUS_BYTES = 16 * 1024;

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === "ENOENT";

type Kind = "dir" | "file";

/** `true` khi có và đúng loại; `false` khi không có; ném khi là liên kết hoặc sai loại. */
async function existsPlain(p: string, kind: Kind): Promise<boolean> {
  try {
    const st = await lstat(p);
    if (st.isSymbolicLink()) throw new Error("Thư mục spool chứa liên kết — từ chối");
    if (kind === "dir" ? !st.isDirectory() : !st.isFile()) throw new Error("Thư mục spool có mục sai loại — từ chối");
    return true;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

async function ensurePlainDir(p: string): Promise<void> {
  if (await existsPlain(p, "dir")) return;
  await mkdir(p, { recursive: false }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EEXIST") throw err;
  });
  if (!(await existsPlain(p, "dir"))) throw new Error("Không tạo được thư mục spool");
}

export async function ensureSpoolDirs(): Promise<void> {
  if (!(await existsPlain(spoolRoot(), "dir"))) throw new Error("Thư mục spool chưa được tạo — liên hệ quản trị");
  await ensurePlainDir(spoolPath("queue"));
  await ensurePlainDir(spoolPath("done"));
}

export interface JobFile {
  name: string;
  data: Buffer | string;
}

/** Ghi `queue/.tmp-<job>/` với các tệp cho trước. Thư mục tạm đã có (lần trước hỏng) thì xóa rồi ghi lại. */
export async function writeTmpJob(job: string, files: JobFile[]): Promise<void> {
  await ensureSpoolDirs();
  const tmp = `.tmp-${job}`;
  await removeDir(spoolPath("queue", tmp));
  await mkdir(spoolPath("queue", tmp));
  for (const f of files) await writeFile(spoolPath("queue", tmp, f.name), f.data, { flag: "wx" });
}

/** Đưa việc ra cho máy đọc: rename `.tmp-<job>` → `<job>`. */
export async function publishTmpJob(job: string): Promise<void> {
  await rename(spoolPath("queue", `.tmp-${job}`), spoolPath("queue", job));
}

/**
 * Xóa một mục của spool. Liên kết hay mục sai loại (máy đọc có quyền ghi spool) cũng bị xóa chứ không làm hỏng
 * luồng: `rm` xóa chính liên kết, không đi theo nó.
 */
async function removeDir(p: string): Promise<boolean> {
  try {
    await lstat(p);
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
  await rm(p, { recursive: true, force: true });
  return true;
}

export const removeTmpJob = (job: string) => removeDir(spoolPath("queue", `.tmp-${job}`));
export const removeQueuedJob = (job: string) => removeDir(spoolPath("queue", job));
export const removeDoneJob = (job: string) => removeDir(spoolPath("done", job));

export const hasQueuedJob = (job: string) => existsPlain(spoolPath("queue", job), "dir");
export const hasDoneJob = (job: string) => existsPlain(spoolPath("done", job), "dir");

/** Việc còn sống = còn `queue/<job>` hoặc `done/<job>` (chưa được app nhận). */
export async function isJobAlive(job: string): Promise<boolean> {
  return (await hasQueuedJob(job)) || (await hasDoneJob(job));
}

async function listJobs(area: "queue" | "done", kind?: ParsedJob["kind"]): Promise<ParsedJob[]> {
  let entries;
  try {
    entries = await readdir(spoolPath(area), { withFileTypes: true });
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
  // Mọi loại mục mang tên việc, kể cả liên kết / tệp: nơi nhận đọc thử (từ chối liên kết) rồi dọn, nên một mục
  // lạ không bao giờ giữ dòng của nó ở "Đang chờ máy đọc".
  return entries
    .map((e) => parseJobName(e.name))
    .filter((j): j is ParsedJob => j !== null && (kind === undefined || j.kind === kind))
    .sort((a, b) => a.claimedAtMs - b.claimedAtMs);
}

export const listDoneJobs = (kind?: ParsedJob["kind"]) => listJobs("done", kind);

/** Còn việc `kind` nào chờ máy đọc hoặc chờ nhận kết quả (để trang của chủ biết còn phải tự làm mới). */
export async function hasPendingJobs(kind: ParsedJob["kind"]): Promise<boolean> {
  return (await listJobs("queue", kind)).length > 0 || (await listJobs("done", kind)).length > 0;
}

/**
 * `queue/.tmp-<job>` của một loại việc đã giành quyền trước `before` — sót lại khi app sập giữa lúc xếp việc.
 * Chúng giữ bản sao tài liệu trong spool; nơi gọi xóa đi (máy đọc không bao giờ đọc tên `.tmp-`).
 */
export async function listStaleTmpJobs(kind: ParsedJob["kind"], before: Date): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(spoolPath("queue"), { withFileTypes: true });
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
  return entries
    .filter((e) => e.name.startsWith(".tmp-"))
    .map((e) => parseJobName(e.name.slice(5)))
    .filter((j): j is ParsedJob => j !== null && j.kind === kind && j.claimedAtMs < before.getTime())
    .map((j) => j.name);
}

async function readBounded(p: string, max: number): Promise<string | null> {
  if (!(await existsPlain(p, "file"))) return null;
  const st = await lstat(p);
  if (st.size > max) throw new Error(`Tệp spool quá lớn (${st.size} byte)`);
  return readFile(p, "utf8").catch((err) => {
    if (isMissing(err)) return null;
    throw err;
  });
}

/** Nội dung `done/<job>/result.json`; `null` khi chưa có (máy đọc chưa publish xong hoặc việc đã được nhận). */
export async function readDoneResult(job: string): Promise<string | null> {
  if (!(await hasDoneJob(job))) return null;
  return readBounded(spoolPath("done", job, "result.json"), MAX_RESULT_BYTES);
}

export async function readStatusFile(): Promise<string | null> {
  return readBounded(statusFilePath(), MAX_STATUS_BYTES);
}
