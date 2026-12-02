import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: h.findUnique } } }));

import { env } from "@/lib/env";
import { AI_OFF_MESSAGE, isAiOwner, NOT_OWNER_MESSAGE, requireAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { NOT_CONFIGURED } from "@/lib/ai-spool/spool-paths";
import { AI_MESSAGES } from "@/lib/du-an/dt-hd-tt/invoice-pdf/ai-messages";
import { invoiceReadMode } from "@/lib/du-an/dt-hd-tt/invoice-pdf/ai-config";

describe("chủ doanh nghiệp (AI_OWNER_USER_ID)", () => {
  beforeEach(() => {
    env.AI_OWNER_USER_ID = "owner-1";
    h.findUnique.mockReset().mockResolvedValue({ role: "admin", isActive: true });
  });

  it("đúng tài khoản, admin, đang hoạt động → là chủ", async () => {
    expect(await isAiOwner("owner-1")).toBe(true);
    await expect(requireAiOwner("owner-1")).resolves.toBeUndefined();
  });

  it("thiếu cấu hình → không ai là chủ (kể cả admin khác)", async () => {
    env.AI_OWNER_USER_ID = undefined;
    expect(await isAiOwner("owner-1")).toBe(false);
    expect(h.findUnique).not.toHaveBeenCalled();
  });

  it("người khác, kể cả admin, không phải chủ", async () => {
    expect(await isAiOwner("admin-2")).toBe(false);
    await expect(requireAiOwner("admin-2")).rejects.toThrow(NOT_OWNER_MESSAGE);
  });

  it.each([
    ["không còn tồn tại", null],
    ["không còn là admin", { role: "viewer", isActive: true }],
    ["đã bị vô hiệu hóa", { role: "admin", isActive: false }],
  ])("tài khoản chủ %s → từ chối", async (_label, user) => {
    h.findUnique.mockResolvedValue(user);
    expect(await isAiOwner("owner-1")).toBe(false);
  });
});

describe("invoiceReadMode", () => {
  beforeEach(() => {
    env.ANTHROPIC_API_KEY = "test-key";
  });

  it("off → không đọc được, câu báo AI tắt", () => {
    env.AI_READ_MODE = "off";
    expect(invoiceReadMode()).toEqual({ mode: "off", disabledReason: AI_OFF_MESSAGE });
  });

  it("api cần khóa", () => {
    env.AI_READ_MODE = "api";
    expect(invoiceReadMode()).toEqual({ mode: "api", disabledReason: null });
    env.ANTHROPIC_API_KEY = undefined;
    expect(invoiceReadMode()).toEqual({ mode: "api", disabledReason: AI_MESSAGES.notConfigured });
  });

  it("cli cần thư mục spool (test unit không đặt AI_SPOOL_DIR)", () => {
    env.AI_READ_MODE = "cli";
    expect(invoiceReadMode()).toEqual({ mode: "cli", disabledReason: NOT_CONFIGURED });
  });
});
