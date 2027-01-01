/**
 * Đưa một phiếu ra khỏi sổ hoặc vào sổ theo quyết định ở «Rà soát trùng», bên trong transaction đã khóa các tệp và các NCC:
 *   - `removeExtraCopy`: phiếu đã ghi hai lần → gỡ mọi dòng của bản thừa (phiếu ngày, công nợ, báo giá tự tạo, dòng Thuế HĐ)
 *     và đổi nó thành phiếu giữ lại với đúng số liệu vừa gỡ, nên xét lại thì ghi lại được;
 *   - `prepareHeldSlip` rồi `write`: phiếu giữ lại thật ra là phiếu khác → qua đủ các kiểm tra của lần ghi thường, kể cả MST và
 *     tên NCC in trên phiếu: trang duyệt không hỏi hai điều đó với phiếu không vào sổ.
 *
 * Kỳ đã ký thì từ chối, không có đường bỏ qua khóa kỳ ở đây.
 */

import "server-only";
import { LedgerService } from "@/lib/ledger/ledger-service";
import { softDeleteDeliveryInTx } from "@/lib/vat-tu-ncc/delivery-delete-tx";
import { isModuleReleased } from "@/lib/acl/module-availability";
import { DELIVERY_MODULE_CLOSED, VAT_MODULE_CLOSED } from "./delivery-commit";
import { assertSlipsWritable, deliveryTargetOf, slipLabeler } from "./delivery-commit-checks";
import { deliveryCommitSlipSchema, type DeliveryCommitSlip } from "./delivery-commit-schema";
import { loadSharePool } from "./delivery-cross-file";
import { formatPlain, isoToDmy, taxCodeMismatch } from "./delivery-draft";
import { needsTick, vatTargetText, type DeliveryDuplicate } from "./delivery-duplicate-match";
import type { SlipRef } from "./delivery-duplicate-groups";
import { findDeliveryDuplicates } from "./delivery-duplicates";
import type { HeldSlip, RecordedSlip } from "./delivery-recorded-slips";
import { slipNumberText } from "./delivery-slip-number";
import { printedSupplierMismatches } from "./delivery-slip-set";
import { duplicateQueriesOf, lineNoteOf, writeSlips } from "./delivery-slip-writer";
import { waysText } from "./delivery-summed-rows";
import { readStoredDelivery, type StoredSlip } from "./extract/delivery-extract-schema";
import type { InboxTx } from "./handoff-tx";

export interface ReviewedFile {
  id: number;
  slipCount: number;
}

/** Điều phải tick trước khi ghi một phiếu giữ lại: trường hợp trùng khác, hoặc NCC đã chọn khác NCC in trên phiếu. */
export interface RecordWarning {
  key: string;
  text: string;
}

const placeOf = (file: ReviewedFile) => slipLabeler(true, ` của tệp #${file.id}`);

