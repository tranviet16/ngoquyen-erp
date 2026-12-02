import { readFile, readdir } from "fs/promises";
import { execFileSync } from "child_process";
import { join, relative, sep } from "path";
import { RISK_MANIFEST } from "../test/risk-manifest";
import { REQUIRED_P0_TESTS } from "../test/risk-manifest-types";
import type { RiskManifestRecord } from "../test/risk-manifest-types";
import { SERVER_ACTION_SOURCE_FILE, declaresServerActions } from "./risk-change-classifier";

const root = process.cwd();
const apiRoot = join(root, "app", "api");

/** Every tracked TypeScript file in the repository, as repo-relative forward-slash paths. */
function trackedSourceFiles(): string[] {
  return execFileSync("git", ["-c", "core.quotepath=off", "ls-files", "-z", "--", "*.ts", "*.tsx"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
}

async function discoverRoutes(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const routes: string[] = [];
  for (const entry of entries) {
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) routes.push(...await discoverRoutes(absolutePath));
    if (entry.isFile() && entry.name === "route.ts") {
      routes.push(relative(root, absolutePath).split(sep).join("/"));
    }
  }
  return routes.sort();
}

/**
 * Server-action files among `paths`, wherever they live (`app/`, `lib/`, ...). `readSource` returns `undefined`
 * for a tracked file missing from the working tree, which has nothing to classify.
 */
export async function discoverServerActions(
  paths: readonly string[],
  readSource: (path: string) => Promise<string | undefined>,
): Promise<string[]> {
  const actions: string[] = [];
  for (const path of paths) {
    if (!SERVER_ACTION_SOURCE_FILE.test(path)) continue;
    const source = await readSource(path);
    if (source !== undefined && declaresServerActions(source)) actions.push(path);
  }
  return actions.sort();
}

async function readTrackedSource(path: string): Promise<string | undefined> {
  try {
    return await readFile(join(root, path), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export function findManifestErrors(
  routes: readonly string[],
  actions: readonly string[],
  manifest: readonly RiskManifestRecord[],
): string[] {
  const apiManifestPaths = new Set(manifest.filter((record) => record.kind === "api-route").map((record) => record.path));
  const actionManifestPaths = new Set(manifest.filter((record) => record.kind === "server-action").map((record) => record.path));
  const errors = [
    ...routes.filter((route) => !apiManifestPaths.has(route)).map((route) => `unclassified API route: ${route}`),
    ...actions.filter((action) => !actionManifestPaths.has(action)).map((action) => `unclassified server action: ${action}`),
    ...manifest.filter((record) => record.kind === "api-route" && !routes.includes(record.path)).map((record) => `stale API route: ${record.path}`),
    ...manifest.filter((record) => record.kind === "server-action" && !actions.includes(record.path)).map((record) => `stale server action: ${record.path}`),
  ];

  for (const record of manifest.filter((item) => item.tier === "P0")) {
    if (record.authorization.status !== "defined") errors.push(`P0 authorization policy pending: ${record.id}`);
    for (const test of REQUIRED_P0_TESTS) {
      if (!record.requiredTests.includes(test)) errors.push(`P0 test contract missing ${test}: ${record.id}`);
    }
  }
  return errors;
}

/** Discovers the repository's API routes and server-action files as `npm run risk:verify` checks them. */
export async function discoverRiskSurfaces(): Promise<{ routes: string[]; actions: string[] }> {
  const routes = await discoverRoutes(apiRoot);
  const actions = await discoverServerActions(trackedSourceFiles(), readTrackedSource);
  return { routes, actions };
}

async function main(): Promise<void> {
  const { routes, actions } = await discoverRiskSurfaces();
  const errors = findManifestErrors(routes, actions, RISK_MANIFEST);

  if (errors.length > 0) {
    console.error("Risk manifest validation failed:");
    errors.forEach((error) => console.error(`- ${error}`));
    process.exitCode = 1;
    return;
  }
  console.log(`Risk manifest covers ${routes.length} API routes and ${actions.length} server-action files.`);
}

if (process.argv[1]?.endsWith("verify-risk-manifest.ts")) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
