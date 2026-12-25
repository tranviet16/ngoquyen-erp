/**
 * Ghi mọi phiếu giao hàng của một tệp (phiếu thường, bảng kê, biên bản đối chiếu nhiều ngày) đã duyệt vào sổ phiếu ngày
 * của NCC trong **một transaction** (`withInboxHandoff`, loại `deliveries`): ghi hết hoặc không ghi gì. Mỗi phiếu mang
 * NCC, công trình và ngày của nó; NCC và dự án chủ xác nhận lúc phân loại chỉ là mặc định.
 *
 * Trước transaction, server đối chiếu payload với **kết quả đọc đã lưu** (`delivery-commit-checks.ts`): mọi phiếu AI chép
 * được phải được ghi hoặc được bỏ qua, và mọi câu phải xác nhận được tính lại ở server. Payload phải mang dấu của đúng lần
 * đọc đang lưu (kiểm lại dưới khóa dòng). Trong transaction, theo thứ tự:
 *   1. khóa mọi NCC (`lockSuppliers`, tự sắp theo id nên hai tệp chồng NCC không khóa chết nhau);
 *   2. mọi kiểm tra của đường nhập tay cho từng phiếu: NCC, công trình, Chủ thể khi ghi thuế, kỳ chưa ký, vật tư;
 *   3. tính lại cảnh báo trùng dưới khóa và so với các khóa đã tick;
 *   4. ghi mọi dòng và mọi dòng Thuế HĐ của mọi phiếu theo **thứ tự ngày**: kỳ tháng tự tạo không chèn được vào trước
 *      kỳ gần nhất của cặp, nên phiếu tháng trước phải vào sổ trước.
 * Lỗi ở bất kỳ bước nào làm rollback tất cả. Ghi chú mỗi dòng mang "Hộp tệp AI #<id> · phiếu <số>" để truy ngược.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toBusinessDateFromInput } from "@/lib/ledger/business-date";
import { LedgerService } from "@/lib/ledger/ledger-service";
import { transactionSchema } from "@/lib/cong-no-vt/schemas";
import { lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import { createDeliveryLineInTx } from "@/lib/vat-tu-ncc/delivery-lines-tx";
import { isModuleReleased } from "@/lib/acl/module-availability";
import { HANDOFF_STALE, ITEM_GONE, withInboxHandoff, type InboxTx } from "./handoff-tx";
import { READ_REPLACED, readTokenOf } from "./inbox-store";
import { isoToDmy, parseSlipDate } from "./delivery-draft";
import {
  assertConfirmations, assertEverySlipHandled, assertSlipsWritable, deliveryTargetOf, proposalHasSeveralDocuments, slipLabeler,
  type SlipLabeler, type WritableFacts,
} from "./delivery-commit-checks";
import type { DeliveryCommitPayload, DeliveryCommitSlip } from "./delivery-commit-schema";
import type { DeliveryDuplicate } from "./delivery-duplicate-match";
import { findDeliveryDuplicates, INBOX_NOTE_PREFIX, type DuplicateSlipQuery } from "./delivery-duplicates";
import type { RecordedSlip, SkippedSlip } from "./delivery-recorded-slips";
import { isNumberDoubted } from "./delivery-slip-number";
import { buildDeliverySlipSet, printedLinesOf, type SlipDraft } from "./delivery-slip-set";
import { readStoredDelivery, type StoredSlip } from "./extract/delivery-extract-schema";

export const DUPLICATES_CHANGED = "Cảnh báo trùng vừa thay đổi — kiểm tra lại và tick xác nhận";
export const DELIVERY_MODULE_CLOSED = "Module Vật tư – NCC chưa mở — bật module đó trước khi ghi phiếu";
export const VAT_MODULE_CLOSED = "Module Công nợ vật tư chưa mở — bỏ chọn ghi thuế GTGT, hoặc bật module đó trước khi ghi";

export type DeliveryCommitResult =
  | { committed: true; slips: RecordedSlip[]; skipped: SkippedSlip[] }
  | { committed: false; duplicates: DeliveryDuplicate[] };

function duplicateQueryOf(slip: DeliveryCommitSlip, stored: StoredSlip, read: SlipDraft): DuplicateSlipQuery {
  return {
    no: slip.no, supplierId: slip.supplierId, projectId: slip.projectId, slipNumber: slip.slipNumber,
    numberDoubted: isNumberDoubted(stored.unsure, stored.slipNumber, slip.slipNumber),
    lines: slip.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, date: l.date })),
    printed: printedLinesOf(read),
    vat: slip.vat ? { date: slip.date, invoiceNo: slip.vat.invoiceNo } : null,
  };
}

/** Phiếu bỏ qua, dựng từ kết quả đọc đã lưu. Ngày không hiểu được thì giữ như in. */
function skippedSlipOf(no: number, stored: StoredSlip): SkippedSlip {
  const date = parseSlipDate(stored.date);
  return { no, position: stored.position.trim(), slipNumber: stored.slipNumber?.trim() || null, date: date === "invalid" ? stored.date : date };
}

