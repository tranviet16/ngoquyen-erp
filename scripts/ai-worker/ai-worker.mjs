/**
 * AI reading worker for the NgoQuyen ERP (Windows host, dedicated account, started every minute by Task
 * Scheduler with "Do not start a new instance"; see docs/operations/ai-worker.md).
 *
 * One run: heartbeat every 30 s into `status.json`; pre-checks (pinned CLI version, pause window, health probe
 * after a pause, `claude auth status`); then the queue, oldest job first, one job at a time, until it is
 * empty. For each job: validate (a bad job is always published as `rejected`, never left in `queue/`), copy
 * the document into a fresh per-job folder, run `claude.exe` with fixed isolation flags (prompt on stdin, no
 * shell, 300 s watchdog with `taskkill /T /F`), classify from structured fields only, publish
 * `done/.tmp-<job>` → rename `done/<job>` → only then delete `queue/<job>`.
 *
 * The log holds job names, result classes, exit codes and durations only — never document text or output.
 *
 * Usage: node ai-worker.mjs [path\to\worker-config.json]   (token in CLAUDE_CODE_OAUTH_TOKEN, set by run-ai-worker.ps1)
 */

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "./worker-core.mjs";
import { processJob } from "./worker-job.mjs";
import { listQueue as listSpoolQueue, renameRetry } from "./worker-spool.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HEARTBEAT_MS = 30_000;

const signals = JSON.parse(await fs.readFile(path.join(HERE, "cli-signals.json"), "utf8"));
const config = await loadConfig(process.argv[2] ?? path.join(HERE, "worker-config.json"));
const token = process.env.CLAUDE_CODE_OAUTH_TOKEN ?? "";

const dirs = {
  status: path.join(config.spoolDir, "status.json"),
  jobs: path.join(config.workRoot, "jobs"),
  temp: path.join(config.workRoot, "tmp"),
  claudeConfig: path.join(config.workRoot, "claude-config"),
  state: path.join(config.workRoot, "state.json"),
  lock: path.join(config.workRoot, "worker.lock"),
  log: path.join(config.workRoot, "worker.log"),
};

const env = core.childEnv(process.env, {
  token,
  configDir: dirs.claudeConfig,
  tempDir: dirs.temp,
  pathDirs: [path.dirname(config.claudeExe), path.join(process.env.SystemRoot ?? "C:\\Windows", "System32")],
});

const status = { at: null, state: "idle", reason: null, pausedUntil: null, cliVersion: null, currentJob: null, queueLength: 0 };

async function loadConfig(file) {
  const raw = JSON.parse(await fs.readFile(file, "utf8"));
  const local = process.env.LOCALAPPDATA ?? os.tmpdir();
  const cfg = {
    spoolDir: raw.spoolDir,
    claudeExe: raw.claudeExe,
    expectedCliVersion: raw.expectedCliVersion,
    workRoot: raw.workRoot ?? path.join(local, "nq-ai"),
    timeoutSec: Number(raw.timeoutSec ?? 300),
    maxBudgetUsd: Math.min(Number(raw.maxBudgetUsd ?? 1), 1),
    maxTurns: Number(raw.maxTurns ?? 8),
    useSafeMode: raw.useSafeMode !== false,
    useRestricted: raw.useRestricted !== false,
    maxRunMinutes: Number(raw.maxRunMinutes ?? 50),
  };
  for (const k of ["spoolDir", "claudeExe", "expectedCliVersion"]) if (!cfg[k]) throw new Error(`worker-config: missing ${k}`);
  return cfg;
}

// ---------- small I/O helpers ----------


