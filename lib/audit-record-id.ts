/**
 * How the audit extension (lib/prisma.ts) names the row it audits.
 *
 * Most models are keyed by a column named `id`. The models listed here are
 * not: their primary-key columns are given in `@id` / `@@id` order. Prisma 7's
 * runtime DMMF carries no key metadata, so the list lives in code;
 * lib/__tests__/audit-record-id.test.ts checks it against prisma/schema.prisma
 * so a new model without an `id` column cannot go unaudited unnoticed.
 *
 * Kept free of side effects (no client, no env) so it can be unit-tested.
 */
import type { Prisma } from "@prisma/client";

export const NON_ID_PRIMARY_KEYS: Partial<Record<Prisma.ModelName, readonly string[]>> = {
  ProjectSettings: ["projectId"],
  ModuleAvailability: ["moduleKey"],
  ProjectGrantAll: ["userId"],
  ModulePermission: ["userId", "moduleKey"],
  ProjectPermission: ["userId", "projectId"],
  RolePermission: ["roleId", "moduleKey"],
  BankDescriptionRuleProject: ["ruleId", "projectId"],
};

/**
 * The `recordId` for an audited row: its `id`, or for the models above the
 * primary-key value(s) joined with ":" in key order. A single-column key gives
 * the bare value (ProjectSettings → "42"); a composite key gives e.g.
 * "user-1:du-an" — the same recordId format the permission actions use in
 * their manual audit rows. The tableName differs, though: automatic rows carry
 * the model name (`ModulePermission`), manual rows the table name
 * (`module_permissions`), and RolePermission's manual rows use the role id
 * alone. A history query over both kinds must match both names.
 *
 * Returns null when the row lacks a key part (for example a `select` that left
 * it out); the caller then writes no audit row, as it always has for a missing
 * `id`.
 */
export function auditRecordId(model: string, row: unknown): string | null {
  if (row === null || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  const keyFields = NON_ID_PRIMARY_KEYS[model as Prisma.ModelName] ?? ["id"];
  const parts = keyFields.map((field) => record[field]);
  if (parts.some((part) => part === null || part === undefined || part === "")) {
    return null;
  }
  return parts.map(String).join(":");
}
