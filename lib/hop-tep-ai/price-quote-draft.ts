/**
 * Bản nháp báo giá NCC cho trang duyệt, dựng từ kết quả AI chép như in:
 *   - kiểu số của cả tài liệu chọn theo các dòng (`chooseNumberStyle`); ô số đổi sang chữ kiểu Việt Nam
 *     (`toVnNumberText`) — báo giá Excel thường viết kiểu Anh ("95,148", "18.0");
 *   - mỗi dòng: SL, đơn giá in, %CK (không in = 0), thành tiền in trước / sau chiết khấu;
 *   - đối chiếu từng dòng (`quoteLineCheck`, số nguyên lớn ở `price-quote-verify.ts`): SL × ĐG × (1 − CK) so với
 *     thành tiền sau CK in (không in thì với thành tiền in) — Khớp / Khớp ĐG (%CK chưa đối chiếu) / Không đối chiếu được /
 *     Lệch. Khớp mới tự điền giá ghi; dòng Lệch chặn ghi cho tới khi người duyệt chọn giá theo ĐG × CK hoặc theo thành
 *     tiền in ÷ SL (`priceBasis`), hoặc gõ giá. Tổng sau CK của các dòng so với tổng in (`quoteTotalCheck`) chỉ để báo;
 *   - giá ghi vào Báo giá là giá TRƯỚC VAT, sau chiết khấu: ĐG in × (1 − CK%) ÷ (1 + VAT%) khi giá in đã gồm VAT,
 *     ĐG in × (1 − CK%) khi chưa gồm; làm tròn nửa lên tới đồng, tính bằng số nguyên lớn (không lệch vì số thực).
 *     Phiếu ngày lưu giá trước VAT và trang Báo giá tự điền giá cho phiếu, nên giá đã gồm VAT sẽ bị tính thuế hai lần;
 *   - vật tư: vật tư đang dùng có tên giống tên in (`normVtName`: bỏ dấu, dấu câu, hoa thường, khoảng trắng) là vật tư
 *     gợi ý. Đúng một vật tư gợi ý cùng ĐVT (`unitKey` của phiếu giao hàng: "m³" = "m3" = "khối") thì chọn sẵn; có vật
 *     tư gợi ý mà không chọn được thì dòng chưa chọn gì (chủ chọn vật tư hoặc tick "Tạo vật tư mới"); không có vật tư
 *     nào giống thì mặc định "Tạo vật tư mới" với tên và ĐVT in — tránh một cú bấm tạo hàng loạt vật tư trùng danh mục;
 *   - vật tư có sẵn khác ĐVT in (như phiếu giao hàng, `unitMismatch`): chặn cho tới khi chủ đổi giá ghi về ĐVT danh
 *     mục và tick xác nhận — không thì giá theo kg sẽ thành giá theo tấn;
 *   - ngày hiệu lực mặc định là ngày báo giá ("Ngày 23 tháng 11 năm 2026", dd/mm/yyyy, ISO); không đọc được thì chủ chọn.
 *
 * Module thuần, dùng được ở client và server.
 */

import { foldVietnamese, parseNumberText, parseVatRate } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { normVtName } from "@/lib/text/norm-vt-name";
import { formatPlain, parseSlipDate, unitKey, unitMismatch, type CatalogItem } from "./delivery-draft";
import { MAX_PRICE_QUOTE_LINES } from "./extract/price-quote-extract-schema";
import type { PriceQuoteExtractLine, PriceQuoteExtraction } from "./extract/price-quote-extract-schema";
import { chooseNumberStyle, numberStyleWarning, toVnNumberText, unreadableCount, type NumberStyle, type NumberStyleScore } from "./number-style";
import {
  checkQuoteNumbers, MAX_CHECK_NUMBER, preVatUnitPrice, QUANTITY_DECIMALS, quoteAmountMatches, usableCheckNumber, usableQuantity,
  type QuoteLineCheck,
} from "./price-quote-verify";

