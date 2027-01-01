"use client";

import { useAskBeforeSaveDialog } from "./use-ask-before-save-dialog";

/** Hộp hỏi "nhập trùng khoản đã ghi từ sổ ngân hàng" (`createBankRepeatConfirm`). */
export const useBankRepeatDialog = () =>
  useAskBeforeSaveDialog({ title: "Khoản này có thể đã ghi từ sổ ngân hàng", confirmLabel: "Là khoản khác, vẫn lưu" });
