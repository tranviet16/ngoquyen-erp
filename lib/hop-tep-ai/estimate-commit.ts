/**
 * Ghi dự toán đã duyệt thành các dòng `ProjectEstimate` trong **một transaction** (`withInboxHandoff`, loại
 * `estimates`):
 *   1. mỗi dòng qua `estimateSchema` (dự án lấy từ lựa chọn chủ đã xác nhận, không từ client);
 *   2. trong khung: dự án trên dòng đã khóa khớp, khóa theo dự án, dự án còn, mọi hạng mục thuộc dự án và còn dùng;
 *   3. dự án đã có dòng dự toán thì người duyệt phải tick "các dòng này được **thêm**, không thay thế"; và mỗi cặp
 *      (hạng mục, mã) lặp lại — trong lô, hoặc trùng dòng đang có — phải được tick riêng, vì Định mức, Dự toán điều
 *      chỉnh và Cân đối VT nối thực tế / phát sinh vào dòng dự toán theo (dự án, hạng mục, mã): dòng trùng mã bị cộng
 *      hai lần. Cả hai được tính lại dưới khóa; thiếu thì không ghi gì và trả lại để người duyệt tick;
 *   4. tạo từng dòng bằng `estimateCreateData` (dùng chung với nhập tay; thành tiền do server tính), ghi chú
 *      "Hộp tệp AI #<id>".
 * Không có đường sửa hay thay dòng có sẵn. Không tự tạo hồ sơ dự án — "Lưu vào hồ sơ dự án" là nút riêng. Dự toán bị
 * cắt (dài hơn 300 dòng) không ghi được ở đây — đi qua workbook import.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { isModuleReleased } from "@/lib/acl/module-availability";
import { estimateSchema, type EstimateInput } from "@/lib/du-an/schemas";
import { estimateCreateData } from "@/lib/du-an/estimate-create-data";
import { HANDOFF_STALE, ITEM_GONE, withInboxHandoff, type InboxTx } from "./handoff-tx";
import { estimateExtractSchema, LONG_ESTIMATE_MESSAGE, MAX_ESTIMATE_LINES } from "./extract/estimate-extract-schema";
import { MAX_PRICE, MAX_QTY, MAX_TOTAL } from "./estimate-draft";
import { INBOX_NOTE_PREFIX } from "./delivery-duplicates";
import { PROJECT_MODULE_CLOSED } from "./acceptance-commit";

/** Số có tối đa `digits` chữ số thập phân (cột Decimal làm tròn phần dư, nên chặn trước). */
const maxDecimals = (digits: number) => (n: number) => Math.abs(n * 10 ** digits - Math.round(n * 10 ** digits)) < 1e-6;

const lineSchema = z.object({
  categoryId: z.number({ error: "Chưa chọn hạng mục" }).int().positive("Chưa chọn hạng mục"),
  itemCode: z.string().trim().min(1, "Thiếu mã").max(60, "Mã tối đa 60 ký tự"),
  itemName: z.string().trim().min(1, "Thiếu tên").max(300, "Tên tối đa 300 ký tự"),
  unit: z.string().trim().min(1, "Thiếu ĐVT").max(30, "ĐVT tối đa 30 ký tự"),
  qty: z.number({ error: "Thiếu khối lượng" }).positive("Khối lượng phải > 0").lt(MAX_QTY, "Khối lượng quá lớn")
    .refine(maxDecimals(4), "Khối lượng tối đa 4 chữ số thập phân"),
  unitPrice: z.number({ error: "Thiếu đơn giá" }).nonnegative("Đơn giá không được âm").lt(MAX_PRICE, "Đơn giá quá lớn")
    .refine(maxDecimals(2), "Đơn giá tối đa 2 chữ số thập phân"),
}).strict().refine((l) => l.qty * l.unitPrice < MAX_TOTAL, { message: "Thành tiền quá lớn" });

