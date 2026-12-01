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
});

export type AppEnv = z.output<typeof envSchema>;
