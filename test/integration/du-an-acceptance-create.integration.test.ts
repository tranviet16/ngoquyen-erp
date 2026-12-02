/**
 * Integration test hồi quy cho `createAcceptance` (tab Nghiệm thu của dự án), trên Postgres thật với ACL thật
 * (chỉ phiên đăng nhập là giả lập). Giữ hành vi khi phần dựng dữ liệu được tách ra dùng chung với Hộp tệp AI:
 *   - mọi trường được ghi đúng (ngày chuỗi → Date, tiền → Decimal, trường tùy chọn trống → null), có audit "create";
 *   - dữ liệu sai bị zod từ chối, không ghi gì;
 *   - quyền theo dự án: `create` thêm được, `read` bị từ chối, dự án không được cấp bị từ chối.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { authMock, clearSession, mockSession } from "@/test/helpers/session-mock";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T extends (...args: unknown[]) => unknown>(fn: T): T => fn,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));

import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { createAcceptance } from "@/lib/du-an/acceptance-service";

const ADMIN = "nt-admin";
const READER = "nt-reader";
const CREATOR = "nt-creator";

async function seed() {
  for (const [id, role] of [[ADMIN, "admin"], [READER, "viewer"], [CREATOR, "viewer"]]) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@test.local`, role } });
  }
  const project = await prisma.project.create({ data: { code: "NT-1", name: "Nhà văn hóa", status: "active" } });
  const other = await prisma.project.create({ data: { code: "NT-2", name: "Trường học", status: "active" } });
  const category = await prisma.projectCategory.create({ data: { projectId: project.id, code: "HM1", name: "Phần móng" } });
  for (const [userId, level] of [[READER, "read"], [CREATOR, "create"]] as const) {
    await prisma.modulePermission.create({ data: { userId, moduleKey: "du-an", level } });
    await prisma.projectPermission.create({ data: { userId, projectId: project.id, level } });
  }
  return { projectId: project.id, otherProjectId: other.id, categoryId: category.id };
}

describe("createAcceptance (integration, hồi quy)", () => {
  let w: Awaited<ReturnType<typeof seed>>;
  beforeEach(async () => {
    clearSession();
    await truncateAll();
    w = await seed();
  });
  afterAll(async () => {
    await closeTestDb();
  });

  it("ghi đủ trường, ngày và tiền đúng kiểu, trường trống thành null, có audit", async () => {
    mockSession({ id: ADMIN, role: "admin" });
    const created = await createAcceptance({
      projectId: w.projectId, categoryId: w.categoryId, checkItem: "Bê tông móng M1",
      planEnd: "2026-11-01", actualEnd: "2026-11-05", inspector: "TVGS Lê", result: "partial", defectCount: 2,
      fixRequest: "Vá rỗ mặt", acceptedAt: "2026-11-06", amountCdtVnd: 125_500_000.5, amountInternalVnd: 110_000_000,
      acceptanceBatch: "Đợt 3", note: "ghi chú",
    });
    const row = await prisma.projectAcceptance.findUniqueOrThrow({ where: { id: created.id } });
    expect(row).toMatchObject({
      projectId: w.projectId, categoryId: w.categoryId, checkItem: "Bê tông móng M1", inspector: "TVGS Lê", result: "partial",
      defectCount: 2, fixRequest: "Vá rỗ mặt", acceptanceBatch: "Đợt 3", note: "ghi chú", deletedAt: null, importRunId: null,
    });
    expect(row.planEnd?.toISOString()).toBe(new Date("2026-11-01").toISOString());
    expect(row.actualEnd?.toISOString()).toBe(new Date("2026-11-05").toISOString());
    expect(row.acceptedAt?.toISOString()).toBe(new Date("2026-11-06").toISOString());
    expect(row.amountCdtVnd.toString()).toBe("125500000.5");
    expect(row.amountInternalVnd.toString()).toBe("110000000");
    expect(await prisma.auditLog.count({ where: { tableName: "ProjectAcceptance", recordId: String(created.id), action: "create" } })).toBe(1);

    const minimal = await createAcceptance({
      projectId: w.projectId, categoryId: w.categoryId, checkItem: "Cốt thép", defectCount: 0, amountCdtVnd: 0, amountInternalVnd: 0,
    });
    expect(await prisma.projectAcceptance.findUniqueOrThrow({ where: { id: minimal.id } })).toMatchObject({
      planEnd: null, actualEnd: null, acceptedAt: null, inspector: null, result: null, fixRequest: null, acceptanceBatch: null, note: null,
    });
  });

  it("dữ liệu sai bị từ chối, không ghi gì", async () => {
    mockSession({ id: ADMIN, role: "admin" });
    const base = { projectId: w.projectId, categoryId: w.categoryId, checkItem: "X", defectCount: 0, amountCdtVnd: 0, amountInternalVnd: 0 };
    await expect(createAcceptance({ ...base, checkItem: "" })).rejects.toThrow();
    await expect(createAcceptance({ ...base, amountCdtVnd: -1 })).rejects.toThrow();
    await expect(createAcceptance({ ...base, result: "ok" as "pass" })).rejects.toThrow();
    expect(await prisma.projectAcceptance.count()).toBe(0);
  });

  it("quyền theo dự án: create thêm được; read và dự án không được cấp bị từ chối", async () => {
    const base = { categoryId: w.categoryId, checkItem: "Xây tường", defectCount: 0, amountCdtVnd: 1, amountInternalVnd: 1 };
    mockSession({ id: CREATOR, role: "viewer" });
    await expect(createAcceptance({ ...base, projectId: w.projectId })).resolves.toMatchObject({ projectId: w.projectId });
    await expect(createAcceptance({ ...base, projectId: w.otherProjectId })).rejects.toThrow();
    mockSession({ id: READER, role: "viewer" });
    await expect(createAcceptance({ ...base, projectId: w.projectId })).rejects.toThrow();
    expect(await prisma.projectAcceptance.count()).toBe(1);
  });
});
