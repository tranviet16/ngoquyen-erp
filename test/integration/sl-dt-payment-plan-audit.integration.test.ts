/**
 * Integration test: the "Tiến độ nộp tiền" (SL-DT payment plan) grid actions on real Postgres, with
 * the real audit extension and ACL (only the session is mocked). Checks that:
 *   - editing a cell creates or updates the lot's plan, keeps the other fields, and leaves exactly one
 *     audit row for the changed plan (attributed to the signed-in admin, with before/after images);
 *   - "clear" removes the plans of the given lots and leaves one delete audit row per removed plan;
 *   - the admin-only guards still refuse a non-admin without writing anything.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { authMock, mockSession } from "@/test/helpers/session-mock";

// React cache() is a passthrough outside RSC, so each call re-reads permissions from the DB.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T extends (...args: unknown[]) => unknown>(fn: T): T => fn,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));

import { prisma } from "@/lib/prisma";
import { bypassAudit } from "@/lib/async-context";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import {
  bulkUpsertPaymentPlans,
  deletePaymentPlansByLot,
  patchPaymentPlanByLot,
} from "@/app/(app)/sl-dt/tien-do-nop-tien/actions";

const ADMIN = "sldt-admin";
const VIEWER = "sldt-viewer";
const TABLE = "SlDtPaymentPlan";

interface World {
  lotA: number;
  lotB: number;
  lotC: number;
}

async function seed(): Promise<World> {
  await prisma.user.create({ data: { id: ADMIN, name: ADMIN, email: `${ADMIN}@test.local`, role: "admin" } });
  await prisma.user.create({ data: { id: VIEWER, name: VIEWER, email: `${VIEWER}@test.local`, role: "viewer" } });
  const ids: number[] = [];
  for (const code of ["LOT-A", "LOT-B", "LOT-C"]) {
    ids.push((await prisma.slDtLot.create({ data: { code, lotName: `Lô ${code}` } })).id);
  }
  const [lotA, lotB, lotC] = ids;
  return { lotA, lotB, lotC };
}

/** Seeds a plan for `lotId` and clears the seed's audit rows so tests only see their own. */
async function seedPlan(lotId: number, dot1Amount: number, dot1Milestone: string | null = null) {
  const plan = await prisma.slDtPaymentPlan.create({ data: { lotId, dot1Amount, dot1Milestone } });
  await clearAudit();
  return plan;
}

async function clearAudit() {
  await bypassAudit(() => prisma.auditLog.deleteMany({}));
}

function planAudits() {
  return prisma.auditLog.findMany({ where: { tableName: TABLE }, orderBy: { createdAt: "asc" } });
}

const as = (id: string) => mockSession({ id, role: id === ADMIN ? "admin" : "viewer" });

let world: World;

beforeEach(async () => {
  await truncateAll();
  world = await seed();
  await clearAudit();
  as(ADMIN);
});

afterAll(async () => {
  await closeTestDb();
});

