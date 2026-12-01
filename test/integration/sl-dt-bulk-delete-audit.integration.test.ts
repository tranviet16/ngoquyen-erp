/**
 * Integration test: the "delete selected rows" actions of two SL-DT grids on real Postgres, with the
 * real audit extension and ACL (only the session is mocked). Checks that:
 *   - "Cấu hình" (milestone scores): deleting selected rows removes them and leaves exactly one delete
 *     audit row per removed score, attributed to the signed-in admin, with the before-image;
 *   - "Danh mục lô" (lot catalog): deleting selected rows soft-deletes them (sets `deletedAt`) and
 *     leaves exactly one update audit row per lot, with before/after images;
 *   - the "lot already has data" check and the admin-only guards still refuse without writing anything.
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
import { deleteMilestoneScores } from "@/app/(app)/sl-dt/cau-hinh/actions";
import { deleteLotCatalogRows } from "@/app/(app)/sl-dt/danh-muc-lo/actions";

const ADMIN = "sldt-admin";
const VIEWER = "sldt-viewer";

async function seedUsers() {
  await prisma.user.create({ data: { id: ADMIN, name: ADMIN, email: `${ADMIN}@test.local`, role: "admin" } });
  await prisma.user.create({ data: { id: VIEWER, name: VIEWER, email: `${VIEWER}@test.local`, role: "viewer" } });
}

async function clearAudit() {
  await bypassAudit(() => prisma.auditLog.deleteMany({}));
}

function auditsFor(tableName: string) {
  return prisma.auditLog.findMany({ where: { tableName }, orderBy: { createdAt: "asc" } });
}

const as = (id: string) => mockSession({ id, role: id === ADMIN ? "admin" : "viewer" });

beforeEach(async () => {
  await truncateAll();
  // Sign in as the admin before seeding: seed writes are audited under the current session, and the
  // admin user is created first, so its audit rows never point at a user that does not exist yet.
  as(ADMIN);
  await seedUsers();
});

afterAll(async () => {
  await closeTestDb();
});

describe("Cấu hình — delete milestone scores", () => {
  const TABLE = "SlDtMilestoneScore";

  async function seedScores() {
    const rows = [];
    for (const [i, text] of ["Móng", "Thân", "Hoàn thiện"].entries()) {
      rows.push(await prisma.slDtMilestoneScore.create({ data: { milestoneText: text, score: (i + 1) * 10, sortOrder: i } }));
    }
    await clearAudit();
    return rows;
  }

  it("deletes the selected scores, with one delete audit row per removed score", async () => {
    const [mong, than, hoanThien] = await seedScores();

    await deleteMilestoneScores([mong.id, than.id]);

    const remaining = await prisma.slDtMilestoneScore.findMany();
    expect(remaining.map((r) => r.id)).toEqual([hoanThien.id]);

    const audits = await auditsFor(TABLE);
    expect(audits).toHaveLength(2);
    const byRecord = new Map(audits.map((a) => [a.recordId, a]));
    expect(byRecord.get(String(mong.id))).toMatchObject({ action: "delete", userId: ADMIN });
    expect(byRecord.get(String(mong.id))?.beforeJson).toMatchObject({ milestoneText: "Móng", score: 10 });
    expect(byRecord.get(String(than.id))).toMatchObject({ action: "delete", userId: ADMIN });
    expect(byRecord.get(String(than.id))?.beforeJson).toMatchObject({ milestoneText: "Thân", score: 20 });
  });

  it("skips ids that no longer exist instead of failing", async () => {
    const [mong] = await seedScores();

    await deleteMilestoneScores([mong.id, 999_999]);

    expect(await prisma.slDtMilestoneScore.count()).toBe(2);
    const audits = await auditsFor(TABLE);
    expect(audits.map((a) => [a.action, a.recordId])).toEqual([["delete", String(mong.id)]]);
  });

  it("refuses a non-admin and writes nothing", async () => {
    const [mong] = await seedScores();
    as(VIEWER);

    await expect(deleteMilestoneScores([mong.id])).rejects.toThrow();

    expect(await prisma.slDtMilestoneScore.count()).toBe(3);
    expect(await auditsFor(TABLE)).toHaveLength(0);
  });
});

describe("Danh mục lô — delete lots", () => {
  const TABLE = "SlDtLot";

  async function seedLots() {
    const lots = [];
    for (const code of ["LOT-A", "LOT-B", "LOT-C"]) {
      lots.push(await prisma.slDtLot.create({ data: { code, lotName: `Lô ${code}` } }));
    }
    await clearAudit();
    return lots;
  }

  it("soft-deletes the selected lots, with one update audit row per lot", async () => {
    const [lotA, lotB, lotC] = await seedLots();

    await deleteLotCatalogRows([lotA.id, lotB.id]);

    const lots = await prisma.slDtLot.findMany({ orderBy: { id: "asc" } });
    expect(lots.map((l) => [l.id, l.deletedAt != null])).toEqual([
      [lotA.id, true],
      [lotB.id, true],
      [lotC.id, false],
    ]);

    const audits = await auditsFor(TABLE);
    expect(audits).toHaveLength(2);
    const byRecord = new Map(audits.map((a) => [a.recordId, a]));
    for (const lot of [lotA, lotB]) {
      const audit = byRecord.get(String(lot.id));
      expect(audit).toMatchObject({ action: "update", userId: ADMIN });
      expect(audit?.beforeJson).toMatchObject({ code: lot.code, deletedAt: null });
      expect(audit?.afterJson).toMatchObject({ code: lot.code, deletedAt: expect.any(String) });
    }
  });

  it("leaves an already deleted lot's deletion time alone and does not audit it again", async () => {
    const [lotA, lotB] = await seedLots();
    const deletedAt = new Date("2026-01-15T00:00:00Z");
    await prisma.slDtLot.update({ where: { id: lotA.id }, data: { deletedAt } });
    await clearAudit();

    await deleteLotCatalogRows([lotA.id, lotB.id]);

    const a = await prisma.slDtLot.findUniqueOrThrow({ where: { id: lotA.id } });
    expect(a.deletedAt?.toISOString()).toBe(deletedAt.toISOString());
    const audits = await auditsFor(TABLE);
    expect(audits.map((x) => [x.action, x.recordId])).toEqual([["update", String(lotB.id)]]);
  });

  it("refuses when a selected lot already has data and changes nothing", async () => {
    const [lotA, lotB] = await seedLots();
    await prisma.slDtPaymentPlan.create({ data: { lotId: lotB.id, dot1Amount: 100_000 } });
    await clearAudit();

    await expect(deleteLotCatalogRows([lotA.id, lotB.id])).rejects.toThrow(/đã có dữ liệu/);

    expect(await prisma.slDtLot.count({ where: { deletedAt: { not: null } } })).toBe(0);
    expect(await auditsFor(TABLE)).toHaveLength(0);
  });

  it("refuses a non-admin and writes nothing", async () => {
    const [lotA] = await seedLots();
    as(VIEWER);

    await expect(deleteLotCatalogRows([lotA.id])).rejects.toThrow();

    expect(await prisma.slDtLot.count({ where: { deletedAt: { not: null } } })).toBe(0);
    expect(await auditsFor(TABLE)).toHaveLength(0);
  });
});