async function logLine(entry) {
  try {
    const st = await fs.stat(dirs.log).catch(() => null);
    if (st && st.size > 1024 * 1024) await fs.rename(dirs.log, `${dirs.log}.1`).catch(() => {});
    await fs.appendFile(dirs.log, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  } catch {
    /* logging must never stop the worker */
  }
}

let writeSeq = 0;

/** Write through a unique temp name then rename: the heartbeat and the main loop may write at the same time. */
async function writeAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}-${++writeSeq}`;
  await fs.writeFile(tmp, text);
  await renameRetry(tmp, file);
}

async function loadState() {
  try {
    return JSON.parse(await fs.readFile(dirs.state, "utf8"));
  } catch {
    return { pauseLevel: 0, pauseKind: null, pausedUntil: null, docPauses: {} };
  }
}

const saveState = (state) => writeAtomic(dirs.state, JSON.stringify(state));

async function writeStatus() {
  status.at = new Date().toISOString();
  try {
    await writeAtomic(dirs.status, JSON.stringify(status));
  } catch (err) {
    await logLine({ event: "status_write_failed", code: err?.code ?? "unknown" });
  }
}

function setState(state, reason = null, pausedUntil = null) {
  status.state = state;
  status.reason = reason;
  status.pausedUntil = pausedUntil;
}

// ---------- running claude.exe ----------

function killTree(pid) {
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    killer.on("error", (err) => void logLine({ event: "taskkill_failed", code: err?.code ?? "unknown" }));
  } else {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
}

/** After the watchdog kills the process tree, wait at most this long for it to close before giving up on it. */
const KILL_GRACE_MS = 30_000;

/**
 * Run `claude.exe` without a shell. stdout is kept up to 2 MB; stderr is discarded (it may echo document text).
 * The watchdog kills the whole tree at `timeoutMs`; if the process still has not closed after a grace period,
 * the run is reported as timed out anyway, so a hung process can never hold the queue.
 */
function runClaude(args, { cwd, stdin = "", timeoutMs }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    let child;
    try {
      child = spawn(config.claudeExe, args, { cwd, env, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (err) {
      finish({ exitCode: null, stdout: null, timedOut: false, durationMs: 0, spawnError: err?.code ?? "spawn_failed" });
      return;
    }
    const chunks = [];
    let size = 0;
    let timedOut = false;
    child.stdout.on("data", (d) => {
      if (size < core.MAX_STDOUT_BYTES) {
        chunks.push(d);
        size += d.length;
      }
    });
    child.stderr.on("data", () => {});
    child.stdin.on("error", () => {});
    let grace = null;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
      grace = setTimeout(() => {
        void logLine({ event: "process_hung_after_kill" });
        finish({ exitCode: null, stdout: null, timedOut: true, durationMs: Date.now() - started });
      }, KILL_GRACE_MS);
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      clearTimeout(grace);
      finish({ exitCode: null, stdout: null, timedOut, durationMs: Date.now() - started, spawnError: err?.code ?? "spawn_failed" });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(grace);
      finish({ exitCode: code, stdout: chunks.length ? Buffer.concat(chunks).toString("utf8") : null, timedOut, durationMs: Date.now() - started });
    });
    child.stdin.end(stdin);
  });
}

async function emptyDir(p) {
  await fs.rm(p, { recursive: true, force: true });
  await fs.mkdir(p, { recursive: true });
}

async function cliVersion() {
  const run = await runClaude(["--version"], { cwd: dirs.temp, timeoutMs: 30_000 });
  return run.exitCode === 0 ? core.parseCliVersion(run.stdout) : null;
}

async function authStatusOk() {
  const run = await runClaude(["auth", "status"], { cwd: dirs.temp, timeoutMs: 30_000 });
  return run.exitCode === 0;
}

/** A run with no document, after a pause, to confirm the CLI works before touching documents again. */
async function healthCheck() {
  const cwd = path.join(dirs.jobs, "_health");
  await emptyDir(cwd);
  try {
    const run = await runClaude(core.buildHealthArgs(config), { cwd, stdin: core.HEALTH_PROMPT, timeoutMs: 120_000 });
    const authCheckFailed = core.needsAuthCheck(run) ? !(await authStatusOk()) : false;
    const json = core.parseResultJson(run.stdout);
    if (run.exitCode === 0 && json?.type === "result" && json.is_error === false) return { ok: true };
    const verdict = core.classifyRun({ ...run, authCheckFailed }, signals);
    return { ok: false, infraKind: verdict.infraKind ?? null };
  } finally {
    await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------- queue ----------

const listQueue = () => listSpoolQueue(config.spoolDir);

async function runJob(job, state) {
  status.currentJob = job.name;
  setState("running");
  await writeStatus();
  try {
    await processJob(job, {
      spoolDir: config.spoolDir, jobsDir: dirs.jobs, config, signals, state, cliVersion: status.cliVersion,
      runClaude, authStatusOk, saveState, log: logLine,
    });
  } finally {
    status.currentJob = null;
  }
}

/** Pre-checks before each job. Returns false when the queue must wait (status already set). */
async function readyToRun(state) {
  status.cliVersion = await cliVersion();
  if (status.cliVersion !== config.expectedCliVersion) {
    setState("paused_version", "cli_version");
    return false;
  }
  const now = new Date();
  if (state.pausedUntil && now < new Date(state.pausedUntil)) {
    setState(state.pauseKind === "auth" ? "paused_auth" : "paused_limit", state.pauseKind, state.pausedUntil);
    return false;
  }
  if (state.pausedUntil) {
    const health = await healthCheck();
    if (!health.ok) {
      Object.assign(state, core.nextPause(state, health.infraKind ?? state.pauseKind ?? "limit", now, signals));
      await saveState(state);
      setState(state.pauseKind === "auth" ? "paused_auth" : "paused_limit", state.pauseKind, state.pausedUntil);
      return false;
    }
    Object.assign(state, { pausedUntil: null, pauseKind: null });
    await saveState(state);
  }
  if (!(await authStatusOk())) {
    Object.assign(state, core.nextPause(state, "auth", now, signals));
    await saveState(state);
    setState("paused_auth", "auth", state.pausedUntil);
    return false;
  }
  return true;
}

/** A run lasts at most maxRunMinutes; a lock older than this is left by a crashed run. */
const STALE_LOCK_MS = 70 * 60_000;

/**
 * Second guard next to Task Scheduler's "Do not start a new instance": two workers on one queue could each count a
 * `.tries` and quarantine a healthy job. Returns false when another live run holds the lock.
 */
async function takeLock() {
  try {
    await fs.writeFile(dirs.lock, String(process.pid), { flag: "wx" });
    return true;
  } catch (err) {
    if (err?.code !== "EEXIST") throw err;
    const st = await fs.stat(dirs.lock).catch(() => null);
    if (st && Date.now() - st.mtimeMs < STALE_LOCK_MS) return false;
    await fs.writeFile(dirs.lock, String(process.pid));
    return true;
  }
}

async function main() {
  for (const d of [config.workRoot, dirs.jobs, dirs.temp, dirs.claudeConfig]) await fs.mkdir(d, { recursive: true });
  if (!(await takeLock())) {
    await logLine({ event: "another_run_active" });
    return;
  }
  try {
    await runQueue();
  } finally {
    await fs.rm(dirs.lock, { force: true }).catch(() => {});
  }
}

async function runQueue() {
  const state = await loadState();
  const heartbeat = setInterval(() => void writeStatus(), HEARTBEAT_MS);
  const deadline = Date.now() + config.maxRunMinutes * 60_000;
  try {
    await writeStatus();
    while (Date.now() < deadline) {
      const jobs = await listQueue();
      status.queueLength = jobs.length;
      if (jobs.length === 0) {
        setState(state.pausedUntil && new Date() < new Date(state.pausedUntil) ? (state.pauseKind === "auth" ? "paused_auth" : "paused_limit") : "idle", null, state.pausedUntil ?? null);
        break;
      }
      if (!(await readyToRun(state))) break;
      try {
        await runJob(jobs[0], state);
      } catch (err) {
        // The job stays in queue/ with its `.tries` counter; after MAX_TRIES it is quarantined.
        await logLine({ job: jobs[0].name, event: "job_error", code: err?.code ?? err?.name ?? "unknown" });
        break;
      }
    }
  } finally {
    clearInterval(heartbeat);
    status.queueLength = (await listQueue().catch(() => [])).length;
    if (status.state === "running") setState("idle");
    await writeStatus();
  }
}

await main().catch(async (err) => {
  await logLine({ event: "worker_crash", code: err?.code ?? err?.name ?? "unknown" });
  process.exitCode = 1;
});
