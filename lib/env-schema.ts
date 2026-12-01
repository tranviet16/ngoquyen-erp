import { z } from "zod";

/**
 * Biến môi trường của app (parse một lần khi khởi động, ở `lib/env.ts`). Tách riêng để test được việc parse
 * mà không phụ thuộc môi trường đang chạy.
 *
 * Khóa tùy chọn (`ANTHROPIC_API_KEY`): thiếu, hoặc chuỗi rỗng / toàn khoảng trắng (compose truyền
 * `${ANTHROPIC_API_KEY:-}` khi tệp env không có) đều coi như KHÔNG có — app vẫn khởi động, chỉ tính năng
 * cần khóa bị tắt. Khóa không bao giờ có tiền tố `NEXT_PUBLIC_` và không bao giờ được ghi log.
 */
const optionalSecret = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

/** Chuỗi tùy chọn: rỗng / toàn khoảng trắng coi như không có. */
const optionalText = optionalSecret;

export const AI_READ_MODES = ["off", "cli", "api"] as const;
export type AiReadMode = (typeof AI_READ_MODES)[number];

/**
 * `AI_READ_MODE`: giá trị lạ (kể cả sai hoa thường như `CLI`) hoặc rỗng → `off` kèm cảnh báo trong log. Không
 * bao giờ làm hỏng khởi động: một lỗi gõ ở tệp env không được kéo sập cả ERP.
 */
const aiReadMode = z
  .string()
  .optional()
  .transform((v): AiReadMode => {
    const value = v?.trim() ?? "";
    if ((AI_READ_MODES as readonly string[]).includes(value)) return value as AiReadMode;
    if (value) console.warn(`[env] AI_READ_MODE không hợp lệ (${JSON.stringify(value.slice(0, 20))}) — coi như "off"`);
    return "off";
  });

export const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  BETTER_AUTH_SECRET: z
    .string()
    .min(16, "BETTER_AUTH_SECRET must be at least 16 characters"),
  BETTER_AUTH_URL: z.string().url("BETTER_AUTH_URL must be a valid URL"),
  NEXT_PUBLIC_BETTER_AUTH_URL: z
    .string()
    .url("NEXT_PUBLIC_BETTER_AUTH_URL must be a valid URL")
    .optional(),
  TRUSTED_ORIGINS: z.string().optional(),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  /** Khóa Claude API cho "Nhập hóa đơn từ PDF". Không có → nút tải PDF bị tắt, phần còn lại chạy bình thường. */
  ANTHROPIC_API_KEY: optionalSecret,
  /** Cách AI đọc tệp: `off` (tắt, vẫn tải lên được), `cli` (máy đọc Claude Code CLI qua thư mục spool), `api` (SDK, chỉ hóa đơn). */
  AI_READ_MODE: aiReadMode,
  /** User duy nhất được cho AI đọc và xác nhận đề xuất; phải là admin đang hoạt động (kiểm mỗi lần dùng). */
  AI_OWNER_USER_ID: optionalText,
  /** Thư mục spool chung với máy đọc (trong container: `/data/ai-spool`). Thiếu thì chế độ `cli` không dùng được. */
  AI_SPOOL_DIR: optionalText,
});

export type AppEnv = z.output<typeof envSchema>;
