"use server";

/**
 * Server action của "Đối chiếu chi NCC" (tệp sổ ngân hàng trong Hộp tệp AI). Mỗi action có đúng một guard phát hành
 * module `hop-tep-ai` rồi `requireAiOwner` — chỉ chủ AI. Ghi duy nhất: bản đọc và bàn giao của tệp, quy tắc diễn
 * giải, và bảng gán người nhận; không bao giờ ghi sổ công nợ hay trang Chi tiền Dự án. Trả
 * `ActionResult` (không ném).
 */

import { revalidatePath } from "next/cache";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { requireAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { runInboxAction, toItemId, type ActionResult } from "../inbox-action-support";
import { handOffBankLedger, rereadBankLedger, type BankLedgerHandoff } from "./handoff-bank-ledger";
import { deletePayeeMapping, mappingIdOf, savePayeeMappings } from "./mapping-service";
import { createRules, deleteRule, moveRule, previewRules, ruleIdOf, type RulePreview } from "./rule-service";

const LOG_TAG = "hop-tep-ai/doi-chieu-ngan-hang";

function revalidateItem(itemId: number): void {
  revalidatePath("/hop-tep-ai");
  revalidatePath(`/hop-tep-ai/${itemId}`);
}

/** Mở bảng đối chiếu: đọc cả tệp, kiểm tổng và số dư, lưu bản đọc, tệp sang "Đã chuyển". */
export async function openBankReconciliation(itemId: number): Promise<ActionResult<{ handoff: BankLedgerHandoff }>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const handoff = await handOffBankLedger(id, userId);
    revalidateItem(id);
    return { handoff };
  });
}

/** Đọc lại tệp đã mở (khi bộ đọc được sửa). */
export async function rereadBankLedgerAction(itemId: number): Promise<ActionResult<{ handoff: BankLedgerHandoff }>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const handoff = await rereadBankLedger(id, userId);
    revalidateItem(id);
    return { handoff };
  });
}

/** Xem trước các quy tắc mới (một danh sách) trên mọi tệp sổ ngân hàng đang mở. Không ghi gì. */
export async function previewBankRules(inputs: unknown): Promise<ActionResult<{ preview: RulePreview }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    return { preview: await previewRules(inputs) };
  });
}

/** Lưu các quy tắc đã xem trước (mã xem trước phải còn đúng). */
export async function createBankRules(itemId: number, inputs: unknown, previewToken: unknown): Promise<ActionResult<{ ids: number[] }>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const created = await createRules(inputs, previewToken, userId);
    revalidateItem(id);
    return created;
  });
}

export async function moveBankRule(itemId: number, ruleId: number, direction: "up" | "down"): Promise<ActionResult<{ moved: true }>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    if (direction !== "up" && direction !== "down") throw new Error("Hướng không hợp lệ");
    await moveRule(ruleIdOf(ruleId), direction, userId);
    revalidateItem(id);
    return { moved: true as const };
  });
}

export async function deleteBankRule(itemId: number, ruleId: number): Promise<ActionResult<{ deleted: true }>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    await deleteRule(ruleIdOf(ruleId), userId);
    revalidateItem(id);
    return { deleted: true as const };
  });
}

/** Lưu gán người nhận → NCC / "không phải NCC" (nhiều dòng một lần). Không ghi sổ công nợ. */
export async function saveBankPayeeMappings(itemId: number, entries: unknown): Promise<ActionResult<{ saved: number }>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const saved = await savePayeeMappings(entries, userId);
    revalidateItem(id);
    return saved;
  });
}

export async function deleteBankPayeeMapping(itemId: number, mappingId: number): Promise<ActionResult<{ deleted: true }>> {
  return runInboxAction(LOG_TAG, async () => {
    const id = toItemId(itemId);
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    await deletePayeeMapping(mappingIdOf(mappingId), userId);
    revalidateItem(id);
    return { deleted: true as const };
  });
}