/** Gỡ mọi dòng còn trong sổ của phiếu đã ghi `slip`, trả phiếu giữ lại thay cho nó. */
export async function removeExtraCopy(tx: InboxTx, file: ReviewedFile, slip: RecordedSlip, copyOf: SlipRef): Promise<HeldSlip> {
  return placeOf(file)(slip.no, async () => {
    const rows = await tx.supplierDeliveryDaily.findMany({
      where: { id: { in: slip.deliveryIds }, deletedAt: null },
      select: { id: true, supplierId: true, projectId: true, date: true, itemId: true, qty: true, unitPrice: true, totalAmount: true, cbVatTu: true, note: true },
    });
    const order = new Map(slip.deliveryIds.map((id, i) => [id, i]));
    rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    const [first] = rows;
    if (!first) throw new Error("không còn dòng nào trong sổ — tải lại trang");
    // Phiếu giữ lại chỉ có một NCC và một công trình: gỡ rồi thì không ghi lại đúng chỗ cũ được.
    if (rows.some((r) => r.supplierId !== slip.supplierId || r.projectId !== first.projectId)) {
      throw new Error("các dòng đã được chuyển sang nhiều công trình hoặc NCC khác — gỡ tay ở trang phiếu ngày");
    }
    const tax = slip.vatTransactionId === null ? null : await tx.ledgerTransaction.findFirst({
      where: { id: slip.vatTransactionId, deletedAt: null }, select: { id: true, amountTt: true, totalHd: true, invoiceNo: true, partyId: true, projectId: true },
    });
    if (tax && (tax.partyId !== slip.supplierId || tax.projectId !== first.projectId)) {
      throw new Error("dòng thuế GTGT của phiếu đã được chuyển sang NCC hoặc công trình khác — gỡ tay ở trang của NCC");
    }
    // Kế toán đã điền hóa đơn thật vào dòng thuế này: gỡ theo phiếu thì mất cả hóa đơn.
    if (tax && tax.totalHd.gt(0)) {
      throw new Error(`dòng thuế của phiếu đã thành hóa đơn «${tax.invoiceNo ?? "—"}» — xử lý hóa đơn ở tab Hóa đơn của NCC trước, rồi gỡ phiếu`);
    }
    for (const row of rows) await softDeleteDeliveryInTx(tx, { id: row.id, supplierId: row.supplierId }, { adminUserId: null });
    if (tax) await new LedgerService("material").softDelete(tax.id, tx);

    const base = lineNoteOf({ itemId: file.id, manySlips: file.slipCount > 1 }, slip);
    const ownNote = (note: string | null) => (note?.startsWith(base) ? note.slice(base.length).replace(/^ · /, "") : note ?? "").trim().slice(0, 200) || null;
    const reviewed: DeliveryCommitSlip | undefined = deliveryCommitSlipSchema.safeParse({
      no: slip.no, supplierId: slip.supplierId, projectId: first.projectId ?? slip.projectId, date: slip.date, slipNumber: slip.slipNumber,
      receiverName: first.cbVatTu?.trim().slice(0, 120) || null, taxCodeConfirmed: true,
      lines: rows.map((r) => ({
        date: r.date.toISOString().slice(0, 10), itemId: r.itemId, qty: Number(r.qty),
        unitPrice: r.unitPrice === null ? null : Number(r.unitPrice), totalAmount: r.unitPrice === null || r.totalAmount === null ? null : Number(r.totalAmount),
        note: ownNote(r.note),
      })),
      vat: tax && Number(tax.amountTt) > 0 && tax.invoiceNo ? { amount: Number(tax.amountTt), invoiceNo: tax.invoiceNo.slice(0, 60) } : null,
    }).data;
    // Dòng đã được sửa thành số liệu mà phiếu giữ lại không chứa được (vd. số lượng 0): gỡ thì mất số liệu đó.
    if (!reviewed) throw new Error("số liệu trong sổ đã được sửa khác dạng phiếu giao hàng — gỡ tay ở trang phiếu ngày");
    return { no: slip.no, position: slip.position, numberDoubted: slip.numberDoubted, statement: slip.statement, copyOf, reviewed };
  });
}

function warningText(slip: DeliveryCommitSlip, d: DeliveryDuplicate): string {
  const on = d.date ? ` ngày ${isoToDmy(d.date)}` : "";
  const name = `Phiếu ${slipNumberText(slip.slipNumber)}`;
  if (d.kind === "slip") return `${name}: tệp #${d.targetId} đã ghi phiếu ${slipNumberText(d.recorded!.slipNumber)}${on} có thể là cùng tờ.`;
  if (d.kind === "vat") return `${name}: ${vatTargetText(d)} trong cùng tháng.`;
  const row = `sổ đã có dòng #${d.targetId} (${d.source}) cùng vật tư, SL ${formatPlain(Number(d.qty))}${on}`;
  return d.kind === "sum" ? `${name}: ${row}, đúng bằng ${waysText(d.ways!, false)}. Có thể phiếu đã được nhập gộp vào dòng đó.` : `${name}: ${row}.`;
}

