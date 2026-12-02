/** Khung bàn giao: thứ tự các bước, từ chối trước lần ghi đầu, audit bù khi lỗi sau lần ghi đầu. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const calls: string[] = [];
  const tx = {
    $queryRaw: vi.fn(),
    aiInboxFile: { update: vi.fn() },
  };
  return {
    calls, tx,
    writeAuditLog: vi.fn(async () => {}),
    userContext: [] as string[],
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({
  prisma: { $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>, opts: unknown) => { h.calls.push(`tx:${JSON.stringify(opts)}`); return fn(h.tx); }) },
}));
vi.mock("@/lib/audit", () => ({ writeAuditLog: h.writeAuditLog }));
vi.mock("@/lib/async-context", () => ({
  withUserContext: (userId: string, fn: () => unknown) => {
    h.userContext.push(userId);
    return fn();
  },
}));

import { HANDOFF_STALE, ITEM_GONE, withInboxHandoff } from "../handoff-tx";

const row = (over: Record<string, unknown> = {}) => ({
  id: 7, status: "proposed", handoff: null, handoffKind: null, confirmed: null, uploaderId: "u1",
  storedPath: "ai-inbox/x.pdf", filename: "x.pdf", mimeType: "application/pdf", sizeBytes: 10, ...over,
});
const args = { itemId: 7, ownerId: "owner", expect: ["proposed"] as const, kind: "invoice_pdf" as const, confirmed: { docType: "invoice", projectId: 3 } };

beforeEach(() => {
  h.calls.length = 0;
  h.userContext.length = 0;
  vi.clearAllMocks();
  h.tx.$queryRaw.mockImplementation(async () => {
    h.calls.push("lock");
    return [row()];
  });
  h.tx.aiInboxFile.update.mockImplementation(async (a: { data: Record<string, unknown> }) => {
    h.calls.push(`update:${Object.keys(a.data).sort().join(",")}`);
    return {};
  });
});

describe("withInboxHandoff", () => {
  it("khóa dòng → lệnh ghi đầu là đổi handed_off (kèm confirmed) → fn → ghi id vào handoff; chạy dưới tài khoản chủ, timeout 60 giây", async () => {
    const ids = await withInboxHandoff(args, async (_tx, locked) => {
      h.calls.push(`fn:${locked.id}`);
      return { invoicePdfId: 55 };
    });
    expect(ids).toEqual({ invoicePdfId: 55 });
    expect(h.calls).toEqual([
      'tx:{"timeout":60000,"maxWait":10000}',
      "lock",
      "update:confirmed,confirmedAt,confirmedById,handoff,handoffKind,status",
      "fn:7",
      "update:handoff",
    ]);
    const first = h.tx.aiInboxFile.update.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(first.data).toMatchObject({ status: "handed_off", handoffKind: "invoice_pdf", handoff: { kind: "invoice_pdf", pending: true }, confirmedById: "owner" });
    const last = h.tx.aiInboxFile.update.mock.calls[1][0] as { data: Record<string, unknown> };
    expect(last.data).toEqual({ handoff: { kind: "invoice_pdf", invoicePdfId: 55 } });
    expect(h.userContext).toEqual(["owner"]);
    expect(h.writeAuditLog).not.toHaveBeenCalled();
  });

  it.each([
    ["sai trạng thái", row({ status: "handed_off" }), HANDOFF_STALE],
    ["đã có handoff", row({ handoff: { kind: "summary_only" } }), HANDOFF_STALE],
  ])("%s → từ chối trước lần ghi đầu, không audit bù", async (_name, locked, message) => {
    h.tx.$queryRaw.mockResolvedValueOnce([locked]);
    const fn = vi.fn();
    await expect(withInboxHandoff(args, fn)).rejects.toThrow(message);
    expect(h.tx.aiInboxFile.update).not.toHaveBeenCalled();
    expect(fn).not.toHaveBeenCalled();
    expect(h.writeAuditLog).not.toHaveBeenCalled();
  });

  it("dòng không còn → ITEM_GONE", async () => {
    h.tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(withInboxHandoff(args, vi.fn())).rejects.toThrow(ITEM_GONE);
  });

  it("fn lỗi sau lần ghi đầu → ném lại và ghi audit bù commit_failed", async () => {
    await expect(withInboxHandoff(args, async () => { throw new Error("PDF vừa bị bỏ"); })).rejects.toThrow("PDF vừa bị bỏ");
    expect(h.writeAuditLog).toHaveBeenCalledWith({
      tableName: "AiInboxFile", recordId: "7", action: "commit_failed", userId: "owner", after: { reason: "PDF vừa bị bỏ" },
    });
  });
});
