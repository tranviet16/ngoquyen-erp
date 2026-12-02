import { readFileSync } from "fs";

export interface RiskLaneSelection {
  baseline: true;
  securityContract: boolean;
  /** Runs the whole Playwright suite (CI job `e2e-security`), not only `e2e/security/`. */
  e2eSecurity: boolean;
  reason: string;
}

/** Returns a changed file's current source, or `undefined` when the change deleted it. */
export type SourceReader = (path: string) => string | undefined;

const P0_PREFIXES = [
  "app/api/",
  "lib/acl/",
  "lib/auth",
  "lib/audit",
  "prisma/schema.prisma",
  "prisma/migrations/",
  "app/(app)/admin/permissions/",
  "app/(app)/admin/nguoi-dung/actions.ts",
  "app/(app)/admin/import/import-actions.ts",
  "app/(app)/thanh-toan/actions.ts",
  ".github/workflows/",
  "scripts/risk-change-classifier.ts",
  "scripts/verify-risk-manifest.ts",
  "test/risk-manifest",
  "test/security/",
  "e2e/security/",
];

/**
 * Screens whose client-side behaviour only the Playwright suite pins (keyboard, focus, saves), plus the suite
 * itself. A change here runs the e2e job without the security-contract job, so a spec added for these screens
 * runs on the PRs that can break it.
 */
const E2E_PREFIXES = [
  "e2e/",
  "playwright.config.ts",
  "app/(app)/du-an/[id]/dt-hd-tt/",
  "components/du-an/dt-hd-tt/",
  "lib/du-an/dt-hd-tt/",
];

const SERVER_ACTION_FILE_NAME = /(^|\/)[\w-]*actions?\.tsx?$/;

/** Files the server-action directive check reads; the risk-manifest verifier scans the same set. */
export const SERVER_ACTION_SOURCE_FILE = /\.tsx?$/;

/**
 * A module-level or inline (function-body) `"use server"` directive at the start of a line. Next.js exposes every
 * export of such a module as a callable server action, whatever the file is called or wherever it lives.
 */
const USE_SERVER_DIRECTIVE = /^\s*["']use server["'];?/m;

export function declaresServerActions(source: string): boolean {
  return USE_SERVER_DIRECTIVE.test(source);
}

function isServerAction(path: string, readSource: SourceReader): boolean {
  if (SERVER_ACTION_FILE_NAME.test(path)) return true;
  if (!SERVER_ACTION_SOURCE_FILE.test(path)) return false;
  const source = readSource(path);
  return source !== undefined && declaresServerActions(source);
}

/**
 * Picks the CI lanes for a change. Without `readSource` only path names count; with it, any changed `.ts`/`.tsx`
 * file that declares `"use server"` also selects the strict lanes, such as a `lib/` service module.
 */
export function classifyRiskChange(
  paths: readonly string[],
  readSource: SourceReader = () => undefined,
): RiskLaneSelection {
  const normalized = paths.map((path) => path.replaceAll("\\", "/"));
  const p0Path = normalized.find((path) => P0_PREFIXES.some((prefix) => path.startsWith(prefix)));
  if (p0Path) return { baseline: true, securityContract: true, e2eSecurity: true, reason: `P0 path: ${p0Path}` };

  const unknownServerAction = normalized.find((path) => isServerAction(path, readSource));
  if (unknownServerAction) {
    return { baseline: true, securityContract: true, e2eSecurity: true, reason: `unclassified server action: ${unknownServerAction}` };
  }

  const e2ePath = normalized.find((path) => E2E_PREFIXES.some((prefix) => path.startsWith(prefix)));
  if (e2ePath) return { baseline: true, securityContract: false, e2eSecurity: true, reason: `e2e path: ${e2ePath}` };
  return { baseline: true, securityContract: false, e2eSecurity: false, reason: "no P0-like paths" };
}

/**
 * Reads a changed file relative to the working directory (CI runs from the checkout root). A path the change
 * deleted has nothing left to declare; any other read failure throws, so the classify job fails instead of
 * silently skipping the strict lanes.
 */
export const readSourceFromDisk: SourceReader = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
};

function main(): void {
  const selection = classifyRiskChange(process.argv.slice(2), readSourceFromDisk);
  console.log(JSON.stringify(selection));
}

if (process.argv[1]?.endsWith("risk-change-classifier.ts")) main();
