/**
 * Dữ liệu dựng sẵn cho test tích hợp Hộp tệp AI (số liệu tổng hợp). Gọi sau `truncateAll()` (module được đặt
 * `ready`). ACL thật: chỉ phiên đăng nhập là giả lập (`mockSession`). Máy đọc được giả lập bằng cách ghi
 * `done/<job>/result.json` và xóa `queue/<job>` như worker thật.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Prisma } from "@prisma/client";
import { PDFDocument } from "pdf-lib";
import { prisma } from "@/lib/prisma";
import type { Classification } from "@/lib/hop-tep-ai/classify-schema";
import { inboxJobName, readTokenOf } from "@/lib/hop-tep-ai/inbox-store";
import { uploadInboxFiles } from "@/lib/hop-tep-ai/inbox-service";
import { resolveProposal } from "@/lib/hop-tep-ai/proposal-resolve";
import { mockSession } from "./session-mock";

export const OWNER = "ht-owner"; // admin, AI_OWNER_USER_ID
export const STAFF = "ht-staff"; // tải lên; xem dự án P1
export const STAFF2 = "ht-staff2"; // tải lên; không xem dự án nào
export const OUTSIDER = "ht-outsider"; // không có quyền Hộp tệp AI

export interface InboxWorld {
  p1: number;
  p2: number;
  e1: number;
  e2: number;
  s1: number;
  /** Đội thi công. */
  c1: number;
}

export const as = (id: string) => mockSession({ id, role: id === OWNER ? "admin" : "viewer" });

