/**
 * Ghi biên bản nghiệm thu đã duyệt thành các dòng `ProjectAcceptance` trong **một transaction**
 * (`withInboxHandoff`, loại `acceptances`):
 *   1. mỗi dòng qua `acceptanceSchema` (dự án lấy từ lựa chọn chủ đã xác nhận, không từ client);
 *   2. trong khung: khóa theo dự án (các lần ghi từ hộp tệp cho cùng dự án chạy lần lượt), dự án còn, mọi hạng mục
 *      thuộc dự án và còn dùng;
 *   3. tính lại cảnh báo trùng và so với các dấu đã tick;
 *   4. tạo từng dòng bằng `acceptanceCreateData` (dùng chung với nhập tay), ghi chú "Hộp tệp AI #<id>".
 * Không tự tạo hồ sơ dự án — "Lưu vào hồ sơ dự án" là nút riêng.
 *
 * Trùng (mọi nguồn: nhập tay, import, hộp tệp): cùng dự án, nội dung (so sau chuẩn hóa) và giá trị CĐT — ở **bất kỳ
 * hạng mục nào**, vì lần tải lại có thể chọn hạng mục khác.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { isModuleReleased } from "@/lib/acl/module-availability";
import { acceptanceSchema, type AcceptanceInput } from "@/lib/du-an/schemas";
import { acceptanceCreateData } from "@/lib/du-an/acceptance-create-data";
import { normalizeRecordName } from "@/lib/master-data/name-match";
import { HANDOFF_STALE, ITEM_GONE, withInboxHandoff, type InboxTx } from "./handoff-tx";
import { MAX_ACCEPTANCE_LINES } from "./extract/acceptance-extract-schema";
import { ACCEPTANCE_RESULTS, MAX_MONEY } from "./acceptance-draft";
import { parseSlipDate } from "./delivery-draft";
import { INBOX_NOTE_PREFIX } from "./delivery-duplicates";

export const ACCEPTANCE_DUPLICATES_CHANGED = "Cảnh báo trùng vừa thay đổi — kiểm tra lại và tick xác nhận";
export const PROJECT_MODULE_CLOSED = "Module Dự án chưa mở — bật module đó trước khi ghi";

/** Tiền tối đa 2 chữ số thập phân (cột Decimal(18, 2) làm tròn phần dư, nên chặn trước). */
const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const money = (label: string) =>
  z.number({ error: `Thiếu ${label}` }).nonnegative(`${label} phải ≥ 0`).lt(MAX_MONEY, `${label} quá lớn`).refine(twoDecimals, `${label} tối đa 2 chữ số thập phân`);

const lineSchema = z.object({
  categoryId: z.number({ error: "Chưa chọn hạng mục" }).int().positive("Chưa chọn hạng mục"),
  checkItem: z.string().trim().min(1, "Thiếu nội dung nghiệm thu").max(300, "Nội dung tối đa 300 ký tự"),
  result: z.enum(ACCEPTANCE_RESULTS, { error: "Kết luận chỉ là Đạt, Không đạt hoặc Đạt một phần" }).nullable(),
  defectCount: z.number().int("Số lỗi phải là số nguyên").min(0, "Số lỗi phải ≥ 0").max(999_999, "Số lỗi quá lớn"),
  amountCdtVnd: money("Giá trị CĐT"),
  amountInternalVnd: money("Giá trị nội bộ"),
  note: z.string().trim().max(300, "Ghi chú tối đa 300 ký tự").nullable(),
}).strict();

export const acceptanceCommitSchema = z.object({
  /** Ngày nghiệm thu (ghi vào `acceptedAt` của mọi dòng); phải là ngày có thật. */
  acceptedAt: z.string().refine((s) => parseSlipDate(s) === s, "Ngày nghiệm thu không hợp lệ").nullable(),
  batch: z.string().trim().max(60, "Đợt tối đa 60 ký tự").nullable(),
  inspector: z.string().trim().max(120, "Người nghiệm thu tối đa 120 ký tự").nullable(),
  lines: z.array(lineSchema).min(1, "Biên bản cần ít nhất một dòng").max(MAX_ACCEPTANCE_LINES, `Tối đa ${MAX_ACCEPTANCE_LINES} dòng`),
  /** Khóa cảnh báo trùng người duyệt đã tick (`row:<id>`). */
  acks: z.array(z.string().max(40)).max(MAX_ACCEPTANCE_LINES * 4),
}).strict();
export type AcceptanceCommitPayload = z.infer<typeof acceptanceCommitSchema>;

export interface AcceptanceDuplicate {
  key: string;
  /** Dòng (0-based) của biên bản đang duyệt trùng dòng có sẵn. */
  lineIndexes: number[];
  acceptanceId: number;
  checkItem: string;
  amountCdt: string;
  source: string;
}

export type AcceptanceCommitResult =
  | { committed: true; acceptanceIds: number[]; projectId: number }
  | { committed: false; duplicates: AcceptanceDuplicate[] };

/** Dự án chủ đã xác nhận cho biên bản nghiệm thu. */
export function acceptanceTargetOf(confirmed: Prisma.JsonValue | null): { projectId: number } | null {
  if (!confirmed || typeof confirmed !== "object" || Array.isArray(confirmed)) return null;
  const c = confirmed as Record<string, unknown>;
  return c.docType === "acceptance" && typeof c.projectId === "number" ? { projectId: c.projectId } : null;
}

