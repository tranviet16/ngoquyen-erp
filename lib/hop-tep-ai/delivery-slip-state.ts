/**
 * Bản đang sửa của trang duyệt phiếu giao hàng: một tệp có một hay nhiều phiếu, mỗi phiếu có NCC, công trình, ngày, dòng
 * và thuế riêng. Module này giữ dữ liệu của trang và quy tắc "sửa gì thì đổi theo cái gì"; còn thiếu gì và gửi gì lên
 * server nằm ở `delivery-review-submit.ts`. Các component chỉ vẽ và gọi vào hai module này.
 *
 * Sửa phiếu nào chỉ xóa cảnh báo trùng và dấu tick có nhắc phiếu đó (khóa cảnh báo mang số thứ tự phiếu). Sửa ngày nằm ở
 * `delivery-slip-dates.ts`.
 *
 * Module thuần, dùng được ở client và server.
 */

import type { CrossFileHint } from "./delivery-cross-file-match";
import { parseMoney, type CatalogItem, type DraftLine } from "./delivery-draft";
import type { DeliveryDuplicate, LedgerRowForMatch, RecordedSlipRef } from "./delivery-duplicate-match";
import { indexItems, prefillForSupplier, type ItemIndex } from "./delivery-item-suggest";
import { applyQuotePrice, quoteForLine, type SlipQuote } from "./delivery-quote-prefill";
import type { DeliverySlipSet, SlipDraft } from "./delivery-slip-set";

export interface ReviewSupplier { id: number; name: string; taxCode: string | null }
export interface ReviewProject { id: number; code: string; name: string }

/** Phiếu chủ đã xác nhận ở «Rà soát trùng» là bản chụp lại, và bản kia của tờ đó đang có trong sổ. */
export interface ConfirmedCopy {
  no: number;
  fileId: number;
  filename: string;
  /** Số thứ tự của phiếu được giữ trong tệp của nó; null khi tệp đó chỉ có một phiếu. */
  otherNo: number | null;
}

export interface DeliveryReviewModel {
  itemId: number;
  /** Dấu của lần đọc đã cho ra các phiếu này; gửi kèm khi ghi, tải lại danh mục và đọc lại. */
  readToken: string;
  set: DeliverySlipSet;
  items: CatalogItem[];
  suppliers: ReviewSupplier[];
  /** Công trình đang hoạt động, cộng công trình đã xác nhận nếu chưa bị xóa. */
  projects: ReviewProject[];
  /** Lựa chọn đã xác nhận cho tệp; null khi đã bị xóa khỏi danh mục (người duyệt chọn lại). */
  defaults: { supplierId: number | null; projectId: number | null };
  /** Báo giá đang dùng của từng NCC (để tra lại giá khi đổi NCC, vật tư, ngày). */
  quotesBySupplier: Record<number, SlipQuote[]>;
  /** Dòng sổ của mọi NCC vào các ngày đọc được, cùng mọi dòng của phiếu đã ghi ở tệp khác mà mang cùng số phiếu. */
  comparisonRows: LedgerRowForMatch[];
  /** Phiếu của ảnh này có thể có cả ở tệp khác, so theo kết quả AI đọc. */
  crossFileHints: CrossFileHint[];
  /** Phiếu của ảnh mà chủ đã xác nhận là bản thừa. */
  confirmedCopies: ConfirmedCopy[];
  /** Các cặp (phiếu của ảnh, phiếu ở tệp khác) chủ đã xác nhận là hai phiếu khác nhau (`separateKey`). */
  separate: string[];
}

/** Danh mục tra theo id, dựng một lần từ dữ liệu trang. */
export interface ReviewCatalog {
  items: ReadonlyMap<number, CatalogItem>;
  itemIndex: ItemIndex;
  suppliers: ReadonlyMap<number, ReviewSupplier>;
  projects: ReadonlyMap<number, ReviewProject>;
  quotesBySupplier: Readonly<Record<number, readonly SlipQuote[]>>;
}

