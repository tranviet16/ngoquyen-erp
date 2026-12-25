/**
 * Integration test: báo sớm phiếu giao hàng có ở nhiều tệp (Postgres tạm, kho tệp và spool thật, ACL thật, phiên giả lập).
 *  - hai tệp cùng chờ duyệt, phiếu đã ghi, phiếu bị bỏ qua, phiếu được sửa ngày lúc ghi: báo ở danh sách và trang duyệt;
 *  - dòng đã xóa khỏi sổ và tệp bỏ khi chưa ghi thì không báo nữa; tệp đã ghi rồi bỏ thì vẫn báo;
 *  - chỉ để báo: không chặn ghi, và nhân viên không thấy.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-cross-file-${process.pid}`;
  process.env.UPLOAD_DIR = `${base}/uploads`;
  process.env.AI_SPOOL_DIR = `${base}/spool`;
  return { base, spool: `${base}/spool` };
});

import { authMock, clearSession } from "@/test/helpers/session-mock";
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T extends (...args: unknown[]) => unknown>(fn: T): T => fn,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/notification/sse-emitter", () => ({ broadcastToUser: vi.fn() }));

import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { getDeliveryReview } from "@/lib/hop-tep-ai/delivery-review-data";
import type { StoredSlip } from "@/lib/hop-tep-ai/extract/delivery-extract-schema";
import { discardInboxItem, listInboxItems } from "@/lib/hop-tep-ai/inbox-service";
import { softDeleteDelivery } from "@/lib/vat-tu-ncc/delivery-service";
import {
  commitReviewed, extractedFile, filePayload, payloadLine, payloadSlip, readResult, readSlip, seedItems, type Catalog, type PayloadSlip,
} from "@/test/helpers/delivery-slip-world";
import { OWNER, STAFF, as, seedInboxWorld, type InboxWorld } from "@/test/helpers/hop-tep-ai-world";

const DAY = "2026-12-03";

describe("Hộp tệp AI — báo sớm phiếu có ở nhiều tệp (integration)", () => {
  let w: InboxWorld;
  let c: Catalog;
  beforeEach(async () => {
    clearSession();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(join(h.spool, "queue"), { recursive: true });
    await truncateAll();
    w = await seedInboxWorld();
    c = await seedItems();
    as(OWNER);
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  /** Tệp chờ duyệt với các phiếu này; phiếu không nêu gì là 4 m3 cát, số 0071. */
  const read = (...slips: Partial<StoredSlip>[]) => extractedFile(h.spool, w, readResult(slips.map((s) => readSlip({ date: DAY, ...s }))));
  const slip = (no: number, slipNumber: string | null, date = DAY): PayloadSlip =>
    payloadSlip({ no, supplierId: w.s1, projectId: w.p1, date, slipNumber, lines: [payloadLine(date, c.sand, 4)] });
  async function record(id: number, slips: PayloadSlip[], skipped: number[] = []) {
    const res = await commitReviewed(id, filePayload(slips, { skipped }));
    if (!res.ok || !res.committed) throw new Error(`Không ghi được: ${JSON.stringify(res)}`);
    return res.slips.flatMap((s) => s.deliveryIds);
  }
  /** Câu ở danh sách tệp của chủ. */
  async function listed(id: number) {
    const listing = await listInboxItems();
    if (listing.view !== "owner") throw new Error("Phải là danh sách của chủ");
    return listing.items.find((i) => i.id === id)!.repeatedSlips;
  }
  const hints = async (id: number) => (await getDeliveryReview(id))!.crossFileHints;

  it("hai tệp cùng chờ duyệt, phiếu xếp thành nhóm khác: cả hai bên đều báo; ghi bên này không bị chặn", async () => {
    const a = await read({ slipNumber: "0071" }, { slipNumber: "0072" });
    const b = await read({ slipNumber: "0073" }, { slipNumber: "Số 72" }, { slipNumber: "0074" });
    expect(await listed(a)).toBe(`Có thể trùng: phiếu 2 đang chờ ở #${b}`);
    expect(await listed(b)).toBe(`Có thể trùng: phiếu 2 đang chờ ở #${a}`);
    expect(await hints(a)).toEqual([{
      no: 2, state: "waiting", by: "number", fileId: b, filename: "phieu-giao.png", openable: true, otherNo: 2,
      slipNumber: "Số 72", date: DAY, readDate: null, ledger: null,
    }]);

    // Chỉ để báo: phép kiểm lúc ghi không đổi.
    await record(a, [slip(1, "0071"), slip(2, "0072")]);
    expect(await listed(a)).toBeNull();
    expect(await listed(b)).toBe(`Có thể trùng: phiếu 2 đã ghi ở #${a}`);
  });

  it("phiếu đã ghi và phiếu bị bỏ qua ở tệp kia được nêu riêng; dòng bị xóa khỏi sổ thì thôi báo phiếu đã ghi", async () => {
    const a = await read({ slipNumber: "0071" }, { slipNumber: "0072" }, { slipNumber: "0073" });
    const [rowId] = await record(a, [slip(1, "0071")], [2, 3]);
    const b = await read({ slipNumber: "0073" }, { slipNumber: "0071" });
    expect(await listed(b)).toBe(`Có thể trùng: phiếu 2 đã ghi ở #${a}; phiếu 1 đã bỏ qua ở #${a}`);
    expect(await hints(b)).toMatchObject([
      { no: 1, state: "skipped", otherNo: 3, slipNumber: "0073", ledger: null },
      { no: 2, state: "recorded", otherNo: 1, slipNumber: "0071", ledger: { totalLines: 1, liveLines: 1 } },
    ]);

    await softDeleteDelivery(rowId, w.s1);
    expect(await listed(b)).toBe(`Có thể trùng: phiếu 1 đã bỏ qua ở #${a}`);
  });

  it("phiếu không số được sửa ngày lúc ghi: vẫn báo, kèm ngày đã ghi và ngày AI đọc", async () => {
    const a = await read({ slipNumber: null });
    await record(a, [slip(1, null, "2026-12-09")]);
    const b = await read({ slipNumber: null });
    expect(await listed(b)).toBe(`Có thể trùng: đã ghi ở #${a}`);
    expect(await hints(b)).toMatchObject([{ state: "recorded", by: "content", otherNo: null, date: "2026-12-09", readDate: DAY }]);
  });

  it("tệp bỏ khi chưa ghi không còn được nêu; tệp đã ghi rồi bỏ vẫn được nêu nhưng không mở được", async () => {
    const a = await read({ slipNumber: "0071" });
    const b = await read({ slipNumber: "0071" });
    expect(await listed(b)).toBe(`Có thể trùng: đang chờ ở #${a}`);
    expect(await discardInboxItem(a)).toMatchObject({ ok: true });
    expect(await listed(b)).toBeNull();

    await record(b, [slip(1, "0071")]);
    expect(await discardInboxItem(b)).toMatchObject({ ok: true });
    const d = await read({ slipNumber: "0071" });
    expect(await listed(d)).toBe(`Có thể trùng: đã ghi ở #${b}`);
    expect(await hints(d)).toMatchObject([{ fileId: b, openable: false }]);
  });

  it("nhân viên không thấy câu báo trùng, kể cả ở tệp của chính mình", async () => {
    await read({ slipNumber: "0071" });
    await read({ slipNumber: "0071" });
    as(STAFF);
    const listing = await listInboxItems();
    expect(listing).toMatchObject({ view: "uploader", items: [{ status: "extracted" }, { status: "extracted" }] });
    for (const item of listing.items) expect(Object.keys(item).sort()).toEqual(["createdAt", "filename", "id", "status"]);
  });

  it("kết quả đọc không đúng dạng không làm hỏng danh sách", async () => {
    const a = await read({ slipNumber: "0071" });
    const b = await read({ slipNumber: "0071" });
    await prisma.aiInboxFile.update({ where: { id: a }, data: { extraction: { hong: true } } });
    expect(await listed(a)).toBeNull();
    expect(await listed(b)).toBeNull();
  });
});