export async function seedInboxWorld(): Promise<InboxWorld> {
  for (const [id, role] of [[OWNER, "admin"], [STAFF, "viewer"], [STAFF2, "viewer"], [OUTSIDER, "viewer"]]) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@test.local`, role } });
  }
  const e1 = await prisma.entity.create({ data: { name: "Công ty Ngô Quyền", type: "company" } });
  const e2 = await prisma.entity.create({ data: { name: "Công ty Khác", type: "company" } });
  const p1 = await prisma.project.create({ data: { code: "HT-1", name: "Trường mầm non", status: "active", entityId: e1.id } });
  const p2 = await prisma.project.create({ data: { code: "HT-2", name: "Nhà văn hóa", status: "active", entityId: e2.id } });
  for (const p of [p1, p2]) await prisma.projectCategory.create({ data: { projectId: p.id, code: "HM1-VL", name: "Vật liệu" } });
  for (const userId of [STAFF, STAFF2]) await prisma.modulePermission.create({ data: { userId, moduleKey: "hop-tep-ai", level: "create" } });
  await prisma.modulePermission.create({ data: { userId: STAFF, moduleKey: "du-an", level: "read" } });
  await prisma.projectPermission.create({ data: { userId: STAFF, projectId: p1.id, level: "read" } });
  const s1 = await prisma.supplier.create({ data: { name: "Xi măng Phương Minh", taxCode: "0100000001" } });
  const c1 = await prisma.contractor.create({ data: { name: "Đội anh Hải" } });
  return { p1: p1.id, p2: p2.id, e1: e1.id, e2: e2.id, s1: s1.id, c1: c1.id };
}

export async function pdfBytes(pages = 1, tag = String(Math.random())): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(tag);
  for (let i = 0; i < pages; i++) doc.addPage([200, 200]);
  return Buffer.from(await doc.save());
}

export const pngBytes = (tag = String(Math.random())) =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(tag)]);
export const xlsxBytes = (tag = String(Math.random())) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(tag)]);

export const fileOf = (buf: Buffer, name: string, type: string) => new File([new Uint8Array(buf)], name, { type });

/** Tải một tệp lên bằng action thật (người đang đăng nhập). Trả id dòng. */
export async function upload(file: File, extra: { hintProjectId?: number; note?: string } = {}): Promise<{ id: number; duplicate: boolean }> {
  const fd = new FormData();
  fd.set("file", file);
  if (extra.hintProjectId) fd.set("hintProjectId", String(extra.hintProjectId));
  if (extra.note) fd.set("note", extra.note);
  const res = await uploadInboxFiles(fd);
  if (!res.ok) throw new Error(res.message);
  const out = res.results[0];
  if (out.error || out.id === undefined) throw new Error(out.error ?? "upload failed");
  return { id: out.id, duplicate: out.duplicate ?? false };
}

export function classification(over: Partial<Classification> = {}): Classification {
  return {
    docType: "invoice", docTypeConfidence: "high",
    project: { id: null, confidence: "low", evidence: [], alternatives: [] },
    entity: { id: null, confidence: "low", evidence: [] },
    counterparty: { role: "supplier", printedName: "Xi măng Phương Minh", printedTaxCode: "0100000001", evidence: ["MST 0100000001"] },
    documentDate: "2026-11-30", documentNumber: "0000123", containsSeveralDocuments: false,
    summary: "Hóa đơn xi măng tháng 11", warnings: [],
    ...over,
  };
}

/** Đưa thẳng một dòng đã tải lên sang `proposed` (bỏ qua máy đọc), đề xuất dựng từ `ai`. */
export async function makeProposed(itemId: number, w: InboxWorld, ai: Classification = classification()): Promise<void> {
  const proposal = resolveProposal(ai, {
    projectIds: new Set([w.p1, w.p2]), entityIds: new Set([w.e1, w.e2]),
    suppliers: [{ id: w.s1, name: "Xi măng Phương Minh", taxCode: "0100000001" }], contractorMatches: null,
    hint: { projectId: null, uploaderCanView: false },
  });
  await prisma.aiInboxFile.update({
    where: { id: itemId },
    data: { status: "proposed", readAttempts: 1, readStartedAt: new Date(), proposal: proposal as unknown as Prisma.InputJsonValue },
  });
}

export const OK_STDOUT = (structured: unknown) => JSON.stringify({
  type: "result", subtype: "success", is_error: false, result: "xong", structured_output: structured, session_id: "sess-ht",
  usage: { input_tokens: 10 }, total_cost_usd: 0.05, num_turns: 2, duration_ms: 1000, modelUsage: { "claude-sonnet-5-5": {} },
});
export const AUTH401_STDOUT = JSON.stringify({ type: "result", subtype: "success", is_error: true, api_error_status: 401, result: "Failed to authenticate" });

/** Việc đang chờ của một dòng (tên lấy từ mốc giành quyền trên DB). */
export async function jobOf(itemId: number): Promise<string> {
  const row = await prisma.aiInboxFile.findUniqueOrThrow({ where: { id: itemId }, select: { readStartedAt: true } });
  if (!row.readStartedAt) throw new Error("chưa giành quyền");
  return inboxJobName(itemId, row.readStartedAt);
}

/** Giả lập máy đọc: publish kết quả rồi xóa việc khỏi hàng đợi. */
export function workerPublishes(spool: string, job: string, stdout: string | null, opts: { exitCode?: number; cls?: string } = {}) {
  const done = join(spool, "done", job);
  mkdirSync(done, { recursive: true });
  writeFileSync(join(done, "result.json"), JSON.stringify({
    class: opts.cls ?? "ok", reason: null, exitCode: opts.exitCode ?? 0, timedOut: false, durationMs: 1000, cliVersion: "2.1.333",
    authCheckFailed: false, promptVersion: "hop-tep-ai-classify-v1", stdout,
  }));
  rmSync(join(spool, "queue", job), { recursive: true, force: true });
}

export const inboxRow = (id: number) => prisma.aiInboxFile.findUniqueOrThrow({ where: { id } });
/** Dấu của lần đọc đang lưu ở tệp, như trang vừa mở nhận được. */
export const readTokenFor = async (id: number): Promise<string> => readTokenOf((await inboxRow(id)).readStartedAt);
export const inboxAudits = (id: number, action: string) =>
  prisma.auditLog.findMany({ where: { tableName: "AiInboxFile", recordId: String(id), action }, orderBy: { id: "asc" } });

/**
 * Chờ tới khi có một phiên đang đợi khóa advisory (lần ghi đang thử đã tới bước khóa và bị chặn) — thay cho ngủ một
 * khoảng cố định trong test tranh chấp. Hết `timeoutMs` thì ném lỗi.
 */
export async function waitForAdvisoryWaiter(timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`;
    if (waiting > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Không thấy phiên nào đợi khóa advisory");
}