export function reviewCatalogOf(model: Pick<DeliveryReviewModel, "items" | "suppliers" | "projects" | "quotesBySupplier">): ReviewCatalog {
  const byId = <T extends { id: number }>(list: readonly T[]) => new Map(list.map((x) => [x.id, x]));
  const itemIndex = indexItems(model.items);
  return { items: itemIndex.byId, itemIndex, suppliers: byId(model.suppliers), projects: byId(model.projects), quotesBySupplier: model.quotesBySupplier };
}

/** Một dòng đang sửa. `readNo`: số thứ tự dòng (từ 1) như AI đọc — không đổi khi bỏ dòng khác, nên nghi ngờ của AI vẫn đúng ô. */
export interface SlipLine extends DraftLine {
  readNo: number;
}

export interface SlipVat {
  /** Phần thuế đang mở (tài liệu in thuế, hoặc người duyệt bấm thêm). */
  open: boolean;
  /** Ghi một dòng Thuế HĐ vào công nợ NCC. */
  record: boolean;
  /** Số thuế gõ kiểu Việt Nam. */
  amountText: string;
  invoiceNo: string;
}

export interface SlipState {
  /** Bản đọc của AI, không đổi khi sửa. */
  read: SlipDraft;
  supplierId: number | null;
  projectId: number | null;
  /** Ngày ISO; "" khi chưa có. */
  date: string;
  slipNumber: string;
  receiverName: string;
  lines: SlipLine[];
  taxCodeConfirmed: boolean;
  /** Câu cảnh báo tổng đã tick; chỉ có hiệu lực khi câu đang hiện y hệt. */
  totalAck: string | null;
  vat: SlipVat;
  skipped: boolean;
  /** Đã xác nhận là bản thừa: luôn bị bỏ qua, không lấy lại ở trang này. */
  confirmedCopy: ConfirmedCopy | null;
  /** Phiếu đã ghi mà phiếu này chắc chắn là bản chụp lại: bấm ghi thì được giữ lại, không vào sổ. Suy ra từ bản đang sửa bằng `withHolds` mỗi lần vẽ; trong bản đang sửa luôn là null. */
  heldFor: RecordedSlipRef | null;
}

export interface ReviewState {
  slips: SlipState[];
  countConfirmed: boolean;
  /** Câu báo NCC / công trình dùng chung đã tick; chỉ có hiệu lực khi câu đang hiện y hệt. */
  targetsAck: string | null;
  /** Danh sách server trả ở lần bấm ghi trước, trừ phần của các phiếu đã sửa từ đó. */
  duplicates: DeliveryDuplicate[];
  /** Khóa đã tick. */
  acks: ReadonlySet<string>;
}

export function initialReview(model: Pick<DeliveryReviewModel, "set" | "defaults" | "confirmedCopies">): ReviewState {
  return {
    slips: model.set.slips.map((read) => {
      const amountText = read.vat?.amountText ?? "";
      const confirmedCopy = model.confirmedCopies.find((c) => c.no === read.no) ?? null;
      return {
        read, supplierId: model.defaults.supplierId, projectId: model.defaults.projectId,
        date: read.date ?? "", slipNumber: read.slipNumber, receiverName: read.receiverName,
        lines: read.lines.map((l, i) => ({ ...l, readNo: i + 1 })),
        taxCodeConfirmed: false, totalAck: null,
        vat: { open: read.vat !== null, record: (parseMoney(amountText) ?? 0) > 0, amountText, invoiceNo: "" },
        skipped: confirmedCopy !== null, confirmedCopy, heldFor: null,
      };
    }),
    countConfirmed: false, targetsAck: null, duplicates: [], acks: new Set(),
  };
}

/** Phiếu có ghi một dòng Thuế HĐ. */
export const recordsVat = (slip: SlipState): boolean => slip.vat.open && slip.vat.record;

