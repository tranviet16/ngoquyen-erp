/**
 * Khóa Claude API của tính năng "Nhập hóa đơn từ PDF" (tùy chọn, xem `lib/env-schema.ts`). Tách thành hàm để
 * test bật / tắt được mà không phải nạp lại `env`. Chỉ chạy ở server; khóa không bao giờ ra client.
 */

import "server-only";
import { env } from "@/lib/env";

export const invoiceAiApiKey = (): string | undefined => env.ANTHROPIC_API_KEY;

export const isInvoiceAiConfigured = (): boolean => Boolean(invoiceAiApiKey());