interface WriteContext {
  itemId: number;
  manySlips: boolean;
  facts: WritableFacts;
  labelled: SlipLabeler;
}

async function writeLine(tx: InboxTx, ctx: WriteContext, slip: DeliveryCommitSlip, line: DeliveryCommitSlip["lines"][number]): Promise<number> {
  const slipName = slip.slipNumber || (ctx.manySlips ? `thứ ${slip.no} trong ảnh` : null);
  const baseNote = `${INBOX_NOTE_PREFIX}${ctx.itemId}${slipName ? ` · phiếu ${slipName}` : ""}`;
  const created = await createDeliveryLineInTx(tx, {
    supplierId: slip.supplierId, projectId: slip.projectId, date: line.date, itemId: line.itemId, qty: line.qty,
    unit: ctx.facts.unitOf.get(line.itemId)!,
    unitPrice: line.unitPrice ?? undefined,
    totalAmount: line.unitPrice !== null ? line.totalAmount ?? undefined : undefined,
    cbVatTu: slip.receiverName || undefined,
    note: line.note ? `${baseNote} · ${line.note}` : baseNote,
  }, toBusinessDateFromInput(line.date), { adminUserId: null });
  return created.id;
}

/** Như đường nhập tay ở tab Thanh toán: tiền thuế ở cột TT, cột HĐ và % VAT để 0; Chủ thể suy từ công trình. */
async function writeVat(tx: InboxTx, ctx: WriteContext, slip: DeliveryCommitSlip, vat: NonNullable<DeliveryCommitSlip["vat"]>): Promise<number> {
  const data = transactionSchema.parse({
    date: slip.date,
    transactionType: "thue_hd",
    entityId: ctx.facts.vatEntityOf.get(slip.projectId)!,
    partyId: slip.supplierId,
    projectId: slip.projectId,
    amountTt: String(vat.amount),
    vatPctTt: "0",
    amountHd: "0",
    vatPctHd: "0",
    invoiceNo: vat.invoiceNo,
    invoiceDate: slip.date,
    content: `Thuế GTGT theo chứng từ ngày ${isoToDmy(slip.date)} — ${INBOX_NOTE_PREFIX}${ctx.itemId}`,
    status: "pending",
  });
  return (await new LedgerService("material").create(data, tx)).id;
}

/** Id đã ghi của từng phiếu; `deliveryIds` theo thứ tự dòng của phiếu, không theo thứ tự ghi. */
interface WrittenSlip {
  deliveryIds: number[];
  vatTransactionId: number | null;
}

/** Ghi tuần tự mọi dòng và dòng thuế của mọi phiếu theo ngày tăng dần; cùng ngày thì dòng hàng trước thuế. */
async function writeSlips(tx: InboxTx, ctx: WriteContext, slips: readonly DeliveryCommitSlip[]): Promise<Map<number, WrittenSlip>> {
  const written = new Map<number, WrittenSlip>(slips.map((s) => [s.no, { deliveryIds: [], vatTransactionId: null }]));
  const entries = slips.flatMap((slip) => [
    ...slip.lines.map((line, index) => ({
      date: line.date, tax: 0, no: slip.no, index,
      write: async () => { written.get(slip.no)!.deliveryIds[index] = await writeLine(tx, ctx, slip, line); },
    })),
    ...(slip.vat ? [{
      date: slip.date, tax: 1, no: slip.no, index: 0,
      write: async () => { written.get(slip.no)!.vatTransactionId = await writeVat(tx, ctx, slip, slip.vat!); },
    }] : []),
  ]).sort((a, b) => a.date.localeCompare(b.date) || a.tax - b.tax || a.no - b.no || a.index - b.index);
  for (const entry of entries) await ctx.labelled(entry.no, entry.write);
  return written;
}

