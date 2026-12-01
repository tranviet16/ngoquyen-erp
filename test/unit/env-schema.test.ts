import { describe, expect, it, vi } from "vitest";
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

describe("envSchema — biến AI không bao giờ làm hỏng khởi động", () => {
  it("không có biến nào: AI tắt, chủ và spool là undefined", () => {
    const env = envSchema.parse(BASE);
    expect(env.AI_READ_MODE).toBe("off");
    expect(env.AI_OWNER_USER_ID).toBeUndefined();
    expect(env.AI_SPOOL_DIR).toBeUndefined();
  });

  it.each(["", "  ", "CLI", "on", "true", "api "])("AI_READ_MODE=%j lạ hoặc rỗng → off", (value) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const expected = value.trim() === "api" ? "api" : "off";
    expect(envSchema.parse({ ...BASE, AI_READ_MODE: value }).AI_READ_MODE).toBe(expected);
  });

  it.each(["off", "cli", "api"])("AI_READ_MODE=%s giữ nguyên", (value) => {
    expect(envSchema.parse({ ...BASE, AI_READ_MODE: value }).AI_READ_MODE).toBe(value);
  });

  it("chủ và spool rỗng coi như không có; có giá trị thì bỏ khoảng trắng", () => {
    expect(envSchema.parse({ ...BASE, AI_OWNER_USER_ID: " ", AI_SPOOL_DIR: "" })).toMatchObject({ AI_OWNER_USER_ID: undefined, AI_SPOOL_DIR: undefined });
    expect(envSchema.parse({ ...BASE, AI_OWNER_USER_ID: " u1 ", AI_SPOOL_DIR: "/data/ai-spool" })).toMatchObject({ AI_OWNER_USER_ID: "u1", AI_SPOOL_DIR: "/data/ai-spool" });
  });
});
