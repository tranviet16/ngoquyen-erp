/**
 * Ghi vào kỳ khoá (kỳ NCC đã ký, giai đoạn chuyển đổi): máy chủ từ chối lần đầu, admin được hỏi xác nhận rồi ghi lại với cờ
 * `overrideLocked` (server kiểm admin, ghi thay đổi vào công nợ và đông cứng lại kỳ đã ký).
 */

interface Outcome {
  ok: boolean;
  code?: string;
  message?: string;
}

/** Lỗi khoá kỳ mà admin được phép xác nhận để vẫn thêm / sửa / xoá. */
export const isLockedRefusal = (r: Outcome): boolean => !r.ok && (r.code === "signed_period" || r.code === "cutover_locked");

export const LOCK_CONFIRM_TAIL =
  "Công nợ, báo cáo và bảng đối chiếu đã ký của kỳ này và các kỳ sau sẽ được cập nhật theo " +
  "(có ghi lại người sửa).";

export async function saveWithLockConfirm<R extends Outcome>(
  save: (overrideLocked: boolean) => Promise<R>,
  canOverrideLocked: boolean,
  verb: "thêm" | "sửa",
  noun = "phiếu",
): Promise<R | { ok: false; message: string }> {
  const first = await save(false);
  if (!canOverrideLocked || !isLockedRefusal(first)) return first;
  const ok = window.confirm(`${first.message}\n\nBạn là admin: vẫn ${verb} ${noun} này? ${LOCK_CONFIRM_TAIL}`);
  return ok ? save(true) : { ok: false, message: `Đã huỷ ${verb} ${noun} trong kỳ khoá.` };
}