export const estimateCommitSchema = z.object({
  lines: z.array(lineSchema).min(1, "Dự toán cần ít nhất một dòng").max(MAX_ESTIMATE_LINES, `Tối đa ${MAX_ESTIMATE_LINES} dòng`),
  /** Người duyệt đã tick: dự án đã có dòng dự toán, các dòng này được thêm vào. */
  appendConfirmed: z.boolean(),
  /** Khóa trùng (hạng mục, mã) người duyệt đã tick (`row:<id>` / `batch:<hạng mục>:<mã>`). */
  acks: z.array(z.string().max(120)).max(MAX_ESTIMATE_LINES * 2),
}).strict();
export type EstimateCommitPayload = z.infer<typeof estimateCommitSchema>;

export interface EstimateDuplicate {
  key: string;
  kind: "row" | "batch";
  /** Dòng (0-based) của dự toán đang duyệt có cùng (hạng mục, mã). */
  lineIndexes: number[];
  categoryId: number;
  itemCode: string;
  /** Dòng dự toán có sẵn (`row`); null với `batch`. */
  estimateId: number | null;
  /** Tên dòng có sẵn (`row`). */
  itemName: string | null;
}

export type EstimateCommitResult =
  | { committed: true; estimateIds: number[]; projectId: number }
  | { committed: false; existingCount: number; duplicates: EstimateDuplicate[] };

/** Dự án chủ đã xác nhận cho dự toán. */
export function estimateTargetOf(confirmed: Prisma.JsonValue | null): { projectId: number } | null {
  if (!confirmed || typeof confirmed !== "object" || Array.isArray(confirmed)) return null;
  const c = confirmed as Record<string, unknown>;
  return c.docType === "estimate" && typeof c.projectId === "number" ? { projectId: c.projectId } : null;
}

/** Số dòng dự toán đang dùng của dự án (để hỏi "thêm, không thay thế"). */
export const liveEstimateCount = (client: Pick<typeof prisma, "projectEstimate">, projectId: number) =>
  client.projectEstimate.count({ where: { projectId, deletedAt: null } });

/** Cặp (hạng mục, mã) lặp lại trong lô và trùng dòng dự toán đang có của dự án. */
export async function findEstimateDuplicates(
  client: Pick<InboxTx, "projectEstimate">, projectId: number, lines: readonly { categoryId: number; itemCode: string }[],
): Promise<EstimateDuplicate[]> {
  const byKey = new Map<string, { categoryId: number; itemCode: string; lineIndexes: number[] }>();
  lines.forEach((l, i) => {
    const itemCode = l.itemCode.trim();
    const k = `${l.categoryId}:${itemCode}`;
    const entry = byKey.get(k) ?? { categoryId: l.categoryId, itemCode, lineIndexes: [] };
    entry.lineIndexes.push(i);
    byKey.set(k, entry);
  });
  const duplicates: EstimateDuplicate[] = [];
  for (const [k, e] of byKey) {
    if (e.lineIndexes.length > 1) duplicates.push({ key: `batch:${k}`, kind: "batch", ...e, estimateId: null, itemName: null });
  }
  if (byKey.size === 0) return duplicates;
  const rows = await client.projectEstimate.findMany({
    where: { projectId, deletedAt: null, OR: [...byKey.values()].map((e) => ({ categoryId: e.categoryId, itemCode: e.itemCode })) },
    select: { id: true, categoryId: true, itemCode: true, itemName: true },
    orderBy: { id: "asc" },
  });
  for (const r of rows) {
    const e = byKey.get(`${r.categoryId}:${r.itemCode.trim()}`);
    if (e) duplicates.push({ key: `row:${r.id}`, kind: "row", lineIndexes: e.lineIndexes, categoryId: r.categoryId, itemCode: r.itemCode, estimateId: r.id, itemName: r.itemName.slice(0, 120) });
  }
  return duplicates;
}

/** Dưới khóa: dòng dự toán mới xuất hiện cần tick lại — rollback khung bàn giao, trả lại cho người duyệt. */
class EstimateNeedsConfirmation extends Error {
  constructor(readonly existingCount: number, readonly duplicates: EstimateDuplicate[]) {
    super("Dự toán của dự án vừa thay đổi — kiểm tra lại và tick xác nhận");
  }
}

