"use server";

/**
 * Server action của lưới phiếu ngày: bọc createDelivery / updateDelivery / softDeleteDelivery
 * (delivery-service.ts) và TRẢ kết quả thay vì ném lỗi.
 *
 * Lý do: ở bản production, React Flight chỉ gửi `digest` của lỗi ném ra từ server action — thông
 * điệp bị ẩn — nên lỗi nghiệp vụ như "Kỳ … đã được NCC ký" hay mốc chuyển đổi (`cutover_locked`)
 * không hiện được trên toast. Lỗi nghiệp vụ (MaterialScopeError, ModuleRequestError, Error thuần
 * của các guard, lỗi zod) được trả nguyên văn; lỗi khác (DB, hạ tầng) được ghi log và trả thông
 * điệp chung để không lộ chi tiết nội bộ (xem action-result.ts).
 *
 * "Điền giá theo báo giá" (delivery-quote-fill.ts) cho phiếu chưa có giá của một cặp: xem trước với quyền đọc, điền với
 * quyền sửa — như sửa đơn giá một phiếu bằng tay.
 */

import { revalidatePath } from "next/cache";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { createDelivery, updateDelivery, softDeleteDelivery, type DeliveryLedgerStatus } from "./delivery-service";
import { runAction, type ActionResult } from "./action-result";
import type { DeliveryInput } from "./schemas";
import type { AutoQuoteChange } from "./auto-quote-sync";
import { revalidateDeliveryViews } from "./delivery-lines-tx";
import {
  applyQuoteFill, previewQuoteFill, type QuoteFillExpectedRow, type QuoteFillOutcome, type QuoteFillPlan, type QuoteFillRange,
} from "./delivery-quote-fill";

export type DeliveryActionResult = ActionResult;
/**
 * Thêm / sửa phiếu còn trả phiếu đã vào công nợ chưa và báo giá tự tạo có đổi không, để lưới báo
 * cho người nhập.
 */
export type DeliverySaveResult = ActionResult<{ ledgerStatus: DeliveryLedgerStatus; quoteChange: AutoQuoteChange }>;

const GENERIC_MESSAGE = "Lỗi hệ thống khi lưu phiếu — thử lại hoặc liên hệ admin.";
const LOG_TAG = "vat-tu-ncc.delivery-actions";

/**
 * `opts.overrideLocked` (thêm / sửa / xoá): admin đã xác nhận thao tác trên phiếu trong kỳ đã ký /
 * kỳ chuyển đổi (lần gọi thứ hai sau khi lần đầu trả `code: "signed_period" | "cutover_locked"`).
 * Server tự kiểm admin.
 */
export async function createDeliveryAction(
  input: DeliveryInput,
  opts?: { overrideLocked?: boolean },
): Promise<DeliverySaveResult> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("vat-tu-ncc", { minLevel: "create", scope: "module" });
    const { ledgerStatus, quoteChange } = await createDelivery(input, { overrideLocked: opts?.overrideLocked === true });
    return { ledgerStatus, quoteChange };
  }, GENERIC_MESSAGE);
}

export async function updateDeliveryAction(
  id: number,
  input: DeliveryInput,
  opts?: { overrideLocked?: boolean },
): Promise<DeliverySaveResult> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("vat-tu-ncc", { minLevel: "edit", scope: "module" });
    const { ledgerStatus, quoteChange } = await updateDelivery(id, input, { overrideLocked: opts?.overrideLocked === true });
    return { ledgerStatus, quoteChange };
  }, GENERIC_MESSAGE);
}

export async function deleteDeliveryAction(
  id: number,
  supplierId: number,
  opts?: { overrideLocked?: boolean },
): Promise<DeliveryActionResult> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("vat-tu-ncc", { minLevel: "edit", scope: "module" });
    await softDeleteDelivery(id, supplierId, { overrideLocked: opts?.overrideLocked === true });
    return {};
  }, GENERIC_MESSAGE);
}

/** Xem trước "Điền giá theo báo giá" của cặp (không ghi). */
export async function previewQuoteFillAction(
  supplierId: number,
  projectId: number,
  range?: QuoteFillRange,
): Promise<ActionResult<{ plan: QuoteFillPlan }>> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("vat-tu-ncc");
    return { plan: await previewQuoteFill(supplierId, projectId, range) };
  }, GENERIC_MESSAGE);
}

/**
 * Điền giá theo báo giá cho phiếu chưa có giá của cặp — đúng các cặp (phiếu, đơn giá) `expected` của bản xem trước;
 * danh sách tính lại dưới khóa khác đi thì không ghi gì và trả bản xem trước mới. Phiếu bỏ qua được trả kèm lý do.
 */
export async function applyQuoteFillAction(
  supplierId: number,
  projectId: number,
  range: QuoteFillRange | undefined,
  expected: QuoteFillExpectedRow[],
): Promise<ActionResult<{ result: QuoteFillOutcome }>> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("vat-tu-ncc", { minLevel: "edit", scope: "module" });
    const result = await applyQuoteFill(supplierId, projectId, range, expected);
    if (result.applied && result.filled > 0) {
      revalidateDeliveryViews(supplierId);
      revalidatePath(`/vat-tu-ncc/${supplierId}/chot-ky`);
    }
    return { result };
  }, GENERIC_MESSAGE);
}
