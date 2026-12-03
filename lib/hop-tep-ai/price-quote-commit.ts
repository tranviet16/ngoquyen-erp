/**
 * Ghi báo giá NCC đã duyệt vào trang Báo giá của NCC (`supplier_price_quotes`) trong **một transaction**
 * (`withInboxHandoff`, loại `price_quotes`), qua đúng các kiểm tra của đường nhập tay:
 *   1. module `vat-tu-ncc` đã mở và chủ có quyền tạo (như `createPriceQuote`); có dòng tạo vật tư mới thì thêm module
 *      `master-data` đã mở và chủ là admin đang hoạt động (như `createItem`). Chủ luôn là admin, mà admin được bỏ qua
 *      cổng phát hành trong `requireReleasedModuleRequest`, nên cổng phát hành được kiểm thẳng như khi ghi phiếu;
 *   2. NCC lấy từ lựa chọn chủ đã xác nhận (không từ client) và còn trong danh mục; vật tư có sẵn còn dùng, và ĐVT in
 *      khác ĐVT danh mục thì dòng phải có dấu đã đổi giá về ĐVT danh mục (`unitConfirmed`);
 *   3. báo giá đang dùng cùng NCC × vật tư × ngày hiệu lực phải được tick (`quote:<id>`); tính lại dưới khóa NCC, có
 *      trường hợp mới thì rollback và trả danh sách mới để tick (như ghi dự toán);
 * rồi tạo vật tư mới (`itemSchema`, loại vật liệu, mã `VTBG-0001`… tính trong transaction; trùng mã do ghi song song →
 * báo thử lại), từng dòng báo giá (`priceQuoteSchema`), và chứng từ báo giá của cặp NCC × công trình đã xác nhận
 * (`supplier_quote_documents` + một dòng `supplier_quote_lines` mỗi dòng đã ghi, giữ số lượng đặt để so với thực nhập).
 * Ghi chú "Hộp tệp AI #<id>: <tên in> — giá in …, CK …%, …" lấy chữ in từ kết quả đọc đã lưu, không từ client. Mọi
 * lệnh ghi một dòng có audit tự động như đường nhập tay. Lỗi ở bất kỳ dòng nào làm rollback cả vật tư mới, báo giá,
 * chứng từ lẫn bàn giao. Bàn giao ghi `lineIndexes` (vị trí dòng trong kết quả đọc) song song với `quoteIds`.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { canAccessEntitlement } from "@/lib/acl/effective";
import { isModuleReleased } from "@/lib/acl/module-availability";
import { isUniqueViolation } from "@/lib/du-an/dt-hd-tt/entry-write-guards";
import { toBusinessDateFromInput } from "@/lib/ledger/business-date";
import { itemSchema } from "@/lib/master-data/schemas";
import { lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import { priceQuoteSchema } from "@/lib/vat-tu-ncc/schemas";
import { formatPlain, isIsoDate, unitMismatch } from "./delivery-draft";
import { INBOX_NOTE_PREFIX } from "./delivery-duplicates";
import { MAX_PRICE_QUOTE_LINES, priceQuoteExtractSchema } from "./extract/price-quote-extract-schema";
import { HANDOFF_STALE, ITEM_GONE, withInboxHandoff, type InboxTx } from "./handoff-tx";
import {
  buildPriceQuoteDraft, MAX_NEW_ITEM_NAME, MAX_NEW_ITEM_UNIT, MAX_QUOTE_PRICE, newItemKey, parseQuoteLine, QUOTE_VAT_RATES,
  unitMismatchProblem, type QuoteDraftLine, type QuoteVatChoice,
} from "./price-quote-draft";
import { findQuoteDuplicates, type QuoteDuplicate, type QuoteDuplicateQuery } from "./price-quote-duplicates";
import { priceQuoteProjectOf, priceQuoteSupplierOf, quoteDocumentLine, quoteNoteName } from "./quote-document-lines";

export const PRICE_QUOTE_MODULE_CLOSED = "Module Vật tư – NCC chưa mở — bật module đó trước khi ghi báo giá";
export const MASTER_DATA_MODULE_CLOSED = "Module Dữ liệu nền tảng chưa mở — chọn vật tư có sẵn, hoặc bật module đó trước khi tạo vật tư mới";
export const ITEM_CODE_TAKEN = "Mã vật tư mới vừa được dùng ở nơi khác — bấm ghi lại để thử lại";
export const PRICE_QUOTE_PROJECT_MISSING = "Báo giá chưa gắn công trình đặt hàng — bỏ tệp rồi tải lại, khi xác nhận chọn công trình";
const SUPPLIER_GONE = "NCC đã chọn không còn trong danh mục — bỏ tệp rồi tải lại";
const PROJECT_GONE = "Công trình đã chọn không còn trong danh mục — bỏ tệp rồi tải lại";
const ITEMS_GONE = "Có vật tư không còn trong danh mục — tải lại trang rồi chọn lại";

/** Tiền tố mã của vật tư tạo từ báo giá (VTBG-0001…). */
export const QUOTE_ITEM_CODE_PREFIX = "VTBG-";

const itemChoiceSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("existing"),
    itemId: z.number({ error: "Chưa chọn vật tư" }).int().positive("Chưa chọn vật tư"),
    /** Chủ đã đổi giá ghi về ĐVT của vật tư khi ĐVT in khác (server kiểm lại với ĐVT danh mục). */
    unitConfirmed: z.boolean(),
  }).strict(),
  z.object({
    mode: z.literal("new"),
    name: z.string({ error: "Thiếu tên vật tư mới" }).trim().min(1, "Thiếu tên vật tư mới").max(MAX_NEW_ITEM_NAME, `Tên vật tư tối đa ${MAX_NEW_ITEM_NAME} ký tự`),
    unit: z.string({ error: "Thiếu ĐVT vật tư mới" }).trim().min(1, "Thiếu ĐVT vật tư mới").max(MAX_NEW_ITEM_UNIT, `ĐVT tối đa ${MAX_NEW_ITEM_UNIT} ký tự`),
  }).strict(),
], { error: "Chưa chọn vật tư" });

const lineSchema = z.object({
  /** Vị trí dòng trong kết quả đọc (server lấy chữ in cho ghi chú). */
  lineIndex: z.number().int().nonnegative().lt(MAX_PRICE_QUOTE_LINES),
  /** Giá ghi (trước VAT, sau chiết khấu) dạng chữ số thập phân ≥ 0, tối đa 2 chữ số thập phân như cột Decimal(18, 2). */
  unitPrice: z.string({ error: "Thiếu giá ghi" })
    .regex(/^\d{1,16}(\.\d{1,2})?$/, "Giá ghi phải là số ≥ 0, tối đa 2 chữ số thập phân")
    .refine((s) => Number(s) < MAX_QUOTE_PRICE, "Giá ghi quá lớn"),
  item: itemChoiceSchema,
}).strict();

export const priceQuoteCommitSchema = z.object({
  effectiveFrom: z.string({ error: "Chọn ngày hiệu lực" }).refine(isIsoDate, "Chọn ngày hiệu lực"),
  vat: z.discriminatedUnion("included", [
    z.object({ included: z.literal(true), rate: z.literal(QUOTE_VAT_RATES, { error: "Chọn thuế suất VAT 0 / 5 / 8 / 10 %" }) }).strict(),
    z.object({ included: z.literal(false) }).strict(),
  ], { error: "Chọn giá in đã gồm VAT hay chưa" }),
  lines: z.array(lineSchema).min(1, "Chọn ít nhất một dòng để ghi").max(MAX_PRICE_QUOTE_LINES),
  /** Khóa báo giá cùng ngày người duyệt đã tick (`quote:<id>`). */
  acks: z.array(z.string().max(40)).max(MAX_PRICE_QUOTE_LINES * 2),
}).strict().superRefine((p, ctx) => {
  const groups = (keyOf: (l: (typeof p.lines)[number]) => string | null) => {
    const byKey = new Map<string, number[]>();
    for (const l of p.lines) {
      const key = keyOf(l);
      if (key !== null) byKey.set(key, [...(byKey.get(key) ?? []), l.lineIndex + 1]);
    }
    return [...byKey.values()].filter((n) => n.length > 1);
  };
  for (const n of groups((l) => String(l.lineIndex))) {
    ctx.addIssue({ code: "custom", path: ["lines"], message: `Dòng ${n[0]} bị gửi hai lần — tải lại trang` });
  }
  for (const n of groups((l) => (l.item.mode === "new" ? newItemKey(l.item.name, l.item.unit) : null))) {
    ctx.addIssue({ code: "custom", path: ["lines"], message: `Dòng ${n.join(", ")} cùng tạo một vật tư mới (trùng tên và ĐVT) — mỗi vật tư một dòng` });
  }
  for (const n of groups((l) => (l.item.mode === "existing" ? String(l.item.itemId) : null))) {
    ctx.addIssue({ code: "custom", path: ["lines"], message: `Dòng ${n.join(", ")} cùng gán một vật tư — mỗi vật tư một giá` });
  }
});
export type PriceQuoteCommitPayload = z.infer<typeof priceQuoteCommitSchema>;

