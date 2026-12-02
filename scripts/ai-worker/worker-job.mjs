/**
 * One queued job of the AI reading worker, with every side effect injected (`ctx`) so the flow is testable.
 *
 *   1. Job folder gone (withdrawn by the ERP) → skip. Result already in `done/` (an earlier run published it but
 *      could not delete the queue folder) → only finish that cleanup, never run the CLI again.
 *   2. Validate; a bad job is always published as `rejected`, never left in `queue/`.
 *   3. `.tries` counts runs that started; at MAX_TRIES (crashed runs) the job is published as `quarantined`. A
 *      counter that cannot be written also quarantines, since crashes could no longer be counted.
 *   4. Copy the document into a fresh per-job folder, run the CLI (prompt on stdin), classify from structured
 *      fields only. Infrastructure failure → pause the queue (state) and publish `infra`, or `quarantined` when the
 *      same document already caused one within 24 hours.
 */

import fsDefault from "node:fs/promises";
import path from "node:path";
import {
  buildClaudeArgs, classifyRun, infraDecision, MAX_TRIES, needsAuthCheck, nextPause, resultPayload, validateJob,
} from "./worker-core.mjs";
import { isPlainDir, publishResult } from "./worker-spool.mjs";

const isMissing = (err) => err?.code === "ENOENT";

async function readEntries(dir, fs) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const st = await fs.lstat(path.join(dir, e.name));
    out.push({ name: e.name, size: st.size, isFile: st.isFile() && !st.isSymbolicLink() });
  }
  return out;
}

async function readJobJson(dir, fs) {
  try {
    const p = path.join(dir, "job.json");
    const st = await fs.lstat(p);
    if (!st.isFile() || st.size > 1024 * 1024) return null;
    return JSON.parse(await fs.readFile(p, "utf8"));
  } catch {
    return null;
  }
}

async function readCounter(dir, name, fs) {
  try {
    const n = Number.parseInt(await fs.readFile(path.join(dir, name), "utf8"), 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

/**
 * @param {{ name: string, kind: string, rowId: number }} job
 * @param {{ spoolDir: string, jobsDir: string, config: { timeoutSec: number, maxBudgetUsd: number, maxTurns: number, useSafeMode: boolean, useRestricted: boolean },
 *   signals: object, state: { pauseLevel?: number, docPauses?: Record<string, string> }, cliVersion: string | null,
 *   runClaude: (args: string[], opts: { cwd: string, stdin: string, timeoutMs: number }) => Promise<{ exitCode: number | null, timedOut: boolean, stdout: string | null, durationMs: number }>,
 *   authStatusOk: () => Promise<boolean>, saveState: (state: object) => Promise<void>, log: (entry: object) => Promise<void>,
 *   now?: () => Date, fs?: typeof fsDefault }} ctx
 * @returns {Promise<{ outcome: "skipped" | "cleaned" | "published", cls?: string }>}
 */
export async function processJob(job, ctx) {
  const fs = ctx.fs ?? fsDefault;
  const queueDir = path.join(ctx.spoolDir, "queue", job.name);
  if (!(await isPlainDir(queueDir, fs))) return { outcome: "skipped" };
  if (await isPlainDir(path.join(ctx.spoolDir, "done", job.name), fs)) {
    await fs.rm(queueDir, { recursive: true, force: true });
    return { outcome: "cleaned" };
  }

  const publish = async (payload) => {
    await publishResult(ctx.spoolDir, job.name, payload, fs);
    await ctx.log({ job: job.name, class: payload.class, reason: payload.reason, exitCode: payload.exitCode, durationMs: payload.durationMs });
    return { outcome: "published", cls: payload.class };
  };

  let entries;
  try {
    entries = await readEntries(queueDir, fs);
  } catch (err) {
    if (isMissing(err)) return { outcome: "skipped" };
    throw err;
  }
  const checked = validateJob({ name: job.name, entries, jobJson: await readJobJson(queueDir, fs) });
  if (!checked.ok) return publish(resultPayload({ cls: "rejected", reason: checked.reason, cliVersion: ctx.cliVersion }));

  const tries = await readCounter(queueDir, ".tries", fs);
  if (tries >= MAX_TRIES) return publish(resultPayload({ cls: "quarantined", reason: "crashed_runs", cliVersion: ctx.cliVersion }));
  try {
    await fs.writeFile(path.join(queueDir, ".tries"), String(tries + 1));
  } catch (err) {
    if (!(await isPlainDir(queueDir, fs))) return { outcome: "skipped" };
    return publish(resultPayload({ cls: "quarantined", reason: `tries_unwritable_${err?.code ?? "error"}`.slice(0, 60), cliVersion: ctx.cliVersion }));
  }

  const work = path.join(ctx.jobsDir, job.name);
  await fs.rm(work, { recursive: true, force: true });
  await fs.mkdir(work, { recursive: true });
  try {
    try {
      await fs.copyFile(path.join(queueDir, checked.job.document), path.join(work, checked.job.document));
    } catch (err) {
      if (isMissing(err)) return { outcome: "skipped" };
      throw err;
    }
    const run = await ctx.runClaude(buildClaudeArgs(checked.job, ctx.config), { cwd: work, stdin: checked.job.prompt, timeoutMs: ctx.config.timeoutSec * 1000 });
    const authCheckFailed = needsAuthCheck(run) ? !(await ctx.authStatusOk()) : false;
    const verdict = classifyRun({ ...run, authCheckFailed }, ctx.signals);
    let cls = verdict.cls;
    const now = ctx.now?.() ?? new Date();
    const state = ctx.state;
    if (cls === "infra") {
      const decision = infraDecision(state.docPauses, `${job.kind}-${job.rowId}`, now);
      state.docPauses = decision.docPauses;
      if (decision.quarantine) cls = "quarantined";
      Object.assign(state, nextPause(state, verdict.infraKind, now, ctx.signals));
      await ctx.saveState(state);
    } else if (cls === "ok" && state.pauseLevel) {
      state.pauseLevel = 0;
      await ctx.saveState(state);
    }
    return await publish(resultPayload({ cls, reason: verdict.reason, run, authCheckFailed, cliVersion: ctx.cliVersion, promptVersion: checked.job.promptVersion }));
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
