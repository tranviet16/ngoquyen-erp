/**
 * Integration test: rà soát phiếu giao hàng trùng (Postgres tạm, kho tệp và spool thật, ACL thật, phiên giả lập).
 *  - lúc ghi: phiếu chắc chắn đã có trong sổ được giữ lại, không ghi lần hai;
 *  - xác nhận cùng tờ: bản thừa đã ghi bị gỡ khỏi sổ và công nợ, kèm dòng thuế; kỳ đã ký thì không đổi gì;
 *  - xác nhận khác tờ: phiếu giữ lại được ghi với đúng số liệu đã duyệt, và cặp đó không bị báo lại;
 *  - xét lại đưa phiếu về danh sách; nhóm đã thay đổi thì lựa chọn cũ bị từ chối; chỉ chủ làm được.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => {
  const port = /@(?:127\.0\.0\.1|localhost):(\d+)\//.exec(process.env.DATABASE_URL ?? "")?.[1];
  if (!port || ["5433", "5434"].includes(port)) throw new Error(`Chỉ chạy trên Postgres tạm ở localhost, không bao giờ 5433/5434 — đang là cổng ${port ?? "?"}`);
  const base = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/nq-hop-tep-ai-duplicate-review-${process.pid}`;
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

import { bypassAudit } from "@/lib/async-context";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { truncateAll, closeTestDb } from "@/test/helpers/test-db";
import { DECISIONS_CHANGED } from "@/lib/hop-tep-ai/delivery-duplicate-decisions";
import { getDeliveryReview } from "@/lib/hop-tep-ai/delivery-review-data";
import { commitPayloadOf, withHolds } from "@/lib/hop-tep-ai/delivery-review-submit";
import { initialReview } from "@/lib/hop-tep-ai/delivery-slip-state";
import { GROUP_CHANGED } from "@/lib/hop-tep-ai/duplicate-review-apply";
import { allDifferentVerdict, samePaperVerdict, suggestedChoice } from "@/lib/hop-tep-ai/duplicate-review-choice";
import { COPY_DISCARDED, SKIPPED_FOR_GOOD } from "@/lib/hop-tep-ai/duplicate-review-close";
import { getDuplicateReview, type GroupView } from "@/lib/hop-tep-ai/duplicate-review-data";
import { confirmCertainGroups, decideDuplicateGroup, markChecked, reviewDecisionAgain, unmarkChecked } from "@/lib/hop-tep-ai/duplicate-review-service";
import type { StoredSlip } from "@/lib/hop-tep-ai/extract/delivery-extract-schema";
import { commitDeliverySlip, discardInboxItem, listInboxItems } from "@/lib/hop-tep-ai/inbox-service";
import { createDelivery, softDeleteDelivery } from "@/lib/vat-tu-ncc/delivery-service";
import {
  commitReviewed, extractedFile, filePayload, payloadLine, payloadSlip, readResult, readSlip, seedItems, type Catalog, type PayloadSlip,
} from "@/test/helpers/delivery-slip-world";
import { OWNER, STAFF, as, inboxAudits, inboxRow, seedInboxWorld, type InboxWorld } from "@/test/helpers/hop-tep-ai-world";

const DAY = "2026-12-03";

describe("Hộp tệp AI — rà soát trùng (integration)", () => {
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

  const printedSand = (qty: number): StoredSlip["lines"][number] =>
    ({ name: "Cát vàng", unit: "m3", qty: String(qty), unitPrice: null, amount: null, note: null, date: null });
  /** Tệp chờ duyệt với các phiếu này; phiếu không nêu gì là 4 m3 cát, số 0071. */
  const read = (...slips: Partial<StoredSlip>[]) => extractedFile(h.spool, w, readResult(slips.map((s) => readSlip({ date: DAY, ...s }))));
  const slip = (no: number, over: Partial<PayloadSlip> = {}): PayloadSlip =>
    payloadSlip({ no, supplierId: w.s1, projectId: w.p1, date: DAY, slipNumber: "0071", lines: [payloadLine(DAY, c.sand, 4, 250_000)], ...over });
  const sand = (qty: number) => ({ lines: [payloadLine(DAY, c.sand, qty, 250_000)] });
  const commit = async (id: number, slips: PayloadSlip[], over: Record<string, unknown> = {}) => {
    const res = await commitReviewed(id, filePayload(slips, over));
    if (!res.ok || !res.committed) throw new Error(`Không ghi được: ${JSON.stringify(res)}`);
    return res;
  };
  /** Đọc rồi ghi ngay một tệp một phiếu; phiếu trùng số khác số lượng thì tick luôn. */
  async function recorded(qty = 4, over: Partial<PayloadSlip> = {}) {
    const id = await read({ slipNumber: over.slipNumber === undefined ? "0071" : over.slipNumber, lines: [printedSand(qty)] });
    const payload = filePayload([slip(1, { ...sand(qty), ...over })]);
    const first = await commitReviewed(id, payload);
    if (first.ok && !first.committed) await commit(id, payload.slips, { acks: first.duplicates.map((d) => d.key) });
    else if (!first.ok) throw new Error(first.message);
    return id;
  }
  /** Khóa các cảnh báo trùng phải tick để ghi các phiếu này. */
  const warningsOf = async (id: number, slips: PayloadSlip[]): Promise<string[]> => {
    const res = await commitReviewed(id, filePayload(slips));
    if (!res.ok || res.committed) throw new Error(`Phải còn cảnh báo để tick: ${JSON.stringify(res)}`);
    return res.duplicates.map((d) => d.key);
  };
  const ledger = () => prisma.supplierDeliveryDaily.findMany({ where: { deletedAt: null }, orderBy: { id: "asc" } });
  /** Các dòng công nợ còn hiệu lực của NCC: loại và số tiền. */
  const debts = async () => (await prisma.ledgerTransaction.findMany({ where: { partyId: w.s1, deletedAt: null }, orderBy: { id: "asc" } }))
    .map((t) => [t.transactionType, Number(t.totalTt)]);
  const groups = async () => (await getDuplicateReview()).groups;
  async function onlyGroup(): Promise<GroupView> {
    const all = await groups();
    expect(all).toHaveLength(1);
    return all[0];
  }
  const keepFirst = (g: GroupView, acks: string[] = []) => decideDuplicateGroup(samePaperVerdict(g, suggestedChoice(g), acks));
  const separate = (g: GroupView, acks: string[] = []) => decideDuplicateGroup(allDifferentVerdict(g, acks));
  const files = (g: GroupView) => g.open.map((s) => [s.fileId, s.state]);
  const handoffOf = async (id: number) => (await inboxRow(id)).handoff as unknown as { slips: { deliveryIds: number[] }[]; held: unknown[]; skipped: unknown[] };

  describe("phiếu giữ lại lúc ghi", () => {
    it("chắc chắn đã có trong sổ thì không ghi lần hai và không phải tick; xác nhận hàng loạt không đổi sổ", async () => {
      const a = await recorded();
      const b = await read({});
      const model = (await getDeliveryReview(b))!;
      const state = withHolds(initialReview(model), model);
      expect(state.slips[0].heldFor).toMatchObject({ fileId: a, no: 1 });
      expect(await commitDeliverySlip(b, commitPayloadOf(state, model))).toMatchObject({ ok: true, committed: true, slips: [], held: [{ no: 1, copyOf: { fileId: a, no: 1 } }] });
      expect(await ledger()).toHaveLength(1);
      expect(await listInboxItems()).toMatchObject({ view: "owner", openDuplicateGroups: 1 });

      const group = await onlyGroup();
      expect(group).toMatchObject({ certain: true, kind: "paper", keepable: [`${a}:1`] });
      expect(files(group)).toEqual([[a, "recorded"], [b, "held"]]);
      expect(await confirmCertainGroups([{ groupKey: group.key, fingerprint: group.fingerprint }])).toEqual({ ok: true, confirmed: 1, failed: [], closed: [] });
      expect(await groups()).toEqual([]);
      expect(await ledger()).toHaveLength(1);
      expect(await inboxAudits(b, "duplicate_review")).toHaveLength(1);
    });

    it("cùng ảnh có phiếu trùng và phiếu mới: chỉ phiếu mới vào sổ, trong một lần bấm", async () => {
      const a = await recorded();
      const b = await read({}, { slipNumber: "0080", lines: [printedSand(9)] });
      const res = await commit(b, [slip(1), slip(2, { slipNumber: "0080", ...sand(9) })]);
      expect(res).toMatchObject({ slips: [{ no: 2 }], held: [{ no: 1, copyOf: { fileId: a } }] });
      expect((await ledger()).map((r) => Number(r.qty))).toEqual([4, 9]);
    });

    it("thật ra là phiếu khác: một lần bấm ghi đúng số liệu đã duyệt, vào công nợ, và cặp đó không bị báo lại", async () => {
      const a = await recorded();
      const b = await read({});
      await commit(b, [slip(1, { receiverName: "Người nhận", lines: [{ ...payloadLine(DAY, c.sand, 4, 260_000), note: "xe hai" }] })]);
      const res = await separate(await onlyGroup());
      expect(res).toMatchObject({ ok: true, removed: [], recorded: [{ fileId: b, no: 1 }], unrecorded: [] });
      const [, added] = await ledger();
      expect(added).toMatchObject({ supplierId: w.s1, projectId: w.p1, itemId: c.sand, cbVatTu: "Người nhận" });
      expect([Number(added.qty), Number(added.unitPrice)]).toEqual([4, 260_000]);
      expect(added.note).toContain("xe hai");
      expect(await debts()).toEqual([["lay_hang", 1_000_000], ["lay_hang", 1_040_000]]);
      expect(await handoffOf(b)).toMatchObject({ slips: [{ no: 1, deliveryIds: [added.id] }], held: [] });
      expect(await groups()).toEqual([]);
      expect((await getDuplicateReview()).decisions).toMatchObject([{ verdict: "different", slip: { fileId: a }, other: { fileId: b }, revocable: true }]);
    });

    it("bản gốc không còn, hai bản giữ lại: ghi đúng bản chủ chọn, kể cả khi bản đó từng được nối vào một ảnh còn chờ", async () => {
      // Ảnh đầu bị đọc sai nên chưa vào nhóm nào lúc hai ảnh sau được xác nhận là một tờ.
      const plain = await read({ slipNumber: "0999", lines: [printedSand(40)] });
      const priced = await read({});
      await read({}, { slipNumber: "0080", lines: [printedSand(9)] });
      const waitingPair = await onlyGroup();
      await decideDuplicateGroup(samePaperVerdict(waitingPair, { keep: waitingPair.open.find((s) => s.fileId !== priced)!.key, different: [] }, []));
      await recorded();
      await commit(plain, [slip(1, { lines: [payloadLine(DAY, c.sand, 4)] })]);
      await commit(priced, [slip(1)]);
      const [row] = await ledger();
      await softDeleteDelivery(row.id, w.s1);
      const group = await onlyGroup();
      expect(files(group)).toEqual([[priced, "held"], [plain, "held"]]);
      expect(await keepFirst(group)).toMatchObject({ ok: true, recorded: [{ fileId: priced, no: 1 }], unrecorded: [] });
      expect((await ledger()).map((r) => [Number(r.qty), Number(r.unitPrice)])).toEqual([[4, 250_000]]);
      expect(await groups()).toEqual([]);
    });

    it("sổ còn dòng nhập tay giống nó: chưa ghi, nêu ra để tick rồi mới ghi; phiếu không mất", async () => {
      await recorded();
      const b = await read({});
      await commit(b, [slip(1)]);
      await createDelivery({ supplierId: w.s1, projectId: w.p1, date: DAY, itemId: c.sand, qty: 4, unit: "m3" });
      const res = await separate(await onlyGroup());
      if (!res.ok) throw new Error(res.message);
      expect(res).toMatchObject({ recorded: [], unrecorded: [{ slip: { fileId: b, no: 1 }, message: null }] });
      const keys = res.unrecorded[0].warnings.map((x) => x.key);
      expect(keys).toHaveLength(1);
      expect(res.unrecorded[0].warnings[0].text).toMatch(/nhập tay/);
      expect(await ledger()).toHaveLength(2);

      const alone = await onlyGroup();
      expect(files(alone)).toEqual([[b, "held"]]);
      expect(await separate(alone, keys)).toMatchObject({ ok: true, recorded: [{ fileId: b, no: 1 }] });
      expect(await ledger()).toHaveLength(3);
      expect(await groups()).toEqual([]);
    });

    it("dòng nhập tay bằng phiếu giữ lại cộng một phiếu ở ảnh khác: nêu cách cộng để tick rồi mới ghi", async () => {
      await recorded();
      const b = await read({});
      await commit(b, [slip(1)]);
      const other = await read({ slipNumber: "0072", lines: [printedSand(5)] });
      const row = await createDelivery({ supplierId: w.s1, projectId: w.p1, date: DAY, itemId: c.sand, qty: 9, unit: "m3" });
      const res = await separate(await onlyGroup());
      if (!res.ok) throw new Error(res.message);
      expect(res.unrecorded[0].warnings).toEqual([{
        key: `${b}|sum:${row.id}:1`,
        text: `Phiếu số 0071: sổ đã có dòng #${row.id} (nhập tay) cùng vật tư, SL 9 ngày 03/12/2026, đúng bằng phiếu này (4) + phiếu 1 số 0072 của tệp #${other}, đang chờ duyệt (5). Có thể phiếu đã được nhập gộp vào dòng đó.`,
      }]);
      expect(await separate(await onlyGroup(), res.unrecorded[0].warnings.map((x) => x.key))).toMatchObject({ ok: true, recorded: [{ fileId: b, no: 1 }] });
    });

    it("bản gốc bị xóa khỏi sổ sau khi đã xác nhận: phiếu giữ lại hiện lại để ghi, hoặc bỏ hẳn", async () => {
      const a = await recorded();
      const b = await read({});
      await commit(b, [slip(1)]);
      await keepFirst(await onlyGroup());
      const [row] = await ledger();
      await softDeleteDelivery(row.id, w.s1);
      const alone = await onlyGroup();
      expect(files(alone)).toEqual([[b, "held"]]);
      const skip = { kind: "skip", groupKey: alone.key, fingerprint: alone.fingerprint, slip: { fileId: b, no: 1 } };
      expect(await decideDuplicateGroup({ ...skip, slip: { fileId: a, no: 1 } })).toMatchObject({ ok: false });
      expect(await decideDuplicateGroup(skip)).toMatchObject({ ok: true, recorded: [] });
      expect(await handoffOf(b)).toMatchObject({ slips: [], held: [], skipped: [{ no: 1, slipNumber: "0071" }] });
      expect(await groups()).toEqual([]);
    });
  });

  describe("dòng nhập tay có thể đã gồm phiếu chưa duyệt", () => {
    const hand = (qty: number, over: Record<string, unknown> = {}) => createDelivery({ supplierId: w.s1, projectId: w.p1, date: DAY, itemId: c.sand, qty, unit: "m3", ...over });
    const handRows = async () => (await getDuplicateReview()).handRows;

    it("nêu dòng bằng đúng một phiếu và dòng bằng tổng các phiếu ở hai ảnh; dòng của phiếu đã ghi hay ở công trình khác thì không", async () => {
      const a = await read({ lines: [printedSand(4), printedSand(4)] });
      const b = await read({ slipNumber: "0072", lines: [printedSand(5)] });
      await recorded(8, { slipNumber: "0099" });
      const [exact, sum] = [await hand(5), await hand(13)];
      await hand(13, { projectId: w.p2 });
      await hand(99);
      const found = await handRows();
      expect(found.map((r) => [r.id, r.qty, r.files])).toEqual([[exact.id, 5, [b]], [sum.id, 13, expect.arrayContaining([a, b])]]);
      expect(found[0]).toMatchObject({ date: DAY, item: "Cát vàng", unit: "m3", source: "nhập tay", supplierId: w.s1, projectId: w.p1, ways: [[{ fileId: b, no: 1, state: "waiting", qty: 5 }]] });
      expect(found[1].ways).toContainEqual([expect.objectContaining({ fileId: a, qty: 8 }), expect.objectContaining({ fileId: b, qty: 5 })]);
    });

    it("phiếu đã quyết định hết thì dòng không còn hiện; còn một phiếu chờ thì vẫn hiện, kể cả khi phiếu kia đã bỏ qua", async () => {
      const row = await hand(8);
      const a = await read({}, { slipNumber: "0098", lines: [printedSand(30)] });
      const b = await read({ slipNumber: "0072" }, { slipNumber: "0099", lines: [printedSand(31)] });
      await commit(a, [slip(2, { slipNumber: "0098", ...sand(30) })], { skipped: [1], acks: [`near:2:${row.id}`] });
      expect((await handRows()).map((r) => r.ways)).toEqual([[[expect.objectContaining({ fileId: b, state: "waiting" }), expect.objectContaining({ fileId: a, state: "skipped" })]]]);
      await commit(b, [slip(2, { slipNumber: "0099", ...sand(31) })], { skipped: [1], acks: [`near:2:${row.id}`] });
      expect(await handRows()).toEqual([]);
    });
  });

  describe("phiếu giữ lại có điều người duyệt chưa được hỏi", () => {
    it("in tên hoặc MST của NCC khác: nêu ra để tick rồi mới ghi, vì trang duyệt không hỏi với phiếu không vào sổ", async () => {
      await prisma.supplier.create({ data: { name: "Bãi cát Sông Lam", taxCode: "0200000002" } });
      await recorded();
      const b = await read({ supplierName: "Bãi cát Sông Lam", supplierTaxCode: "0200000002" });
      expect(await commit(b, [slip(1)])).toMatchObject({ held: [{ no: 1 }] });
      const res = await separate(await onlyGroup());
      if (!res.ok) throw new Error(res.message);
      expect(res.recorded).toEqual([]);
      const { warnings } = res.unrecorded[0];
      expect(warnings.map((x) => x.text)).toEqual([expect.stringContaining("MST in trên phiếu khác"), expect.stringContaining("in tên «Bãi cát Sông Lam»")]);
      expect(await ledger()).toHaveLength(1);
      expect(await separate(await onlyGroup(), warnings.map((x) => x.key))).toMatchObject({ ok: true, recorded: [{ fileId: b, no: 1 }] });
    });

    it("đã duyệt cho công trình khác bản trong sổ: không xác nhận hàng loạt", async () => {
      await recorded();
      const b = await read({});
      await commit(b, [slip(1, { projectId: w.p2 })]);
      expect(await onlyGroup()).toMatchObject({ certain: false, open: [{ state: "recorded" }, { fileId: b, state: "held", projectId: w.p2 }] });
    });
  });

  describe("hai bản đã cùng trong sổ", () => {
    const VAT = { amount: 100_000, invoiceNo: "HĐ-71" };
    async function twice() {
      const a = await recorded(4);
      const b = await recorded(5, { vat: VAT, receiverName: "Người nhận", lines: [{ ...payloadLine(DAY, c.sand, 5, 250_000), note: "xe hai" }] });
      return { a, b };
    }

    it("cùng tờ: gỡ bản thừa khỏi phiếu ngày, công nợ và dòng thuế; xét lại rồi ghi lại thì đủ như cũ", async () => {
      const { a, b } = await twice();
      expect(await debts()).toHaveLength(3);
      const group = await onlyGroup();
      expect(group).toMatchObject({ certain: false, by: "number" });
      // Bản có thuế được gợi ý giữ; ở đây chủ chọn giữ bản kia.
      expect(files(group)).toEqual([[b, "recorded"], [a, "recorded"]]);
      const res = await decideDuplicateGroup(samePaperVerdict(group, { keep: `${a}:1`, different: [] }, []));
      expect(res).toMatchObject({ ok: true, removed: [{ fileId: b, no: 1 }], recorded: [], unrecorded: [] });
      expect((await ledger()).map((r) => Number(r.qty))).toEqual([4]);
      expect(await debts()).toEqual([["lay_hang", 1_000_000]]);
      expect(await groups()).toEqual([]);
      expect(await handoffOf(b)).toMatchObject({ slips: [], held: [{ no: 1, copyOf: { fileId: a, no: 1 }, reviewed: { vat: VAT, receiverName: "Người nhận", lines: [{ qty: 5, note: "xe hai" }] } }] });

      const [decision] = (await getDuplicateReview()).decisions;
      expect(decision).toMatchObject({ verdict: "same", slip: { fileId: b, state: "held" }, other: { fileId: a }, revocable: true });
      expect(await reviewDecisionAgain(decision.id)).toEqual({ ok: true, reopened: [] });
      expect(await reviewDecisionAgain(decision.id)).toMatchObject({ ok: false });
      const again = await onlyGroup();
      expect(files(again)).toEqual([[a, "recorded"], [b, "held"]]);
      expect(await separate(again)).toMatchObject({ ok: true, recorded: [{ fileId: b, no: 1 }] });
      expect((await debts()).map(([type]) => type).sort()).toEqual(["lay_hang", "lay_hang", "thue_hd"]);
      const added = (await ledger()).at(-1)!;
      expect([Number(added.qty), added.cbVatTu, added.note!.match(/xe hai/g)]).toEqual([5, "Người nhận", ["xe hai"]]);
    });

    it("kỳ đã ký: không gỡ gì, không lưu quyết định, nêu đúng phiếu", async () => {
      const { a } = await twice();
      await bypassAudit(() => prisma.supplierReconciliation.updateMany({ where: { supplierId: w.s1, projectId: w.p1 }, data: { signedBySupplier: true } }));
      const group = await onlyGroup();
      const res = await decideDuplicateGroup(samePaperVerdict(group, { keep: `${a}:1`, different: [] }, []));
      expect(res).toMatchObject({ ok: false, message: expect.stringMatching(/^Phiếu 1 của tệp #\d+: .*đã được NCC ký/) });
      expect(await ledger()).toHaveLength(2);
      expect(await prisma.aiSlipDuplicateDecision.count()).toBe(0);
      expect((await onlyGroup()).fingerprint).toBe(group.fingerprint);
    });

    it("hai lần bấm cùng lúc: chỉ một lần có tác dụng", async () => {
      await twice();
      const group = await onlyGroup();
      const results = await Promise.all([keepFirst(group), keepFirst(group)]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toMatchObject({ message: GROUP_CHANGED });
      expect(await ledger()).toHaveLength(1);
      expect(await prisma.aiSlipDuplicateDecision.count({ where: { revokedAt: null } })).toBe(1);
    });

    it("dòng sổ vừa được sửa sau khi mở trang: lựa chọn cũ bị từ chối", async () => {
      await twice();
      const group = await onlyGroup();
      const [row] = await ledger();
      await prisma.supplierDeliveryDaily.update({ where: { id: row.id }, data: { qty: 7 } });
      expect(await keepFirst(group)).toMatchObject({ ok: false, message: GROUP_CHANGED });
      expect(await ledger()).toHaveLength(2);
    });

    it("bản thừa ở tệp đã bỏ: gỡ được mà vẫn xét lại và ghi lại được", async () => {
      const { a, b } = await twice();
      expect(await discardInboxItem(b)).toMatchObject({ ok: true });
      const group = await onlyGroup();
      expect(await decideDuplicateGroup(samePaperVerdict(group, { keep: `${a}:1`, different: [] }, []))).toMatchObject({ ok: true, removed: [{ fileId: b, no: 1 }] });
      const [decision] = (await getDuplicateReview()).decisions;
      expect(decision).toMatchObject({ slip: { fileId: b, state: "held" }, revocable: true, lost: false });
      expect(await reviewDecisionAgain(decision.id)).toMatchObject({ ok: true });
      expect(await separate(await onlyGroup())).toMatchObject({ ok: true, recorded: [{ fileId: b, no: 1 }] });
      expect(await ledger()).toHaveLength(2);
      expect((await inboxRow(b)).status).toBe("discarded");
    });

    it("dòng thuế của bản thừa đã được chuyển sang công trình khác: không gỡ, để kế toán tự gỡ", async () => {
      const { a } = await twice();
      await bypassAudit(() => prisma.ledgerTransaction.updateMany({ where: { transactionType: "thue_hd" }, data: { projectId: w.p2 } }));
      const res = await decideDuplicateGroup(samePaperVerdict(await onlyGroup(), { keep: `${a}:1`, different: [] }, []));
      expect(res).toMatchObject({ ok: false, message: expect.stringContaining("dòng thuế GTGT của phiếu đã được chuyển") });
      expect(await ledger()).toHaveLength(2);
      expect(await debts()).toHaveLength(3);
    });

    it("ảnh thứ ba giống cả hai phiếu đã xác nhận là khác nhau: lựa chọn sẵn không gỡ phiếu nào", async () => {
      const { a, b } = await twice();
      expect(await separate(await onlyGroup())).toMatchObject({ ok: true });
      const d = await read({});
      const group = await onlyGroup();
      expect(group.apart).toEqual([`${a}:1|${b}:1`]);
      const res = await keepFirst(group);
      expect(res).toMatchObject({ ok: true, removed: [], closed: [d] });
      expect(await ledger()).toHaveLength(2);
      expect(await groups()).toEqual([]);
    });

    it("lựa chọn không chia đủ các phiếu, hay giữ một phiếu ngoài nhóm, bị từ chối", async () => {
      const { a, b } = await twice();
      const group = await onlyGroup();
      const verdict = samePaperVerdict(group, suggestedChoice(group), []);
      for (const wrong of [{ ...verdict, same: [] }, { ...verdict, keep: { fileId: a + b + 5, no: 1 } }, { ...verdict, different: verdict.same }, { ...verdict, kind: "xóa" }]) {
        expect(await decideDuplicateGroup(wrong)).toMatchObject({ ok: false });
      }
      expect(await ledger()).toHaveLength(2);
    });
  });

  describe("phiếu còn ở tệp chờ duyệt", () => {
    it("ba ảnh của một tờ, một bản là phiếu khác: tách ra và để ngỏ đúng cặp còn lại", async () => {
      const a = await recorded();
      const b = await read({});
      const d = await read({ lines: [printedSand(6)] });
      const group = await onlyGroup();
      expect(files(group)).toEqual([[a, "recorded"], [b, "waiting"], [d, "waiting"]]);
      expect(await decideDuplicateGroup(samePaperVerdict(group, { ...suggestedChoice(group), different: [`${d}:1`] }, []))).toMatchObject({ ok: true, closed: [b], undecided: [] });
      expect(await groups()).toEqual([]);
      const model = (await getDeliveryReview(d))!;
      expect(model.confirmedCopies).toEqual([]);
      expect(model.crossFileHints).toEqual([]);
      // Đã xác nhận là phiếu khác nên ghi được ngay, không phải tick.
      expect(await commit(d, [slip(1, sand(6))])).toMatchObject({ slips: [{ no: 1 }], held: [] });
      expect(await ledger()).toHaveLength(2);
    });

    it("mọi phiếu của tệp đều có trong sổ từ ảnh khác: tệp tự đóng; xét lại thì tệp mở ra để duyệt", async () => {
      const a = await recorded();
      const b = await read({});
      const group = await onlyGroup();
      expect(await confirmCertainGroups([{ groupKey: group.key, fingerprint: group.fingerprint }])).toMatchObject({ ok: true, confirmed: 1, closed: [b] });
      expect(await inboxRow(b)).toMatchObject({ status: "handed_off", handoffKind: "deliveries", handoff: { slips: [], held: [], skipped: [{ no: 1 }] } });
      expect(await ledger()).toHaveLength(1);
      const [decision] = (await getDuplicateReview()).decisions;
      expect(decision).toMatchObject({ slip: { fileId: b, state: "skipped" }, other: { fileId: a }, revocable: true });
      expect(await reviewDecisionAgain(decision.id)).toEqual({ ok: true, reopened: [b] });
      expect(await inboxRow(b)).toMatchObject({ status: "extracted", handoff: null, handoffKind: null });
      expect(files(await onlyGroup())).toEqual([[a, "recorded"], [b, "waiting"]]);
    });

    it("tệp tự đóng rồi bị bỏ: không mời xét lại, và lệnh xét lại bị từ chối thay vì báo là đã đưa về chờ xét", async () => {
      await recorded();
      const b = await read({});
      expect(await keepFirst(await onlyGroup())).toMatchObject({ closed: [b] });
      expect(await discardInboxItem(b)).toMatchObject({ ok: true });
      const [decision] = (await getDuplicateReview()).decisions;
      expect(decision).toMatchObject({ slip: { fileId: b, state: "skipped" }, revocable: false, lost: false });
      expect(await reviewDecisionAgain(decision.id)).toMatchObject({ ok: false, message: COPY_DISCARDED });
      expect((await getDuplicateReview()).decisions).toHaveLength(1);
    });

    it("ảnh ở giữa chuỗi bị bỏ: phiếu đã bỏ qua vẫn được coi là có trong sổ, không mời nhập tay lần nữa", async () => {
      const middle = await read({}, { slipNumber: "0080", lines: [printedSand(9)] });
      const last = await read({}, { slipNumber: "0081", lines: [printedSand(8)] });
      await decideDuplicateGroup(samePaperVerdict(await onlyGroup(), { keep: `${middle}:1`, different: [] }, []));
      const a = await recorded();
      await keepFirst(await onlyGroup());
      await commit(last, [slip(2, { slipNumber: "0081", ...sand(8) })], { skipped: [1], copies: [1] });
      expect(await discardInboxItem(middle)).toMatchObject({ ok: true });
      const { decisions, photos } = await getDuplicateReview();
      expect(decisions).toMatchObject([{ slip: { fileId: last, state: "skipped" }, lost: false, revocable: false }]);
      expect(photos.find((p) => p.fileId === last)).toMatchObject({ status: "ready", reasons: [`Phiếu 1 trùng với phiếu 1 của tệp #${a}`] });
    });

    it("một bản là tờ riêng, hai bản kia là một tờ khác trông giống hệt: tách ra rồi mới hỏi hai bản kia", async () => {
      const unnumbered = { slipNumber: null };
      const a = await recorded(4, unnumbered);
      const b = await read(unnumbered);
      const d = await read(unnumbered);
      const split = await onlyGroup();
      const verdict = samePaperVerdict(split, { keep: `${a}:1`, different: [`${b}:1`, `${d}:1`] }, []);
      expect(await decideDuplicateGroup(verdict)).toMatchObject({ ok: true, undecided: [{ fileId: b, no: 1 }, { fileId: d, no: 1 }] });
      const pair = await onlyGroup();
      expect(files(pair)).toEqual([[b, "waiting"], [d, "waiting"]]);
      await keepFirst(pair);
      await commit(b, [slip(1, unnumbered)]);
      expect((await inboxRow(d)).status).toBe("handed_off");
      expect(await ledger()).toHaveLength(2);
    });

    it("AI thấy nhiều phiếu hơn số chép được thì không tự đóng: ảnh có thể còn phiếu chưa ai xem", async () => {
      await recorded();
      const b = await extractedFile(h.spool, w, readResult([readSlip({ date: DAY })], { slipsSeen: 2 }));
      expect(await keepFirst(await onlyGroup())).toMatchObject({ ok: true, closed: [] });
      expect((await inboxRow(b)).status).toBe("extracted");
    });

    it("hai ảnh cùng chờ: giữ bản nào thì bản kia tự đóng ngay khi bản đó được ghi", async () => {
      const a = await read({});
      const b = await read({});
      expect(await keepFirst(await onlyGroup())).toMatchObject({ ok: true, closed: [] });
      expect((await inboxRow(b)).status).toBe("extracted");
      await commit(a, [slip(1)]);
      expect((await inboxRow(b)).status).toBe("handed_off");
      expect(await ledger()).toHaveLength(1);
    });

    it("hai ảnh cùng chờ: ảnh kia được ghi trước thì phiếu vào sổ từ ảnh đó; bỏ một ảnh thì phiếu vẫn còn ở ảnh kia", async () => {
      const a = await read({});
      const b = await read({}, { slipNumber: "0080", lines: [printedSand(9)] });
      expect(await keepFirst(await onlyGroup())).toMatchObject({ ok: true, closed: [] });
      const pending = (await getDeliveryReview(b))!;
      expect(pending.confirmedCopies).toEqual([]);
      expect(pending.crossFileHints).toMatchObject([{ no: 1, fileId: a, state: "waiting" }]);
      // Chưa bản nào vào sổ nên không được bỏ qua như bản chụp lại.
      expect(await commitReviewed(b, filePayload([slip(2, { slipNumber: "0080", ...sand(9) })], { skipped: [1], copies: [1] }))).toMatchObject({ ok: false, message: DECISIONS_CHANGED });
      await commit(b, [slip(1), slip(2, { slipNumber: "0080", ...sand(9) })]);
      expect((await ledger()).map((r) => Number(r.qty))).toEqual([4, 9]);
      expect(await inboxRow(a)).toMatchObject({ status: "handed_off", handoff: { slips: [], skipped: [{ no: 1 }] } });
      expect((await getDuplicateReview()).photos.map((p) => p.status)).toEqual(["ready", "ready"]);
    });

    it("bỏ tệp của bản được gợi ý giữ: bản kia vẫn chờ duyệt như thường", async () => {
      const a = await read({});
      const b = await read({});
      await keepFirst(await onlyGroup());
      expect(await discardInboxItem(a)).toMatchObject({ ok: true });
      expect((await getDeliveryReview(b))!.confirmedCopies).toEqual([]);
      expect(await commit(b, [slip(1)])).toMatchObject({ slips: [{ no: 1 }] });
      expect(await ledger()).toHaveLength(1);
    });

    it("trang mở từ trước khi bấm «Xét lại»: không lặng lẽ bỏ qua phiếu vừa được đưa về chờ xét", async () => {
      await recorded();
      const b = await read({}, { slipNumber: "0080", lines: [printedSand(9)] });
      await keepFirst(await onlyGroup());
      const stale = filePayload([slip(2, { slipNumber: "0080", ...sand(9) })], { skipped: [1], copies: [1] });
      const [decision] = (await getDuplicateReview()).decisions;
      expect(await reviewDecisionAgain(decision.id)).toEqual({ ok: true, reopened: [] });
      expect(await commitReviewed(b, stale)).toMatchObject({ ok: false, message: DECISIONS_CHANGED });
      expect(files(await onlyGroup())).toHaveLength(2);
    });

    it("tệp đã tự đóng mà bản trong sổ bị xóa sau đó: quyết định vẫn hiện để mở lại tệp", async () => {
      await recorded();
      const b = await read({});
      expect(await keepFirst(await onlyGroup())).toMatchObject({ closed: [b] });
      const [row] = await ledger();
      await softDeleteDelivery(row.id, w.s1);
      const [decision] = (await getDuplicateReview()).decisions;
      expect(decision).toMatchObject({ lost: true, revocable: true, slip: { fileId: b, state: "skipped" }, other: { state: null } });
      expect(await reviewDecisionAgain(decision.id)).toEqual({ ok: true, reopened: [b] });
      expect((await inboxRow(b)).status).toBe("extracted");
    });

    describe("phiếu lẻ đã có trong bảng kê", () => {
      const DAYS = [DAY, "2026-12-04", "2026-12-05"];
      const readStatement = () => read({ slipNumber: null, lines: DAYS.map((date, i) => ({ ...printedSand(4 + i), date })) });

      it("bảng kê được ghi đủ dòng thì tệp phiếu lẻ tự đóng", async () => {
        const statement = await readStatement();
        const single = await read({ slipNumber: null });
        const group = await onlyGroup();
        expect(group).toMatchObject({ kind: "statement", keepable: [`${statement}:1`] });
        expect(await keepFirst(group)).toMatchObject({ ok: true, closed: [] });
        await commit(statement, [slip(1, { slipNumber: null, lines: DAYS.map((date, i) => payloadLine(date, c.sand, 4 + i, 250_000)) })]);
        expect(await inboxRow(single)).toMatchObject({ status: "handed_off", handoff: { slips: [], skipped: [{ no: 1 }] } });
        expect(await ledger()).toHaveLength(3);
      });

      it("người duyệt bỏ dòng đó khi ghi bảng kê: phiếu lẻ vẫn chờ duyệt, không mất lần giao", async () => {
        const statement = await readStatement();
        const single = await read({ slipNumber: null });
        await keepFirst(await onlyGroup());
        await commit(statement, [slip(1, { slipNumber: null, lines: DAYS.slice(1).map((date, i) => payloadLine(date, c.sand, 5 + i, 250_000)) })]);
        expect((await inboxRow(single)).status).toBe("extracted");
        expect((await getDeliveryReview(single))!.confirmedCopies).toEqual([]);
        expect(await commit(single, [slip(1, { slipNumber: null })])).toMatchObject({ slips: [{ no: 1 }] });
        expect(await ledger()).toHaveLength(3);
      });

      describe("hai chuyến cùng khối lượng trong một ngày", () => {
        const SECOND = { slipNumber: "0072" };
        const rows = [[DAY, 4], [DAY, 4], ["2026-12-04", 6]] as const;
        const readTwoTrucks = () => read({ slipNumber: null, lines: rows.map(([date, qty]) => ({ ...printedSand(qty), date })) });
        const list = (from: number) => slip(1, { slipNumber: null, lines: rows.slice(from).map(([date, qty]) => payloadLine(date, c.sand, qty, 250_000)) });
        const quantities = async () => (await ledger()).map((r) => Number(r.qty)).sort();

        it("đã xác nhận cả hai phiếu có trong bảng kê mà bảng kê chỉ ghi một dòng: đóng một phiếu, phiếu kia vẫn phải được ghi", async () => {
          const statement = await readTwoTrucks();
          const singles = [await read({}), await read(SECOND)];
          for (let i = 0; i < singles.length; i++) await keepFirst((await groups())[0]);
          expect(await groups()).toEqual([]);
          await commit(statement, [list(1)]);
          expect((await Promise.all(singles.map(inboxRow))).map((f) => f.status)).toEqual(["handed_off", "extracted"]);
          await commit(singles[1], [slip(1, SECOND)], { acks: (await warningsOf(singles[1], [slip(1, SECOND)])) });
          expect(await quantities()).toEqual([4, 4, 6]);
          expect(await groups()).toEqual([]);
        });

        it("dòng của bảng kê đã tính cho một phiếu thì không dùng để gỡ phiếu kia khỏi sổ", async () => {
          await recorded();
          const statement = await readTwoTrucks();
          const second = await read(SECOND);
          const listed = (await groups()).find((g) => g.open.some((s) => s.fileId === second))!;
          expect(await keepFirst(listed)).toMatchObject({ ok: true });
          await commit(statement, [list(1)], { acks: await warningsOf(statement, [list(1)]) });
          expect((await inboxRow(second)).status).toBe("handed_off");
          expect(await quantities()).toEqual([4, 4, 6]);
          expect(await groups()).toEqual([]);
        });

        it("ảnh thứ hai của phiếu đã tính vào bảng kê: hỏi đúng phiếu đó, gỡ khỏi sổ khi là một tờ", async () => {
          const statement = await readTwoTrucks();
          const first = await read({});
          await keepFirst(await onlyGroup());
          await commit(statement, [list(1)]);
          expect((await inboxRow(first)).status).toBe("handed_off");
          const again = await read({});
          await commit(again, [slip(1)], { acks: await warningsOf(again, [slip(1)]) });
          const group = await onlyGroup();
          expect(group).toMatchObject({ kind: "statement", by: "number", mergeable: true, listedCopy: { fileId: first } });
          expect(await keepFirst(group)).toMatchObject({ ok: true, removed: [{ fileId: again, no: 1 }] });
          expect(await quantities()).toEqual([4, 6]);
          expect((await getDuplicateReview()).photos.map((p) => p.status)).toEqual(["ready", "ready", "ready"]);
          // Dòng đó bị xóa khỏi bảng kê: phiếu giữ lại hiện lại để ghi, không bị mất.
          const row = (await ledger()).find((r) => Number(r.qty) === 4)!;
          await softDeleteDelivery(row.id, w.s1);
          expect(files(await onlyGroup())).toEqual([[again, "held"]]);
        });
      });

      it("phiếu lẻ đã ghi, bảng kê ghi phần còn lại: sổ đang đúng nên không báo trùng; còn chờ thì cũng không tự đóng", async () => {
        const twoDays = [[DAY, 4], ["2026-12-04", 6]] as const;
        const readTwoDays = () => read({ slipNumber: null, lines: twoDays.map(([date, qty]) => ({ ...printedSand(qty), date })) });
        const rest = slip(1, { slipNumber: null, date: "2026-12-04", lines: [payloadLine("2026-12-04", c.sand, 6, 250_000)] });
        await recorded();
        const statement = await readTwoDays();
        expect(await onlyGroup()).toMatchObject({ kind: "statement", mergeable: false });
        await commit(statement, [rest]);
        expect(await groups()).toEqual([]);
        expect((await ledger()).map((r) => Number(r.qty))).toEqual([4, 6]);
      });

      it("đã gỡ vì có trong bảng kê, xét lại rồi dòng đó bị xóa: phiếu lẻ hiện lại để ghi, không bị gộp với bảng kê", async () => {
        const statement = await readStatement();
        await commit(statement, [slip(1, { slipNumber: null, lines: DAYS.map((date, i) => payloadLine(date, c.sand, 4 + i, 250_000)) })]);
        const single = await read({});
        await commit(single, [slip(1)], { acks: await warningsOf(single, [slip(1)]) });
        expect(await keepFirst(await onlyGroup())).toMatchObject({ removed: [{ fileId: single, no: 1 }] });
        const [decision] = (await getDuplicateReview()).decisions;
        expect(await reviewDecisionAgain(decision.id)).toMatchObject({ ok: true });
        expect(await onlyGroup()).toMatchObject({ kind: "statement", listedCopy: null });
        const [row] = await ledger();
        await softDeleteDelivery(row.id, w.s1);
        const alone = await onlyGroup();
        expect(files(alone)).toEqual([[single, "held"]]);
        expect(await separate(alone)).toMatchObject({ ok: true, recorded: [{ fileId: single, no: 1 }] });
        expect((await ledger()).map((r) => Number(r.qty)).sort()).toEqual([4, 5, 6]);
      });

      it("người duyệt đã sửa số lượng của phiếu lẻ: số AI đọc sai không làm nó thành trùng với dòng của bảng kê", async () => {
        const statement = await readStatement();
        await commit(statement, [slip(1, { slipNumber: null, lines: DAYS.map((date, i) => payloadLine(date, c.sand, 4 + i, 250_000)) })]);
        const single = await read({});
        const fixed = slip(1, sand(14));
        await commit(single, [fixed], { acks: await warningsOf(single, [fixed]) });
        expect(await groups()).toEqual([]);
        expect(await ledger()).toHaveLength(4);
      });
    });

    it("tệp còn phiếu khác: phiếu thừa được bỏ sẵn và khóa ở trang duyệt; ghi nó thì server từ chối; ghi xong thì hết xét lại", async () => {
      const a = await recorded();
      const b = await read({}, { slipNumber: "0080", lines: [printedSand(9)] });
      const stale = filePayload([slip(1), slip(2, { slipNumber: "0080", ...sand(9) })]);
      expect(await keepFirst(await onlyGroup())).toMatchObject({ ok: true, closed: [] });
      const model = (await getDeliveryReview(b))!;
      expect(model.confirmedCopies).toMatchObject([{ no: 1 }]);
      expect(initialReview(model).slips.map((s) => s.skipped)).toEqual([true, false]);
      expect(await commitReviewed(b, stale)).toMatchObject({ ok: false });
      expect(await commit(b, [slip(2, { slipNumber: "0080", ...sand(9) })], { skipped: [1], copies: [1] })).toMatchObject({ slips: [{ no: 2 }], skipped: [{ no: 1 }] });
      expect((await ledger()).map((r) => Number(r.qty))).toEqual([4, 9]);

      const [decision] = (await getDuplicateReview()).decisions;
      expect(decision).toMatchObject({ slip: { fileId: b }, other: { fileId: a }, revocable: false });
      expect(await reviewDecisionAgain(decision.id)).toMatchObject({ ok: false, message: SKIPPED_FOR_GOOD });
    });
  });

  describe("đánh dấu ảnh đã kiểm tra và duyệt", () => {
    const photo = async (id: number) => (await getDuplicateReview()).photos.find((p) => p.fileId === id)!;

    it("còn nhóm chưa xét thì chưa đánh dấu được; xét xong thì đánh dấu cả đợt; bỏ dấu được", async () => {
      const a = await recorded();
      const b = await read({});
      await commit(b, [slip(1)]);
      const d = await recorded(9, { slipNumber: "0080" });
      expect((await getDuplicateReview()).photos.map((p) => [p.fileId, p.status])).toEqual([[d, "ready"], [b, "blocked"], [a, "blocked"]]);
      expect(await markChecked([a], true)).toMatchObject({ ok: false });
      expect(await markChecked([a, d], false)).toEqual({ ok: true, checked: [d], refused: [a] });

      await keepFirst(await onlyGroup());
      expect(await photo(b)).toMatchObject({ status: "ready", recorded: 0, reasons: [`Phiếu 1 trùng với phiếu 1 của tệp #${a}`] });
      expect(await markChecked([a, b], false)).toEqual({ ok: true, checked: [a, b], refused: [] });
      expect(await inboxRow(a)).toMatchObject({ checkedById: OWNER, checkedAt: expect.any(Date) });
      const listing = await listInboxItems();
      if (listing.view !== "owner") throw new Error("Phải là danh sách của chủ");
      expect(listing.items.map((i) => i.checked)).toEqual([true, true, true]);
      expect(await unmarkChecked(a)).toEqual({ ok: true });
      expect((await photo(a)).checkedAt).toBeNull();
    });

    it("ảnh có phiếu bỏ qua mà không thấy ở đâu khác: chỉ đánh dấu từng ảnh sau khi chủ đã đọc lý do", async () => {
      const b = await read({}, { slipNumber: "0080", lines: [printedSand(9)] });
      await commit(b, [slip(1)], { skipped: [2] });
      expect(await photo(b)).toMatchObject({ status: "attention", reasons: [expect.stringMatching(/^Phiếu 2 đã bỏ qua lúc ghi, không thấy bản nào khác/)] });
      expect(await markChecked([b], false)).toMatchObject({ ok: false });
      expect(await markChecked([b], true)).toEqual({ ok: true, checked: [b], refused: [] });
    });

    it("gỡ bản thừa của ảnh đã đánh dấu thì dấu mất, vì nội dung ảnh trong sổ đã đổi", async () => {
      const a = await recorded(4);
      expect(await markChecked([a], false)).toMatchObject({ ok: true });
      const b = await recorded(5, { vat: { amount: 100_000, invoiceNo: "HĐ-71" } });
      const group = await onlyGroup();
      expect(files(group)[0]).toEqual([a, "recorded"]);
      await decideDuplicateGroup(samePaperVerdict(group, { keep: `${b}:1`, different: [] }, []));
      expect(await photo(a)).toMatchObject({ checkedAt: null, status: "ready" });
    });
  });

  it("nhân viên không dùng được lệnh nào của trang rà soát và không thấy gì về phiếu trùng", async () => {
    const a = await recorded();
    await read({});
    const group = await onlyGroup();
    as(STAFF);
    expect(await keepFirst(group)).toMatchObject({ ok: false });
    expect(await confirmCertainGroups([{ groupKey: group.key, fingerprint: group.fingerprint }])).toMatchObject({ ok: false });
    expect(await markChecked([a], false)).toMatchObject({ ok: false });
    expect(await unmarkChecked(a)).toMatchObject({ ok: false });
    expect(await reviewDecisionAgain(1)).toMatchObject({ ok: false });
    expect(JSON.stringify(await listInboxItems())).not.toMatch(/openDuplicateGroups|checked/);
    expect(await prisma.aiSlipDuplicateDecision.count()).toBe(0);
  });
});
