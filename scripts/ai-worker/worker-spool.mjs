/**
 * Spool folder operations of the AI reading worker, with the file-system API injectable for tests.
 *
 * Publish order (the ERP depends on it): write `done/.tmp-<job>/result.json` → rename to `done/<job>` → only
 * then delete `queue/<job>`. A crash at any point leaves either the queued job (run again, counted by
 * `.tries`) or a complete result (ingested; the leftover queue folder is removed on the next run), never a
 * half-written result under the final name. A result already published for the job is never overwritten.
 */

import fsDefault from "node:fs/promises";
import path from "node:path";
import { parseJobName } from "./worker-core.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Rename with a few retries: Windows refuses a rename while another process briefly holds the file. */
export async function renameRetry(from, to, fs = fsDefault) {
  for (let i = 0; ; i++) {
    try {
      return await fs.rename(from, to);
    } catch (err) {
      if (i >= 4 || !["EPERM", "EBUSY", "EACCES"].includes(err?.code)) throw err;
      await sleep(250 * (i + 1));
    }
  }
}

/** Plain folder (not a symlink or junction); `false` when missing. */
export async function isPlainDir(p, fs = fsDefault) {
  try {
    const st = await fs.lstat(p);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch (err) {
    if (err?.code === "ENOENT") return false;
    throw err;
  }
}

export async function publishResult(spoolDir, jobName, payload, fs = fsDefault) {
  const done = path.join(spoolDir, "done");
  const target = path.join(done, jobName);
  if (!(await isPlainDir(target, fs))) {
    const tmp = path.join(done, `.tmp-${jobName}`);
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.mkdir(tmp);
    await fs.writeFile(path.join(tmp, "result.json"), JSON.stringify(payload));
    await renameRetry(tmp, target, fs);
  }
  await fs.rm(path.join(spoolDir, "queue", jobName), { recursive: true, force: true });
}

/**
 * Queued jobs, oldest claim first. Names that do not match the job pattern (including `.tmp-*`) are ignored.
 * @returns {Promise<Array<{ name: string, kind: string, rowId: number, claimedAtMs: number }>>}
 */
export async function listQueue(spoolDir, fs = fsDefault) {
  let entries;
  try {
    entries = await fs.readdir(path.join(spoolDir, "queue"), { withFileTypes: true });
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    throw err;
  }
  return entries
    .filter((e) => e.isDirectory() && !e.isSymbolicLink())
    .map((e) => parseJobName(e.name))
    .filter((j) => j !== null)
    .sort((a, b) => a.claimedAtMs - b.claimedAtMs);
}