async function supplierWarnings(tx: InboxTx, fileId: number, slip: DeliveryCommitSlip, printed: StoredSlip): Promise<RecordWarning[]> {
  const suppliers = await tx.supplier.findMany({ where: { deletedAt: null }, select: { id: true, name: true, taxCode: true } });
  const chosen = suppliers.find((s) => s.id === slip.supplierId);
  const name = `Phiếu ${slipNumberText(slip.slipNumber)}`;
  const target = { no: slip.no, skipped: false, printedSupplierName: printed.supplierName, printedProjectText: null, supplierId: slip.supplierId, projectId: slip.projectId };
  return [
    ...(taxCodeMismatch(printed.supplierTaxCode, chosen?.taxCode ?? null) && !slip.taxCodeConfirmed
      ? [{ key: `${fileId}|tax:${slip.no}`, text: `${name}: MST in trên phiếu khác MST của NCC đã chọn («${chosen!.name}»).` }] : []),
    ...printedSupplierMismatches([target], suppliers).map(({ supplier }) =>
      ({ key: `${fileId}|supplier:${slip.no}:${supplier.id}`, text: `${name}: in tên «${supplier.name}», NCC này có trong danh mục, nhưng đang chọn «${chosen?.name ?? "NCC khác"}».` })),
  ];
}

export interface PreparedSlip {
  warnings: RecordWarning[];
  write: () => Promise<RecordedSlip>;
  /** Điều chủ cần biết sau khi ghi. */
  notes: string[];
}

/** Kiểm một phiếu giữ lại như lần ghi thường, chưa ghi gì. `separate`: các cặp của tệp là hai phiếu khác nhau. */
export async function prepareHeldSlip(tx: InboxTx, file: ReviewedFile, held: HeldSlip, separate: ReadonlySet<string>): Promise<PreparedSlip> {
  const { reviewed } = held;
  const labelled = placeOf(file);
  const row = await tx.aiInboxFile.findUniqueOrThrow({ where: { id: file.id }, select: { extraction: true, confirmed: true } });
  const stored = readStoredDelivery(row.extraction);
  if (!stored) throw new Error(`Kết quả đọc của tệp #${file.id} không còn đúng dạng phiếu giao hàng`);
  if (!(await isModuleReleased("vat-tu-ncc"))) throw new Error(DELIVERY_MODULE_CLOSED);
  if (reviewed.vat !== null && !(await isModuleReleased("cong-no-vt"))) throw new Error(VAT_MODULE_CLOSED);

  const facts = await assertSlipsWritable(tx, [reviewed], { confirmedProjectId: deliveryTargetOf(row.confirmed)?.projectId ?? 0, labelled });
  const queries = duplicateQueriesOf([reviewed], stored);
  const { copies, duplicates, statements } = await findDeliveryDuplicates(tx, { fileId: file.id, slips: queries, separate, loadPool: () => loadSharePool(tx, [file.id]) });
  const copy = copies.get(reviewed.no);
  if (copy) await labelled(reviewed.no, () => { throw new Error(`còn trùng phiếu đã ghi ở tệp #${copy.fileId} — tải lại trang`); });
  const printed = stored.slips[reviewed.no - 1];
  return {
    warnings: [
      ...await supplierWarnings(tx, file.id, reviewed, printed),
      ...duplicates.filter(needsTick).map((d) => ({ key: `${file.id}|${d.key}`, text: warningText(reviewed, d) })),
    ],
    write: async () => (await writeSlips(tx, { itemId: file.id, manySlips: file.slipCount > 1, facts, labelled }, [reviewed], { stored, queries, statements }))[0],
    notes: reviewed.vat === null && printed.vatAmount ? [`Phiếu ${reviewed.no} của tệp #${file.id} có in thuế GTGT: thuế chưa được ghi, nhập tay ở tab Hóa đơn của NCC nếu cần.`] : [],
  };
}