export { preVatUnitPrice };
export type { QuoteLineCheck };

/** Thuế suất VAT chủ chọn được khi giá in đã gồm VAT. */
export const QUOTE_VAT_RATES = [0, 5, 8, 10] as const;
export type QuoteVatRate = (typeof QUOTE_VAT_RATES)[number];
export type QuoteVatChoice = { included: true; rate: QuoteVatRate } | { included: false };

/** Giá ghi tối đa (cột Decimal(18, 2) < 1e16, chừa biên). */
export const MAX_QUOTE_PRICE = 1e15;
export const MAX_NEW_ITEM_NAME = 200;
export const MAX_NEW_ITEM_UNIT = 30;

/** Vật tư của dòng: có sẵn (`itemId` null = chưa chọn) hoặc tạo mới. */
export type QuoteItemChoice = { mode: "existing"; itemId: number | null } | { mode: "new"; name: string; unit: string };
/** Số vật tư gợi ý tối đa hiện dưới một dòng. */
const MAX_CANDIDATES = 5;

/** Một dòng đang sửa trên trang duyệt (số dạng chữ kiểu Việt Nam). */
export interface QuoteDraftLine {
  /** Vị trí của dòng trong kết quả đọc — gửi lên khi ghi để server lấy chữ in cho ghi chú. */
  index: number;
  /** Ghi dòng này (mặc định có). */
  include: boolean;
  printedName: string;
  printedUnit: string;
  qtyText: string;
  priceText: string;
  /** %CK như in, viết kiểu Việt Nam; "" khi không in (= 0). */
  discountText: string;
  amountText: string;
  amountAfterText: string;
  note: string;
  item: QuoteItemChoice;
  /** Vật tư đang dùng có tên giống tên in (id), để chủ chọn nhanh; rỗng khi không có. */
  candidates: number[];
  /** Chủ đã đổi giá ghi về ĐVT của vật tư có sẵn khi ĐVT in khác (bỏ khi đổi vật tư). */
  unitConfirmed: boolean;
  /** Giá ghi người duyệt gõ (kiểu Việt Nam); null = theo giá tính từ giá in, %CK và VAT. */
  priceEdit: string | null;
  /**
   * Dòng Lệch: người duyệt chọn giá theo ĐG × CK (`list`) hay theo thành tiền in ÷ SL (`amount`); null = chưa chọn
   * (dòng Lệch để trống giá ghi). Chỉ ở trình duyệt, không gửi lên; dòng không Lệch bỏ qua giá trị này.
   */
  priceBasis: QuotePriceBasis | null;
}

/** Cơ sở giá ghi của một dòng Lệch. */
export type QuotePriceBasis = "list" | "amount";
/** Lỗi chặn ghi của dòng Lệch khi chưa chọn cơ sở giá và chưa gõ giá. */
export const QUOTE_MISMATCH_PROBLEM = "số in lệch — chọn giá";

export interface PriceQuoteDraft {
  /** Ngày hiệu lực mặc định (ISO) = ngày báo giá; null khi không in hoặc không hiểu. */
  effectiveDate: string | null;
  dateText: string | null;
  quoteNumber: string;
  printedSupplierName: string | null;
  printedSupplierTaxCode: string | null;
  vatIncluded: "yes" | "no" | "unknown";
  /** Thuế suất in thuộc 0 / 5 / 8 / 10 %; null khi không in hoặc ngoài danh sách. */
  vatRate: QuoteVatRate | null;
  printedVatRate: string | null;
  printedTotal: number | null;
  lines: QuoteDraftLine[];
  warnings: string[];
}

const MONEY = { money: true } as const;
/** Lệch tối đa giữa phép tính và số in (số in làm tròn tới đồng). */
const ROUNDING_TOLERANCE = 1;

type LineCells = Pick<QuoteDraftLine, "qtyText" | "priceText" | "discountText" | "amountText" | "amountAfterText">;

export interface ParsedQuoteLine {
  qty: number | null;
  price: number | null;
  discount: number | null;
  amount: number | null;
  amountAfter: number | null;
}

