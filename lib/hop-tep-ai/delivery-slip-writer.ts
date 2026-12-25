/**
 * Ghi các phiếu giao hàng đã duyệt vào sổ phiếu ngày và sổ công nợ, bên trong một transaction đã khóa NCC và đã qua
 * `assertSlipsWritable`. Dùng khi ghi cả tệp (`delivery-commit.ts`) và khi ghi một phiếu giữ lại mà chủ xác nhận là phiếu
 * khác (`duplicate-review-apply.ts`). Kèm phần dựng câu hỏi so trùng và các mục của bàn giao, để hai đường ghi như nhau.
 *
 * Mọi dòng và mọi dòng Thuế HĐ được ghi theo **thứ tự ngày**: kỳ tháng tự tạo không chèn được vào trước kỳ gần nhất của cặp,
 * nên phiếu tháng trước phải vào sổ trước. Ghi chú mỗi dòng mang "Hộp tệp AI #<id> · phiếu <số>" để truy ngược.
 */

import "server-only";
import { transactionSchema } from "@/lib/cong-no-vt/schemas";
import { toBusinessDateFromInput } from "@/lib/ledger/business-date";
import { LedgerService } from "@/lib/ledger/ledger-service";
import { createDeliveryLineInTx } from "@/lib/vat-tu-ncc/delivery-lines-tx";
import type { SlipLabeler, WritableFacts } from "./delivery-commit-checks";
import type { DeliveryCommitSlip } from "./delivery-commit-schema";
import { isoToDmy, parseSlipDate } from "./delivery-draft";
import { INBOX_NOTE_PREFIX, type DuplicateSlipQuery } from "./delivery-duplicates";
import type { RecordedSlip, SkippedSlip } from "./delivery-recorded-slips";
import { isNumberDoubted } from "./delivery-slip-number";
import { buildDeliverySlipSet, printedLinesOf } from "./delivery-slip-set";
import type { StoredDelivery } from "./extract/delivery-extract-schema";
import type { InboxTx } from "./handoff-tx";

/** Các phiếu đã duyệt ở dạng hàm so trùng cần; bản đọc dựng như trang duyệt, để hai bên nhận ra bảng kê như nhau. */
export function duplicateQueriesOf(slips: readonly DeliveryCommitSlip[], stored: StoredDelivery): DuplicateSlipQuery[] {
  // Không cần danh mục vật tư: chỉ lấy các dòng như in.
  const read = buildDeliverySlipSet(stored, [], { severalDocuments: false, readerCopiesAll: false });
  return slips.map((slip) => {
    const own = stored.slips[slip.no - 1];
    return {
      no: slip.no, supplierId: slip.supplierId, projectId: slip.projectId, slipNumber: slip.slipNumber,
      numberDoubted: isNumberDoubted(own.unsure, own.slipNumber, slip.slipNumber),
      lines: slip.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, date: l.date })),
      printed: printedLinesOf(read.slips[slip.no - 1]),
      vat: slip.vat ? { date: slip.date, invoiceNo: slip.vat.invoiceNo } : null,
    };
  });
}

/** Chỗ của phiếu trong ảnh như AI nêu; null khi không nêu. */
export const positionOf = (stored: StoredDelivery, no: number): string | null => stored.slips[no - 1].position.trim() || null;

/** Phiếu bỏ qua, dựng từ kết quả đọc đã lưu. Ngày không hiểu được thì giữ như in. */
export function skippedSlipOf(stored: StoredDelivery, no: number): SkippedSlip {
  const own = stored.slips[no - 1];
  const date = parseSlipDate(own.date);
  return { no, position: own.position.trim(), slipNumber: own.slipNumber?.trim() || null, date: date === "invalid" ? own.date : date };
}

export interface WriteContext {
  itemId: number;
  /** Tệp có nhiều phiếu: phiếu không số được gọi bằng số thứ tự trong ảnh. */
  manySlips: boolean;
  facts: WritableFacts;
  labelled: SlipLabeler;
}

/** Phần đầu ghi chú của mỗi dòng: tệp nào, phiếu nào. */
export function lineNoteOf({ itemId, manySlips }: Pick<WriteContext, "itemId" | "manySlips">, slip: Pick<DeliveryCommitSlip, "no" | "slipNumber">): string {
  const slipName = slip.slipNumber || (manySlips ? `thứ ${slip.no} trong ảnh` : null);
  return `${INBOX_NOTE_PREFIX}${itemId}${slipName ? ` · phiếu ${slipName}` : ""}`;
}

async function writeLine(tx: InboxTx, ctx: WriteContext, slip: DeliveryCommitSlip, line: DeliveryCommitSlip["lines"][number]): Promise<number> {
  const baseNote = lineNoteOf(ctx, slip);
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
type WrittenIds = Pick<RecordedSlip, "deliveryIds" | "vatTransactionId">;

/** Ghi tuần tự mọi dòng và dòng thuế của mọi phiếu theo ngày tăng dần; cùng ngày thì dòng hàng trước thuế. */
async function writeEntries(tx: InboxTx, ctx: WriteContext, slips: readonly DeliveryCommitSlip[]): Promise<Map<number, WrittenIds>> {
  const written = new Map<number, WrittenIds>(slips.map((s) => [s.no, { deliveryIds: [], vatTransactionId: null }]));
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

/** Ghi các phiếu và trả phần bàn giao của chúng. `queries`, `statements`: từ lần kiểm trùng dưới khóa ngay trước đó. */
export async function writeSlips(
  tx: InboxTx, ctx: WriteContext, slips: readonly DeliveryCommitSlip[],
  { stored, queries, statements }: { stored: StoredDelivery; queries: readonly DuplicateSlipQuery[]; statements: ReadonlySet<number> },
): Promise<RecordedSlip[]> {
  const written = await writeEntries(tx, ctx, slips);
  return slips.map((s) => ({
    no: s.no, position: positionOf(stored, s.no), supplierId: s.supplierId, projectId: s.projectId, date: s.date,
    slipNumber: s.slipNumber || null, numberDoubted: queries.find((q) => q.no === s.no)!.numberDoubted, statement: statements.has(s.no),
    ...written.get(s.no)!,
  }));
}