type DuplicateClient = Pick<InboxTx, "projectAcceptance">;

export async function findAcceptanceDuplicates(
  client: DuplicateClient, projectId: number, lines: readonly { checkItem: string; amountCdtVnd: number }[],
): Promise<AcceptanceDuplicate[]> {
  if (lines.length === 0) return [];
  const amounts = [...new Set(lines.map((l) => l.amountCdtVnd))].map((a) => new Prisma.Decimal(a));
  const rows = await client.projectAcceptance.findMany({
    where: { projectId, deletedAt: null, amountCdtVnd: { in: amounts } },
    select: { id: true, checkItem: true, amountCdtVnd: true, note: true, importRunId: true },
    orderBy: { id: "asc" },
  });
  const keyed = lines.map((l) => ({ name: normalizeRecordName(l.checkItem), amount: new Prisma.Decimal(l.amountCdtVnd) }));
  const duplicates: AcceptanceDuplicate[] = [];
  for (const row of rows) {
    const name = normalizeRecordName(row.checkItem);
    const lineIndexes = keyed.flatMap((k, i) => (k.name === name && k.amount.equals(row.amountCdtVnd) ? [i] : []));
    if (lineIndexes.length === 0) continue;
    duplicates.push({
      key: `row:${row.id}`, lineIndexes, acceptanceId: row.id, checkItem: row.checkItem.slice(0, 120), amountCdt: row.amountCdtVnd.toString(),
      source: row.importRunId !== null ? `import #${row.importRunId}` : row.note?.startsWith(INBOX_NOTE_PREFIX) ? row.note.slice(0, 80) : "nhập tay",
    });
  }
  return duplicates;
}

export async function commitAcceptanceItem(itemId: number, ownerId: string, payload: AcceptanceCommitPayload): Promise<AcceptanceCommitResult> {
  const item = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, handoff: true, confirmed: true } });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  if (item.status !== "extracted" || item.handoff !== null) throw new Error(HANDOFF_STALE);
  const target = acceptanceTargetOf(item.confirmed);
  if (!target) throw new Error("Biên bản chưa được xác nhận với một dự án — bỏ tệp rồi tải lại");
  const { projectId } = target;
  // Nghiệm thu ghi vào tab của module Dự án: module đó phải đã mở.
  if (!(await isModuleReleased("du-an"))) throw new Error(PROJECT_MODULE_CLOSED);

  const baseNote = `${INBOX_NOTE_PREFIX}${itemId}`;
  // Cùng quy tắc với nhập tay (`acceptanceSchema`); dự án lấy từ lựa chọn đã xác nhận.
  const inputs: AcceptanceInput[] = payload.lines.map((l) => acceptanceSchema.parse({
    projectId, categoryId: l.categoryId, checkItem: l.checkItem, result: l.result ?? undefined, defectCount: l.defectCount,
    amountCdtVnd: l.amountCdtVnd, amountInternalVnd: l.amountInternalVnd,
    acceptedAt: payload.acceptedAt ?? undefined, inspector: payload.inspector?.trim() || undefined,
    acceptanceBatch: payload.batch?.trim() || undefined, note: l.note ? `${baseNote} · ${l.note}` : baseNote,
  }));
  const acks = new Set(payload.acks);
  const unacked = (list: AcceptanceDuplicate[]) => list.some((d) => !acks.has(d.key));

  const before = await findAcceptanceDuplicates(prisma, projectId, payload.lines);
  if (unacked(before)) return { committed: false, duplicates: before };

  const handoff = await withInboxHandoff(
    { itemId, ownerId, expect: ["extracted"], kind: "acceptances", confirmed: item.confirmed as Prisma.InputJsonValue },
    async (tx, row) => {
      // Dự án đọc trước khung phải khớp lựa chọn trên dòng đã khóa.
      if (acceptanceTargetOf(row.confirmed)?.projectId !== projectId) throw new Error(HANDOFF_STALE);
      // Các lần ghi nghiệm thu từ hộp tệp cho cùng dự án chạy lần lượt, để phép kiểm trùng không bị chen. Nhập tay và
      // import không lấy khóa này; phép kiểm trùng là cảnh báo cho người duyệt, không phải ràng buộc của bảng.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hop-tep-ai:acceptance:${projectId}`}))`;
      const project = await tx.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } });
      if (!project) throw new Error("Dự án đã chọn không còn — bỏ tệp rồi tải lại");
      const categoryIds = [...new Set(payload.lines.map((l) => l.categoryId))];
      const found = await tx.projectCategory.count({ where: { id: { in: categoryIds }, projectId, deletedAt: null } });
      if (found !== categoryIds.length) throw new Error("Có hạng mục không thuộc dự án hoặc đã bị xóa — tải lại trang rồi chọn lại");
      if (unacked(await findAcceptanceDuplicates(tx, projectId, payload.lines))) throw new Error(ACCEPTANCE_DUPLICATES_CHANGED);

      const acceptanceIds: number[] = [];
      for (const input of inputs) {
        const created = await tx.projectAcceptance.create({ data: acceptanceCreateData(input) });
        acceptanceIds.push(created.id);
      }
      return { projectId, acceptanceIds };
    },
  );
  return { committed: true, acceptanceIds: handoff.acceptanceIds as number[], projectId };
}