export type PriceQuoteCommitResult =
  | { committed: true; supplierId: number; quoteIds: number[]; createdItemIds: number[] }
  | { committed: false; duplicates: QuoteDuplicate[] };

export { priceQuoteSupplierOf } from "./quote-document-lines";

async function assertCanRecord(ownerId: string, createsItems: boolean): Promise<void> {
  if (!(await isModuleReleased("vat-tu-ncc"))) throw new Error(PRICE_QUOTE_MODULE_CLOSED);
  if (!(await canAccessEntitlement(ownerId, "vat-tu-ncc", { minLevel: "create", scope: "module" }))) {
    throw new Error("Tài khoản chủ không có quyền tạo báo giá ở Vật tư – NCC");
  }
  if (!createsItems) return;
  if (!(await isModuleReleased("master-data"))) throw new Error(MASTER_DATA_MODULE_CLOSED);
  const owner = await prisma.user.findUnique({ where: { id: ownerId }, select: { role: true, isActive: true } });
  if (owner?.role !== "admin" || owner.isActive !== true) throw new Error("Chỉ admin đang hoạt động được tạo vật tư mới");
}

async function assertSupplierActive(client: Pick<InboxTx, "supplier">, supplierId: number): Promise<void> {
  const supplier = await client.supplier.findFirst({ where: { id: supplierId, deletedAt: null }, select: { id: true } });
  if (!supplier) throw new Error(SUPPLIER_GONE);
}

async function assertProjectActive(client: Pick<InboxTx, "project">, projectId: number): Promise<void> {
  const project = await client.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } });
  if (!project) throw new Error(PROJECT_GONE);
}

type ExistingLine = { lineIndex: number; itemId: number; unitConfirmed: boolean };

/**
 * Vật tư có sẵn của các dòng phải còn dùng; ĐVT in khác ĐVT danh mục (như phiếu giao hàng, `unitMismatch`) thì dòng phải
 * có dấu đã đổi giá về ĐVT danh mục — không thì giá theo ĐVT in (vd. kg) bị ghi thành giá theo ĐVT danh mục (tấn).
 */
async function assertExistingItems(client: Pick<InboxTx, "item">, lines: readonly ExistingLine[], printed: readonly QuoteDraftLine[]): Promise<void> {
  const ids = [...new Set(lines.map((l) => l.itemId))];
  if (ids.length === 0) return;
  const items = await client.item.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, unit: true } });
  if (items.length !== ids.length) throw new Error(ITEMS_GONE);
  const unitOf = new Map(items.map((i) => [i.id, i.unit]));
  for (const l of lines) {
    const unit = unitOf.get(l.itemId)!;
    const printedUnit = printed[l.lineIndex].printedUnit;
    if (unitMismatch(printedUnit, { unit }) && !l.unitConfirmed) throw new Error(`Dòng ${l.lineIndex + 1}: ${unitMismatchProblem(printedUnit, unit)}`);
  }
}

/** Dưới khóa NCC: báo giá cùng ngày mới xuất hiện cần tick — rollback khung bàn giao, trả danh sách mới cho người duyệt. */
class QuoteNeedsConfirmation extends Error {
  constructor(readonly duplicates: QuoteDuplicate[]) {
    super("Báo giá cùng ngày vừa thay đổi — kiểm tra lại và tick xác nhận");
  }
}