// ── Sửa một phiếu ───────────────────────────────────────────────────────────

/** Báo giá của NCC trên phiếu. */
export const quotesOf = (slip: SlipState, catalog: ReviewCatalog) => (slip.supplierId !== null ? catalog.quotesBySupplier[slip.supplierId] ?? [] : []);

/** Báo giá là của từng NCC: đổi NCC thì vật tư và giá điền sẵn của phiếu tra lại, và phải xác nhận lại MST. */
export function changeSupplier(slip: SlipState, supplierId: number | null, catalog: ReviewCatalog): SlipState {
  const next = { ...slip, supplierId, taxCodeConfirmed: false };
  const quotes = quotesOf(next, catalog);
  return { ...next, lines: slip.lines.map((l) => prefillForSupplier(l, catalog.itemIndex, quotes)) };
}

export function updateLine(slip: SlipState, index: number, patch: Partial<DraftLine>, catalog: ReviewCatalog): SlipState {
  // Đổi vật tư thì phải xác nhận lại ĐVT. Gõ đơn giá thì thôi theo báo giá; đổi vật tư / ngày / thành tiền thì tra lại
  // giá báo giá (dòng có thành tiền không được điền giá báo giá — người duyệt tự gõ đơn giá).
  const changes = {
    ...patch,
    ...("itemId" in patch ? { unitConfirmed: false, itemFrom: "reviewer" as const } : {}),
    ...("unitPriceText" in patch ? { quotePrice: null } : {}),
  };
  const requote = "itemId" in patch || "date" in patch || "amountText" in patch;
  const quotes = quotesOf(slip, catalog);
  return {
    ...slip,
    lines: slip.lines.map((l, i) => {
      if (i !== index) return l;
      const next = { ...l, ...changes };
      return requote ? applyQuotePrice(next, quotes) : next;
    }),
  };
}

export const removeLine = (slip: SlipState, index: number): SlipState => ({ ...slip, lines: slip.lines.filter((_, i) => i !== index) });

// ── Sửa trạng thái của cả tệp ───────────────────────────────────────────────

/** Phần của phiếu mà phép so trùng xét đến, trừ thuế; và phần thuế. Hai bản giống nhau thì cảnh báo trùng còn đúng. */
const matchedPart = (s: SlipState) =>
  JSON.stringify([s.skipped, s.supplierId, s.projectId, s.date, s.slipNumber, s.lines.map((l) => [l.date, l.itemId, l.qtyText])]);
const matchedVat = (s: SlipState) => JSON.stringify([recordsVat(s), s.vat.invoiceNo]);

/** Bỏ các cảnh báo trùng có nhắc phiếu `no` (và dấu tick của chúng); của các phiếu khác giữ nguyên. */
function forgetWarnings(state: ReviewState, no: number, outdated: (d: DeliveryDuplicate) => boolean): ReviewState {
  const duplicates = state.duplicates.filter((d) => !(outdated(d) && d.at.some((a) => a.no === no)));
  const kept = new Set(duplicates.map((d) => d.key));
  return { ...state, duplicates, acks: new Set([...state.acks].filter((k) => kept.has(k))) };
}

/**
 * Thay các phiếu bằng bản đã sửa (cùng thứ tự). Cảnh báo trùng của một phiếu chỉ mất khi sửa đúng những gì phép so trùng
 * xét đến (người nhận, đơn giá, ghi chú… thì không). Đổi NCC hay công trình thì phải tick lại câu về NCC và công trình:
 * câu đó không nêu tên lựa chọn, nên dấu tick cũ có thể rơi vào một NCC chưa ai kiểm.
 */
