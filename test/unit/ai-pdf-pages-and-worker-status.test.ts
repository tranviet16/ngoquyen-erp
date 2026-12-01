import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { countPdfPages, firstPdfPages, PDF_UNREADABLE } from "@/lib/ai-spool/pdf-pages";
import { interpretWorkerStatus } from "@/lib/ai-spool/worker-status";
import { syntheticPdf } from "@/scripts/ai-worker/probe-ai-worker.mjs";

async function pdfWithPages(n: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < n; i++) doc.addPage([200, 200]);
  return Buffer.from(await doc.save());
}

describe("pdf-pages", () => {
  it("đếm trang", async () => {
    expect(await countPdfPages(await pdfWithPages(1))).toBe(1);
    expect(await countPdfPages(await pdfWithPages(11))).toBe(11);
    expect(await countPdfPages(syntheticPdf(["HOA DON"]))).toBe(1);
  });

  it("cắt N trang đầu; tệp đã đủ ngắn thì trả nguyên bản", async () => {
    const long = await pdfWithPages(12);
    const cut = await firstPdfPages(long, 5);
    expect(await countPdfPages(cut)).toBe(5);
    const short = await pdfWithPages(3);
    expect(await firstPdfPages(short, 5)).toBe(short);
  });

  it("PDF hỏng → câu báo cố định", async () => {
    await expect(countPdfPages(Buffer.from("%PDF-1.7\nkhông phải pdf"))).rejects.toThrow(PDF_UNREADABLE);
    await expect(firstPdfPages(Buffer.from("rác"), 5)).rejects.toThrow(PDF_UNREADABLE);
  });
});

describe("interpretWorkerStatus", () => {
  const now = new Date("2026-12-01T05:00:00Z");
  const status = (over: Record<string, unknown>) => JSON.stringify({ at: now.toISOString(), state: "idle", pausedUntil: null, queueLength: 0, ...over });

  it("rảnh / đang chạy → không có banner", () => {
    expect(interpretWorkerStatus(status({}), now)).toEqual({ kind: "ok", message: null, queueLength: 0 });
    expect(interpretWorkerStatus(status({ state: "running", queueLength: 3 }), now)).toMatchObject({ kind: "ok", queueLength: 3 });
  });

  it("tạm dừng vì đăng nhập / giới hạn → báo 'AI tạm dừng', lượt không bị trừ", () => {
    const until = new Date(now.getTime() + 30 * 60_000).toISOString();
    const auth = interpretWorkerStatus(status({ state: "paused_auth", pausedUntil: until }), now);
    expect(auth.kind).toBe("paused");
    expect(auth.message).toMatch(/^AI tạm dừng: máy đọc mất đăng nhập/);
    expect(auth.message).toMatch(/không bị trừ/);
    expect(interpretWorkerStatus(status({ state: "paused_limit", pausedUntil: until }), now).message).toMatch(/giới hạn sử dụng/);
    expect(interpretWorkerStatus(status({ state: "paused_version" }), now).message).toMatch(/phiên bản/);
  });

  it("quá 7 phút không có nhịp tim → không chạy", () => {
    const old = new Date(now.getTime() - 8 * 60_000).toISOString();
    expect(interpretWorkerStatus(status({ at: old }), now).kind).toBe("dead");
    const recent = new Date(now.getTime() - 6 * 60_000).toISOString();
    expect(interpretWorkerStatus(status({ at: recent }), now).kind).toBe("ok");
  });

  it("đồng hồ lệch quá 2 phút, tệp thiếu / hỏng → không rõ, không ném", () => {
    const future = new Date(now.getTime() + 3 * 60_000).toISOString();
    expect(interpretWorkerStatus(status({ at: future }), now).kind).toBe("unknown");
    expect(interpretWorkerStatus(status({ at: new Date(now.getTime() + 60_000).toISOString() }), now).kind).toBe("ok");
    expect(interpretWorkerStatus(null, now).kind).toBe("unknown");
    expect(interpretWorkerStatus("{", now).kind).toBe("unknown");
    expect(interpretWorkerStatus(status({ state: "dancing" }), now).kind).toBe("unknown");
  });
});
