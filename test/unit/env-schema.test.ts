import { describe, expect, it } from "vitest";
import { envSchema } from "@/lib/env-schema";

const BASE = {
  DATABASE_URL: "postgresql://u@127.0.0.1:5432/db",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
};

describe("envSchema — ANTHROPIC_API_KEY tùy chọn", () => {
  it("không có khóa: app vẫn khởi động, khóa là undefined", () => {
    const env = envSchema.parse(BASE);
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it.each(["", "   "])("chuỗi rỗng %j (compose truyền ${VAR:-}) coi như không có", (value) => {
    expect(envSchema.parse({ ...BASE, ANTHROPIC_API_KEY: value }).ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("có giá trị: giữ nguyên (bỏ khoảng trắng hai đầu)", () => {
    expect(envSchema.parse({ ...BASE, ANTHROPIC_API_KEY: " test-key-value " }).ANTHROPIC_API_KEY).toBe("test-key-value");
  });
});