export function withSlips(state: ReviewState, slips: SlipState[]): ReviewState {
  let next: ReviewState = { ...state, slips };
  state.slips.forEach((before, i) => {
    const after = slips[i];
    if (after === before) return;
    if (before.supplierId !== after.supplierId || before.projectId !== after.projectId) next = { ...next, targetsAck: null };
    if (matchedPart(before) !== matchedPart(after)) next = forgetWarnings(next, before.read.no, () => true);
    else if (matchedVat(before) !== matchedVat(after)) next = forgetWarnings(next, before.read.no, (d) => d.kind === "vat" || d.kind === "vatpair");
  });
  return next;
}

/** Sửa riêng phiếu `no`. Chọn vật tư và đổi NCC thì qua `delivery-photo-edits.ts`, vì hai việc đó tính cả các phiếu khác. */
export const editSlip = (state: ReviewState, no: number, edit: (slip: SlipState) => SlipState): ReviewState =>
  withSlips(state, state.slips.map((s) => (s.read.no === no ? edit(s) : s)));

/** Bỏ qua hoặc lấy lại một phiếu; bản sửa của phiếu giữ nguyên. Phiếu đã xác nhận là bản thừa thì không lấy lại được. */
export const toggleSkip = (state: ReviewState, no: number): ReviewState =>
  editSlip(state, no, (s) => (s.confirmedCopy ? s : { ...s, skipped: !s.skipped }));

/** Trang vừa tải lại: phiếu mới được xác nhận là bản thừa thì bỏ qua, phiếu không còn là bản thừa thì lấy lại. */
export const receiveConfirmedCopies = (state: ReviewState, copies: readonly ConfirmedCopy[]): ReviewState =>
  withSlips(state, state.slips.map((s) => {
    const confirmedCopy = copies.find((c) => c.no === s.read.no) ?? null;
    if (confirmedCopy === null && s.confirmedCopy === null) return s;
    return { ...s, confirmedCopy, skipped: confirmedCopy !== null || (s.skipped && s.confirmedCopy === null) };
  }));

/**
 * Danh mục vừa tải lại: ĐVT của vật tư hay MST của NCC đã khác thì phải xác nhận lại. Báo giá áp cho dòng đã khác (vừa
 * thêm, vừa sửa) thì tra lại giá; báo giá như cũ thì thôi, để ô giá người duyệt chủ động xóa trống không bị điền lại. Mọi
 * bản sửa khác giữ nguyên.
 */
export function receiveCatalog(state: ReviewState, before: ReviewCatalog, after: ReviewCatalog): ReviewState {
  const sameUnit = (id: number | null) => id !== null && before.items.get(id)?.unit === after.items.get(id)?.unit;
  const sameTaxCode = (id: number | null) => id !== null && before.suppliers.get(id)?.taxCode === after.suppliers.get(id)?.taxCode;
  const requote = (line: SlipLine, was: readonly SlipQuote[], now: readonly SlipQuote[]) => {
    const [old, current] = [quoteForLine(line, was), quoteForLine(line, now)];
    return old?.id === current?.id && old?.unitPrice === current?.unitPrice ? line : applyQuotePrice(line, now);
  };
  return {
    ...state,
    slips: state.slips.map((s) => ({
      ...s, taxCodeConfirmed: s.taxCodeConfirmed && sameTaxCode(s.supplierId),
      lines: s.lines.map((l) => requote({ ...l, unitConfirmed: l.unitConfirmed && sameUnit(l.itemId) }, quotesOf(s, before), quotesOf(s, after))),
    })),
  };
}

/** Nhận danh sách server trả: dấu tick của trường hợp còn trong danh sách được giữ. */
export const receiveDuplicates = (state: ReviewState, duplicates: DeliveryDuplicate[]): ReviewState =>
  ({ ...state, duplicates, acks: new Set(duplicates.map((d) => d.key).filter((k) => state.acks.has(k))) });

export function toggleAck(state: ReviewState, key: string): ReviewState {
  const acks = new Set(state.acks);
  if (!acks.delete(key)) acks.add(key);
  return { ...state, acks };
}
