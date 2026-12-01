/**
 * The audit `$extends` extension (lib/prisma.ts) must also write audit rows for
 * models whose primary key is not a column named `id`:
 *   - a single non-`id` key (ProjectSettings.projectId, ModuleAvailability.moduleKey,
 *     ProjectGrantAll.userId) → recordId is that key's value;
 *   - a composite `@@id` (ModulePermission, ProjectPermission, RolePermission)
 *     → recordId is the key values joined with ":" in `@@id` order, the same
 *     format the permission actions use for their manual audit rows.
 * Writes go through the REAL extended `@/lib/prisma` client.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/acl/released-module-request", () => ({
  requireReleasedModuleRequest: vi.fn().mockResolvedValue({
    userId: "integration-admin",
    role: "admin",
  }),
}));
vi.mock("@/lib/admin/require-active-admin", () => ({
  requireActiveAdmin: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/acl", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assertModuleReleased: vi.fn().mockResolvedValue(undefined),
}));

import { prisma } from "@/lib/prisma";
import { upsertSettings } from "@/lib/du-an/settings-service";
import { updateModuleAvailability } from "@/app/(app)/admin/permissions/modules/availability-actions";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { makeProject, makeUser } from "@/test/helpers/fixtures";

function findAudit(tableName: string, recordId: string | number, action: string) {
  return prisma.auditLog.findFirstOrThrow({
    where: { tableName, recordId: String(recordId), action },
  });
}

/** Schema defaults — no project-specific figures. */
const SETTINGS = {
  vatPct: 0.1,
  normYellowThreshold: 0.8,
  normRedThreshold: 0.95,
  contractWarningDays: 90,
  managementFeePct: 0.05,
  teamSharePct: 0.85,
  generalCostPct: 0.07,
  tempHousingPct: 0.01,
  unmeasuredPct: 0.03,
  presumptiveIncomePct: 0.06,
};

function jsonField(json: unknown, key: string): unknown {
  return (json as Record<string, unknown> | null)?.[key];
}

describe("audit for models without an `id` primary key", () => {
  beforeEach(async () => {
    await truncateAll();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("upsertSettings audits creating and then updating project settings", async () => {
    const project = await prisma.project.create({ data: makeProject() });

    await upsertSettings({ projectId: project.id, ...SETTINGS });

    const created = await findAudit("ProjectSettings", project.id, "create");
    expect(created.afterJson).toMatchObject({ projectId: project.id });
    expect(Number(jsonField(created.afterJson, "vatPct"))).toBe(0.1);

    await upsertSettings({ projectId: project.id, ...SETTINGS, vatPct: 0.08 });

    const updated = await findAudit("ProjectSettings", project.id, "update");
    expect(Number(jsonField(updated.beforeJson, "vatPct"))).toBe(0.1);
    expect(Number(jsonField(updated.afterJson, "vatPct"))).toBe(0.08);
  });

  it("update keyed by a single non-id primary key uses the key as recordId", async () => {
    await prisma.moduleAvailability.update({
      where: { moduleKey: "du-an" },
      data: { status: "development" },
    });

    const row = await findAudit("ModuleAvailability", "du-an", "update");
    expect(row.beforeJson).toMatchObject({ moduleKey: "du-an", status: "ready" });
    expect(row.afterJson).toMatchObject({ moduleKey: "du-an", status: "development" });
  });

  it("single non-id primary key: create and delete use the key as recordId", async () => {
    const user = await prisma.user.create({ data: makeUser() });

    await prisma.projectGrantAll.create({ data: { userId: user.id, level: "read" } });
    await prisma.projectGrantAll.delete({ where: { userId: user.id } });

    const created = await findAudit("ProjectGrantAll", user.id, "create");
    expect(created.afterJson).toMatchObject({ userId: user.id, level: "read" });
    const deleted = await findAudit("ProjectGrantAll", user.id, "delete");
    expect(deleted.beforeJson).toMatchObject({ userId: user.id, level: "read" });
  });

  it("composite primary key: create, update and delete join the key fields with ':'", async () => {
    const user = await prisma.user.create({ data: makeUser() });
    const key = { userId_moduleKey: { userId: user.id, moduleKey: "du-an" } };
    const recordId = `${user.id}:du-an`;

    await prisma.modulePermission.create({
      data: { userId: user.id, moduleKey: "du-an", level: "read" },
    });
    await prisma.modulePermission.update({ where: key, data: { level: "edit" } });
    await prisma.modulePermission.delete({ where: key });

    const created = await findAudit("ModulePermission", recordId, "create");
    expect(created.afterJson).toMatchObject({ userId: user.id, moduleKey: "du-an", level: "read" });
    const updated = await findAudit("ModulePermission", recordId, "update");
    expect(updated.beforeJson).toMatchObject({ level: "read" });
    expect(updated.afterJson).toMatchObject({ level: "edit" });
    const deleted = await findAudit("ModulePermission", recordId, "delete");
    expect(deleted.beforeJson).toMatchObject({ level: "edit" });
  });

  it("composite primary key with an Int part keeps @@id field order", async () => {
    const user = await prisma.user.create({ data: makeUser() });
    const project = await prisma.project.create({ data: makeProject() });
    const role = await prisma.role.create({ data: { id: "audit-pk-role", name: "Audit PK role" } });

    await prisma.projectPermission.create({
      data: { userId: user.id, projectId: project.id, level: "read" },
    });
    await prisma.rolePermission.create({
      data: { roleId: role.id, moduleKey: "du-an", level: "read" },
    });

    await findAudit("ProjectPermission", `${user.id}:${project.id}`, "create");
    await findAudit("RolePermission", `${role.id}:du-an`, "create");
  });

  it("updateModuleAvailability writes only its own audit row per change", async () => {
    const before = await prisma.moduleAvailability.findUniqueOrThrow({
      where: { moduleKey: "du-an" },
    });

    await updateModuleAvailability([
      { moduleKey: "du-an", previousStatus: "ready", status: "development" },
    ]);

    const after = await prisma.moduleAvailability.findUniqueOrThrow({
      where: { moduleKey: "du-an" },
    });
    expect(after.status).toBe("development");
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());

    const rows = await prisma.auditLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tableName: "module_availability",
      recordId: "du-an",
      action: "update",
    });
  });
});
