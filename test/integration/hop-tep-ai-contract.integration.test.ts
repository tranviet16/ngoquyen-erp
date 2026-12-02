/**
 * Integration test: bản scan hợp đồng từ Hộp tệp AI vào hồ sơ hợp đồng của dự án (Postgres tạm, kho tệp thật, ACL
 * thật, phiên giả lập).
 *  - gắn vào hợp đồng có sẵn: có bản scan và audit; hợp đồng của dự án khác bị từ chối;
 *  - tạo hồ sơ mới (đối tác NCC, giá trị tiền không lấy từ AI) rồi gắn tệp; hai lần tạo song song chỉ một hồ sơ;
 *  - gắn tệp hỏng rồi "Gắn tệp lại" không tạo hồ sơ thứ hai;
 *  - xếp hạng hồ sơ theo đối tác; nhân viên bị từ chối.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-contract-${process.pid}`;
  process.env.UPLOAD_DIR = `${base}/uploads`;
  process.env.AI_SPOOL_DIR = `${base}/spool`;
  return { base, spool: `${base}/spool`, uploads: `${base}/uploads` };
});

import { authMock, clearSession } from "@/test/helpers/session-mock";
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T extends (...args: unknown[]) => unknown>(fn: T): T => fn,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/notification/sse-emitter", () => ({ broadcastToUser: vi.fn() }));

import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { NOT_OWNER_MESSAGE } from "@/lib/ai-spool/ai-read-mode";
import { confirmInboxItem, listContractChoices, listInboxItems, retryAttachScan } from "@/lib/hop-tep-ai/inbox-service";
import {
  OWNER, STAFF, as, classification, fileOf, inboxRow, makeProposed, pdfBytes, seedInboxWorld, upload, type InboxWorld,
} from "@/test/helpers/hop-tep-ai-world";

const contractAi = classification({
  docType: "contract", documentNumber: "12/2026/HĐKT", documentDate: "2026-11-30",
  counterparty: { role: "supplier", printedName: "Xi măng Phương Minh", printedTaxCode: "0100000001", evidence: [] },
});

async function proposedContract(w: InboxWorld): Promise<number> {
  as(STAFF);
  const { id } = await upload(fileOf(await pdfBytes(), "hop-dong.pdf", "application/pdf"));
  await makeProposed(id, w, contractAi);
  as(OWNER);
  return id;
}

const base = (w: InboxWorld) => ({ docType: "contract", projectId: w.p1, counterpartyRole: "supplier", counterpartyId: w.s1 });
const newChoice = { mode: "new", docName: "Hợp đồng 12/2026/HĐKT", signedDate: "2026-11-30", partyName: null };

describe("Hộp tệp AI — bản scan hợp đồng (integration)", () => {
  let w: InboxWorld;
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(h.spool, { recursive: true });
    await truncateAll();
    w = await seedInboxWorld();
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  it("xếp hạng: hợp đồng của NCC đã xác nhận đứng đầu; 'Khác…' gồm mọi hồ sơ của dự án; nhân viên không gọi được", async () => {
    const id = await proposedContract(w);
    const other = await prisma.projectContract.create({ data: { projectId: w.p1, docName: "Hợp đồng đội", docType: "contract", status: "active" } });
    const mine = await prisma.projectContract.create({ data: { projectId: w.p1, docName: "Hợp đồng xi măng", docType: "contract", status: "active", partyKind: "ncc", supplierId: w.s1 } });
    await prisma.projectContract.create({ data: { projectId: w.p2, docName: "Của dự án khác", docType: "contract", status: "active", partyKind: "ncc", supplierId: w.s1 } });
    const res = await listContractChoices(id, w.p1, "supplier", w.s1);
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;
    expect(res.ranked.map((c) => c.id)).toEqual([mine.id]);
    expect(res.all.map((c) => c.id).sort()).toEqual([other.id, mine.id].sort());
    as(STAFF);
    expect(await listContractChoices(id, w.p1, "supplier", w.s1)).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
    expect(await confirmInboxItem(id, { ...base(w), contract: { mode: "existing", contractId: mine.id } })).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
  });

  it("gắn vào hợp đồng có sẵn: có bản scan và audit, link tới trang hợp đồng; hợp đồng của dự án khác bị từ chối", async () => {
    const id = await proposedContract(w);
    const foreign = await prisma.projectContract.create({ data: { projectId: w.p2, docName: "Của P2", docType: "contract", status: "active" } });
    expect(await confirmInboxItem(id, { ...base(w), contract: { mode: "existing", contractId: foreign.id } }))
      .toEqual({ ok: false, message: "Hợp đồng đã chọn không còn trong dự án này — chọn lại" });
    expect(await inboxRow(id)).toMatchObject({ status: "proposed", handoff: null });

    const target = await prisma.projectContract.create({ data: { projectId: w.p1, docName: "Có sẵn", docType: "contract", status: "active" } });
    const res = await confirmInboxItem(id, { ...base(w), contract: { mode: "existing", contractId: target.id } });
    expect(res).toMatchObject({ ok: true, outcome: { kind: "contract", contractId: target.id, created: false, attachError: null } });
    const scans = await prisma.projectContractAttachment.findMany({ where: { contractId: target.id } });
    expect(scans).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { tableName: "ProjectContractAttachment", recordId: String(scans[0].id), action: "create" } })).toBe(1);
    expect(await inboxRow(id)).toMatchObject({ handoffKind: "contract_scan", handoff: { contractId: target.id, projectId: w.p1, scanId: scans[0].id } });
    expect((await listInboxItems()).items[0]).toMatchObject({ targetHref: `/du-an/${w.p1}/hop-dong/${target.id}` });
  });

  it("hồ sơ có sẵn đã có bản scan tay cùng tên, cùng cỡ: tệp của hộp tệp vẫn được gắn thành bản mới (không nhận nhầm bản cũ)", async () => {
    const id = await proposedContract(w);
    const row = await inboxRow(id);
    const target = await prisma.projectContract.create({ data: { projectId: w.p1, docName: "Có sẵn", docType: "contract", status: "active" } });
    const manual = await prisma.projectContractAttachment.create({
      data: { contractId: target.id, uploaderId: STAFF, filename: row.filename, storedPath: "contract-scans/x/tay.pdf", mimeType: "application/pdf", sizeBytes: row.sizeBytes },
    });
    const res = await confirmInboxItem(id, { ...base(w), contract: { mode: "existing", contractId: target.id } });
    expect(res).toMatchObject({ ok: true, outcome: { kind: "contract", attachError: null } });
    const scans = await prisma.projectContractAttachment.findMany({ where: { contractId: target.id }, orderBy: { id: "asc" } });
    expect(scans.map((s) => s.id)).toEqual([manual.id, expect.any(Number)]);
    expect((await inboxRow(id)).handoff).toMatchObject({ scanId: scans[1].id });
  });

  it("tạo hồ sơ mới với đội thi công: khóa đối tác là đội", async () => {
    as(STAFF);
    const { id } = await upload(fileOf(await pdfBytes(), "hop-dong-doi.pdf", "application/pdf"));
    await makeProposed(id, w, classification({ docType: "contract", counterparty: { role: "contractor", printedName: "Đội anh Hải", printedTaxCode: null, evidence: [] } }));
    as(OWNER);
    const res = await confirmInboxItem(id, { docType: "contract", projectId: w.p1, counterpartyRole: "contractor", counterpartyId: w.c1, contract: { ...newChoice, docName: "HĐ khoán nhân công" } });
    expect(res).toMatchObject({ ok: true, outcome: { kind: "contract", created: true } });
    expect(await prisma.projectContract.findFirstOrThrow()).toMatchObject({ partyKind: "doi_thi_cong", contractorId: w.c1, supplierId: null, partyName: "Đội anh Hải" });
  });

  it("tạo hồ sơ mới: hợp đồng kinh tế gắn NCC, ngày ký từ tài liệu, không có giá trị tiền; có bản scan", async () => {
    const id = await proposedContract(w);
    const res = await confirmInboxItem(id, { ...base(w), contract: newChoice });
    expect(res).toMatchObject({ ok: true, outcome: { kind: "contract", created: true, attachError: null } });
    const contract = await prisma.projectContract.findFirstOrThrow();
    expect(contract).toMatchObject({
      projectId: w.p1, docName: "Hợp đồng 12/2026/HĐKT", docType: "contract", status: "active", partyKind: "ncc", supplierId: w.s1,
      partyName: "Xi măng Phương Minh", valueVnd: null, valueTtVnd: null, note: `Từ Hộp tệp AI #${id}`,
    });
    expect(contract.signedDate?.toISOString().slice(0, 10)).toBe("2026-11-30");
    expect(await prisma.projectContractAttachment.count({ where: { contractId: contract.id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { tableName: "ProjectContract", recordId: String(contract.id), action: "create" } })).toBe(1);
  });

  it("hai lần 'Tạo hồ sơ mới' song song chỉ tạo một hồ sơ và một bản scan", async () => {
    const id = await proposedContract(w);
    const results = await Promise.all([1, 2, 3].map(() => confirmInboxItem(id, { ...base(w), contract: newChoice })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.projectContract.count()).toBe(1);
    expect(await prisma.projectContractAttachment.count()).toBe(1);
  });

  it("gắn tệp hỏng: tệp vẫn đã chuyển; 'Gắn tệp lại' gắn vào đúng hồ sơ đó, không tạo hồ sơ thứ hai", async () => {
    const id = await proposedContract(w);
    const stored = join(h.uploads, (await inboxRow(id)).storedPath);
    const bytes = readFileSync(stored);
    rmSync(stored);
    const res = await confirmInboxItem(id, { ...base(w), contract: newChoice });
    expect(res).toMatchObject({ ok: true, outcome: { kind: "contract", created: true, scanId: null, attachError: expect.stringContaining("Không tìm thấy tệp") } });
    const contract = await prisma.projectContract.findFirstOrThrow();
    expect(await inboxRow(id)).toMatchObject({ status: "handed_off", handoffKind: "contract_scan", handoff: { contractId: contract.id } });

    expect(await retryAttachScan(id)).toMatchObject({ ok: false });
    writeFileSync(stored, bytes);
    expect(await retryAttachScan(id)).toMatchObject({ ok: true, contractId: contract.id });
    expect(await retryAttachScan(id)).toMatchObject({ ok: true, contractId: contract.id });
    expect(await prisma.projectContract.count()).toBe(1);
    expect(await prisma.projectContractAttachment.count()).toBe(1);
    as(STAFF);
    expect(await retryAttachScan(id)).toEqual({ ok: false, message: NOT_OWNER_MESSAGE });
  });

  it("bản scan hợp đồng cần dự án và lựa chọn hồ sơ; loại khác không được gửi lựa chọn hồ sơ", async () => {
    const id = await proposedContract(w);
    expect(await confirmInboxItem(id, { ...base(w), projectId: null, contract: newChoice })).toEqual({ ok: false, message: "Bản scan hợp đồng cần chọn dự án" });
    expect(await confirmInboxItem(id, base(w))).toEqual({ ok: false, message: "Chọn hợp đồng có sẵn hoặc tạo hồ sơ mới" });
    expect(await confirmInboxItem(id, { ...base(w), docType: "other", contract: newChoice })).toEqual({ ok: false, message: "Chỉ bản scan hợp đồng mới gắn vào hồ sơ hợp đồng" });
    expect(await prisma.projectContract.count()).toBe(0);
  });
});
