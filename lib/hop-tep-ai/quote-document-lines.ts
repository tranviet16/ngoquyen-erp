/**
 * Dòng của chứng từ báo giá NCC (`supplier_quote_lines`): mỗi báo giá đã ghi là một đơn đặt hàng của cặp NCC × công
 * trình, các dòng giữ số lượng đặt để so với thực nhập. Dùng chung cho:
 *   - lúc ghi báo giá từ Hộp tệp AI (`price-quote-commit.ts`): mỗi dòng chủ giữ lại → một dòng chứng từ;
 *   - script bù chứng từ cho báo giá ghi trước khi có bảng này (`quote-document-backfill.ts`): ghép từng dòng giá đã
 *     ghi với dòng của kết quả đọc qua tên in trong ghi chú "Hộp tệp AI #<id>: <tên in> — giá in …".
 *
 * Số lượng đọc như trang duyệt (chữ kiểu Việt Nam đã đổi theo kiểu số của tài liệu, `parseQuoteLine`); không đọc
 * được, âm, quá lớn hoặc quá 3 chữ số thập phân (cột Decimal(18, 3)) → null ("không đọc được SL").
 *
 * Module thuần, không "server-only": script tsx chạy ngoài Next cũng nạp được.
 */

import type { Prisma } from "@prisma/client";
import { INBOX_NOTE_PREFIX } from "./delivery-duplicates";
import { parseQuoteLine, type QuoteDraftLine } from "./price-quote-draft";

/** Tên in tối đa trong ghi chú báo giá (ghi chú còn chỗ cho giá in, CK, VAT). */
export const MAX_NOTE_NAME = 150;
/** Số lượng đặt tối đa lưu được (cột Decimal(18, 3) < 1e15). */
const MAX_QUOTE_QUANTITY = 1e15;
const QUANTITY_DECIMALS = 3;
/** Phần ngay sau tên in trong ghi chú báo giá. */
const NOTE_NAME_END = " — giá in ";

type QuoteLineCells = Pick<QuoteDraftLine, "qtyText" | "priceText" | "discountText" | "amountText" | "amountAfterText">;

function confirmedObject(confirmed: Prisma.JsonValue | null): Record<string, unknown> | null {
  if (!confirmed || typeof confirmed !== "object" || Array.isArray(confirmed)) return null;
  const c = confirmed as Record<string, unknown>;
  return c.docType === "price_quote" ? c : null;
}

/** NCC chủ đã xác nhận cho báo giá (vai trò NCC, có id); null khi lựa chọn không phải báo giá của một NCC. */
export function priceQuoteSupplierOf(confirmed: Prisma.JsonValue | null): number | null {
  const cp = confirmedObject(confirmed)?.counterparty as Record<string, unknown> | null | undefined;
  return cp?.role === "supplier" && typeof cp.id === "number" ? cp.id : null;
}

/** Công trình đặt hàng chủ đã xác nhận cho báo giá; null khi không chọn (tệp xác nhận trước khi bắt buộc chọn). */
export function priceQuoteProjectOf(confirmed: Prisma.JsonValue | null): number | null {
  const projectId = confirmedObject(confirmed)?.projectId;
  return typeof projectId === "number" && Number.isInteger(projectId) && projectId > 0 ? projectId : null;
}

/** Tên in như ghi trong ghi chú báo giá: cắt còn 150 ký tự (ký tự cuối "…"); tên trống → "(không tên)". */
export function quoteNoteName(printedName: string): string {
  if (printedName.length > MAX_NOTE_NAME) return `${printedName.slice(0, MAX_NOTE_NAME - 1)}…`;
  return printedName || "(không tên)";
}

/** Số lượng đặt của một dòng dạng chữ số thập phân cho cột Decimal(18, 3); null khi không lưu được đúng số in. */
export function quoteLineQuantity(line: QuoteLineCells): string | null {
  const qty = parseQuoteLine(line).qty;
  if (qty === null || !Number.isFinite(qty) || qty < 0 || qty >= MAX_QUOTE_QUANTITY) return null;
  const fixed = qty.toFixed(QUANTITY_DECIMALS);
  return Number(fixed) === qty ? fixed : null;
}

/** Dữ liệu một dòng chứng từ báo giá (chưa có `documentId`). */
export interface QuoteDocumentLineData {
  lineIndex: number;
  itemId: number;
  priceQuoteId: number | null;
  printedName: string;
  /** Chữ số thập phân; null = không đọc được số in. */
  quantity: string | null;
  /** ĐVT như in; null khi không in. */
  unit: string | null;
}

/** Dòng chứng từ của một dòng kết quả đọc đã gán vật tư `itemId` và đã ghi giá `priceQuoteId`. */
export function quoteDocumentLine(printed: QuoteDraftLine, itemId: number, priceQuoteId: number | null): QuoteDocumentLineData {
  return {
    lineIndex: printed.index,
    itemId,
    priceQuoteId,
    printedName: printed.printedName,
    quantity: quoteLineQuantity(printed),
    unit: printed.printedUnit.trim() || null,
  };
}

/** Tên in trong ghi chú của một dòng giá ghi từ tệp `inboxItemId`; null khi ghi chú không đúng dạng. */
export function printedNameOfQuoteNote(note: string | null, inboxItemId: number): string | null {
  const prefix = `${INBOX_NOTE_PREFIX}${inboxItemId}: `;
  if (!note?.startsWith(prefix)) return null;
  const end = note.lastIndexOf(NOTE_NAME_END);
  return end <= prefix.length ? null : note.slice(prefix.length, end);
}

export type QuoteLineMatch = { ok: true; lineIndexes: number[] } | { ok: false; reason: string };

/**
 * Ghép từng dòng giá (theo thứ tự `quotes`) với đúng một dòng của kết quả đọc, qua tên in trong ghi chú (so với tên
 * in của dòng sau khi cắt như lúc ghi ghi chú). Từ chối cả tệp khi: ghi chú không đúng dạng, tên khớp 0 hoặc nhiều
 * dòng, hai dòng giá cùng khớp một dòng.
 */
export function matchQuoteNotesToLines(
  inboxItemId: number,
  quotes: readonly { id: number; note: string | null }[],
  printed: readonly Pick<QuoteDraftLine, "index" | "printedName">[],
): QuoteLineMatch {
  const byName = new Map<string, number[]>();
  for (const line of printed) {
    const name = quoteNoteName(line.printedName);
    byName.set(name, [...(byName.get(name) ?? []), line.index]);
  }
  const taken = new Map<number, number>();
  const lineIndexes: number[] = [];
  for (const q of quotes) {
    const name = printedNameOfQuoteNote(q.note, inboxItemId);
    if (name === null) return { ok: false, reason: `báo giá #${q.id}: ghi chú không đúng dạng "${INBOX_NOTE_PREFIX}${inboxItemId}: <tên in> — giá in …"` };
    const lines = byName.get(name) ?? [];
    if (lines.length === 0) return { ok: false, reason: `báo giá #${q.id}: tên «${name}» không khớp dòng nào của kết quả đọc` };
    if (lines.length > 1) return { ok: false, reason: `báo giá #${q.id}: tên «${name}» khớp ${lines.length} dòng (${lines.map((i) => i + 1).join(", ")})` };
    const other = taken.get(lines[0]);
    if (other !== undefined) return { ok: false, reason: `báo giá #${other} và #${q.id} cùng khớp dòng ${lines[0] + 1}` };
    taken.set(lines[0], q.id);
    lineIndexes.push(lines[0]);
  }
  return { ok: true, lineIndexes };
}