describe("Tiến độ nộp tiền — cell edit", () => {
  it("creates the plan for a lot that has none, with one create audit row", async () => {
    await patchPaymentPlanByLot(world.lotA, { dot1Amount: 1_000_000 });

    const plan = await prisma.slDtPaymentPlan.findUniqueOrThrow({ where: { lotId: world.lotA } });
    expect(Number(plan.dot1Amount)).toBe(1_000_000);
    expect(Number(plan.dot2Amount)).toBe(0);

    const audits = await planAudits();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "create", recordId: String(plan.id), userId: ADMIN });
    expect(audits[0].afterJson).toMatchObject({ lotId: world.lotA, dot1Amount: "1000000" });
  });

  it("updates only the edited field of an existing plan, with one update audit row", async () => {
    const seeded = await seedPlan(world.lotA, 500_000, "Mốc 1");

    await patchPaymentPlanByLot(world.lotA, { dot2Amount: 250_000 });

    const plan = await prisma.slDtPaymentPlan.findUniqueOrThrow({ where: { lotId: world.lotA } });
    expect(plan.id).toBe(seeded.id);
    expect(Number(plan.dot1Amount)).toBe(500_000);
    expect(plan.dot1Milestone).toBe("Mốc 1");
    expect(Number(plan.dot2Amount)).toBe(250_000);

    const audits = await planAudits();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "update", recordId: String(seeded.id), userId: ADMIN });
    expect(audits[0].beforeJson).toMatchObject({ dot2Amount: "0" });
    expect(audits[0].afterJson).toMatchObject({ dot2Amount: "250000", dot1Milestone: "Mốc 1" });
  });

  it("clears a milestone when the cell is emptied", async () => {
    await seedPlan(world.lotA, 500_000, "Mốc 1");

    await patchPaymentPlanByLot(world.lotA, { dot1Milestone: "" });

    const plan = await prisma.slDtPaymentPlan.findUniqueOrThrow({ where: { lotId: world.lotA } });
    expect(plan.dot1Milestone).toBeNull();
    expect(await planAudits()).toHaveLength(1);
  });

  it("bulk edit writes one audit row per changed lot", async () => {
    const existing = await seedPlan(world.lotB, 100_000);

    await bulkUpsertPaymentPlans([
      { lotId: world.lotA, dot1Amount: 300_000 },
      { id: world.lotB, dot3Amount: 400_000 },
      { dot1Amount: 1 }, // no lot id → skipped
    ]);

    const plans = await prisma.slDtPaymentPlan.findMany({ orderBy: { lotId: "asc" } });
    expect(plans.map((p) => [p.lotId, Number(p.dot1Amount), Number(p.dot3Amount)])).toEqual([
      [world.lotA, 300_000, 0],
      [world.lotB, 100_000, 400_000],
    ]);

    const audits = await planAudits();
    expect(audits.map((a) => [a.action, a.recordId]).sort()).toEqual([
      ["create", String(plans[0].id)],
      ["update", String(existing.id)],
    ]);
  });
});

describe("Tiến độ nộp tiền — clear", () => {
  it("deletes the plans of the given lots, with one delete audit row per removed plan", async () => {
    const planA = await seedPlan(world.lotA, 100_000);
    const planB = await seedPlan(world.lotB, 200_000);

    // lotC has no plan: nothing to delete, nothing to audit.
    await deletePaymentPlansByLot([world.lotA, world.lotB, world.lotC]);

    expect(await prisma.slDtPaymentPlan.count()).toBe(0);
    const audits = await planAudits();
    expect(audits).toHaveLength(2);
    const byRecord = new Map(audits.map((a) => [a.recordId, a]));
    expect(byRecord.get(String(planA.id))).toMatchObject({ action: "delete", userId: ADMIN });
    expect(byRecord.get(String(planA.id))?.beforeJson).toMatchObject({ lotId: world.lotA, dot1Amount: "100000" });
    expect(byRecord.get(String(planB.id))).toMatchObject({ action: "delete", userId: ADMIN });
    expect(byRecord.get(String(planB.id))?.beforeJson).toMatchObject({ lotId: world.lotB, dot1Amount: "200000" });
  });

  it("leaves other lots' plans untouched", async () => {
    await seedPlan(world.lotA, 100_000);
    const planB = await seedPlan(world.lotB, 200_000);

    await deletePaymentPlansByLot([world.lotA]);

    const remaining = await prisma.slDtPaymentPlan.findMany();
    expect(remaining.map((p) => p.id)).toEqual([planB.id]);
    expect(await planAudits()).toHaveLength(1);
  });
});

describe("Tiến độ nộp tiền — guards", () => {
  it("refuses a non-admin and writes nothing", async () => {
    await seedPlan(world.lotA, 100_000);
    as(VIEWER);

    await expect(patchPaymentPlanByLot(world.lotB, { dot1Amount: 1 })).rejects.toThrow();
    await expect(deletePaymentPlansByLot([world.lotA])).rejects.toThrow();

    expect(await prisma.slDtPaymentPlan.count()).toBe(1);
    expect(await planAudits()).toHaveLength(0);
  });
});
