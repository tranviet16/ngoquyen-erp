/**
 * Thêm và sửa hóa đơn NCC (dòng `thue_hd` của sổ vật tư) bên trong một transaction: khóa NCC, tính các điều phải hỏi trên số
 * liệu dưới khóa, rồi ghi qua `LedgerService`. Còn điều chưa xác nhận thì ném `SupplierInvoiceConfirmError`, không ghi gì.
 *
 * Không "use server": người gọi đã kiểm quyền; `adminUserId` khác null chỉ khi đã qua `requireActiveAdmin`.
 */

import { z } from "zod";
import type { prisma } from "@/lib/prisma";
import { LedgerService, type LedgerWriteClient } from "@/lib/ledger/ledger-service";
import { isIsoDate } from "@/lib/hop-tep-ai/delivery-draft";
import { parseIsoDateUtc, toBusinessDateUtc } from "@/lib/ledger/business-date";
import { formatNumber } from "@/lib/utils/format";
import { monthsToCreate } from "@/lib/vat-tu-ncc/auto-monthly-period";
import type { LockedEditTx } from "@/lib/vat-tu-ncc/locked-delivery-edit";
import { getMaterialCutoverDate, resolveMaterialEntityId } from "@/lib/vat-tu-ncc/pair-scope";
import { formatDmy, standardPeriodContaining } from "@/lib/vat-tu-ncc/period-bounds";
import { findSignedPeriodCovering, loadPeriodBoundsContext, lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import { pairBalanceAsOf, pairInvoiceBalanceAsOf } from "@/lib/vat-tu-ncc/supplier-balance";
import {
  assertLiveMaterialRow, describeAdminLedgerWrite, mergeTransactionPatch, refreezeTouchedPairs, type LedgerRow,
} from "./material-ledger-write-helpers";
import {
  invoiceContent, isGeneratedContent, MAX_INVOICE_AMOUNT, sameInvoiceNo, SupplierInvoiceConfirmError, type InvoiceConfirmation,
} from "./supplier-invoice-rules";
import { loadRecordedTaxes } from "./supplier-invoice-taxes";

type Tx = LedgerWriteClient & LockedEditTx & Pick<typeof prisma, "item" | "supplier">;

const service = new LedgerService("material");
const adminOverrideService = new LedgerService("material", { adminOverride: true });

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const businessToday = () => toBusinessDateUtc(new Date());

// ── Đầu vào ───────────────────────────────────────────────────────────────────

const money = (label: string) => z.number({ error: `${label} không hợp lệ` }).int(`${label} phải là số đồng nguyên`)
  .min(0, `${label} không được âm`).max(MAX_INVOICE_AMOUNT, `${label} quá lớn`);
const pastDay = (label: string) => z.string({ error: `Chọn ${label}` })
  .refine(isIsoDate, `Chọn ${label}`)
  .refine((v) => !isIsoDate(v) || parseIsoDateUtc(v) <= businessToday(), `Không ghi được: ${label} sau hôm nay`);

const invoiceFields = {
  invoiceNo: z.string({ error: "Nhập số hóa đơn" }).trim().min(1, "Nhập số hóa đơn").max(60, "Số hóa đơn dài quá 60 ký tự"),
  invoiceDate: pastDay("ngày hóa đơn"),
  /** Tiền hàng chưa VAT; 0 khi chỉ ghi thuế tạm. */
  net: money("Tiền hàng"),
  /** Thuế suất dạng phần (0.08); 0 khi hóa đơn có nhiều mức. */
  rate: z.number().min(0, "Thuế suất không hợp lệ").max(1, "Thuế suất không hợp lệ"),
  vat: money("Tiền VAT"),
  /** Phần cộng vào nợ thực tế. */
  amountTt: money("VAT cộng vào nợ thực tế"),
};
const pairFields = { supplierId: z.number().int().positive("NCC không hợp lệ"), projectId: z.number().int().positive("Chọn công trình") };

/** Nợ thực tế chỉ tăng phần VAT (tiền hàng đã vào bằng phiếu ngày); thuế tạm không có tiền hàng nên không so được. */
function amountProblem(a: { net: number; vat: number; amountTt: number }): string | null {
  if (a.net + a.vat + a.amountTt === 0) return "Nhập tiền hàng hoặc tiền thuế";
  if (a.net > 0 && a.amountTt > a.vat) return "VAT cộng vào nợ thực tế không được lớn hơn tiền VAT của hóa đơn";
  return null;
}

export const createInvoiceSchema = z.object({
  ...pairFields, ...invoiceFields,
  /** Bỏ trống thì tự chọn (`defaultPostingDate`). */
  postingDate: pastDay("ngày ghi sổ").nullish(),
}).superRefine((v, ctx) => {
  const message = amountProblem(v);
  if (message) ctx.addIssue({ code: "custom", path: ["net"], message });
});

/** Chỉ các trường người dùng đã đổi. */
export const updateInvoiceSchema = z.object({
  id: z.number().int().positive(), ...pairFields,
  patch: z.object({ ...invoiceFields, postingDate: pastDay("ngày ghi sổ") }).partial(),
});

export type CreateInvoiceInput = z.input<typeof createInvoiceSchema>;
export type UpdateInvoiceInput = z.input<typeof updateInvoiceSchema>;

export interface InvoiceWriteOptions {
  confirmedKeys: readonly string[];
  adminUserId: string | null;
}

export interface InvoiceWriteResult {
  id: number;
  postingDate: string;
  movedFromInvoiceDate: boolean;
  debtTt: number;
  debtHd: number;
  /** Số phiếu chờ được ghi vào công nợ theo kỳ vừa tự tạo. */
  postedSlips: number;
}

// ── Ngày ghi sổ và các điều phải hỏi ──────────────────────────────────────────

interface Pair {
  supplierId: number;
  projectId: number;
}

/** Ngày hóa đơn nếu ngày đó còn ghi được (sau mốc chuyển đổi, sau số dư ban đầu, ngoài kỳ đã ký), không thì hôm nay. */
export async function defaultPostingDate(client: Tx, { supplierId, projectId }: Pair, invoiceDate: string): Promise<string> {
  const day = parseIsoDateUtc(invoiceDate);
  const today = businessToday();
  const [cutover, { openingAsOf }, signed] = await Promise.all([
    getMaterialCutoverDate(client), loadPeriodBoundsContext(supplierId, projectId, client), findSignedPeriodCovering(supplierId, projectId, day, client),
  ]);
  const open = day <= today && !signed && (!cutover || day > cutover) && (!openingAsOf || day > openingAsOf);
  return iso(open ? day : today);
}

interface QuestionInput extends Pair {
  excludeLedgerId?: number;
  invoiceNo: string;
  invoiceDate: string;
  postingDate: string;
  ask: { sameNumber: boolean; opening: boolean; tax: boolean };
}

async function collectConfirmations(client: Tx, q: QuestionInput): Promise<InvoiceConfirmation[]> {
  const found: InvoiceConfirmation[] = [];
  if (q.ask.sameNumber) {
    const rows = await client.ledgerTransaction.findMany({
      where: {
        ledgerType: "material", partyId: q.supplierId, deletedAt: null, transactionType: { in: ["thue_hd", "lay_hang"] }, invoiceNo: { not: null },
        ...(q.excludeLedgerId !== undefined ? { id: { not: q.excludeLedgerId } } : {}),
      },
      select: { id: true, date: true, invoiceNo: true, totalTt: true, totalHd: true, projectId: true },
      orderBy: { id: "asc" },
    });
    const same = rows.filter((row) => sameInvoiceNo(row.invoiceNo, q.invoiceNo));
    const elsewhere = same.flatMap((r) => (r.projectId !== null && r.projectId !== q.projectId ? [r.projectId] : []));
    const codes = elsewhere.length === 0 ? [] : await client.project.findMany({ where: { id: { in: elsewhere } }, select: { id: true, code: true } });
    const codeOf = new Map(codes.map((p) => [p.id, p.code]));
    for (const r of same) {
      const where = r.projectId === q.projectId ? "" : ` ở công trình ${codeOf.get(r.projectId ?? 0) ?? `#${r.projectId}`}`;
      found.push({
        key: `invoice:${r.id}`,
        text: `Số hóa đơn «${r.invoiceNo}» đã có${where}: ghi sổ ngày ${formatDmy(toBusinessDateUtc(r.date))}, nợ hóa đơn ${formatNumber(Number(r.totalHd))} đ, nợ thực tế ${formatNumber(Number(r.totalTt))} đ.`,
      });
    }
  }
  if (q.ask.opening) {
    const [cutover, { openingAsOf }] = await Promise.all([getMaterialCutoverDate(client), loadPeriodBoundsContext(q.supplierId, q.projectId, client)]);
    const day = parseIsoDateUtc(q.invoiceDate);
    const covering = [cutover, openingAsOf].filter((d): d is Date => d !== null && day <= d);
    if (covering.length > 0) {
      const until = covering.reduce((a, b) => (a > b ? a : b));
      const debt = await pairInvoiceBalanceAsOf(q.supplierId, q.projectId, until, client);
      found.push({
        key: "opening",
        text: `Hóa đơn ngày ${formatDmy(day)} thuộc giai đoạn đã nhập số liệu ban đầu (tới hết ${formatDmy(until)}). Số liệu đó đang có nợ hóa đơn ${formatNumber(debt)} đ, có thể đã gồm hóa đơn này.`,
      });
    }
  }
  if (q.ask.tax) {
    for (const t of await loadRecordedTaxes(client, q)) {
      found.push({ key: `tax:${t.key}`, text: `Tháng này đã ghi thuế ${t.text}. Lưu thì nợ thực tế cộng thêm VAT lần nữa.` });
    }
    const day = parseIsoDateUtc(q.postingDate);
    const [cutover, ctx] = await Promise.all([getMaterialCutoverDate(client), loadPeriodBoundsContext(q.supplierId, q.projectId, client)]);
    const opensFirst = ctx.markers.length === 0 && (!cutover || day > cutover) && monthsToCreate(day, ctx, standardPeriodContaining(businessToday()).to).length > 0;
    if (opensFirst) {
      const from = standardPeriodContaining(day).from;
      found.push({
        key: "first_period",
        text: `Cặp này chưa có kỳ đối chiếu. Cộng VAT vào nợ thực tế sẽ mở kỳ đầu tiên từ ${formatDmy(from)}: phiếu có giá của kỳ đó vào công nợ ngay, phiếu của các tháng trước ${formatDmy(from)} thì không tự vào nữa.`,
      });
    }
  }
  return found;
}

async function requireConfirmed(client: Tx, q: QuestionInput, confirmedKeys: readonly string[]) {
  const open = (await collectConfirmations(client, q)).filter((c) => !confirmedKeys.includes(c.key));
  if (open.length > 0) throw new SupplierInvoiceConfirmError(open);
}

// ── Ghi ───────────────────────────────────────────────────────────────────────

const countPosted = (client: Tx, { supplierId, projectId }: Pair) =>
  client.ledgerTransaction.count({ where: { ledgerType: "material", partyId: supplierId, projectId, deliveryId: { not: null }, deletedAt: null } });

/** Chạy lần ghi rồi đọc lại hai số nợ và số phiếu chờ vừa được ghi theo. */
async function writeAndSummarize(client: Tx, pair: Pair, write: () => Promise<LedgerRow>): Promise<InvoiceWriteResult> {
  const before = await countPosted(client, pair);
  const row = await write();
  const today = businessToday();
  const [after, debtTt, debtHd] = [
    await countPosted(client, pair),
    await pairBalanceAsOf(pair.supplierId, pair.projectId, today, client),
    await pairInvoiceBalanceAsOf(pair.supplierId, pair.projectId, today, client),
  ];
  const postingDate = iso(toBusinessDateUtc(row.date));
  return {
    id: row.id, postingDate, movedFromInvoiceDate: row.invoiceDate !== null && iso(row.invoiceDate) !== postingDate, debtTt, debtHd, postedSlips: after - before,
  };
}

export async function createInvoice(client: Tx, input: z.output<typeof createInvoiceSchema>, opts: InvoiceWriteOptions): Promise<InvoiceWriteResult> {
  await lockSuppliers(client, [input.supplierId]);
  const supplier = await client.supplier.findFirst({ where: { id: input.supplierId, deletedAt: null }, select: { id: true } });
  if (!supplier) throw new Error("Nhà cung cấp không tồn tại hoặc đã bị xóa");
  const postingDate = input.postingDate ?? await defaultPostingDate(client, input, input.invoiceDate);
  await requireConfirmed(client, { ...input, postingDate, ask: { sameNumber: true, opening: true, tax: input.amountTt > 0 } }, opts.confirmedKeys);
  const entityId = await resolveMaterialEntityId(client, input.projectId);
  return writeAndSummarize(client, input, async () => {
    const row = await (opts.adminUserId === null ? service : adminOverrideService).create({
      date: postingDate, transactionType: "thue_hd", entityId, partyId: input.supplierId, projectId: input.projectId,
      amountTt: String(input.amountTt), vatPctTt: "0",
      amountHd: String(input.net), vatPctHd: String(input.rate), vatHd: String(input.vat),
      invoiceNo: input.invoiceNo, invoiceDate: input.invoiceDate,
      content: invoiceContent({ ...input, taxOnly: input.net + input.vat === 0 }), status: "pending",
    }, client);
    if (opts.adminUserId !== null) await refreezeTouchedPairs(client, [row], describeAdminLedgerWrite("ghi", row, row.id), opts.adminUserId);
    return row;
  });
}

export async function updateInvoice(client: Tx, input: z.output<typeof updateInvoiceSchema>, opts: InvoiceWriteOptions): Promise<InvoiceWriteResult> {
  const { id, supplierId, projectId, patch } = input;
  await lockSuppliers(client, [supplierId]);
  const current = assertLiveMaterialRow(id, await client.ledgerTransaction.findUnique({ where: { id } }));
  if (current.transactionType !== "thue_hd" || current.partyId !== supplierId || current.projectId !== projectId) {
    throw new Error(`Dòng #${id} không phải hóa đơn của NCC và công trình này`);
  }
  const old = {
    invoiceNo: current.invoiceNo, invoiceDate: current.invoiceDate ? iso(toBusinessDateUtc(current.invoiceDate)) : null,
    net: Number(current.amountHd), vat: Number(current.vatHd), amountTt: Number(current.totalTt),
  };
  const next = {
    net: patch.net ?? old.net, vat: patch.vat ?? old.vat, amountTt: patch.amountTt ?? old.amountTt,
    invoiceNo: patch.invoiceNo ?? old.invoiceNo, invoiceDate: patch.invoiceDate ?? old.invoiceDate,
    postingDate: patch.postingDate ?? iso(toBusinessDateUtc(current.date)),
  };
  // Dòng nhập từ Excel có thể thiếu hai ô này; đã mở ra sửa thì phải điền.
  if (!next.invoiceNo?.trim()) throw new Error("Nhập số hóa đơn");
  if (!next.invoiceDate) throw new Error("Chọn ngày hóa đơn");
  const amountsChanged = next.net !== old.net || next.vat !== old.vat || next.amountTt !== old.amountTt;
  const problem = amountsChanged ? amountProblem(next) : null;
  if (problem) throw new Error(problem);

  await requireConfirmed(client, {
    supplierId, projectId, excludeLedgerId: id, invoiceNo: next.invoiceNo, invoiceDate: next.invoiceDate, postingDate: next.postingDate,
    ask: {
      sameNumber: next.invoiceNo !== old.invoiceNo,
      opening: next.invoiceDate !== old.invoiceDate || (amountsChanged && next.net + next.vat > Number(current.totalHd)),
      tax: next.amountTt > old.amountTt,
    },
  }, opts.confirmedKeys);

  const content = isGeneratedContent(current.content, old)
    ? invoiceContent({ invoiceNo: next.invoiceNo, invoiceDate: next.invoiceDate, taxOnly: next.net + next.vat === 0 }) : current.content;
  const merged = mergeTransactionPatch(current, {
    invoiceNo: next.invoiceNo, invoiceDate: next.invoiceDate, content,
    ...(patch.postingDate !== undefined ? { date: patch.postingDate } : {}),
    ...(patch.net !== undefined ? { amountHd: String(patch.net) } : {}),
    ...(patch.rate !== undefined ? { vatPctHd: String(patch.rate) } : {}),
    // Ô nhập là tổng TT của dòng, nên ghi thẳng tổng đó và bỏ phần trăm VAT cũ của cột TT.
    // Tổng do admin sửa thẳng ở lưới Nhập liệu có thể khác tiền gốc: cũng ghi theo tổng, để sửa ô khác không làm đổi nợ.
    ...(next.amountTt !== old.amountTt || !current.totalTt.equals(current.amountTt.plus(current.vatTt)) ? { amountTt: String(next.amountTt), vatPctTt: "0" } : {}),
  });
  return writeAndSummarize(client, input, async () => {
    const row = await (opts.adminUserId === null ? service : adminOverrideService)
      // Tiền hóa đơn không đổi thì không gửi VAT: sổ giữ nguyên VAT và tổng đang có.
      .update(id, { ...merged, ...(patch.net ?? patch.rate ?? patch.vat) !== undefined ? { vatHd: String(patch.vat ?? current.vatHd) } : {} }, client);
    if (opts.adminUserId !== null) await refreezeTouchedPairs(client, [current, row], describeAdminLedgerWrite("sửa", row, id), opts.adminUserId);
    return row;
  });
}
