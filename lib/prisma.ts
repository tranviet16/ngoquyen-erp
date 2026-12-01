/**
 * Design note — user attribution in audit logs
 *
 * AsyncLocalStorage does NOT propagate through Next.js middleware into RSC or
 * Server Actions (middleware runs Edge; RSC runs Node). Therefore we cannot
 * call withUserContext() in middleware.ts.
 *
 * Strategy: resolveCurrentUserId() checks AsyncLocalStorage first (useful when
 * a Route Handler explicitly calls withUserContext()). If empty, it falls back
 * to auth.api.getSession({ headers: await headers() }) which works inside RSC
 * and Server Actions via Next's internal async-context bridge.
 *
 * Trade-off: one extra DB round-trip per mutation when AsyncLocalStorage is
 * not pre-populated. Acceptable for Phase 1 correctness.
 *
 * Bulk operations (createMany, updateMany, deleteMany, upsert, nested writes)
 * bypass this extension. A runtime guard throws when these are called outside
 * a bypassAudit(() => ...) AsyncLocalStorage scope, forcing the caller to
 * make a conscious decision (and to also write the audit row manually).
 *
 * bypassAudit() only unlocks those bulk forms. Single-row create / update /
 * delete are audited even inside bypassAudit(), so code that writes its own
 * audit row must use the bulk forms, or the record gets two audit rows.
 *
 * Transactions: the before-image read and the audit insert run on `base`, a
 * separate connection, never inside the caller's interactive transaction.
 * - If the audit insert fails the error is re-thrown, so an interactive
 *   transaction around the write rolls back with it.
 * - The reverse does not hold: when that transaction rolls back for another
 *   reason, the audit row is already committed and stays.
 * - The before-image is the last committed state, so it misses changes made
 *   earlier in the same transaction.
 * - Outside a transaction, a crash between the mutation and the audit insert
 *   leaves the mutation committed without an audit row — a known limitation of
 *   Prisma's $extends query intercept pattern.
 */