const ok = (n: number | null): n is number => n !== null && !Number.isNaN(n);

/** Số của một dòng (chữ kiểu Việt Nam); `NaN` khi có chữ mà không đọc được. */
export function parseQuoteLine(l: LineCells): ParsedQuoteLine {
  return {
    qty: parseNumberText(l.qtyText, "vn"),
    price: parseNumberText(l.priceText, "vn", MONEY),
    discount: parseNumberText(l.discountText, "vn"),
    amount: parseNumberText(l.amountText, "vn", MONEY),
    amountAfter: parseNumberText(l.amountAfterText, "vn", MONEY),
  };
}

/** %CK dùng để tính: không in = 0; không đọc được hoặc ngoài 0–100 → null. */
function discountOf(p: ParsedQuoteLine): number | null {
  if (p.discount === null) return 0;
  return ok(p.discount) && p.discount >= 0 && p.discount <= 100 ? p.discount : null;
}

/** Lệch số học của một dòng: [trước chiết khấu, sau chiết khấu]; null khi thiếu số để so. */
function arithmetic(p: ParsedQuoteLine): { gross: [number, number] | null; net: [number, number] | null } {
  if (!ok(p.qty) || !ok(p.price)) return { gross: null, net: null };
  const gross = p.qty * p.price;
  const discount = discountOf(p);
  return {
    gross: ok(p.amount) && Math.abs(gross - p.amount) > ROUNDING_TOLERANCE ? [gross, p.amount] : null,
    net: ok(p.amountAfter) && discount !== null && Math.abs(gross * (1 - discount / 100) - p.amountAfter) > ROUNDING_TOLERANCE
      ? [gross * (1 - discount / 100), p.amountAfter] : null,
  };
}

function lineCells(l: PriceQuoteExtractLine, style: NumberStyle): LineCells {
  return {
    qtyText: toVnNumberText(l.quantity, style),
    priceText: toVnNumberText(l.unitPrice, style, MONEY),
    discountText: toVnNumberText((l.discountPercent ?? "").replace(/%\s*$/, ""), style),
    amountText: toVnNumberText(l.amount, style, MONEY),
    amountAfterText: toVnNumberText(l.amountAfterDiscount, style, MONEY),
  };
}

/** Điểm của kiểu số `style` trên các dòng, chấm đúng như trang duyệt sẽ hiện (không dùng tổng in). */
function scoreLines(lines: readonly PriceQuoteExtractLine[], style: NumberStyle): NumberStyleScore {
  let unreadable = 0;
  let mismatched = 0;
  for (const l of lines) {
    const p = parseQuoteLine(lineCells(l, style));
    unreadable += unreadableCount([p.qty, p.price, p.discount, p.amount, p.amountAfter]);
    const check = arithmetic(p);
    if (check.gross || check.net) mismatched++;
  }
  return [unreadable, mismatched];
}

/** Khóa của một vật tư mới (tên chuẩn hóa + ĐVT) — hai dòng cùng khóa là cùng một vật tư. */
export function newItemKey(name: string, unit: string): string {
  return `${normVtName(name)}|${unitKey(unit)}`;
}

/**
 * Vật tư đang dùng có tên giống tên in (`normVtName` — rộng hơn `findSimilarNames` của phiếu giao hàng: bỏ cả dấu câu,
 * tách số khỏi chữ). `suggested`: đúng một vật tư giống tên mà cùng ĐVT in; `candidates`: tối đa 5 vật tư giống tên.
 */
export function quoteItemCandidates(name: string, unit: string, items: readonly CatalogItem[]): { suggested: number | null; candidates: number[] } {
  const key = normVtName(name);
  if (!key) return { suggested: null, candidates: [] };
  const similar = items.filter((i) => normVtName(i.name) === key);
  const sameUnit = unit.trim() ? similar.filter((i) => unitKey(i.unit) === unitKey(unit)) : [];
  return { suggested: sameUnit.length === 1 ? sameUnit[0].id : null, candidates: similar.slice(0, MAX_CANDIDATES).map((i) => i.id) };
}