/** Mã tiếp theo của vật tư tạo từ báo giá (tính cả vật tư đã xóa, để mã cũ không bị dùng lại). */
async function nextItemCodes(tx: InboxTx, count: number): Promise<string[]> {
  if (count === 0) return [];
  const rows = await tx.item.findMany({ where: { code: { startsWith: QUOTE_ITEM_CODE_PREFIX } }, select: { code: true } });
  let max = 0;
  for (const { code } of rows) {
    const n = Number(code.slice(QUOTE_ITEM_CODE_PREFIX.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return Array.from({ length: count }, (_, i) => `${QUOTE_ITEM_CODE_PREFIX}${String(max + i + 1).padStart(4, "0")}`);
}

/** Ghi chú truy ngược của một dòng báo giá: số tệp, tên in, giá in, %CK in và cách tính VAT. */
export function quoteNote(inboxItemId: number, printed: QuoteDraftLine, vat: QuoteVatChoice): string {
  const p = parseQuoteLine(printed);
  const name = quoteNoteName(printed.printedName);
  const price = p.price !== null && !Number.isNaN(p.price) ? formatPlain(p.price) : printed.priceText || "—";
  const discount = p.discount === null ? "0" : Number.isNaN(p.discount) ? printed.discountText : formatPlain(p.discount);
  const vatText = vat.included ? `đã gồm VAT ${vat.rate}%` : "chưa gồm VAT";
  return `${INBOX_NOTE_PREFIX}${inboxItemId}: ${name} — giá in ${price}, CK ${discount}%, ${vatText}`;
}

export async function commitPriceQuoteItem(itemId: number, ownerId: string, payload: PriceQuoteCommitPayload): Promise<PriceQuoteCommitResult> {
  const item = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, handoff: true, confirmed: true, extraction: true } });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  if (item.status !== "extracted" || item.handoff !== null) throw new Error(HANDOFF_STALE);
  const supplierId = priceQuoteSupplierOf(item.confirmed);
  if (supplierId === null) throw new Error("Báo giá chưa được xác nhận với một NCC — bỏ tệp rồi tải lại");
  // Báo giá là đơn đặt hàng của một cặp NCC × công trình: số lượng chỉ so được với thực nhập khi có công trình.
  const projectId = priceQuoteProjectOf(item.confirmed);
  if (projectId === null) throw new Error(PRICE_QUOTE_PROJECT_MISSING);
  const extracted = priceQuoteExtractSchema.safeParse(item.extraction);
  if (!extracted.success) throw new Error("Kết quả đọc báo giá không đúng dạng — bỏ tệp rồi tải lại");
  const quoteNumber = (extracted.data.quoteNumber ?? "").trim() || null;
  const printed = buildPriceQuoteDraft(extracted.data, []).lines;
  if (payload.lines.some((l) => l.lineIndex >= printed.length)) throw new Error("Có dòng không còn trong kết quả đọc — tải lại trang");

  const newLines = payload.lines.flatMap((l) => (l.item.mode === "new" ? [{ lineIndex: l.lineIndex, name: l.item.name, unit: l.item.unit }] : []));
  const existingLines: ExistingLine[] = payload.lines.flatMap((l) => (
    l.item.mode === "existing" ? [{ lineIndex: l.lineIndex, itemId: l.item.itemId, unitConfirmed: l.item.unitConfirmed }] : []
  ));
  await assertCanRecord(ownerId, newLines.length > 0);
  await assertSupplierActive(prisma, supplierId);
  await assertProjectActive(prisma, projectId);
  await assertExistingItems(prisma, existingLines, printed);

  const effectiveFrom = toBusinessDateFromInput(payload.effectiveFrom);
  const query: QuoteDuplicateQuery = { supplierId, effectiveFrom, lines: existingLines };
  const acks = new Set(payload.acks);
  const unacked = (list: QuoteDuplicate[]) => list.some((d) => !acks.has(d.key));
  // Kiểm trước (ngoài transaction) để người duyệt thấy danh sách trùng mà không mở khung bàn giao.
  const before = await findQuoteDuplicates(prisma, query);
  if (unacked(before)) return { committed: false, duplicates: before };

  try {
    return await recordQuotes(itemId, ownerId, item.confirmed as Prisma.InputJsonValue, {
      supplierId, projectId, quoteNumber, effectiveFrom, payload, printed, newLines, existingLines, query, unacked,
    });
  } catch (err) {
    if (err instanceof QuoteNeedsConfirmation) return { committed: false, duplicates: err.duplicates };
    throw err;
  }
}

