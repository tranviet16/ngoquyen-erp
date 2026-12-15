"use server";

/**
 * Server action ghi thanh toán NCC từ báo cáo đối chiếu sổ ngân hàng (Hộp tệp AI): xem trước / ghi một lô, xem trước /
 * hoàn tác một lô, danh sách lô. Mỗi action: guard phát hành module `hop-tep-ai` → chủ AI (admin đang hoạt động) →
 * module `cong-no-vt` đã phát hành. Ghi đi qua `bank-payment-write-service.ts` (LedgerService, khóa NCC, mã xem trước
 * do máy chủ tính lại). Trả `ActionResult` (không ném).
 */

import { z } from "zod";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { isModuleReleased } from "@/lib/acl/module-availability";
import { requireAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { runInboxAction, toItemId, type ActionResult } from "../inbox-action-support";
import { loadBankPaymentBatches, overrideNamesOf, type BankPaymentBatchView } from "./bank-payment-batch-list";

type OverrideNames = Awaited<ReturnType<typeof overrideNamesOf>>;
import { buildUndoPlan, buildWritePlan, type UndoPlan, type WritePlan } from "./bank-payment-plan";
import { MAX_BATCH_ROWS, UNDO_WARNING_CODES, WARNING_CODES } from "./bank-payment-plan-pure";
import { commitUndoPlan, commitWritePlan } from "./bank-payment-write-service";

const LOG_TAG = "hop-tep-ai/ghi-ngan-hang";
const LEDGER_NOT_RELEASED = "Sổ công nợ vật tư chưa phát hành — chưa ghi được từ sổ ngân hàng";
const TOO_MANY = `Tối đa ${MAX_BATCH_ROWS} dòng một lô`;

const id = z.number().int().positive();
const bankKey = z.string().min(1).max(120);

const selectionsSchema = z.array(z.object({
  bankKey,
  projectId: id.nullable(),
  side: z.enum(["both", "tt", "hd"]),
}).strict()).min(1, "Chọn ít nhất một dòng").max(MAX_BATCH_ROWS, TOO_MANY)
  .refine((rows) => new Set(rows.map((r) => r.bankKey)).size === rows.length, "Một UNC được chọn hai lần");

const writeAckSchema = z.array(z.object({ bankKey, warningCode: z.enum(WARNING_CODES) }).strict()).max(MAX_BATCH_ROWS * WARNING_CODES.length);
const undoAckSchema = z.array(z.object({ bankKey, warningCode: z.enum(UNDO_WARNING_CODES) }).strict()).max(50);
const overrideSchema = z.array(z.object({ supplierId: id, projectId: id, periodId: id }).strict()).max(500);

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
  return r.data;
}

async function requireLedgerReleased(): Promise<void> {
  if (!(await isModuleReleased("cong-no-vt"))) throw new Error(LEDGER_NOT_RELEASED);
}

/** Xem trước ghi: dòng sẽ ghi, dòng bị chặn, cảnh báo, kỳ đã ký phải ghi đè, mã xem trước. Không ghi gì. */
export async function previewBankPaymentWrite(itemId: number, selections: unknown): Promise<ActionResult<{ plan: WritePlan }>> {
  return runInboxAction(LOG_TAG, async () => {
    const fileId = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    await requireLedgerReleased();
    return { plan: await buildWritePlan(fileId, parse(selectionsSchema, selections), userId) };
  });
}

/** Ghi lô đã xem trước. Mã, xác nhận và danh sách kỳ ghi đè phải khớp đúng bản máy chủ tính lại. */
export async function commitBankPaymentWrite(
  itemId: number, selections: unknown, token: unknown, acknowledged: unknown, overrideLocked: unknown,
): Promise<ActionResult<{ batchId: number; rowCount: number }>> {
  return runInboxAction(LOG_TAG, async () => {
    const fileId = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    await requireLedgerReleased();
    return commitWritePlan({
      itemId: fileId, selections: parse(selectionsSchema, selections), token,
      acknowledged: parse(writeAckSchema, acknowledged), overrideLocked: parse(overrideSchema, overrideLocked), ownerId: userId,
    });
  });
}

/** Xem trước hoàn tác lô: dòng sẽ xóa, dòng chỉ nhả liên kết, dòng đã sửa tay, kỳ đã ký, kỳ tháng được giữ. */
export async function previewBankPaymentUndo(batchId: number): Promise<ActionResult<{ plan: UndoPlan; names: OverrideNames }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    await requireLedgerReleased();
    const plan = await buildUndoPlan(parse(id, batchId));
    return { plan, names: await overrideNamesOf(plan.overrides) };
  });
}

/** Hoàn tác lô đã xem trước. */
export async function undoBankPaymentBatch(
  batchId: number, token: unknown, acknowledged: unknown, overrideLocked: unknown,
): Promise<ActionResult<{ batchId: number; deleted: number; released: number }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    await requireLedgerReleased();
    return commitUndoPlan({
      batchId: parse(id, batchId), token, acknowledged: parse(undoAckSchema, acknowledged),
      overrideLocked: parse(overrideSchema, overrideLocked), ownerId: userId,
    });
  });
}

/** Danh sách lô (mọi tệp), mới nhất trước. */
export async function listBankPaymentBatches(): Promise<ActionResult<{ batches: BankPaymentBatchView[] }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    await requireLedgerReleased();
    return { batches: await loadBankPaymentBatches() };
  });
}
