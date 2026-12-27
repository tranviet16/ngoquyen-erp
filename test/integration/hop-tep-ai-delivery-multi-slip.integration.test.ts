/**
 * Integration test: một ảnh nhiều phiếu giao hàng (Postgres tạm, kho tệp và spool thật, ACL thật, phiên giả lập).
 *  - mỗi phiếu vào đúng NCC, công trình, ngày của nó, cả tệp một transaction và một bàn giao; không phiếu nào mất lặng lẽ;
 *  - cảnh báo trùng với tệp khác, trong cùng ảnh, với dòng nhập tay; tick của phiếu này không che phiếu khác;
 *  - kỳ tháng tự tạo theo thứ tự ngày; hai cách sửa lại (phiếu nằm ngoài kỳ, phiếu ghi nhầm NCC) đưa tiền vào công nợ;
 *  - ghi song song với tệp khác và với nhập tay; tệp lớn nhất ghi xong trong giới hạn transaction.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-multi-slip-${process.pid}`;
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

import { revalidatePath } from "next/cache";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { commitDeliverySlip, listInboxItems, reloadDeliveryReview } from "@/lib/hop-tep-ai/inbox-service";
import type { Classification } from "@/lib/hop-tep-ai/classify-schema";
import { loadRecordedDelivery } from "@/lib/hop-tep-ai/delivery-ledger-state";
import { getDeliveryReview } from "@/lib/hop-tep-ai/delivery-review-data";
import { pickItem, switchSupplier } from "@/lib/hop-tep-ai/delivery-photo-edits";
import { commitPayloadOf, recordedElsewhere, reviewProblems, summedRows, supplierMismatchesOf } from "@/lib/hop-tep-ai/delivery-review-submit";
import { changeSupplier, editSlip, initialReview, reviewCatalogOf, toggleSkip, updateLine } from "@/lib/hop-tep-ai/delivery-slip-state";
import type { StoredSlip } from "@/lib/hop-tep-ai/extract/delivery-extract-schema";
import { getOwnerCard } from "@/lib/hop-tep-ai/inbox-queries";
import { softDeleteMaterialTransaction } from "@/lib/cong-no-vt/material-ledger-service";
import { createDelivery, softDeleteDelivery, updateDelivery } from "@/lib/vat-tu-ncc/delivery-service";
import { commitPeriodClose } from "@/lib/vat-tu-ncc/period-close-service";
import { createReconciliation, softDeleteReconciliation } from "@/lib/vat-tu-ncc/reconciliation-service";
import {
  commitReviewed, extractedFile, filePayload, payloadLine, payloadSlip, readResult, readSlip, seedItems, seedMoreSuppliers, type Catalog, type PayloadSlip,
} from "@/test/helpers/delivery-slip-world";
import { OWNER, STAFF, as, inboxRow, seedInboxWorld, type InboxWorld } from "@/test/helpers/hop-tep-ai-world";

const DEC = "2026-12-03";
const NOV = "2026-11-20";

describe("Hộp tệp AI — một ảnh nhiều phiếu giao hàng (integration)", () => {
  let w: InboxWorld & { s2: number; s3: number };
  let c: Catalog;
  beforeEach(async () => {
    clearSession();
    vi.mocked(revalidatePath).mockClear();
    env.AI_READ_MODE = "cli";
    env.AI_OWNER_USER_ID = OWNER;
    rmSync(h.base, { recursive: true, force: true });
    mkdirSync(join(h.spool, "queue"), { recursive: true });
    await truncateAll();
    w = { ...(await seedInboxWorld()), ...(await seedMoreSuppliers()) };
    c = await seedItems();
    as(OWNER);
  });
  afterAll(async () => {
    rmSync(h.base, { recursive: true, force: true });
    await closeTestDb();
  });

  /** Tệp đã đọc xong với các phiếu này. */
  const read = (slips: Partial<StoredSlip>[], over: Record<string, unknown> = {}, proposal: Partial<Classification> = {}) =>
    extractedFile(h.spool, w, readResult(slips.map((s) => readSlip(s)), over), { proposal });
  /** Phiếu 4 m3 cát ngày 3/12, NCC s1, công trình P1, số 0071 — sửa bằng `over`. */
  const slip = (no: number, over: Partial<PayloadSlip> = {}) =>
    payloadSlip({ no, supplierId: w.s1, projectId: w.p1, date: DEC, slipNumber: "0071", lines: [payloadLine(DEC, c.sand, 4)], ...over });
  const sand = (qty: number, date = DEC, unitPrice: number | null = null) => payloadLine(date, c.sand, qty, unitPrice);

  /** Dòng cát như in trên giấy. */
  const printedSand = (qty: number, date: string | null = null): StoredSlip["lines"][number] =>
    ({ name: "Cát vàng", unit: "m3", qty: String(qty), unitPrice: null, amount: null, note: null, date });

  const commit = (id: number, slips: PayloadSlip[], over: Record<string, unknown> = {}) => commitReviewed(id, filePayload(slips, over));
  /** Đọc rồi ghi ngay một tệp; phải ghi được. Trả id tệp và các id dòng. */
  async function recorded(slips: PayloadSlip[], reads: Partial<StoredSlip>[] = slips.map((s) => ({ slipNumber: s.slipNumber }))) {
    const id = await read(reads);
    const res = await commit(id, slips);
    if (!res.ok || !res.committed) throw new Error(`Không ghi được: ${JSON.stringify(res)}`);
    return { id, slips: res.slips, rowIds: res.slips.flatMap((s) => s.deliveryIds) };
  }
  const keysOf = (res: Awaited<ReturnType<typeof commitDeliverySlip>>) => {
    if (!res.ok || res.committed) throw new Error(`Phải trả cảnh báo trùng: ${JSON.stringify(res)}`);
    return res.duplicates.map((d) => d.key);
  };
  const committed = { ok: true, committed: true };

  const manual = (over: Record<string, unknown> = {}) =>
    createDelivery({ supplierId: w.s1, projectId: w.p1, date: DEC, itemId: c.sand, qty: 4, unit: "m3", ...over });
  const rows = () => prisma.supplierDeliveryDaily.findMany({ where: { deletedAt: null }, orderBy: { id: "asc" } });
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const periods = async (supplierId: number, projectId: number) =>
    (await prisma.supplierReconciliation.findMany({ where: { supplierId, projectId, deletedAt: null }, orderBy: { periodFrom: "asc" } }))
      .map((p) => ({ id: p.id, from: iso(p.periodFrom), to: iso(p.periodTo) }));
  const NOV_PERIOD = { from: "2026-10-27", to: "2026-11-26" };
  const DEC_PERIOD = { from: "2026-11-27", to: "2026-12-26" };
  /** Id dòng phiếu đã có trong công nợ, mỗi dòng một lần. */
  const posted = async (supplierId: number) =>
    (await prisma.ledgerTransaction.findMany({ where: { partyId: supplierId, transactionType: "lay_hang", deletedAt: null } }))
      .map((t) => t.deliveryId!).sort((a, b) => a - b);
  /** Lưu lại dòng y như cũ ở trang phiếu ngày. */
  const resave = async (id: number) => {
    const r = await prisma.supplierDeliveryDaily.findUniqueOrThrow({ where: { id } });
    return updateDelivery(id, {
      supplierId: r.supplierId, projectId: r.projectId!, date: iso(r.date), itemId: r.itemId, qty: Number(r.qty), unit: r.unit,
      unitPrice: r.unitPrice === null ? undefined : Number(r.unitPrice), note: r.note ?? undefined,
    });
  };

  describe("ghi đúng chỗ", () => {
    it("4 phiếu, 3 NCC, 2 công trình, 3 ngày: mỗi dòng đúng NCC, công trình, ngày, số phiếu; một bàn giao", async () => {
      const id = await read([
        { slipNumber: "0071", date: DEC }, { slipNumber: "0072", date: "2026-12-05", supplierName: "Bãi cát Sông Lam", projectText: "Nhà văn hóa" },
        { slipNumber: null, date: DEC, supplierName: "Gạch Đồng Tâm Việt" }, { slipNumber: "0076", date: NOV },
      ]);
      const res = await commit(id, [
        slip(1),
        slip(2, { supplierId: w.s2, projectId: w.p2, date: "2026-12-05", slipNumber: "0072", lines: [sand(6, "2026-12-05")] }),
        slip(3, { supplierId: w.s3, slipNumber: null, lines: [payloadLine(DEC, c.brick, 500), payloadLine(DEC, c.cement, 2)] }),
        slip(4, { date: NOV, slipNumber: "0076", lines: [sand(7, NOV)] }),
      ]);
      expect(res).toMatchObject(committed);
      const byItemId = new Map((await rows()).map((r) => [r.id, r]));
      const row = await inboxRow(id);
      const handoff = row.handoff as unknown as { slips: { no: number; deliveryIds: number[] }[] };
      expect(row).toMatchObject({
        status: "handed_off", handoffKind: "deliveries",
        handoff: { supplierId: w.s1, projectId: w.p1, date: DEC, skipped: [], slips: [
          { no: 1, position: "hàng trên, bên trái", supplierId: w.s1, projectId: w.p1, date: DEC, slipNumber: "0071" },
          { no: 2, supplierId: w.s2, projectId: w.p2, date: "2026-12-05", slipNumber: "0072" },
          { no: 3, supplierId: w.s3, projectId: w.p1, date: DEC, slipNumber: null },
          { no: 4, supplierId: w.s1, projectId: w.p1, date: NOV, slipNumber: "0076" },
        ] },
      });
      const written = handoff.slips.map((s) => s.deliveryIds.map((rowId) => {
        const r = byItemId.get(rowId)!;
        return [r.supplierId, r.projectId, iso(r.date), r.itemId, Number(r.qty), r.note];
      }));
      expect(written).toEqual([
        [[w.s1, w.p1, DEC, c.sand, 4, `Hộp tệp AI #${id} · phiếu 0071`]],
        [[w.s2, w.p2, "2026-12-05", c.sand, 6, `Hộp tệp AI #${id} · phiếu 0072`]],
        [
          [w.s3, w.p1, DEC, c.brick, 500, `Hộp tệp AI #${id} · phiếu thứ 3 trong ảnh`],
          [w.s3, w.p1, DEC, c.cement, 2, `Hộp tệp AI #${id} · phiếu thứ 3 trong ảnh`],
        ],
        [[w.s1, w.p1, NOV, c.sand, 7, `Hộp tệp AI #${id} · phiếu 0076`]],
      ]);
      expect(byItemId.size).toBe(5);
      // Mọi NCC của tệp được làm mới trang, không chỉ NCC đầu tiên.
      const refreshed = vi.mocked(revalidatePath).mock.calls.map(([path]) => path);
      for (const supplierId of [w.s1, w.s2, w.s3]) expect(refreshed.some((p) => p.startsWith(`/vat-tu-ncc/${supplierId}`))).toBe(true);
      expect((await listInboxItems()).items.find((i) => i.id === id)).toMatchObject({ targetHref: `/vat-tu-ncc/${w.s1}/ngay?projectId=${w.p1}` });
    });

    it("một phiếu rơi vào kỳ đã ký: không dòng nào được ghi, câu lỗi nêu đúng phiếu", async () => {
      await prisma.supplierReconciliation.create({
        data: { supplierId: w.s2, projectId: w.p1, periodFrom: new Date(NOV_PERIOD.from), periodTo: new Date(NOV_PERIOD.to), signedBySupplier: true },
      });
      const id = await read([{}, { slipNumber: "0072" }, { slipNumber: "0073", supplierName: "Bãi cát Sông Lam" }]);
      const res = await commit(id, [slip(1), slip(2, { slipNumber: "0072" }), slip(3, { supplierId: w.s2, slipNumber: "0073", date: NOV, lines: [sand(4, NOV)] })]);
      expect(res).toMatchObject({ ok: false, message: expect.stringMatching(/^Phiếu 3: .*đã được NCC ký/) });
      expect(await rows()).toHaveLength(0);
      expect(await inboxRow(id)).toMatchObject({ status: "extracted", handoff: null });
    });

    it("mọi phiếu phải được ghi hoặc bỏ qua; phiếu bỏ qua nằm trong bàn giao theo kết quả đã đọc", async () => {
      const id = await read([{}, { slipNumber: "0072", position: "hàng dưới", date: "5/12/2026" }, { slipNumber: "0073" }]);
      const three = slip(3, { slipNumber: "0073", lines: [sand(9)] });
      const refused = async (slips: PayloadSlip[], over: Record<string, unknown>, message: RegExp) =>
        expect(await commit(id, slips, over)).toMatchObject({ ok: false, message: expect.stringMatching(message) });
      await refused([slip(1), three], {}, /^Phiếu 2 chưa được ghi cũng chưa được bỏ qua/);
      await refused([slip(1), slip(1), three], { skipped: [2] }, /^Phiếu 1 được nêu hai lần/);
      await refused([slip(1), three], { skipped: [2, 3] }, /^Phiếu 3 được nêu hai lần/);
      await refused([slip(1), three], { skipped: [2, 4] }, /^Tệp không có phiếu 4/);
      await refused([], { skipped: [1, 2, 3] }, /^Cần ít nhất một phiếu/);
      expect(await rows()).toHaveLength(0);

      expect(await commit(id, [three, slip(1)], { skipped: [2] })).toMatchObject({
        ...committed, slips: [{ no: 1 }, { no: 3 }], skipped: [{ no: 2, position: "hàng dưới", slipNumber: "0072", date: "2026-12-05" }],
      });
      expect(await inboxRow(id)).toMatchObject({ handoff: { skipped: [{ no: 2, slipNumber: "0072" }] } });
      expect(await rows()).toHaveLength(2);
    });

    it("số phiếu thấy khác số phiếu chép thì phải xác nhận, kể cả tệp chỉ chép được một phiếu", async () => {
      const id = await read([{}, { slipNumber: "0072" }], { slipsSeen: 3 });
      const two = [slip(1), slip(2, { slipNumber: "0072", lines: [sand(9)] })];
      expect(await commit(id, two)).toMatchObject({ ok: false, message: expect.stringMatching(/^Chưa xác nhận số phiếu của tệp: AI thấy 3 phiếu, chép được 2/) });
      expect(await commit(id, two, { countConfirmed: true })).toMatchObject(committed);

      const single = await read([{ slipNumber: "0090" }], {}, { containsSeveralDocuments: true });
      const one = [slip(1, { slipNumber: "0090", lines: [sand(11)] })];
      expect(await commit(single, one)).toMatchObject({ ok: false, message: expect.stringMatching(/nhiều chứng từ/) });
      expect(await commit(single, one, { countConfirmed: true })).toMatchObject({ ok: true });
    });

    it("phiếu in đúng tên một NCC khác trong danh mục thì phải xác nhận; chọn đúng NCC đó thì không", async () => {
      const id = await read([{ supplierName: "BÃI CÁT, SÔNG LAM" }]);
      expect(await commit(id, [slip(1)])).toMatchObject({ ok: false, message: expect.stringMatching(/^Chưa xác nhận NCC .*Phiếu in tên «Bãi cát Sông Lam»/) });
      expect(await rows()).toHaveLength(0);
      expect(await commit(id, [slip(1, { supplierId: w.s2 })])).toMatchObject(committed);
      const kept = await read([{ slipNumber: "0090", supplierName: "Bãi cát Sông Lam" }]);
      expect(await commit(kept, [slip(1, { slipNumber: "0090" })], { targetsConfirmed: true })).toMatchObject(committed);
    });

    it("phiếu in khác NCC mà chung một NCC thì phải xác nhận, kể cả khi phiếu kia bị bỏ qua", async () => {
      const id = await read([{ supplierName: "Xi măng Phương Minh" }, { slipNumber: "0072", supplierName: "Bãi cát Sông Lam" }]);
      const both = [slip(1), slip(2, { slipNumber: "0072", lines: [sand(9)] })];
      const message = expect.stringMatching(/^Chưa xác nhận NCC và công trình của các phiếu: .*phiếu 1 in «Xi măng Phương Minh», phiếu 2 in «Bãi cát Sông Lam»/);
      expect(await commit(id, both)).toMatchObject({ ok: false, message });
      // Phiếu 1 (đúng NCC mặc định) bị bỏ qua, phiếu 2 vẫn để ở NCC mặc định.
      expect(await commit(id, [both[1]], { skipped: [1] })).toMatchObject({ ok: false, message });
      expect(await rows()).toHaveLength(0);
      expect(await commit(id, [both[1]], { skipped: [1], targetsConfirmed: true })).toMatchObject(committed);
    });

    it("MST in khác MST của NCC đã chọn: từ chối tới khi phiếu đó được xác nhận", async () => {
      const id = await read([{ supplierTaxCode: "0100000001" }, { slipNumber: "0072", supplierTaxCode: "0100000001" }]);
      const wrong = { supplierId: w.s2, slipNumber: "0072" };
      expect(await commit(id, [slip(1), slip(2, wrong)])).toMatchObject({ ok: false, message: expect.stringMatching(/^Phiếu 2: MST in trên phiếu khác MST/) });
      expect(await commit(id, [slip(1, { taxCodeConfirmed: true }), slip(2, wrong)])).toMatchObject({ ok: false, message: expect.stringMatching(/^Phiếu 2: /) });
      expect(await commit(id, [slip(1), slip(2, { ...wrong, taxCodeConfirmed: true })])).toMatchObject(committed);
    });

    it("công trình đã đóng: từ chối khi chọn riêng cho phiếu, chấp nhận khi là công trình đã xác nhận", async () => {
      const id = await read([{}, { slipNumber: "0072", projectText: null }]);
      const two = [slip(1), slip(2, { projectId: w.p2, slipNumber: "0072" })];
      await prisma.project.update({ where: { id: w.p2 }, data: { status: "completed" } });
      expect(await commit(id, two)).toMatchObject({ ok: false, message: expect.stringMatching(/^Phiếu 2: Công trình đã chọn không còn hoạt động/) });
      await prisma.project.update({ where: { id: w.p2 }, data: { status: "active" } });
      await prisma.project.update({ where: { id: w.p1 }, data: { status: "completed" } });
      expect(await commit(id, two)).toMatchObject(committed);
    });

    it("công trình chọn riêng cho phiếu đã bị xóa: từ chối, nêu phiếu", async () => {
      const id = await read([{}, { slipNumber: "0072", projectText: null }]);
      await prisma.project.update({ where: { id: w.p2 }, data: { deletedAt: new Date() } });
      expect(await commit(id, [slip(1), slip(2, { projectId: w.p2, slipNumber: "0072" })]))
        .toMatchObject({ ok: false, message: expect.stringMatching(/^Phiếu 2: Công trình đã chọn không còn —/) });
      expect(await rows()).toHaveLength(0);
    });

    it("NCC đã bị xóa, hoặc công trình của phiếu có thuế chưa gán Chủ thể: từ chối trước khi ghi dòng nào, nêu phiếu", async () => {
      const id = await read([{}, { slipNumber: "0072" }, { slipNumber: "0073" }, { slipNumber: "0074", projectText: null }]);
      const four = (over: Partial<PayloadSlip>[]) => ["0071", "0072", "0073", "0074"].map((slipNumber, i) =>
        slip(i + 1, { slipNumber, lines: [sand(4 + i)], ...over[i] }));
      await prisma.supplier.update({ where: { id: w.s3 }, data: { deletedAt: new Date() } });
      expect(await commit(id, four([{}, {}, { supplierId: w.s3 }, {}]))).toMatchObject({ ok: false, message: expect.stringMatching(/^Phiếu 3: NCC đã chọn không còn/) });

      const bare = await prisma.project.create({ data: { code: "HT-3", name: "Kho tạm", status: "active" } });
      const taxed = { projectId: bare.id, vat: { amount: 80_000, invoiceNo: "HĐ-9" } };
      expect(await commit(id, four([{}, {}, {}, taxed]))).toMatchObject({ ok: false, message: expect.stringMatching(/^Phiếu 4: Công trình chưa gán Chủ thể/) });
      expect(await rows()).toHaveLength(0);
      expect(await prisma.ledgerTransaction.count()).toBe(0);
      // Không ghi thuế thì công trình chưa có Chủ thể vẫn nhận phiếu, như nhập tay.
      expect(await commit(id, four([{}, {}, {}, { projectId: bare.id }]))).toMatchObject(committed);
    });
  });

  describe("trang duyệt", () => {
    it("mở kết quả bốn phiếu, đổi NCC, sửa và bỏ qua phiếu, rồi ghi đúng những gì trang gửi", async () => {
      await prisma.supplierPriceQuote.create({ data: { supplierId: w.s2, itemId: c.sand, unitPrice: "300000", effectiveFrom: new Date("2026-11-01") } });
      const shared = { projectText: null };
      const id = await read([
        { ...shared, date: "3/12/2026" }, { ...shared, slipNumber: "0072", date: "5/12/2026", supplierName: "Bãi cát Sông Lam" },
        { ...shared, slipNumber: null, date: "3/12/2026", unsure: [{ field: "date", line: null, note: "mờ" }] }, { ...shared, slipNumber: "0076", date: "20/11/2026" },
      ]);
      const model = (await getDeliveryReview(id))!;
      const catalog = reviewCatalogOf(model);
      const opened = initialReview(model);
      expect(opened.slips.map((s) => [s.read.no, s.date, s.lines[0].itemId, s.lines[0].unitPriceText])).toEqual([
        [1, DEC, c.sand, ""], [2, "2026-12-05", c.sand, ""], [3, "", c.sand, ""], [4, NOV, c.sand, ""],
      ]);
      expect(reviewProblems(opened, model, catalog)).toEqual(["phiếu 3: chọn ngày của phiếu", "tick xác nhận NCC và công trình của các phiếu"]);
      const [mismatch] = supplierMismatchesOf(opened, model);
      expect([mismatch.supplier.id, mismatch.nos]).toEqual([w.s2, [2]]);

      const switched = switchSupplier(opened, mismatch.nos, mismatch.supplier.id, catalog);
      const state = toggleSkip(editSlip(switched, 2, (s) => updateLine(s, 0, { qtyText: "6,5" }, catalog)), 3);
      expect(reviewProblems(state, model, catalog)).toEqual([]);
      expect(await commitDeliverySlip(id, commitPayloadOf(state, model))).toMatchObject({ ...committed, skipped: [{ no: 3, date: DEC }] });
      expect((await rows()).map((r) => [r.supplierId, iso(r.date), Number(r.qty), r.unitPrice === null ? null : Number(r.unitPrice)]).sort()).toEqual([
        [w.s1, NOV, 4, null], [w.s1, DEC, 4, null], [w.s2, "2026-12-05", 6.5, 300_000],
      ].sort());
      // Trang của tệp sau khi ghi kể lại đủ bốn phiếu của ảnh.
      expect((await getOwnerCard(id))!.recordedDelivery).toMatchObject({
        slips: [
          { no: 1, slipNumber: "0071", date: DEC, supplier: { id: w.s1 }, unpricedLines: 1 },
          { no: 2, slipNumber: "0072", date: "2026-12-05", supplier: { id: w.s2 }, unpricedLines: 0, waiting: [] },
          { no: 4, slipNumber: "0076", date: NOV, supplier: { id: w.s1 }, unpricedLines: 1 },
        ],
        skipped: [{ no: 3, date: DEC }],
      });
    });

    it("ảnh năm phiếu có số, một NCC, một công trình, sổ sạch: mở ra là ghi được ngay, không phải tick gì, một lần bấm", async () => {
      const id = await read(["0071", "0072", "0073", "0074", "0075"].map((slipNumber, i) => ({ slipNumber, date: `0${i + 1}/12/2026`, lines: [printedSand(4 + i)] })));
      const model = (await getDeliveryReview(id))!;
      const state = initialReview(model);
      expect(reviewProblems(state, model, reviewCatalogOf(model))).toEqual([]);
      const payload = commitPayloadOf(state, model);
      expect(payload).toMatchObject({ skipped: [], countConfirmed: false, targetsConfirmed: false, acks: [] });
      expect(await commitDeliverySlip(id, payload)).toMatchObject(committed);
      expect((await rows()).map((r) => [iso(r.date), Number(r.qty)])).toEqual([1, 2, 3, 4, 5].map((day) => [`2026-12-0${day}`, 3 + day]));
    });

    it("tải lại danh mục: trả dữ liệu mới của trang cho chủ; tệp đã ghi hoặc người khác thì từ chối", async () => {
      const id = await read([{ date: DEC }]);
      const before = (await getDeliveryReview(id))!;
      const added = await prisma.supplier.create({ data: { name: "NCC mới thêm", taxCode: null } });
      const res = await reloadDeliveryReview(id, before.readToken);
      expect(res).toMatchObject({ ok: true, model: { itemId: id, set: before.set } });
      if (res.ok) expect(res.model.suppliers.map((s) => s.id)).toEqual(expect.arrayContaining([...before.suppliers.map((s) => s.id), added.id]));
      expect((await inboxRow(id)).status).toBe("extracted");

      as(STAFF);
      expect(await reloadDeliveryReview(id, before.readToken)).toMatchObject({ ok: false });
      as(OWNER);
      expect(await commit(id, [slip(1)])).toMatchObject(committed);
      expect(await reloadDeliveryReview(id, before.readToken)).toMatchObject({ ok: false, message: expect.stringMatching(/không còn chờ duyệt/) });
    });

    it("sổ đã có dòng khác số lượng: trang hiện sẵn dòng đó nên bấm lần đầu là ghi được", async () => {
      const row = await manual({ qty: 12 });
      await manual({ qty: 1, date: "2026-12-09" }); // ngày khác: không liên quan
      const id = await read([{ date: DEC }]);
      const model = (await getDeliveryReview(id))!;
      expect(model.comparisonRows).toMatchObject([{ id: row.id, qty: "12", recorded: null }]);
      const payload = commitPayloadOf(initialReview(model), model);
      expect(payload.acks).toEqual([`near:1:${row.id}`]);
      expect(await commitDeliverySlip(id, payload)).toMatchObject(committed);
    });

    it("phiếu đã ghi ở tệp khác được báo ngay khi mở trang, dù khác ngày và khác NCC mặc định; ghi vẫn phải tick", async () => {
      const old = await recorded([slip(1, { supplierId: w.s2, date: NOV, lines: [sand(4, NOV), sand(5, NOV)] })]);
      await manual({ supplierId: w.s2, qty: 1, date: NOV }); // không thuộc phiếu nào, khác ngày: không liên quan
      const id = await read([{ date: DEC }]);
      const model = (await getDeliveryReview(id))!;
      expect(model.comparisonRows.map((r) => r.id).sort()).toEqual([...old.rowIds].sort());
      const opened = initialReview(model);
      expect(recordedElsewhere(opened, model)).toEqual([]); // đang chọn NCC khác
      const state = switchSupplier(opened, [1], w.s2, reviewCatalogOf(model));
      const [found] = recordedElsewhere(state, model);
      expect(found).toMatchObject({ kind: "slip", targetId: old.id, date: NOV, recorded: { slipNumber: "0071", liveLines: 2, totalLines: 2 } });
      const payload = commitPayloadOf(state, model);
      expect(keysOf(await commitDeliverySlip(id, payload))).toEqual([found.key]);
      expect(await commitDeliverySlip(id, { ...payload, acks: [...payload.acks, found.key] })).toMatchObject(committed);
    });

    it("vật tư trùng tên mà NCC chỉ báo giá loại tên gần giống: để trống, chọn một lần cho cả ảnh rồi ghi được kèm giá", async () => {
      const graded = await prisma.item.create({ data: { code: "CV-1", name: "Cát vàng loại 1", unit: "m3", type: "material" } });
      await prisma.supplierPriceQuote.create({ data: { supplierId: w.s1, itemId: graded.id, unitPrice: "250000", effectiveFrom: new Date("2026-11-01") } });
      const id = await read([{ date: DEC, lines: [printedSand(4), printedSand(5)] }, { slipNumber: "0072", date: DEC, lines: [printedSand(6)] }]);
      const model = (await getDeliveryReview(id))!;
      const catalog = reviewCatalogOf(model);
      const opened = initialReview(model);
      expect(opened.slips.flatMap((s) => s.lines.map((l) => l.itemId))).toEqual([null, null, null]);
      const state = pickItem(opened, 1, 0, graded.id, catalog);
      expect(reviewProblems(state, model, catalog)).toEqual([]);
      expect(await commitDeliverySlip(id, commitPayloadOf(state, model))).toMatchObject(committed);
      expect((await rows()).map((r) => [r.itemId, Number(r.qty), Number(r.unitPrice)])).toEqual([[graded.id, 4, 250_000], [graded.id, 5, 250_000], [graded.id, 6, 250_000]]);
      expect(await posted(w.s1)).toHaveLength(3);
    });

    it("NCC mặc định đã bị xóa vẫn mở được, chọn NCC khác thì ghi được", async () => {
      const id = await read([{ date: DEC }]);
      await prisma.supplier.update({ where: { id: w.s1 }, data: { deletedAt: new Date() } });
      const model = (await getDeliveryReview(id))!;
      const catalog = reviewCatalogOf(model);
      const opened = initialReview(model);
      expect(reviewProblems(opened, model, catalog)).toEqual(["chọn NCC"]);
      const chosen = editSlip(opened, 1, (s) => changeSupplier(s, w.s2, catalog));
      expect(await commitDeliverySlip(id, commitPayloadOf(chosen, model))).toMatchObject({ ...committed, slips: [{ supplierId: w.s2 }] });
    });
  });

  describe("trùng", () => {
    it("cùng số ở tệp khác, khác ngày và khác công trình: một cảnh báo cho cả tờ, kể cả khi trùng phiếu thứ hai của tệp kia", async () => {
      const old = await recorded([slip(1, { slipNumber: "0070", lines: [sand(9)] }), slip(2, { projectId: w.p2, date: NOV, lines: [sand(4, NOV), payloadLine(NOV, c.brick, 100)] })]);
      const id = await read([{ slipNumber: "Số 0071" }]);
      const res = await commit(id, [slip(1, { slipNumber: "Số 0071" })]);
      // Phiếu 0070 của tệp kia có cát cùng ngày nhưng số khác hẳn: không nhắc tới.
      expect(res).toMatchObject({ ok: true, committed: false, duplicates: [{
        key: `slip:1:${old.id}:2`, kind: "slip", at: [{ no: 1, lineIndexes: [] }], targetId: old.id, date: NOV, projectId: w.p2,
        recorded: { no: 2, slipNumber: "0071", liveLines: 2, totalLines: 2 },
      }] });
      expect(await commit(id, [slip(1, { slipNumber: "Số 0071" })], { acks: keysOf(res) })).toMatchObject(committed);
    });

    it("bàn giao dạng cũ (một phiếu ở gốc) vẫn khớp", async () => {
      const row = await manual({ note: "Hộp tệp AI #1 · phiếu 0071" });
      const old = await read([{}]);
      await prisma.aiInboxFile.update({ where: { id: old }, data: {
        status: "handed_off", handoffKind: "deliveries",
        handoff: { kind: "deliveries", supplierId: w.s1, projectId: w.p1, date: DEC, slipKey: "0071", slipNumber: "0071", deliveryIds: [row.id], vatTransactionId: null },
      } });
      const id = await read([{}]);
      expect(keysOf(await commit(id, [slip(1, { lines: [sand(5)] })]))).toEqual([`slip:1:${old}:1`]);
      // Trùng cả số lượng thì chắc chắn là một tờ: giữ lại, không ghi lần hai.
      expect(await commit(id, [slip(1)])).toMatchObject({ ...committed, slips: [], held: [{ no: 1, copyOf: { fileId: old, no: 1 } }] });
      expect(await rows()).toHaveLength(1);
    });

    it("phiếu đã ghi mà mọi dòng đã bị xóa khỏi sổ thì không cảnh báo; còn 1/2 dòng thì cảnh báo và nêu rõ", async () => {
      const old = await recorded([slip(1, { lines: [sand(4), payloadLine(DEC, c.brick, 100)] })]);
      const id = await read([{}]);
      await softDeleteDelivery(old.rowIds[0], w.s1);
      expect(await commit(id, [slip(1)])).toMatchObject({ duplicates: [{ key: `slip:1:${old.id}:1`, recorded: { liveLines: 1, totalLines: 2 } }] });
      await softDeleteDelivery(old.rowIds[1], w.s1);
      expect(await commit(id, [slip(1)])).toMatchObject(committed);
    });

    it("khác số, cùng ngày, vật tư, số lượng: không cảnh báo; số AI còn nghi ngờ thì có, sửa số rồi thì thôi", async () => {
      await recorded([slip(1)]);
      const clear = await read([{ slipNumber: "0076" }]);
      expect(await commit(clear, [slip(1, { slipNumber: "0076" })])).toMatchObject(committed);

      const unsure = [{ field: "slipNumber" as const, line: null, note: "chữ số cuối mờ" }];
      const doubted = await read([{ slipNumber: "0079", unsure }]);
      const keys = keysOf(await commit(doubted, [slip(1, { slipNumber: "0079" })]));
      expect(keys).toHaveLength(2);
      expect(await commit(doubted, [slip(1, { slipNumber: "0078" })])).toMatchObject({ ...committed, slips: [{ numberDoubted: false }] });
      const kept = await read([{ slipNumber: "0081", unsure }]);
      const asRead = [slip(1, { slipNumber: "0081", lines: [sand(33)] })];
      expect(await commit(kept, asRead, { acks: keysOf(await commit(kept, asRead)) })).toMatchObject({ ...committed, slips: [{ numberDoubted: true }] });
    });

    it("phiếu không số lặp ở ảnh khác: cảnh báo dù cùng hay khác công trình; khác số lượng thì chỉ hiện để so", async () => {
      const old = await recorded([slip(1, { slipNumber: null })]);
      const id = await read([{ slipNumber: null }]);
      expect(keysOf(await commit(id, [slip(1, { slipNumber: null })]))).toEqual([`slip:1:${old.id}:1`]);
      expect(keysOf(await commit(id, [slip(1, { slipNumber: null, projectId: w.p2 })]))).toEqual([`slip:1:${old.id}:1`]);
      expect(keysOf(await commit(id, [slip(1, { slipNumber: null, lines: [sand(5)] })]))).toEqual([`near:1:${old.rowIds[0]}`]);
    });

    it("bảng kê có số riêng và các phiếu lẻ của nó: cảnh báo theo nội dung, dù ghi bên nào trước", async () => {
      const singles = [slip(1), slip(2, { slipNumber: "0072", date: "2026-12-05", lines: [sand(6, "2026-12-05")] })];
      const statement = (no: number) => slip(no, { slipNumber: "BK-12", date: "2026-12-06", lines: [sand(4), sand(6, "2026-12-05"), sand(8, "2026-12-06")] });
      const old = await recorded(singles);
      const after = await read([{ slipNumber: "BK-12" }]);
      expect(keysOf(await commit(after, [statement(1)]))).toEqual([`slip:1:${old.id}:1`, `slip:1:${old.id}:2`]);

      // Chiều ngược lại: bảng kê vào trước (NCC khác để sổ sạch).
      const from2 = (s: PayloadSlip) => ({ ...s, supplierId: w.s2 });
      const kept = await recorded([from2(statement(1))], [{ slipNumber: "BK-12" }]);
      const late = await read([{}, { slipNumber: "0072" }]);
      expect(keysOf(await commit(late, singles.map(from2)))).toEqual([`slip:1:${kept.id}:1`, `slip:2:${kept.id}:1`]);
    });

    it("bỏ dòng trùng khỏi bảng kê không làm im cảnh báo của các dòng còn lại", async () => {
      const DEC5 = "2026-12-05";
      const old = await recorded([slip(1), slip(2, { slipNumber: "0072", date: DEC5, lines: [sand(6, DEC5)] })]);
      const id = await read([{ slipNumber: "BK-12", date: DEC5, lines: [printedSand(4, "3/12"), printedSand(6, "5/12"), printedSand(8, "5/12")] }]);
      const rest = (lines: PayloadSlip["lines"]) => [slip(1, { slipNumber: "BK-12", date: DEC5, lines })];
      expect(keysOf(await commit(id, rest([sand(6, DEC5), sand(8, DEC5)])))).toEqual([`slip:1:${old.id}:2`]);
      expect(await rows()).toHaveLength(2);
      // Chỉ ghi phần chưa có phiếu (dòng cùng ngày của phiếu 0072 chỉ hiện để so); phiếu lẻ của phần đó tới sau vẫn được
      // so với bảng kê.
      const shown = keysOf(await commit(id, rest([sand(8, DEC5)])));
      expect(shown).toEqual([`near:1:${old.rowIds[1]}`]);
      expect(await commit(id, rest([sand(8, DEC5)]), { acks: shown })).toMatchObject({ ...committed, slips: [{ statement: true }] });
      const late = await read([{ slipNumber: "0073" }]);
      expect(keysOf(await commit(late, [slip(1, { slipNumber: "0073", date: DEC5, lines: [sand(8, DEC5)] })]))).toEqual([`slip:1:${id}:1`]);
    });

    it("bảng kê của một ngày liệt kê các phiếu đã ghi: có cảnh báo, và phần còn lại của nó được nhớ là bảng kê", async () => {
      const old = await recorded([slip(1), slip(2, { slipNumber: "0072", lines: [sand(6)] })]);
      const id = await read([{ slipNumber: "BK-12", date: DEC, lines: [printedSand(4), printedSand(6), printedSand(8)] }]);
      const rest = (lines: PayloadSlip["lines"]) => [slip(1, { slipNumber: "BK-12", lines })];
      expect(keysOf(await commit(id, rest([sand(4), sand(6), sand(8)])))).toEqual([`slip:1:${old.id}:1`, `slip:1:${old.id}:2`]);
      expect(keysOf(await commit(id, rest([sand(6), sand(8)])))).toEqual([`slip:1:${old.id}:2`, `near:1:${old.rowIds[0]}`]);
      expect(await commit(id, rest([sand(8)]), { acks: old.rowIds.map((rowId) => `near:1:${rowId}`) })).toMatchObject(committed);
      const late = await read([{ slipNumber: "0073" }]);
      expect(keysOf(await commit(late, [slip(1, { slipNumber: "0073", lines: [sand(8)] })]))).toEqual([`slip:1:${id}:1`]);
    });

    it("trong một ảnh: bảng kê với hai phiếu lẻ của nó, và hai phiếu ca máy không số giống hệt", async () => {
      const three = await read([{ slipNumber: "BK-12" }, {}, { slipNumber: "0072" }]);
      expect(keysOf(await commit(three, [
        slip(1, { slipNumber: "BK-12", lines: [sand(4), sand(6, "2026-12-05")] }), slip(2), slip(3, { slipNumber: "0072", lines: [sand(6, "2026-12-05")] }),
      ]))).toEqual(["pair:1:2", "pair:1:3"]);

      const machine = await read([{ slipNumber: null }, { slipNumber: null, projectText: null }]);
      const shift = (no: number, projectId: number) => slip(no, { slipNumber: null, projectId, lines: [sand(0.5)] });
      expect(keysOf(await commit(machine, [shift(1, w.p1), shift(2, w.p1)]))).toEqual(["pair:1:2"]);
      expect(await commit(machine, [shift(1, w.p1), shift(2, w.p2)])).toMatchObject(committed);
    });

    it("tick không lan: phiếu 2 sửa sang trùng đúng dòng đã tick cho phiếu 1 thì phải tick riêng", async () => {
      const row = await manual();
      const id = await read([{}, { slipNumber: "0072" }]);
      const first = await commit(id, [slip(1), slip(2, { slipNumber: "0072", lines: [sand(9)] })]);
      expect(keysOf(first)).toEqual([`row:1:${row.id}`, `near:2:${row.id}`]);
      const second = await commit(id, [slip(1), slip(2, { slipNumber: "0072" })], { acks: keysOf(first) });
      expect(keysOf(second)).toEqual([`row:1:${row.id}`, `row:2:${row.id}`]);
      expect(await rows()).toHaveLength(1);
    });

    it("tick Thuế HĐ của phiếu 1 cũng không lan sang phiếu 2", async () => {
      const id = await read([{}, { slipNumber: "0072" }]);
      const vat = (amount: number) => ({ vat: { amount, invoiceNo: `HĐ-${amount}` } });
      const tax = await prisma.ledgerTransaction.create({ data: {
        ledgerType: "material", transactionType: "thue_hd", date: new Date(DEC), entityId: w.e1, partyId: w.s1, projectId: w.p1,
        amountTt: "70000", vatPctTt: "0", vatTt: "0", totalTt: "70000", amountHd: "0", vatPctHd: "0", vatHd: "0", totalHd: "0",
      } });
      const two = [slip(1, vat(70_000)), slip(2, { slipNumber: "0072", lines: [sand(9)] })];
      const first = keysOf(await commit(id, two));
      expect(first).toEqual([`vat:1:${tax.id}`]);
      expect(keysOf(await commit(id, [two[0], { ...two[1], ...vat(90_000) }], { acks: first }))).toEqual(["vatpair:1:2", `vat:1:${tax.id}`, `vat:2:${tax.id}`]);
      expect(await commit(id, two, { acks: first })).toMatchObject({ ...committed, slips: [{ vatTransactionId: expect.any(Number) }, { vatTransactionId: null }] });
    });

    it("hai phiếu của một ảnh cùng ghi một khoản thuế: phải tick; khác hóa đơn, khác tháng hay khác NCC thì không", async () => {
      const id = await read([{}, { slipNumber: "0072", supplierName: null, projectText: null }]);
      const two = (invoiceNo: string, over: Partial<PayloadSlip> = {}) => [
        slip(1, { vat: { amount: 80_000, invoiceNo: "HĐ-71" } }), slip(2, { slipNumber: "0072", lines: [sand(9)], vat: { amount: 80_000, invoiceNo }, ...over }),
      ];
      const month = keysOf(await commit(id, two("HĐ-90")));
      expect(month).toEqual(["vatpair:1:2"]); // cùng NCC, công trình, tháng như quy tắc với dòng thuế đã có trong sổ
      expect(keysOf(await commit(id, two("HĐ 0071", { projectId: w.p2 })))).toEqual(["vatpair:1:2"]);
      expect(await prisma.ledgerTransaction.count()).toBe(0);
      expect(await commit(id, two("HĐ-90"), { acks: month })).toMatchObject(committed);

      const others = await read([{ slipNumber: "0081" }, { slipNumber: "0082", supplierName: null, projectText: null }, { slipNumber: "0083", supplierName: null }]);
      const taxed = (no: number, invoiceNo: string, over: Partial<PayloadSlip>) =>
        slip(no, { slipNumber: `008${no}`, projectId: w.p2, lines: [sand(20 + no)], vat: { amount: 50_000, invoiceNo }, ...over });
      expect(await commit(others, [
        taxed(1, "HĐ-1", {}), taxed(2, "HĐ-2", { date: NOV, lines: [sand(22, NOV)] }), taxed(3, "HĐ-1", { supplierId: w.s2 }),
      ])).toMatchObject(committed);
    });

    it("dòng thuế nhập tay ở ngày muộn hơn trong cùng tháng vẫn được báo; tháng sau thì không", async () => {
      const taxOn = (date: string) => prisma.ledgerTransaction.create({ data: {
        ledgerType: "material", transactionType: "thue_hd", date: new Date(date), entityId: w.e1, partyId: w.s1, projectId: w.p1,
        amountTt: "70000", vatPctTt: "0", vatTt: "0", totalTt: "70000", amountHd: "0", vatPctHd: "0", vatHd: "0", totalHd: "0",
      } });
      const [later] = [await taxOn("2026-12-31"), await taxOn("2027-01-01")];
      const id = await read([{}]);
      expect(keysOf(await commit(id, [slip(1, { vat: { amount: 70_000, invoiceNo: "HĐ-71" } })]))).toEqual([`vat:1:${later.id}`]);
    });

    it("dòng nhập tay khác số lượng: hiện một lần để so, gửi lại kèm khóa thì ghi được", async () => {
      const row = await manual({ qty: 12 });
      const id = await read([{}]);
      const shown = keysOf(await commit(id, [slip(1)]));
      expect(shown).toEqual([`near:1:${row.id}`]);
      expect(await commit(id, [slip(1)], { acks: shown })).toMatchObject(committed);
    });

    it("dòng nhập tay bằng tổng hai phiếu của ảnh: phải tick một lần; bỏ qua một phiếu thì phiếu còn lại vẫn phải tick", async () => {
      const row = await manual({ qty: 8 });
      const id = await read([{ date: DEC }, { date: DEC, slipNumber: "0072" }]);
      const two = [slip(1), slip(2, { slipNumber: "0072" })];
      const model = (await getDeliveryReview(id))!;
      expect(summedRows(initialReview(model), model, reviewCatalogOf(model)).map((d) => d.key)).toEqual([`sum:${row.id}:1.2`]);

      const first = await commitDeliverySlip(id, commitPayloadOf(initialReview(model), model));
      expect(keysOf(first)).toEqual([`sum:${row.id}:1.2`, `near:1:${row.id}`, `near:2:${row.id}`]);
      const alone = await commit(id, [two[1]], { skipped: [1], acks: keysOf(first) });
      expect(alone).toMatchObject({ committed: false, duplicates: [
        { key: `sum:${row.id}:2`, ways: [[{ fileId: null, no: 2, state: null, qty: 4 }, { fileId: null, no: 1, state: "waiting", qty: 4 }]] }, { kind: "near" },
      ] });
      expect(await rows()).toHaveLength(1);
      expect(await commit(id, two, { acks: keysOf(first) })).toMatchObject(committed);
      expect(await rows()).toHaveLength(3);
    });

    it("một phiếu hai chuyến được nhập tay thành một dòng tổng; công trình khác thì không tính", async () => {
      const row = await manual({ qty: 8 });
      const id = await read([{ date: DEC, lines: [printedSand(4), printedSand(4)] }]);
      const trips = { lines: [sand(4), sand(4)] };
      expect(keysOf(await commit(id, [slip(1, trips)]))).toEqual([`sum:${row.id}:1`, `near:1:${row.id}`]);
      expect(keysOf(await commit(id, [slip(1, { ...trips, projectId: w.p2 })]))).toEqual([`near:1:${row.id}`]);
    });

    it("hai phiếu của dòng gộp nằm ở hai ảnh: ảnh kia đã bỏ qua phiếu của nó thì phiếu này vẫn được báo, mở trang hay lúc ghi", async () => {
      const row = await manual({ qty: 8 });
      const other = await read([{ date: DEC }, { slipNumber: "0099", date: NOV }]);
      const id = await read([{ date: DEC, slipNumber: "0072" }]);
      const mine = slip(1, { slipNumber: "0072" });
      expect(await commit(id, [mine])).toMatchObject({ duplicates: [{ key: `sum:${row.id}:1`, ways: [[{ no: 1, state: null }, { fileId: other, no: 1, state: "waiting" }]] }, { kind: "near" }] });
      expect(await commit(other, [slip(2, { slipNumber: "0099", date: NOV, lines: [sand(4, NOV)] })], { skipped: [1] })).toMatchObject(committed);

      const model = (await getDeliveryReview(id))!;
      const partner = { fileId: other, no: 1, slipNumber: "0071", state: "skipped", qty: 4 };
      expect(summedRows(initialReview(model), model, reviewCatalogOf(model))).toMatchObject([{ key: `sum:${row.id}:1`, ways: [[{ fileId: null, no: 1 }, partner]] }]);
      const payload = commitPayloadOf(initialReview(model), model);
      const blocked = await commitDeliverySlip(id, payload);
      expect(blocked).toMatchObject({ committed: false, duplicates: [{ kind: "sum", ways: [[{ no: 1, state: null }, partner]] }, { kind: "near" }] });
      expect(await commitDeliverySlip(id, { ...payload, acks: keysOf(blocked) })).toMatchObject(committed);
    });

    it("mở trang khi phiếu chưa gán vật tư và ngày còn nghi ngờ: đã báo dòng nhập tay, kể cả khi phần còn lại nằm ở ảnh khác", async () => {
      const row = await manual({ qty: 12 });
      const other = await read([{ date: DEC, slipNumber: "0099" }]);
      const lines = [printedSand(4), printedSand(4)].map((l) => ({ ...l, name: "Cát vàng hạt to" }));
      const id = await read([{ date: DEC, slipNumber: "0072", lines, unsure: [{ field: "date", line: null, note: "số 3 hay 8" }] }]);
      const model = (await getDeliveryReview(id))!;
      const state = initialReview(model);
      expect(state.slips[0]).toMatchObject({ date: "", lines: [{ itemId: null, date: "" }, { itemId: null, date: "" }] });
      expect(summedRows(state, model, reviewCatalogOf(model))).toMatchObject([
        { key: `sum:${row.id}:1`, ways: [[{ fileId: null, no: 1, qty: 8 }, { fileId: other, no: 1, state: "waiting", qty: 4 }]] },
      ]);
    });

    it("cùng một tờ chụp ở hai ảnh không tự cộng thành dòng gấp đôi", async () => {
      const row = await manual({ qty: 8 });
      await read([{ date: DEC }]);
      const id = await read([{ date: DEC }]);
      expect(keysOf(await commit(id, [slip(1)]))).toEqual([`near:1:${row.id}`]);
    });
  });

  describe("kỳ đối chiếu và sửa lại", () => {
    it("cặp mới, phiếu tháng 12 đứng trước phiếu tháng 11: cả hai tháng có kỳ, mọi dòng có giá và dòng thuế vào công nợ", async () => {
      const id = await read([{}, { slipNumber: "0060", date: NOV }]);
      const res = await commit(id, [
        slip(1, { lines: [sand(4, DEC, 250_000)], vat: { amount: 80_000, invoiceNo: "HĐ-71" } }),
        slip(2, { slipNumber: "0060", date: NOV, lines: [sand(6, NOV, 250_000)] }),
      ]);
      expect(res).toMatchObject(committed);
      expect(await periods(w.s1, w.p1)).toMatchObject([NOV_PERIOD, DEC_PERIOD]);
      expect(await posted(w.s1)).toEqual((await rows()).map((r) => r.id));
      // Id trả về theo phiếu, không theo thứ tự ghi.
      const byId = new Map((await rows()).map((r) => [r.id, iso(r.date)]));
      if (res.ok && res.committed) expect(res.slips.map((s) => s.deliveryIds.map((rowId) => byId.get(rowId)))).toEqual([[DEC], [NOV]]);
    });

    it("phiếu tháng 12 chỉ có dòng thuế là có tiền: dòng thuế không chiếm kỳ trước phiếu tháng 11", async () => {
      const id = await read([{}, { slipNumber: "0060", date: NOV }]);
      expect(await commit(id, [
        slip(1, { vat: { amount: 80_000, invoiceNo: "HĐ-71" } }), slip(2, { slipNumber: "0060", date: NOV, lines: [sand(6, NOV, 250_000)] }),
      ])).toMatchObject(committed);
      expect(await periods(w.s1, w.p1)).toMatchObject([NOV_PERIOD, DEC_PERIOD]);
      expect(await posted(w.s1)).toHaveLength(1);
    });

    it("biên bản in lộn thứ tự ngày: dòng tháng 11 đứng sau dòng tháng 12 vẫn vào công nợ, id giữ thứ tự in", async () => {
      const id = await read([{ slipNumber: "BB-1" }]);
      const res = await commit(id, [slip(1, { slipNumber: "BB-1", lines: [sand(4, DEC, 250_000), sand(6, NOV, 250_000), sand(8, "2026-12-01", 250_000)] })]);
      expect(res).toMatchObject(committed);
      expect(await posted(w.s1)).toHaveLength(3);
      const byId = new Map((await rows()).map((r) => [r.id, Number(r.qty)]));
      if (res.ok && res.committed) expect(res.slips[0].deliveryIds.map((rowId) => byId.get(rowId))).toEqual([4, 6, 8]);
    });

    it("sửa phiếu nằm ngoài kỳ: xóa kỳ chưa ký, lưu lại một dòng cũ hơn, thêm lại kỳ vừa xóa thì mọi dòng vào công nợ một lần", async () => {
      const dec = await recorded([slip(1, { lines: [sand(4, DEC, 250_000)] })]);
      const nov = await recorded([slip(1, { slipNumber: "0060", date: NOV, lines: [sand(6, NOV, 250_000), payloadLine(NOV, c.brick, 100, 1_200)] })]);
      expect(await posted(w.s1)).toEqual(dec.rowIds); // phiếu tháng 11 đã ghi nhưng chưa vào công nợ
      const [decPeriod] = await periods(w.s1, w.p1);
      await softDeleteReconciliation(decPeriod.id, w.s1);
      await resave(nov.rowIds[0]);
      // Lưu lại dòng tháng 12 không đủ để có lại kỳ: tiền của nó vẫn nằm trong công nợ nên không có gì để ghi.
      await resave(dec.rowIds[0]);
      expect(await periods(w.s1, w.p1)).toMatchObject([NOV_PERIOD]);
      await createReconciliation({ supplierId: w.s1, projectId: w.p1, periodFrom: DEC_PERIOD.from, periodTo: DEC_PERIOD.to });
      expect(await periods(w.s1, w.p1)).toMatchObject([NOV_PERIOD, DEC_PERIOD]);
      expect(await posted(w.s1)).toEqual([...dec.rowIds, ...nov.rowIds].sort((a, b) => a - b));
    });

    it("sửa phiếu ghi nhầm NCC: xóa dòng, dòng thuế và kỳ trống thì phiếu cũ hơn của NCC đó vẫn có kỳ và vào công nợ", async () => {
      const wrong = await recorded([slip(1, { supplierId: w.s2, lines: [sand(4, DEC, 250_000)], vat: { amount: 80_000, invoiceNo: "HĐ-71" } })]);
      for (const id of wrong.rowIds) await softDeleteDelivery(id, w.s2);
      await softDeleteMaterialTransaction(wrong.slips[0].vatTransactionId!);
      const [auto] = await periods(w.s2, w.p1);
      await softDeleteReconciliation(auto.id, w.s2);
      expect(await prisma.ledgerTransaction.count({ where: { partyId: w.s2, deletedAt: null } })).toBe(0);

      const older = await recorded([slip(1, { supplierId: w.s2, slipNumber: "0060", date: NOV, lines: [sand(6, NOV, 250_000)] })]);
      expect(await periods(w.s2, w.p1)).toMatchObject([NOV_PERIOD]);
      expect(await posted(w.s2)).toEqual(older.rowIds);
      // Phiếu nhầm ghi lại vào đúng NCC: không còn dòng sống nên không bị báo trùng.
      const again = await read([{}]);
      expect(await commit(again, [slip(1, { lines: [sand(4, DEC, 250_000)] })])).toMatchObject(committed);
    });
  });

  describe("trang của tệp đã ghi", () => {
    const stateOf = async (id: number) => (await getOwnerCard(id))!.recordedDelivery!;

    it("đủ phiếu đã ghi, phiếu bỏ qua, dòng thuế; dòng chưa có giá và dòng đã xóa được đếm từ sổ", async () => {
      const id = await read([{}, { slipNumber: "0072" }, { slipNumber: "0060", date: NOV, position: "góc dưới" }]);
      const res = await commit(id, [
        slip(1, { lines: [sand(4, DEC, 250_000), payloadLine(DEC, c.brick, 100)], vat: { amount: 80_000, invoiceNo: "HĐ-71" } }),
        slip(2, { supplierId: w.s2, slipNumber: "0072" }),
      ], { skipped: [3] });
      expect(res).toMatchObject(committed);
      if (!res.ok || !res.committed) return;

      expect(await stateOf(id)).toMatchObject({
        slips: [
          { no: 1, slipNumber: "0071", date: DEC, supplier: { id: w.s1 }, project: { id: w.p1, label: "HT-1 — Trường mầm non" },
            recordedLines: 2, liveLines: 2, unpricedLines: 1, waiting: [], vat: { amount: "80000", invoiceNo: "HĐ-71" } },
          { no: 2, supplier: { id: w.s2 }, recordedLines: 1, liveLines: 1, unpricedLines: 1, waiting: [], vat: null },
        ],
        skipped: [{ no: 3, position: "góc dưới", slipNumber: "0060", date: NOV }],
      });

      await softDeleteDelivery(res.slips[0].deliveryIds[1], w.s1);
      await softDeleteMaterialTransaction(res.slips[0].vatTransactionId!);
      expect((await stateOf(id)).slips[0]).toMatchObject({ recordedLines: 2, liveLines: 1, unpricedLines: 0, waiting: [], vat: "removed" });
    });

    /** Các dòng còn chờ của phiếu 1: [lý do, số dòng, công trình]. */
    const waitingOf = async (id: number) => (await stateOf(id)).slips[0].waiting.map((x) => [x.reason, x.count, x.project.id]);
    /** Phiếu tháng 12 mở kỳ tháng 12, rồi phiếu tháng 11 hai dòng nằm trước kỳ đó. */
    const beforeDecPeriod = async () => {
      await recorded([slip(1, { lines: [sand(4, DEC, 250_000)] })]);
      const nov = await recorded([slip(1, { slipNumber: "0060", date: NOV, lines: [sand(6, NOV, 250_000), payloadLine(NOV, c.brick, 100, 1_200)] })]);
      const [decPeriod] = await periods(w.s1, w.p1);
      return { nov, decPeriod };
    };

    it("phiếu nằm trước một kỳ chưa ký: làm đúng từng lời khuyên trên trang thì mọi dòng vào công nợ", async () => {
      const { nov, decPeriod } = await beforeDecPeriod();
      expect((await stateOf(nov.id)).slips[0]).toMatchObject({ liveLines: 2, unpricedLines: 0 });
      expect(await waitingOf(nov.id)).toEqual([["later_periods", 2, w.p1]]);
      await softDeleteReconciliation(decPeriod.id, w.s1);
      expect(await waitingOf(nov.id)).toEqual([["resave", 2, w.p1]]);
      await resave(nov.rowIds[0]);
      expect(await waitingOf(nov.id)).toEqual([]);
    });

    it("chốt kỳ cho tháng đó bằng tay cũng hết dòng chờ", async () => {
      const { nov, decPeriod } = await beforeDecPeriod();
      await softDeleteReconciliation(decPeriod.id, w.s1);
      await commitPeriodClose(w.s1, w.p1, NOV_PERIOD, []);
      expect(await waitingOf(nov.id)).toEqual([]);
    });

    it("kỳ sau đã ký, hoặc ngày đã nằm trong số dư đầu kỳ: không khuyên xóa kỳ", async () => {
      const { nov, decPeriod } = await beforeDecPeriod();
      await prisma.supplierReconciliation.update({ where: { id: decPeriod.id }, data: { signedBySupplier: true } });
      expect(await waitingOf(nov.id)).toEqual([["signed", 2, w.p1]]);

      await prisma.ledgerOpeningBalance.create({
        data: { ledgerType: "material", entityId: w.e1, partyId: w.s1, projectId: w.p1, balanceTt: 0, balanceHd: 0, asOfDate: new Date(NOV) },
      });
      expect(await waitingOf(nov.id)).toEqual([["in_opening", 2, w.p1]]);
    });

    it("dòng được chuyển sang công trình khác: lý do và công trình theo chỗ mới của dòng", async () => {
      const { nov } = await beforeDecPeriod();
      await manual({ projectId: w.p2, unitPrice: 250_000 }); // công trình 2 cũng đã có kỳ tháng 12
      await prisma.supplierDeliveryDaily.update({ where: { id: nov.rowIds[1] }, data: { projectId: w.p2 } });
      expect(await waitingOf(nov.id)).toEqual([["later_periods", 1, w.p1], ["later_periods", 1, w.p2]]);
      await prisma.project.update({ where: { id: w.p2 }, data: { entityId: null } });
      expect(await waitingOf(nov.id)).toEqual([["later_periods", 1, w.p1], ["no_entity", 1, w.p2]]);
    });

    it("ngày ở tháng sau: chưa có kỳ, và xóa kỳ hay lưu lại đều không giúp được", async () => {
      const next = new Date();
      next.setUTCDate(next.getUTCDate() + 45);
      const { id } = await recorded([slip(1, { date: iso(next), lines: [sand(4, iso(next), 250_000)] })]);
      expect(await waitingOf(id)).toEqual([["no_period", 1, w.p1]]);
    });

    it("công trình chưa có Chủ thể: nêu đúng lý do đó, không nói là chưa có kỳ", async () => {
      await prisma.project.update({ where: { id: w.p1 }, data: { entityId: null } });
      const { id } = await recorded([slip(1, { lines: [sand(4, DEC, 250_000)] })]);
      expect(await waitingOf(id)).toEqual([["no_entity", 1, w.p1]]);
    });

    it("bàn giao dạng cũ hiện một phiếu; bàn giao không đọc được thì không có danh sách", async () => {
      const row = await manual({ unitPrice: 250_000 });
      const old = { kind: "deliveries", supplierId: w.s1, projectId: w.p1, date: DEC, slipNumber: "0071", deliveryIds: [row.id], vatTransactionId: null };
      expect(await loadRecordedDelivery(old)).toMatchObject({
        slips: [{ no: 1, position: null, slipNumber: "0071", recordedLines: 1, liveLines: 1, unpricedLines: 0, waiting: [], vat: null }], skipped: [],
      });
      for (const broken of [null, "x", [], { slips: "x" }, { supplierId: w.s1 }]) expect(await loadRecordedDelivery(broken)).toBeNull();
    });
  });

  describe("song song và thời gian", () => {
    /** Chờ tới khi khóa của lần ghi đang chạy đã được giữ. */
    async function lockHeld() {
      for (const deadline = Date.now() + 10_000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 5))) {
        const [{ held }] = await prisma.$queryRaw<{ held: number }[]>`SELECT count(*)::int AS held FROM pg_locks WHERE locktype = 'advisory' AND granted`;
        if (held > 0) return Date.now();
      }
      throw new Error("Lần ghi chưa giữ khóa nào");
    }

    it("hai ảnh có NCC chồng nhau theo thứ tự ngược ghi song song: cả hai xong", async () => {
      const a = await read([{}, { slipNumber: "0072", supplierName: null }]);
      const b = await read([{ slipNumber: "0081" }, { slipNumber: "0082", supplierName: null }]);
      const res = await Promise.all([
        commit(a, [slip(1), slip(2, { supplierId: w.s2, slipNumber: "0072" })]),
        commit(b, [slip(1, { supplierId: w.s2, slipNumber: "0081", lines: [payloadLine(DEC, c.brick, 5)] }), slip(2, { slipNumber: "0082", lines: [payloadLine(DEC, c.brick, 6)] })]),
      ]);
      expect(res).toMatchObject([committed, committed]);
      expect(await rows()).toHaveLength(4);
    });

    it("nhập tay cho một NCC đang bị khóa trong lúc ghi 6 phiếu 10 dòng: cả hai thành công", async () => {
      const numbers = ["0071", "0072", "0073", "0074", "0075", "0076"];
      const id = await read(numbers.map((slipNumber) => ({ slipNumber, supplierName: null })));
      const suppliers = [w.s1, w.s2, w.s3];
      const writing = commit(id, numbers.map((slipNumber, i) => slip(i + 1, {
        slipNumber, supplierId: suppliers[i % 3], lines: (i < 4 ? [1, 2] : [1]).map((n) => sand(10 * i + n, DEC, 250_000)),
      })));
      const from = await lockHeld();
      const [res, row] = await Promise.all([
        writing.then((r) => { console.log(`[thời gian] 6 phiếu, 10 dòng: giữ khóa khoảng ${Date.now() - from} ms`); return r; }),
        manual({ supplierId: w.s2, itemId: c.brick, qty: 100, unit: "viên" }),
      ]);
      expect(res).toMatchObject(committed);
      expect(row.id).toBeGreaterThan(0);
      expect(await rows()).toHaveLength(11);
    });

    it("tệp lớn nhất, 20 phiếu × 5 dòng, 3 NCC: ghi xong trong giới hạn; 101 dòng bị từ chối", async () => {
      const suppliers = [w.s1, w.s2, w.s3];
      const id = await read(Array.from({ length: 20 }, (_, i) => ({ slipNumber: String(5001 + i), supplierName: null })));
      const twenty = Array.from({ length: 20 }, (_, i) => slip(i + 1, {
        slipNumber: String(5001 + i), supplierId: suppliers[i % 3], lines: Array.from({ length: 5 }, (_unused, n) => sand(10 * i + n + 1, DEC, 250_000)),
      }));
      const tooMany = twenty.map((s, i) => (i === 0 ? { ...s, lines: [...s.lines, sand(999)] } : s));
      expect(await commit(id, tooMany)).toMatchObject({ ok: false, message: expect.stringMatching(/^Cả tệp có 101 dòng/) });
      const from = Date.now();
      expect(await commit(id, twenty)).toMatchObject(committed);
      const took = Date.now() - from;
      console.log(`[thời gian] 20 phiếu × 5 dòng: ${took} ms`);
      expect(took).toBeLessThan(60_000);
      expect(await rows()).toHaveLength(100);
    }, 90_000);
  });
});
