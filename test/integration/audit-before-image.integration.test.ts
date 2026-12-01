/**
 * The audit `$extends` extension (lib/prisma.ts) must record the row as it was
 * before an `update` / `delete` in `beforeJson`, whichever unique field the
 * caller keys the write by. Writes go through the REAL extended `@/lib/prisma`
 * client.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { makeProject } from "@/test/helpers/fixtures";

function findAudit(tableName: string, recordId: string | number, action: string) {
  return prisma.auditLog.findFirstOrThrow({
    where: { tableName, recordId: String(recordId), action },
  });
}

describe("audit before-image", () => {
  beforeEach(async () => {
    await truncateAll();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("update stores the pre-update row as beforeJson (Int id)", async () => {
    const project = await prisma.project.create({
      data: makeProject({ name: "Name before" }),
    });

    await prisma.project.update({
      where: { id: project.id },
      data: { name: "Name after" },
    });

    const row = await findAudit("Project", project.id, "update");
    expect(row.beforeJson).toMatchObject({ id: project.id, name: "Name before" });
    expect(row.afterJson).toMatchObject({ id: project.id, name: "Name after" });
  });

  it("update stores the pre-update row as beforeJson (String id)", async () => {
    await prisma.role.create({ data: { id: "audit-test-role", name: "Role before" } });

    await prisma.role.update({
      where: { id: "audit-test-role" },
      data: { name: "Role after" },
    });

    const row = await findAudit("Role", "audit-test-role", "update");
    expect(row.beforeJson).toMatchObject({ id: "audit-test-role", name: "Role before" });
  });

  it("delete stores the deleted row as beforeJson", async () => {
    const project = await prisma.project.create({
      data: makeProject({ name: "Deleted project" }),
    });

    await prisma.project.delete({ where: { id: project.id } });

    const row = await findAudit("Project", project.id, "delete");
    expect(row.beforeJson).toMatchObject({ id: project.id, name: "Deleted project" });
  });

  it("update keyed by another unique field stores the before-image", async () => {
    const lot = await prisma.slDtLot.create({
      data: { code: "AUDIT-LOT-1", lotName: "Lot before" },
    });

    await prisma.slDtLot.update({
      where: { code: "AUDIT-LOT-1" },
      data: { lotName: "Lot after" },
    });

    const row = await findAudit("SlDtLot", lot.id, "update");
    expect(row.beforeJson).toMatchObject({ id: lot.id, lotName: "Lot before" });
  });

  it("delete keyed by another unique field stores the deleted row", async () => {
    const lot = await prisma.slDtLot.create({
      data: { code: "AUDIT-LOT-2", lotName: "Lot with plan" },
    });
    const plan = await prisma.slDtPaymentPlan.create({
      data: { lotId: lot.id, dot1Milestone: "Milestone before delete" },
    });

    // Same call shape as the payment-plan delete action: keyed by lotId.
    await prisma.slDtPaymentPlan.delete({ where: { lotId: lot.id } });

    const row = await findAudit("SlDtPaymentPlan", plan.id, "delete");
    expect(row.beforeJson).toMatchObject({
      id: plan.id,
      lotId: lot.id,
      dot1Milestone: "Milestone before delete",
    });
  });
});
