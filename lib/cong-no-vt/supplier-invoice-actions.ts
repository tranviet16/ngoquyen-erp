"use server";

/**
 * Server action của tab Hóa đơn (cặp NCC × công trình): đọc dữ liệu điền sẵn, thêm và sửa hóa đơn. Xóa dùng
 * `softDeleteMaterialTransactionAction`. Trả `{ ok, … }` như các action khác của sổ; `code: "invoice_confirm"` kèm
 * `confirmations` là các điều phải hỏi người nhập, gửi lại với `confirmedKeys` thì ghi.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { requireActiveAdmin } from "@/lib/admin/require-active-admin";
import { prisma } from "@/lib/prisma";
import { isIsoDate } from "@/lib/hop-tep-ai/delivery-draft";
import { runAction, type ActionResult } from "@/lib/vat-tu-ncc/action-result";
import { MATERIAL_LEDGER_PATHS } from "./material-ledger-paths";
import { LONG_TX_OPTIONS } from "./material-ledger-write-helpers";
import { loadRecordedTaxes, loadTaxReminders, type RecordedTax } from "./supplier-invoice-taxes";
import {
  createInvoice, createInvoiceSchema, defaultPostingDate, updateInvoice, updateInvoiceSchema,
  type CreateInvoiceInput, type InvoiceWriteResult, type UpdateInvoiceInput,
} from "./supplier-invoice-writer";

const LOG_TAG = "cong-no-vt.supplier-invoice-actions";

export interface InvoiceSaveOptions {
  /** Các điều người nhập đã đồng ý (`confirmations` của lần gửi trước). */
  confirmedKeys?: string[];
  /** Admin đã xác nhận ghi trong kỳ đã ký / giai đoạn chuyển đổi. */
  overrideLocked?: boolean;
}

const optionsSchema = z.object({ confirmedKeys: z.array(z.string().max(80)).max(500).default([]), overrideLocked: z.boolean().default(false) });

function revalidateSupplier(supplierId: number) {
  for (const path of MATERIAL_LEDGER_PATHS) revalidatePath(path);
  revalidatePath(`/vat-tu-ncc/${supplierId}`, "layout");
}

export async function createSupplierInvoiceAction(input: CreateInvoiceInput, opts: InvoiceSaveOptions = {}): Promise<ActionResult<InvoiceWriteResult>> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("cong-no-vt", { minLevel: "create", scope: "module" });
    const data = createInvoiceSchema.parse(input);
    const { confirmedKeys, overrideLocked } = optionsSchema.parse(opts);
    const adminUserId = overrideLocked ? await requireActiveAdmin() : null;
    const result = await prisma.$transaction((tx) => createInvoice(tx, data, { confirmedKeys, adminUserId }), LONG_TX_OPTIONS);
    revalidateSupplier(data.supplierId);
    return result;
  });
}

export async function updateSupplierInvoiceAction(input: UpdateInvoiceInput, opts: InvoiceSaveOptions = {}): Promise<ActionResult<InvoiceWriteResult>> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("cong-no-vt", { minLevel: "edit", scope: "module" });
    const data = updateInvoiceSchema.parse(input);
    const { confirmedKeys, overrideLocked } = optionsSchema.parse(opts);
    const adminUserId = overrideLocked ? await requireActiveAdmin() : null;
    const result = await prisma.$transaction((tx) => updateInvoice(tx, data, { confirmedKeys, adminUserId }), LONG_TX_OPTIONS);
    revalidateSupplier(data.supplierId);
    return result;
  });
}

const isoDay = z.string().refine(isIsoDate, "Ngày không hợp lệ");
const defaultsSchema = z.object({
  supplierId: z.number().int().positive(), projectId: z.number().int().positive(),
  invoiceDate: isoDay,
  /** Bỏ trống thì tính theo ngày ghi sổ đề xuất. */
  postingDate: isoDay.nullish(),
  excludeLedgerId: z.number().int().positive().optional(),
});

export interface InvoiceEntryDefaults {
  suggestedPostingDate: string;
  /** Thuế đã ghi vào nợ thực tế trong tháng của hóa đơn. */
  taxes: RecordedTax[];
  reminders: string[];
  /** Thuế suất của hóa đơn gần nhất của NCC; "multi" khi hóa đơn đó có nhiều mức; null khi chưa có, hoặc hóa đơn đó không ghi VAT. */
  lastRate: number | "multi" | null;
}

export async function getInvoiceEntryDefaultsAction(input: z.input<typeof defaultsSchema>): Promise<ActionResult<InvoiceEntryDefaults>> {
  return runAction(LOG_TAG, async () => {
    await requireReleasedModuleRequest("cong-no-vt", { minLevel: "read", scope: "module" });
    const q = defaultsSchema.parse(input);
    const [suggestedPostingDate, last] = await Promise.all([
      defaultPostingDate(prisma, q, q.invoiceDate),
      prisma.ledgerTransaction.findFirst({
        where: { ledgerType: "material", transactionType: "thue_hd", partyId: q.supplierId, amountHd: { gt: 0 }, deletedAt: null },
        orderBy: { id: "desc" },
        select: { vatPctHd: true, vatHd: true },
      }),
    ]);
    const lookup = { ...q, postingDate: q.postingDate ?? suggestedPostingDate };
    const taxes = await loadRecordedTaxes(prisma, lookup);
    const reminders = await loadTaxReminders(prisma, lookup, taxes);
    // Dòng nhập ở tab Thanh toán trước đây không có ô thuế suất nên lưu 0 % và VAT 0: không biết, không phải hóa đơn 0 %.
    const lastRate = last === null || (last.vatPctHd.isZero() && last.vatHd.isZero()) ? null : last.vatPctHd.isZero() ? "multi" : Number(last.vatPctHd);
    return { suggestedPostingDate, taxes, reminders, lastRate };
  });
}
