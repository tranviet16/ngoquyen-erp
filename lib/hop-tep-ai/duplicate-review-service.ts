"use server";

/**
 * Các lệnh của trang «Rà soát trùng»: xác nhận một nhóm phiếu, xác nhận hàng loạt các nhóm chắc chắn, xét lại một quyết định,
 * đánh dấu ảnh «Đã kiểm tra và duyệt». Tất cả chỉ dành cho chủ.
 *
 * Trả `ActionResult` (không ném) để lý do từ chối hiện được ở production.
 */

import { revalidatePath } from "next/cache";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { requireAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { MaterialScopeError } from "@/lib/vat-tu-ncc/pair-scope";
import { revalidateDeliveryViews } from "@/lib/vat-tu-ncc/delivery-lines-tx";
import { applyDuplicateVerdict, CHOICE_INVALID, confirmCertainGroup, type VerdictOutcome } from "./duplicate-review-apply";
import { closeCopiedFiles, revokeDecision } from "./duplicate-review-close";
import { markPhotosChecked, PHOTO_NOT_READY, unmarkPhotoChecked } from "./duplicate-review-data";
import { certainGroupsSchema, duplicateVerdictSchema } from "./duplicate-review-schema";
import { itemErrorMessage, runInboxAction, toItemId, type ActionResult } from "./inbox-action-support";
import { DUPLICATE_REVIEW_PATH } from "./inbox-types";

const LOG_TAG = "hop-tep-ai-ra-soat-trung";
/** Số ảnh đánh dấu một lần. */
const MAX_MARKED = 1000;


/** Trang danh sách, trang rà soát và mọi trang tệp đều nêu tình trạng của phiếu ở tệp khác. */
const revalidateAll = () => {
  revalidatePath("/hop-tep-ai", "layout");
  revalidatePath(DUPLICATE_REVIEW_PATH);
};

const reasonOf = (err: unknown): string =>
  err instanceof MaterialScopeError ? err.message : itemErrorMessage(err, "Lỗi hệ thống — thử lại hoặc liên hệ quản trị");

export type VerdictResult = Omit<VerdictOutcome, "supplierIds"> & {
  /** Tệp vừa tự đóng vì mọi phiếu của nó đã có trong sổ từ tệp khác. */
  closed: number[];
};

export async function decideDuplicateGroup(input: unknown): Promise<ActionResult<VerdictResult>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const parsed = duplicateVerdictSchema.safeParse(input);
    if (!parsed.success) throw new Error(CHOICE_INVALID);
    const { supplierIds, ...outcome } = await applyDuplicateVerdict(userId, parsed.data, reasonOf);
    const closed = await closeCopiedFiles(userId);
    revalidateAll();
    for (const supplierId of supplierIds) {
      revalidateDeliveryViews(supplierId);
      revalidatePath(`/vat-tu-ncc/${supplierId}`, "layout");
    }
    return { ...outcome, closed };
  });
}

/** Mỗi nhóm một transaction: nhóm vừa thay đổi thì bị bỏ ra, các nhóm khác vẫn được xác nhận. */
export async function confirmCertainGroups(input: unknown): Promise<ActionResult<{ confirmed: number; failed: string[]; closed: number[] }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const parsed = certainGroupsSchema.safeParse(input);
    if (!parsed.success) throw new Error(CHOICE_INVALID);
    const failed: string[] = [];
    for (const group of parsed.data) {
      try {
        await confirmCertainGroup(userId, group);
      } catch (err) {
        failed.push(reasonOf(err));
      }
    }
    const closed = await closeCopiedFiles(userId);
    revalidateAll();
    return { confirmed: parsed.data.length - failed.length, failed, closed };
  });
}

export async function reviewDecisionAgain(decisionId: number): Promise<ActionResult<{ reopened: number[] }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    const { reopened } = await revokeDecision(userId, toItemId(decisionId));
    revalidateAll();
    return { reopened };
  });
}

export async function markChecked(fileIds: number[], acknowledged: boolean): Promise<ActionResult<{ checked: number[]; refused: number[] }>> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    if (!Array.isArray(fileIds) || fileIds.length === 0 || fileIds.length > MAX_MARKED) throw new Error("Chưa chọn ảnh");
    const result = await markPhotosChecked(userId, [...new Set(fileIds.map((id) => toItemId(id)))], { acknowledged: acknowledged === true });
    if (result.checked.length === 0) throw new Error(PHOTO_NOT_READY);
    revalidateAll();
    return result;
  });
}

export async function unmarkChecked(fileId: number): Promise<ActionResult> {
  return runInboxAction(LOG_TAG, async () => {
    const { userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" });
    await requireAiOwner(userId);
    await unmarkPhotoChecked(userId, toItemId(fileId));
    revalidateAll();
    return {};
  });
}
