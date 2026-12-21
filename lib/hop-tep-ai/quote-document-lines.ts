/**
 * Dòng của chứng từ báo giá NCC (`supplier_quote_lines`): mỗi báo giá đã ghi là một đơn đặt hàng của cặp NCC × công
 * trình, các dòng giữ số lượng đặt để so với thực nhập. Dùng chung cho:
 *   - lúc ghi báo giá từ Hộp tệp AI (`price-quote-commit.ts`): mỗi dòng chủ giữ lại → một dòng chứng từ;
 *   - script bù chứng từ cho báo giá ghi trước khi có bảng này (`quote-document-backfill.ts`): ghép từng dòng giá đã
 *     ghi với dòng của kết quả đọc qua tên in trong ghi chú "Hộp tệp AI #<id>: <tên in> — giá in …";
 *   - trang duyệt báo giá đọc lại thuế suất người duyệt đã chọn ở báo giá trước của NCC từ đuôi ghi chú
 *     (`quoteNoteVat`) — ghi chú chỉ là manh mối, trang còn kiểm dòng đó có trong bàn giao của tệp.
 *
 * Số lượng đọc như trang duyệt (chữ kiểu Việt Nam đã đổi theo kiểu số của tài liệu, `parseQuoteLine`); không đọc
 * được, âm, quá lớn hoặc quá 3 chữ số thập phân (cột Decimal(18, 3)) → null ("không đọc được SL").
 *
 * Module thuần, không "server-only": script tsx chạy ngoài Next cũng nạp được.
 */

import type { Prisma } from "@prisma/client";
import { parseNumberText } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { INBOX_NOTE_PREFIX } from "./delivery-duplicates";
import { parseQuoteLine, QUOTE_VAT_RATES, type QuoteDraftLine, type QuoteVatChoice, type QuoteVatRate } from "./price-quote-draft";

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

/** Đuôi ghi chú Hộp tệp AI: số tệp, giá in và %CK đọc lại (null khi ghi chú giữ chữ gốc / "—"), cách tính VAT. */
export interface QuoteNoteVat {
  inboxItemId: number;
  printedPrice: number | null;
  discount: number | null;
  vat: QuoteVatChoice;
}

/** Id lớn nhất của cột int4 (tra `ai_inbox_files` bằng số lớn hơn thì Prisma ném lỗi). */
const MAX_INT4 = 2_147_483_647;
/**
 * Ghi chú dài nhất còn đọc: `quoteNote` viết tối đa khoảng 250 ký tự (tên in cắt còn `MAX_NOTE_NAME`). Ghi chú gõ tay ở
 * trang Báo giá không giới hạn độ dài, mà `NOTE_TAIL` có hai nhóm `.+` dò ngược theo bình phương độ dài — ghi chú vài
 * MB làm treo server mỗi lần mở trang duyệt của NCC đó. Dài hơn ngưỡng → không phải ghi chú `quoteNote` viết.
 */
const MAX_NOTE_LENGTH = 400;
/** Ngay sau `INBOX_NOTE_PREFIX`: số tệp rồi ": ". */
const NOTE_ITEM_ID = /^(\d+): /;
/** Phần sau tên in: giá in, %CK, cách tính VAT — đúng như `quoteNote` viết, neo cuối chuỗi. */
const NOTE_TAIL = /^(.+), CK (.+)%, (?:đã gồm VAT (\d{1,2})%|chưa gồm VAT)$/;

/** Số trong ghi chú (viết bằng `formatPlain`, kiểu Việt Nam); null khi là chữ gốc, "—" hoặc âm. */
function noteNumber(raw: string): number | null {
  const n = parseNumberText(raw, "vn");
  return n !== null && Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Đọc lại đuôi ghi chú do `quoteNote` viết: "Hộp tệp AI #<id>: <tên in> — giá in <P>, CK <d>%, đã gồm VAT <N>%" hoặc
 * "…, chưa gồm VAT". Chỉ đọc phần sau " — giá in " cuối cùng (tên in có thể tự chứa chuỗi đó). null khi ghi chú không
 * đúng dạng, dài quá `MAX_NOTE_LENGTH`, thuế suất ngoài 0 / 5 / 8 / 10 % hoặc số tệp không phải id hợp lệ.
 */
export function quoteNoteVat(note: string | null): QuoteNoteVat | null {
  if (!note || note.length > MAX_NOTE_LENGTH) return null;
  const s = note.trimEnd();
  if (!s.startsWith(INBOX_NOTE_PREFIX)) return null;
  const head = NOTE_ITEM_ID.exec(s.slice(INBOX_NOTE_PREFIX.length));
  if (!head) return null;
  const inboxItemId = Number(head[1]);
  if (!Number.isSafeInteger(inboxItemId) || inboxItemId < 1 || inboxItemId > MAX_INT4) return null;
  const end = s.lastIndexOf(NOTE_NAME_END);
  if (end <= INBOX_NOTE_PREFIX.length + head[0].length) return null;
  const tail = NOTE_TAIL.exec(s.slice(end + NOTE_NAME_END.length));
  if (!tail) return null;
  let vat: QuoteVatChoice = { included: false };
  if (tail[3] !== undefined) {
    const rate = Number(tail[3]);
    if (!(QUOTE_VAT_RATES as readonly number[]).includes(rate)) return null;
    vat = { included: true, rate: rate as QuoteVatRate };
  }
  return { inboxItemId, printedPrice: noteNumber(tail[1]), discount: noteNumber(tail[2]), vat };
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