/**
 * Ngày của báo giá → ISO. Nhận ISO, dd/mm/yyyy và "Ngày 23 tháng 11 năm 2026", kể cả khi có chữ khác bao quanh (giờ
 * in sau ngày). `null` khi không in; `"invalid"` khi không tìm được ngày có thật.
 */
export function parseQuoteDate(raw: string | null): string | null | "invalid" {
  const direct = parseSlipDate(raw);
  if (direct !== "invalid" || raw === null) return direct;
  const folded = foldVietnamese(raw).replace(/\s+/g, " ");
  const m = /ngay (\d{1,2}) thang (\d{1,2}) nam (\d{4})/.exec(folded) ?? /(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/.exec(folded);
  return m ? parseSlipDate(`${m[1]}/${m[2]}/${m[3]}`) : "invalid";
}

/** Giá tính từ giá in, %CK và VAT đã chọn; null khi chưa chọn VAT hoặc thiếu / không đọc được số. */
export function computedQuotePrice(l: LineCells, vat: QuoteVatChoice | null): number | null {
  if (!vat) return null;
  const p = parseQuoteLine(l);
  const discount = discountOf(p);
  if (!ok(p.price) || p.price < 0 || p.price >= MAX_QUOTE_PRICE || discount === null) return null;
  return preVatUnitPrice(p.price, discount, vat);
}

/**
 * Trạng thái đối chiếu của một dòng (`checkQuoteNumbers`), kèm lý do khi thiếu số để so: giá in, %CK, SL không dùng
 * được. Thành tiền không dùng được (NaN, âm, quá lớn) coi như không in — cảnh báo "không đọc được …" vẫn hiện.
 */
export function quoteLineCheck(l: LineCells): QuoteLineCheck {
  const p = parseQuoteLine(l);
  const unverifiable = (reason: string): QuoteLineCheck => ({ status: "unverifiable", reason });
  if (!usableCheckNumber(p.price)) return unverifiable("không đọc được giá in");
  const discount = discountOf(p);
  if (discount === null) return unverifiable("%CK không dùng được");
  if (p.qty === null) return unverifiable("không in SL");
  if (Number.isNaN(p.qty) || p.qty >= MAX_CHECK_NUMBER) return unverifiable("không đọc được SL");
  if (p.qty <= 0) return unverifiable("SL phải > 0");
  if (!usableQuantity(p.qty)) return unverifiable(`SL quá ${QUANTITY_DECIMALS} chữ số thập phân`);
  return checkQuoteNumbers({ qty: p.qty, price: p.price, discount, amount: p.amount, amountAfter: p.amountAfter });
}

/**
 * Giá theo thành tiền in của dòng Lệch: thành tiền × (1 − CK của thành tiền) ÷ SL ÷ (1 + VAT%), chia VAT trước khi làm
 * tròn. null khi dòng không Lệch hoặc giá quá lớn.
 */
export function amountBasisPrice(l: LineCells, vat: QuoteVatChoice): number | null {
  const check = quoteLineCheck(l);
  const qty = parseQuoteLine(l).qty;
  if (check.status !== "mismatch" || qty === null) return null;
  const price = preVatUnitPrice(check.printed, check.amountDiscount, vat, qty);
  return price === null || price >= MAX_QUOTE_PRICE ? null : price;
}

/**
 * Giá ghi tính sẵn của dòng: chưa chọn VAT → null. Dòng Lệch: theo cơ sở người duyệt chọn (`list` = ĐG × CK, `amount`
 * = thành tiền in ÷ SL), chưa chọn → null. Dòng khác: giá tính từ giá in, %CK và VAT (bỏ qua `priceBasis`).
 */
export function quoteLinePrice(l: QuoteDraftLine, vat: QuoteVatChoice | null): number | null {
  if (!vat) return null;
  if (quoteLineCheck(l).status !== "mismatch") return computedQuotePrice(l, vat);
  if (l.priceBasis === "list") return computedQuotePrice(l, vat);
  if (l.priceBasis === "amount") return amountBasisPrice(l, vat);
  return null;
}

/** Chữ của ô giá ghi: giá người duyệt gõ, không thì giá tính (kiểu Việt Nam); "" khi chưa tính được. */
export function quotePriceText(l: QuoteDraftLine, vat: QuoteVatChoice | null): string {
  if (l.priceEdit !== null) return l.priceEdit;
  const price = quoteLinePrice(l, vat);
  return price === null ? "" : formatPlain(price);
}

/** Giá ghi đọc được (đồng nguyên, ≥ 0); null khi trống hoặc không hợp lệ. */
export function quotePriceValue(l: QuoteDraftLine, vat: QuoteVatChoice | null): number | null {
  const n = parseNumberText(quotePriceText(l, vat), "vn", MONEY);
  return ok(n) && n >= 0 && Number.isInteger(n) && n < MAX_QUOTE_PRICE ? n : null;
}

/**
 * ĐVT in khác ĐVT của vật tư có sẵn: giá in là giá theo ĐVT in, mà báo giá ghi theo ĐVT danh mục — chủ phải đổi giá ghi
 * rồi tick xác nhận (trang duyệt và server cùng câu).
 */
export function unitMismatchProblem(printedUnit: string, catalogUnit: string): string {
  return `ĐVT in «${printedUnit}» khác ĐVT danh mục «${catalogUnit}» — đổi giá ghi về giá theo «${catalogUnit}» rồi tick xác nhận`;
}

/** Lý do chặn ghi của một dòng đã tick (rỗng = ghi được). `vat` null: chưa chọn VAT — trang báo một lần, không báo từng dòng. */
export function quoteLineProblems(l: QuoteDraftLine, vat: QuoteVatChoice | null, items: ReadonlyMap<number, CatalogItem>): string[] {
  const problems: string[] = [];
  const text = quotePriceText(l, vat);
  const price = parseNumberText(text, "vn", MONEY);
  // Dòng Lệch chưa chọn giá: báo ngay cả khi chưa chọn VAT (người duyệt cần biết dòng nào phải chọn).
  if (l.priceEdit === null && l.priceBasis === null && quoteLineCheck(l).status === "mismatch") problems.push(QUOTE_MISMATCH_PROBLEM);
  else if (price === null) {
    if (vat || l.priceEdit !== null) problems.push("chưa có giá ghi");
  } else if (Number.isNaN(price)) problems.push(`không đọc được giá ghi «${text}»`);
  else if (price < 0) problems.push("giá ghi phải ≥ 0");
  else if (!Number.isInteger(price)) problems.push("giá ghi làm tròn tới đồng");
  else if (price >= MAX_QUOTE_PRICE) problems.push("giá ghi quá lớn");
  if (l.item.mode === "existing") {
    const item = l.item.itemId !== null ? items.get(l.item.itemId) : undefined;
    if (l.item.itemId === null) problems.push("chưa chọn vật tư (hoặc tick Tạo vật tư mới)");
    else if (!item) problems.push("vật tư không còn trong danh mục");
    else if (unitMismatch(l.printedUnit, item) && !l.unitConfirmed) problems.push(unitMismatchProblem(l.printedUnit, item.unit));
  } else {
    if (!l.item.name.trim()) problems.push("thiếu tên vật tư mới");
    else if (l.item.name.trim().length > MAX_NEW_ITEM_NAME) problems.push(`tên vật tư tối đa ${MAX_NEW_ITEM_NAME} ký tự`);
    if (!l.item.unit.trim()) problems.push("thiếu ĐVT vật tư mới");
    else if (l.item.unit.trim().length > MAX_NEW_ITEM_UNIT) problems.push(`ĐVT tối đa ${MAX_NEW_ITEM_UNIT} ký tự`);
  }
  return problems;
}

/**
 * Cảnh báo không chặn của một dòng: số in không đọc được, %CK ngoài 0–100, SL × ĐG lệch thành tiền in khi đã có
 * thành tiền sau CK để đối chiếu (không có thì phép so này chính là trạng thái của dòng). Lệch sau CK là trạng thái
 * Lệch, không cảnh báo lặp. Chạy mỗi lần render dòng: không ném lỗi với bất kỳ số nào.
 */
export function quoteLineWarnings(l: QuoteDraftLine): string[] {
  const p = parseQuoteLine(l);
  const warnings: string[] = [];
  const cells: [number | null, string, string][] = [
    [p.qty, "SL", l.qtyText], [p.price, "giá in", l.priceText], [p.discount, "%CK", l.discountText],
    [p.amount, "thành tiền in", l.amountText], [p.amountAfter, "thành tiền sau CK in", l.amountAfterText],
  ];
  for (const [value, label, text] of cells) if (value !== null && Number.isNaN(value)) warnings.push(`không đọc được ${label} «${text}»`);
  if (ok(p.discount) && discountOf(p) === null) warnings.push(`%CK «${l.discountText}» ngoài 0–100`);
  if (usableCheckNumber(p.amountAfter) && usableCheckNumber(p.qty) && usableCheckNumber(p.price) && usableCheckNumber(p.amount)
    && quoteAmountMatches(p.qty, p.price, 0, p.amount) === false) {
    warnings.push(`SL × ĐG = ${formatPlain(p.qty * p.price)}, khác thành tiền in ${formatPlain(p.amount)}`);
  }
  return warnings;
}

/**
 * Tổng sau chiết khấu của các dòng (thành tiền sau CK in; dòng chỉ in cột "Thành tiền" đã trừ CK — Khớp qua cột đó —
 * cộng số in đó; còn lại SL × ĐG × (1 − CK)) so với tổng in, dung sai 1 đồng mỗi dòng. `sum` đã làm tròn tới đồng. `unknown`: các dòng (từ 1) không tính được; null khi không in tổng hoặc
 * không có dòng. Chỉ để báo — không đổi trạng thái của dòng nào.
 */
export type QuoteTotalCheck = { status: "match" | "mismatch"; sum: number; printed: number } | { status: "unknown"; missingLines: number[] };

export function quoteTotalCheck(lines: readonly QuoteDraftLine[], printedTotal: number | null): QuoteTotalCheck | null {
  if (printedTotal === null || lines.length === 0) return null;
  let sum = 0;
  const missingLines: number[] = [];
  for (const l of lines) {
    const p = parseQuoteLine(l);
    const discount = discountOf(p);
    const check = quoteLineCheck(l);
    if (ok(p.amountAfter)) sum += p.amountAfter;
    // NCC làm tròn đơn giá sau CK rồi mới nhân SL: dòng hiện "Khớp" thì tổng cũng phải cộng đúng số in của dòng đó.
    else if (check.status === "match" && check.against === "after" && ok(p.amount)) sum += p.amount;
    else if (ok(p.qty) && ok(p.price) && discount !== null) sum += p.qty * p.price * (1 - discount / 100);
    else missingLines.push(l.index + 1);
  }
  if (missingLines.length > 0) return { status: "unknown", missingLines };
  const status = Math.abs(sum - printedTotal) <= ROUNDING_TOLERANCE * lines.length ? "match" : "mismatch";
  return { status, sum: Math.round(sum), printed: printedTotal };
}

/** Số dòng (theo kết quả đọc, từ 1) của các nhóm có cùng khóa, từ hai dòng trở lên. */
function repeats(lines: readonly QuoteDraftLine[], keyOf: (l: QuoteDraftLine) => string | null): number[][] {
  const groups = new Map<string, number[]>();
  for (const l of lines) {
    const key = keyOf(l);
    if (key !== null) groups.set(key, [...(groups.get(key) ?? []), l.index + 1]);
  }
  return [...groups.values()].filter((n) => n.length > 1);
}

/**
 * Lỗi chặn ghi giữa các dòng đã tick: hai dòng tạo cùng một vật tư mới (tên chuẩn hóa + ĐVT), hoặc hai dòng cùng gán
 * một vật tư có sẵn (cùng ngày hiệu lực thì dòng ghi sau lặng lẽ thắng ở bước tự điền giá).
 */
export function repeatedItemProblems(lines: readonly QuoteDraftLine[]): string[] {
  const news = repeats(lines, (l) => (l.item.mode === "new" && l.item.name.trim() ? newItemKey(l.item.name, l.item.unit) : null));
  const existing = repeats(lines, (l) => (l.item.mode === "existing" && l.item.itemId !== null ? String(l.item.itemId) : null));
  return [
    ...news.map((n) => `dòng ${n.join(", ")} cùng tạo một vật tư mới (trùng tên và ĐVT) — mỗi vật tư một dòng`),
    ...existing.map((n) => `dòng ${n.join(", ")} cùng gán một vật tư — mỗi vật tư một giá`),
  ];
}

/** Tiền in đọc theo kiểu số `style` của tài liệu; null khi không in hoặc không đọc được. */
function printedMoney(raw: string | null, style: NumberStyle): number | null {
  const n = parseNumberText(raw, style, MONEY);
  return ok(n) ? n : null;
}

export function buildPriceQuoteDraft(x: PriceQuoteExtraction, items: readonly CatalogItem[]): PriceQuoteDraft {
  const warnings = [...x.warnings];
  const parsedDate = parseQuoteDate(x.quoteDate);
  if (parsedDate === "invalid") warnings.push(`Không hiểu ngày in «${x.quoteDate}» — chọn ngày hiệu lực.`);
  const style = chooseNumberStyle((s) => scoreLines(x.lines, s));
  if (style === "en") warnings.push(numberStyleWarning("báo giá"));
  const rate = parseVatRate(x.vatRate, style);
  const vatRate = rate !== null && rate !== "invalid" && rate.kind === "pct" && (QUOTE_VAT_RATES as readonly number[]).includes(rate.pct)
    ? (rate.pct as QuoteVatRate) : null;
  if (x.vatRate?.trim() && vatRate === null) warnings.push(`Thuế suất in «${x.vatRate}» không thuộc 0 / 5 / 8 / 10 % — chọn thuế suất.`);
  if (x.lines.length >= MAX_PRICE_QUOTE_LINES) {
    warnings.push(`AI chép tối đa ${MAX_PRICE_QUOTE_LINES} dòng — báo giá có thể dài hơn; nhập tay các dòng sau ở trang Báo giá của NCC.`);
  }
  return {
    effectiveDate: parsedDate === "invalid" ? null : parsedDate,
    dateText: x.quoteDate,
    quoteNumber: (x.quoteNumber ?? "").trim(),
    printedSupplierName: x.supplierName,
    printedSupplierTaxCode: x.supplierTaxCode,
    vatIncluded: x.vatIncluded,
    vatRate,
    printedVatRate: x.vatRate,
    printedTotal: printedMoney(x.total, style),
    lines: x.lines.map((l, index) => {
      const name = (l.name ?? "").trim();
      const unit = (l.unit ?? "").trim();
      const { suggested, candidates } = quoteItemCandidates(name, unit, items);
      // Có vật tư giống tên mà không chọn sẵn được: để trống cho chủ chọn, không mặc định tạo vật tư mới (dễ trùng danh mục).
      const item: QuoteItemChoice = suggested !== null ? { mode: "existing", itemId: suggested }
        : candidates.length > 0 ? { mode: "existing", itemId: null } : { mode: "new", name, unit };
      return {
        index, include: true, printedName: name, printedUnit: unit, ...lineCells(l, style), note: (l.note ?? "").trim(),
        item, candidates, unitConfirmed: false, priceEdit: null, priceBasis: null,
      };
    }),
    warnings,
  };
}
