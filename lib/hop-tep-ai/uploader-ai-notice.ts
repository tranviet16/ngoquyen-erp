/**
 * Dải báo cho khung nhìn người tải của Hộp tệp AI. Người tải chỉ thấy tệp của mình và trạng thái "Chờ xử lý";
 * nếu AI đang tắt hoặc chưa có tài khoản chủ AI thì không ai đọc được tệp, nên phải nói thẳng điều đó.
 * Admin không phải chủ AI cũng chỉ thấy khung nhìn người tải, nên thêm một câu giải thích vì sao.
 */

export const UPLOADER_AI_OFF = "AI đọc tệp đang tắt. Tệp bạn tải lên được giữ lại, chưa ai đọc.";
export const UPLOADER_NO_OWNER = "Chưa đặt tài khoản chủ AI, nên chưa ai cho AI đọc tệp được.";
export const ADMIN_NOT_OWNER = "Bạn không phải tài khoản chủ AI (AI_OWNER_USER_ID) nên chỉ thấy tệp mình tải lên.";
export const ADMIN_SETUP_HINT = "Cách bật AI: docs/operations/ai-worker.md.";

export interface UploaderAiNoticeInput {
  /** `inboxReadDisabledReason()`: khác null khi hộp tệp không đọc được bằng AI (tắt, chế độ api, thiếu spool). */
  readReason: string | null;
  /** `AI_OWNER_USER_ID` có đặt và là admin đang hoạt động. */
  ownerConfigured: boolean;
  /** Người xem là admin (admin không phải chủ AI vẫn chỉ thấy khung nhìn người tải). */
  isAdmin: boolean;
}

/** Câu báo cho người tải; null khi AI đọc được và người xem là nhân viên thường (khi đó "Chờ xử lý" là đúng). */
export function uploaderAiNotice({ readReason, ownerConfigured, isAdmin }: UploaderAiNoticeInput): string | null {
  const parts: string[] = [];
  if (readReason !== null) parts.push(UPLOADER_AI_OFF);
  else if (!ownerConfigured) parts.push(UPLOADER_NO_OWNER);
  if (isAdmin) {
    parts.push(ADMIN_NOT_OWNER);
    if (readReason !== null || !ownerConfigured) parts.push(ADMIN_SETUP_HINT);
  }
  return parts.length > 0 ? parts.join(" ") : null;
}