export async function commitEstimateItem(itemId: number, ownerId: string, payload: EstimateCommitPayload): Promise<EstimateCommitResult> {
  const item = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, handoff: true, confirmed: true, extraction: true } });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  if (item.status !== "extracted" || item.handoff !== null) throw new Error(HANDOFF_STALE);
  const target = estimateTargetOf(item.confirmed);
  if (!target) throw new Error("Dự toán chưa được xác nhận với một dự án — bỏ tệp rồi tải lại");
  const { projectId } = target;
  // Dự toán bị cắt chỉ có phần đầu — không ghi ở hộp tệp (trang duyệt cũng chặn).
  const extraction = estimateExtractSchema.safeParse(item.extraction);
  if (!extraction.success || extraction.data.truncated) throw new Error(LONG_ESTIMATE_MESSAGE);
  // Dự toán ghi vào tab của module Dự án: module đó phải đã mở.
  if (!(await isModuleReleased("du-an"))) throw new Error(PROJECT_MODULE_CLOSED);

  const note = `${INBOX_NOTE_PREFIX}${itemId}`;
  // Cùng quy tắc với nhập tay (`estimateSchema`); dự án lấy từ lựa chọn đã xác nhận.
  const inputs: EstimateInput[] = payload.lines.map((l) => estimateSchema.parse({ projectId, ...l, note }));
  const acks = new Set(payload.acks);
  const needsConfirmation = (existing: number, duplicates: EstimateDuplicate[]) =>
    (existing > 0 && !payload.appendConfirmed) || duplicates.some((d) => !acks.has(d.key));

  // Kiểm trước (ngoài transaction) để người duyệt thấy câu hỏi mà không mở khung bàn giao.
  const existing = await liveEstimateCount(prisma, projectId);
  const duplicates = await findEstimateDuplicates(prisma, projectId, payload.lines);
  if (needsConfirmation(existing, duplicates)) return { committed: false, existingCount: existing, duplicates };

  try {
    const handoff = await withInboxHandoff(
      { itemId, ownerId, expect: ["extracted"], kind: "estimates", confirmed: item.confirmed as Prisma.InputJsonValue },
      async (tx, row) => {
        if (estimateTargetOf(row.confirmed)?.projectId !== projectId) throw new Error(HANDOFF_STALE);
        // Các lần ghi dự toán từ hộp tệp cho cùng dự án chạy lần lượt. Nhập tay và import không lấy khóa này; dấu tick
        // là xác nhận của người duyệt, không phải ràng buộc của bảng.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hop-tep-ai:estimate:${projectId}`}))`;
        const project = await tx.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } });
        if (!project) throw new Error("Dự án đã chọn không còn — bỏ tệp rồi tải lại");
        const categoryIds = [...new Set(payload.lines.map((l) => l.categoryId))];
        const found = await tx.projectCategory.count({ where: { id: { in: categoryIds }, projectId, deletedAt: null } });
        if (found !== categoryIds.length) throw new Error("Có hạng mục không thuộc dự án hoặc đã bị xóa — tải lại trang rồi chọn lại");
        const nowExisting = await liveEstimateCount(tx, projectId);
        const nowDuplicates = await findEstimateDuplicates(tx, projectId, payload.lines);
        if (needsConfirmation(nowExisting, nowDuplicates)) throw new EstimateNeedsConfirmation(nowExisting, nowDuplicates);

        const estimateIds: number[] = [];
        for (const input of inputs) {
          const created = await tx.projectEstimate.create({ data: estimateCreateData(input) });
          estimateIds.push(created.id);
        }
        return { projectId, estimateIds };
      },
    );
    return { committed: true, estimateIds: handoff.estimateIds as number[], projectId };
  } catch (err) {
    if (err instanceof EstimateNeedsConfirmation) return { committed: false, existingCount: err.existingCount, duplicates: err.duplicates };
    throw err;
  }
}