export async function commitDeliveryItem(itemId: number, ownerId: string, payload: DeliveryCommitPayload): Promise<DeliveryCommitResult> {
  const item = await prisma.aiInboxFile.findUnique({
    where: { id: itemId }, select: { status: true, handoff: true, confirmed: true, extraction: true, proposal: true, readStartedAt: true },
  });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  if (item.status !== "extracted" || item.handoff !== null) throw new Error(HANDOFF_STALE);
  if (readTokenOf(item.readStartedAt) !== payload.readToken) throw new Error(READ_REPLACED);
  const target = deliveryTargetOf(item.confirmed);
  if (!target) throw new Error("Phiếu chưa được xác nhận với một NCC và một dự án — bỏ tệp rồi tải lại");
  const stored = readStoredDelivery(item.extraction);
  if (!stored) throw new Error("Kết quả đọc của tệp không đúng dạng phiếu giao hàng — bỏ tệp rồi tải lại");

  const manySlips = stored.slips.length > 1;
  const labelled = slipLabeler(manySlips);
  assertEverySlipHandled(payload, stored);
  await assertConfirmations(payload, stored, { target, severalDocuments: proposalHasSeveralDocuments(item.proposal), labelled });
  const recordsVat = payload.slips.some((s) => s.vat !== null);
  // Phiếu ghi vào sổ của module Vật tư – NCC: module đó phải đã mở (như bàn giao import kiểm màn import).
  if (!(await isModuleReleased("vat-tu-ncc"))) throw new Error(DELIVERY_MODULE_CLOSED);
  // Dòng thuế ghi vào sổ Công nợ vật tư: module đó cũng phải đã mở. Kiểm lại trong transaction trước khi ghi.
  if (recordsVat && !(await isModuleReleased("cong-no-vt"))) throw new Error(VAT_MODULE_CLOSED);

  // Dựng lại bản đọc như trang duyệt, để hai bên nhận ra bảng kê như nhau; không cần danh mục vật tư.
  const read = buildDeliverySlipSet(stored, [], { severalDocuments: false, readerCopiesAll: false });
  const query = { fileId: itemId, slips: payload.slips.map((s) => duplicateQueryOf(s, stored.slips[s.no - 1], read.slips[s.no - 1])) };
  const acks = new Set(payload.acks);
  const unacked = (list: DeliveryDuplicate[]) => list.some((d) => !acks.has(d.key));
  // Kiểm trước (ngoài transaction) để người duyệt thấy danh sách trùng mà không mở khung bàn giao.
  const before = await findDeliveryDuplicates(prisma, query);
  if (unacked(before.duplicates)) return { committed: false, duplicates: before.duplicates };

  const { slips, skipped } = await withInboxHandoff(
    { itemId, ownerId, expect: ["extracted"], kind: "deliveries", confirmed: item.confirmed as Prisma.InputJsonValue },
    async (tx, row) => {
      // Đọc lại chen vào sau bước kiểm trước: `stored` ở trên là của lần đọc cũ.
      if (readTokenOf(row.readStartedAt) !== payload.readToken) throw new Error(READ_REPLACED);
      // Mặc định đọc trước khung phải khớp lựa chọn trên dòng đã khóa (lựa chọn không đổi sau khi đọc chi tiết).
      const locked = deliveryTargetOf(row.confirmed);
      if (locked?.supplierId !== target.supplierId || locked.projectId !== target.projectId) throw new Error(HANDOFF_STALE);
      await lockSuppliers(tx, payload.slips.map((s) => s.supplierId));
      const facts = await assertSlipsWritable(tx, payload.slips, { confirmedProjectId: target.projectId, labelled });
      const { duplicates, statements } = await findDeliveryDuplicates(tx, query);
      if (unacked(duplicates)) throw new Error(DUPLICATES_CHANGED);
      if (recordsVat && !(await isModuleReleased("cong-no-vt"))) throw new Error(VAT_MODULE_CLOSED);

      const written = await writeSlips(tx, { itemId, manySlips, facts, labelled }, payload.slips);
      const slips: RecordedSlip[] = [...payload.slips].sort((a, b) => a.no - b.no).map((s) => ({
        no: s.no, position: stored.slips[s.no - 1].position.trim() || null, supplierId: s.supplierId, projectId: s.projectId, date: s.date,
        slipNumber: s.slipNumber || null, numberDoubted: query.slips.find((q) => q.no === s.no)!.numberDoubted,
        statement: statements.has(s.no),
        ...written.get(s.no)!,
      }));
      const skipped = [...payload.skipped].sort((a, b) => a - b).map((no) => skippedSlipOf(no, stored.slips[no - 1]));
      // Ba trường gốc là của phiếu đầu tiên đã ghi, cho link "Mở trang phiếu ngày" ở danh sách tệp.
      const [first] = slips;
      return { supplierId: first.supplierId, projectId: first.projectId, date: first.date, slips, skipped };
    },
  );
  return { committed: true, slips, skipped };
}