import { PrismaClient, Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { getCurrentUserId, isAuditBypassed } from "./async-context";
import { auditRecordId } from "./audit-record-id";
import { env } from "./env";

// Models managed by Better Auth — skip auditing to avoid noise.
// Prisma passes the model name in PascalCase as defined in schema.prisma.
const SKIP_AUDIT = new Set(["AuditLog", "Session", "Account", "Verification"]);

async function resolveCurrentUserId(): Promise<string | null> {
  // 1. Check AsyncLocalStorage (populated by explicit withUserContext() calls)
  const fromContext = getCurrentUserId();
  if (fromContext) return fromContext;

  // 2. Fall back to reading the session from next/headers (RSC / Server Actions)
  try {
    const { headers } = await import("next/headers");
    const requestHeaders = await headers();
    // Dynamic import to avoid circular: prisma -> auth -> prisma
    const { auth } = await import("./auth");
    const session = await auth.api.getSession({ headers: requestHeaders });
    return session?.user?.id ?? null;
  } catch {
    // Not in a Next.js request context (seed script, unit tests, etc.)
    return null;
  }
}

type NullableJson = Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue;

/**
 * Reads the row an update/delete is about to change, using the write's own
 * unique `where` — so writes keyed by any unique field (`{ lotId }`,
 * `{ userId_deptId }`), not only `{ id }`, get a before-image.
 *
 * `model` arrives in PascalCase; the Prisma client resolves `base.Project` to
 * the same delegate as `base.project`, so no case conversion is needed.
 */
async function safeReadBefore(
  base: PrismaClient,
  model: string,
  where: unknown
): Promise<NullableJson> {
  try {
    const delegate = (
      base as unknown as Record<
        string,
        { findUnique: (args: unknown) => Promise<Record<string, unknown> | null> }
      >
    )[model];
    if (typeof delegate?.findUnique !== "function") return Prisma.JsonNull;
    const result = await delegate.findUnique({ where });
    if (!result) return Prisma.JsonNull;
    return result as Prisma.InputJsonValue;
  } catch (err) {
    console.warn("[audit] safeReadBefore failed for", model, where, err);
    return Prisma.JsonNull;
  }
}

async function writeAuditRow(
  base: PrismaClient,
  data: {
    userId: string | null;
    tableName: string;
    recordId: string;
    action: string;
    beforeJson?: NullableJson;
    afterJson?: NullableJson;
  }
): Promise<void> {
  try {
    await base.$transaction([
      base.auditLog.create({ data }),
    ]);
  } catch (err) {
    console.error("[audit] Failed to write audit row", {
      table: data.tableName,
      recordId: data.recordId,
      action: data.action,
      err,
    });
    throw err;
  }
}

function createBaseClient(): PrismaClient {
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  const adapter = new PrismaPg(pool);
  return new PrismaClient({ adapter });
}

function createPrismaClient() {
  const base = createBaseClient();

  return base.$extends({
    query: {
      $allModels: {
        async createMany({ args, query, model }) {
          if (!isAuditBypassed()) {
            throw new Error(
              `[audit] ${model}.createMany bypasses audit middleware. ` +
              "Wrap the call in bypassAudit(() => ...) if intentional."
            );
          }
          return query(args);
        },
        async updateMany({ args, query, model }) {
          if (!isAuditBypassed()) {
            throw new Error(
              `[audit] ${model}.updateMany bypasses audit middleware. ` +
              "Wrap the call in bypassAudit(() => ...) if intentional."
            );
          }
          return query(args);
        },
        async deleteMany({ args, query, model }) {
          if (!isAuditBypassed()) {
            throw new Error(
              `[audit] ${model}.deleteMany bypasses audit middleware. ` +
              "Wrap the call in bypassAudit(() => ...) if intentional."
            );
          }
          return query(args);
        },
        async upsert({ args, query, model }) {
          if (!isAuditBypassed()) {
            throw new Error(
              `[audit] ${model}.upsert bypasses audit middleware. ` +
              "Wrap the call in bypassAudit(() => ...) if intentional."
            );
          }
          return query(args);
        },

        async create({ model, args, query }) {
          const result = await query(args);
          if (SKIP_AUDIT.has(model)) return result;
          const recordId = auditRecordId(model, result);
          if (recordId === null) return result;
          const userId = await resolveCurrentUserId();
          await writeAuditRow(base, {
            userId,
            tableName: model,
            recordId,
            action: "create",
            afterJson: result as Prisma.InputJsonValue,
          });
          return result;
        },

        async update({ model, args, query }) {
          if (SKIP_AUDIT.has(model)) return query(args);
          const where = (args as { where?: unknown }).where;
          const before: NullableJson = where
            ? await safeReadBefore(base, model, where)
            : Prisma.JsonNull;
          const result = await query(args);
          const recordId = auditRecordId(model, result);
          if (recordId === null) return result;
          const userId = await resolveCurrentUserId();
          await writeAuditRow(base, {
            userId,
            tableName: model,
            recordId,
            action: "update",
            beforeJson: before,
            afterJson: result as Prisma.InputJsonValue,
          });
          return result;
        },

        async delete({ model, args, query }) {
          if (SKIP_AUDIT.has(model)) return query(args);
          const where = (args as { where?: unknown }).where;
          const before: NullableJson = where
            ? await safeReadBefore(base, model, where)
            : Prisma.JsonNull;
          const result = await query(args);
          const recordId = auditRecordId(model, result);
          if (recordId === null) return result;
          const userId = await resolveCurrentUserId();
          await writeAuditRow(base, {
            userId,
            tableName: model,
            recordId,
            action: "delete",
            beforeJson: before,
          });
          return result;
        },
      },
    },
  });
}

const globalForPrisma = globalThis as unknown as {
  prisma: ReturnType<typeof createPrismaClient> | undefined;
};

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