interface RecordArgs {
  supplierId: number;
  projectId: number;
  /** Số báo giá in (đã bỏ khoảng trắng); null khi không in. */
  quoteNumber: string | null;
  effectiveFrom: Date;
  payload: PriceQuoteCommitPayload;
  printed: readonly QuoteDraftLine[];
  newLines: readonly { lineIndex: number; name: string; unit: string }[];
  existingLines: readonly ExistingLine[];
  query: QuoteDuplicateQuery;
  unacked: (list: QuoteDuplicate[]) => boolean;
}

/** Khung bàn giao: kiểm lại dưới khóa NCC, tạo vật tư mới, các dòng báo giá rồi chứng từ báo giá của cặp. */
async function recordQuotes(itemId: number, ownerId: string, confirmed: Prisma.InputJsonValue, a: RecordArgs): Promise<PriceQuoteCommitResult> {
  const { supplierId, projectId, effectiveFrom, payload, printed, newLines, existingLines, query } = a;
  const handoff = await withInboxHandoff(
    { itemId, ownerId, expect: ["extracted"], kind: "price_quotes", confirmed },
    async (tx, row) => {
      // NCC và công trình đọc trước khung phải khớp lựa chọn trên dòng đã khóa.
      if (priceQuoteSupplierOf(row.confirmed) !== supplierId || priceQuoteProjectOf(row.confirmed) !== projectId) throw new Error(HANDOFF_STALE);
      await lockSuppliers(tx, [supplierId]);
      await assertSupplierActive(tx, supplierId);
      await assertProjectActive(tx, projectId);
      await assertExistingItems(tx, existingLines, printed);
      const duplicates = await findQuoteDuplicates(tx, query);
      if (a.unacked(duplicates)) throw new QuoteNeedsConfirmation(duplicates);

      const itemOfLine = new Map(existingLines.map((l) => [l.lineIndex, l.itemId]));
      const createdItemIds: number[] = [];
      const codes = await nextItemCodes(tx, newLines.length);
      for (const [i, line] of newLines.entries()) {
        const data = itemSchema.parse({ code: codes[i], name: line.name, unit: line.unit, type: "material" });
        let created;
        try {
          created = await tx.item.create({ data });
        } catch (err) {
          if (isUniqueViolation(err)) throw new Error(ITEM_CODE_TAKEN);
          throw err;
        }
        createdItemIds.push(created.id);
        itemOfLine.set(line.lineIndex, created.id);
      }

      const quoteIds: number[] = [];
      for (const line of payload.lines) {
        const data = priceQuoteSchema.parse({
          supplierId, itemId: itemOfLine.get(line.lineIndex), unitPrice: Number(line.unitPrice), effectiveFrom: payload.effectiveFrom,
          note: quoteNote(itemId, printed[line.lineIndex], payload.vat),
        });
        const created = await tx.supplierPriceQuote.create({
          data: { supplierId: data.supplierId, itemId: data.itemId, unitPrice: new Prisma.Decimal(line.unitPrice), effectiveFrom, note: data.note ?? null },
        });
        quoteIds.push(created.id);
      }

      // Chứng từ báo giá = đơn đặt hàng của cặp NCC × công trình: một dòng cho mỗi dòng giá vừa ghi (cùng thứ tự).
      const document = await tx.supplierQuoteDocument.create({
        data: { supplierId, projectId, quoteDate: effectiveFrom, quoteNumber: a.quoteNumber, inboxFileId: itemId },
      });
      for (const [i, line] of payload.lines.entries()) {
        const data = quoteDocumentLine(printed[line.lineIndex], itemOfLine.get(line.lineIndex)!, quoteIds[i]);
        await tx.supplierQuoteLine.create({ data: { documentId: document.id, ...data } });
      }
      const lineIndexes = payload.lines.map((l) => l.lineIndex);
      return { supplierId, projectId, effectiveFrom: payload.effectiveFrom, documentId: document.id, quoteIds, lineIndexes, createdItemIds };
    },
  );
  return { committed: true, supplierId, quoteIds: handoff.quoteIds, createdItemIds: handoff.createdItemIds };
}
