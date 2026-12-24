/**
 * Bản nháp phiếu giao hàng (hoặc bảng kê / biên bản đối chiếu công nợ nhiều ngày) cho trang duyệt, dựng từ kết quả AI
 * chép như in:
 *   - số đọc theo kiểu của phiếu: phiếu viết kiểu Anh (`12,800,000`) thì ô số được đổi sang kiểu Việt Nam kèm thông
 *     báo (`number-style.ts`); người duyệt luôn gõ kiểu Việt Nam (ô tiền ở chế độ nghiêm ngặt). Ngày và chữ không đọc
 *     được thì để trống và báo;
 *   - mỗi dòng có ngày ghi riêng: ngày in ở ô ngày của dòng, ô trống thì lấy ngày của dòng trên, rồi ngày phiếu
 *     (`lineDates`);
 *   - gợi ý vật tư trong danh mục khi tên in trùng gần đúng đúng một vật tư (`suggestItem`; trang duyệt xét thêm báo giá
 *     của NCC, xem `delivery-item-suggest.ts`); AI không tạo vật tư mới;
 *   - kiểm số học (SL × ĐG ≈ thành tiền; tổng các dòng ≈ tổng tiền hàng in, hoặc tổng in khi không in tổng tiền hàng;
 *     tổng tiền hàng + thuế ≈ tổng cộng) và SL dễ đọc lệch 1000 lần khi không có thành tiền để đối chiếu — chỉ cảnh báo;
 *   - thuế GTGT in trên tài liệu được giữ để người duyệt chọn ghi một dòng Thuế HĐ vào công nợ NCC;
 *   - ĐVT in khác ĐVT danh mục (sau khi coi "m³" = "m3" = "khối"…) thì chặn cho tới khi người duyệt tick đã đổi số.
 *
 * `lineProblems` là điều kiện chặn ghi, dùng chung cho trang duyệt và để kiểm bản sửa của người duyệt.
 * Module thuần, dùng được ở client và server.
 */

import { parseDateText, parseNumberText, todayInVietnam } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { normalizeRecordName } from "@/lib/master-data/name-match";
import type { DeliveryExtractLine, DeliveryExtraction } from "./extract/delivery-extract-schema";
import { chooseNumberStyle, numberStyleWarning, toVnNumberText, unreadableCount, type NumberStyle, type NumberStyleScore } from "./number-style";

export interface CatalogItem {
  id: number;
  code: string;
  name: string;
  unit: string;
}

/** Một dòng đang sửa trên trang duyệt (số dạng chữ để người duyệt gõ kiểu Việt Nam). */
export interface DraftLine {
  printedName: string;
  printedUnit: string | null;
  itemId: number | null;
  /**
   * Vật tư của dòng từ đâu ra: "reviewer" khi người duyệt tự chọn (hoặc tự xóa trống) ở dòng này; `{ no, readNo }` khi
   * nhận theo dòng người duyệt đã chọn ở phiếu `no` của cùng ảnh; không có / null khi do hệ thống điền sẵn hoặc còn trống.
   */
  itemFrom?: "reviewer" | { no: number; readNo: number } | null;
  qtyText: string;
  unitPriceText: string;
  amountText: string;
  note: string;
  /** Người duyệt đã đổi SL / ĐG về ĐVT của danh mục khi ĐVT in khác (bỏ khi đổi vật tư). */
  unitConfirmed: boolean;
  /** Ô ngày của dòng như in; null khi ô trống hoặc gộp với dòng trên. */
  dateText: string | null;
  /** Ngày ghi dòng (ISO), sửa được; "" khi chưa có. */
  date: string;
  /**
   * Dòng đang lấy ngày của phiếu (không có ngày riêng, cũng không có dòng nào phía trên có): đổi ngày phiếu thì ngày
   * dòng đổi theo. Người duyệt sửa ngày dòng thì thôi theo.
   */
  followsSlipDate: boolean;
  /**
   * Ô đơn giá đang là giá theo báo giá do hệ thống điền sẵn (`delivery-quote-prefill.ts`), sửa được; không có / null
   * khi đơn giá là số in hoặc người duyệt gõ.
   */
  quotePrice?: { quoteId: number; effectiveFrom: string } | null;
}

/** Thuế GTGT in trên tài liệu. */
export interface DraftVat {
  /** Thuế suất như in ("8%"); "" khi không in. */
  rateText: string;
  /** Tiền thuế viết kiểu Việt Nam (đã đổi theo kiểu số của tài liệu); "" khi không in. */
  amountText: string;
}

export interface DeliveryDraft {
  slipNumber: string;
  /** Ngày ISO đọc được; null khi không in hoặc không hiểu (người duyệt chọn). */
  date: string | null;
  dateText: string | null;
  receiverName: string;
  /** Bên giao như in (đối chiếu với NCC đã chọn lúc xác nhận). */
  printedSupplierName: string | null;
  printedSupplierTaxCode: string | null;
  /** Tổng tiền hàng trước thuế in trên tài liệu. */
  printedSubtotal: number | null;
  /** Tổng cộng in ở cuối tài liệu (đã gồm thuế nếu có). */
  printedTotal: number | null;
  /** Thuế GTGT in trên tài liệu; null khi không in thuế suất lẫn tiền thuế. */
  vat: DraftVat | null;
  lines: DraftLine[];
  warnings: string[];
}

const MONEY = { money: true } as const;
/** Lệch tối đa giữa SL × ĐG và thành tiền in (làm tròn tới đồng). */
const ROUNDING_TOLERANCE = 1;
/**
 * Thành tiền nhỏ nhất để SL × ĐG khớp thành tiền xác nhận được SL: dưới mức này (hàng tặng ĐG 0, vài đồng) SL đọc lệch
 * 1000 lần vẫn có thể khớp trong dung sai làm tròn.
 */
const MIN_CONFIRMING_AMOUNT = 1000;
/** Thuế suất VAT thường gặp (%) để gợi ý khi tổng in lớn hơn tổng các dòng. */
const VAT_PERCENTS = [5, 8, 10] as const;
/** Số chữ số thập phân cột lưu được: SL Decimal(18, 4), tiền Decimal(18, 2). */
const QTY_DECIMALS = 4;
const MONEY_DECIMALS = 2;
const DAY_MS = 24 * 3600_000;

/**
 * Cách viết khác nhau của cùng một ĐVT (sau khi bỏ dấu, viết thường, bỏ khoảng trắng và dấu chấm). ĐVT không có
 * trong bảng thì so nguyên văn đã chuẩn hóa.
 */
const UNIT_ALIASES: Record<string, string> = {
  m3: "m3", khoi: "m3", metkhoi: "m3", mkhoi: "m3",
  m2: "m2", metvuong: "m2",
  m: "m", met: "m", md: "m", metdai: "m",
  kg: "kg", kilogam: "kg", kilogram: "kg", kgs: "kg",
  tan: "tan",
  cai: "cai", chiec: "cai",
  vien: "vien",
  bao: "bao",
  cay: "cay",
  lit: "lit", l: "lit",
};

/** Khóa so ĐVT: "m³" = "M3" = "khối"; "Tấn" = "tấn". Dùng chung với trang duyệt báo giá NCC. */
export function unitKey(unit: string): string {
  const flat = normalizeRecordName(unit.replace(/³/g, "3").replace(/²/g, "2")).replace(/[\s.]/g, "");
  return UNIT_ALIASES[flat] ?? flat;
}

/** ĐVT in khác ĐVT danh mục (theo `unitKey`); không in thì không so. */
export function unitMismatch(printedUnit: string | null, item: Pick<CatalogItem, "unit"> | undefined): boolean {
  return !!item && !!printedUnit?.trim() && unitKey(printedUnit) !== unitKey(item.unit);
}

/** Số chữ số sau dấu phẩy thập phân của số kiểu Việt Nam (sau khi bỏ dấu chấm ngăn nghìn). */
export function decimalsOf(text: string): number {
  const m = /,(\d+)\s*$/.exec(text.replace(/\s+/g, "").replace(/(vnđ|vnd|đồng|đ)$/i, ""));
  return m ? m[1].length : 0;
}

/**
 * Số lượng viết dễ đọc lệch 1000 lần: "1.500" (nghìn hay 1,5?) và "12,500" (12,5 hay 12 nghìn 5 trăm?). Trả câu
 * nói rõ hệ thống đã đọc thành số nào; null khi không mơ hồ.
 */
export function qtyAmbiguity(qtyText: string): string | null {
  const s = qtyText.replace(/\s+/g, "");
  const qty = parseNumberText(s, "vn");
  if (qty === null || Number.isNaN(qty)) return null;
  if (/^\d{1,3}(\.\d{3})+$/.test(s) || /^\d+,\d{3}$/.test(s)) {
    return `SL «${qtyText}» được đọc là ${formatPlain(qty)} — kiểm lại với phiếu`;
  }
  return null;
}

/** Ngày của tài liệu ở tương lai, hoặc cách hôm nay hơn một năm (thường do đọc nhầm năm). */
export function slipDateWarning(iso: string, today: string, noun = "phiếu"): string | null {
  const days = (Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS;
  if (days > 0) return `Ngày của ${noun} ở tương lai — kiểm lại năm`;
  if (days < -365) return `Ngày của ${noun} cách hôm nay hơn một năm — kiểm lại năm`;
  return null;
}

/** MST in trên phiếu khác MST của NCC đã chọn (so phần chữ số; một bên trống thì không so). */
export function taxCodeMismatch(printed: string | null, supplierTaxCode: string | null): boolean {
  const digits = (s: string | null) => (s ?? "").replace(/\D/g, "");
  const a = digits(printed);
  const b = digits(supplierTaxCode);
  return a !== "" && b !== "" && a !== b;
}

/** Ngày ISO có thật (`YYYY-MM-DD`), hoặc ngày in kiểu Việt Nam. */
export function parseSlipDate(raw: string | null): string | null | "invalid" {
  if (raw == null || raw.trim() === "") return null;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : "invalid";
  }
  const parsed = parseDateText(s);
  return parsed === null || parsed === "invalid" ? parsed : parsed.iso;
}

/** Ô ngày của một dòng: như `parseSlipDate`, thêm "dd/mm" (không in năm) lấy năm `year`. */
export function parseLineDate(raw: string | null | undefined, year: string): string | null | "invalid" {
  const s = (raw ?? "").trim();
  if (s === "") return null;
  const short = /^(\d{1,2})[/.-](\d{1,2})$/.exec(s);
  return parseSlipDate(short ? `${short[1]}/${short[2]}/${year}` : s);
}

/** Ngày ISO có thật dạng `YYYY-MM-DD` (đúng dạng ô chọn ngày trả về). */
export function isIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && parseSlipDate(s) === s;
}

/** "2026-11-23" → "23/11/2026". */
export function isoToDmy(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

/** Ngày trong ghi chú dòng: dd/mm/yyyy, hoặc dd/mm (lấy năm của phiếu). */
const NOTE_DATE = /(?<!\d)(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?![\d/])/g;

/** Ngày có thật đầu tiên trong ghi chú dòng; null khi không có. */
function noteDate(note: string, year: string): string | null {
  for (const m of note.matchAll(NOTE_DATE)) {
    const parsed = parseDateText(`${m[1]}/${m[2]}/${m[3] ?? year}`);
    if (parsed !== null && parsed !== "invalid") return parsed.iso;
  }
  return null;
}

type LineDate = Pick<DraftLine, "dateText" | "date" | "followsSlipDate">;

/** Cách dựng ngày của các dòng, cho kết quả đọc nói rõ ô nào không chắc (`delivery-slip-set.ts`). */
export interface DraftDateOptions {
  /** Lấy ngày từ ghi chú khi không dòng nào in ngày — chỉ đúng với kết quả đọc cũ (xem `lineDates`). */
  datesFromNotes?: boolean;
  /** Ngày ISO chỉ để lấy năm cho ngày dòng "dd/mm" khi phiếu không có ngày dùng được (vd. ngày phiếu còn nghi ngờ). */
  lineYearFrom?: string | null;
  /** Số thứ tự (từ 1) các dòng có ô ngày in đọc không chắc: dòng đó và các dòng trống ngay dưới để trống ngày. */
  doubtedDateLines?: ReadonlySet<number>;
}

/**
 * Ngày ghi của từng dòng. Dòng lấy ngày in ở ô ngày của chính nó; ô trống (bảng kê chỉ in ngày ở dòng đầu của mỗi
 * ngày) thì lấy ngày của dòng trên; chưa có dòng nào có ngày thì lấy ngày phiếu; không có cả ngày phiếu thì "".
 * "dd/mm" lấy năm của phiếu (không có ngày phiếu thì năm hiện tại ở Việt Nam). Ngày in không hiểu thì báo và coi như
 * ô trống.
 *
 * Kết quả đọc cũ (v1) không có ô ngày của dòng mà chép ngày giao vào ghi chú: khi không dòng nào có ngày in, ngày tìm
 * thấy trong ghi chú được dùng như ngày in của dòng, kèm cảnh báo kiểm lại các dòng có ngày khác ngày phiếu. Bản đọc
 * nhiều phiếu tắt việc này (`datesFromNotes`): ghi chú ở đó có "1/2 ca", không phải 1 tháng 2.
 */
function lineDates(
  lines: readonly DeliveryExtractLine[], slipDate: string | null, today: string,
  { datesFromNotes = true, lineYearFrom = null, doubtedDateLines = new Set() }: DraftDateOptions,
): { dates: LineDate[]; warnings: string[] } {
  const year = (slipDate ?? lineYearFrom ?? today).slice(0, 4);
  const fromNotes = datesFromNotes && lines.every((l) => !l.date?.trim());
  const warnings: string[] = [];
  const fromNoteLines: number[] = [];
  // Ngày đang áp cho các dòng trống; "" sau một dòng có ngày nghi ngờ, để ngày sai không lan xuống dòng dưới.
  let previous: string | null = null;
  const dates = lines.map((l, i): LineDate => {
    const dateText = l.date?.trim() || null;
    let own: string | null = null;
    if (fromNotes) {
      own = noteDate(l.note ?? "", year);
      if (own !== null && own !== slipDate) fromNoteLines.push(i + 1);
    } else {
      const parsed = parseLineDate(dateText, year);
      if (parsed === "invalid") warnings.push(`Không hiểu ngày in «${dateText}» ở dòng ${i + 1} — kiểm lại ngày của dòng.`);
      else own = parsed;
    }
    if (doubtedDateLines.has(i + 1)) previous = "";
    else if (own !== null) previous = own;
    return { dateText, date: previous ?? slipDate ?? "", followsSlipDate: previous === null };
  });
  if (fromNoteLines.length > 0) warnings.push(`Ngày dòng ${formatLineRanges(fromNoteLines)} lấy từ ghi chú — kiểm lại`);
  return { dates, warnings };
}

/**
 * Khóa so tên vật tư in với danh mục: thêm cho `normalizeRecordName` cách viết kích thước ("1×2" = "1 x 2" = "1x2"). Dấu
 * "*" và "/" giữ nguyên, vì danh mục có những vật tư chỉ khác nhau ở dấu đó.
 */
export const itemNameKey = (name: string): string =>
  normalizeRecordName(name).replace(/×/g, "x").replace(/(\d)\s*x\s*(?=\d)/g, "$1x");

/** Vật tư gợi ý cho tên in: chỉ khi khớp gần đúng đúng một vật tư. */
export function suggestItem(printedName: string, items: readonly CatalogItem[]): number | null {
  const key = itemNameKey(printedName);
  const matches = key ? items.filter((i) => itemNameKey(i.name) === key) : [];
  return matches.length === 1 ? matches[0].id : null;
}

type LineNumberCells = Pick<DraftLine, "qtyText" | "unitPriceText" | "amountText">;

/** Ô số của một dòng in, viết kiểu Việt Nam theo kiểu số `style` của phiếu. */
function lineCells(l: DeliveryExtractLine, style: NumberStyle): LineNumberCells {
  return {
    qtyText: toVnNumberText(l.qty, style),
    unitPriceText: toVnNumberText(l.unitPrice, style, MONEY),
    amountText: toVnNumberText(l.amount, style, MONEY),
  };
}

/** Điểm của kiểu số `style` trên các dòng, chấm đúng như trang duyệt sẽ hiện (không dùng tổng in). */
function scoreLines(lines: readonly DeliveryExtractLine[], style: NumberStyle): NumberStyleScore {
  let unreadable = 0;
  let mismatched = 0;
  for (const l of lines) {
    const p = parseLine(lineCells(l, style));
    unreadable += unreadableCount([p.qty, p.unitPrice, p.amount]);
    if (arithmeticCheck(p)?.matches === false) mismatched++;
  }
  return [unreadable, mismatched];
}

/** Tiền in đọc theo kiểu số `style` của tài liệu; null khi không in hoặc không đọc được. */
function printedMoney(raw: string | null | undefined, style: NumberStyle): number | null {
  const n = parseNumberText(raw, style, MONEY);
  return n === null || Number.isNaN(n) ? null : n;
}

/** `today` (ISO, giờ Việt Nam) chỉ để lấy năm cho ngày dòng "dd/mm" khi phiếu không có ngày. */
export function buildDeliveryDraft(
  x: DeliveryExtraction, items: readonly CatalogItem[], today: string = todayInVietnam(), dateOptions: DraftDateOptions = {},
): DeliveryDraft {
  const parsedDate = parseSlipDate(x.date);
  const date = parsedDate === "invalid" ? null : parsedDate;
  const warnings = [...x.warnings];
  if (parsedDate === "invalid") warnings.push(`Không hiểu ngày in «${x.date}» — chọn ngày của phiếu.`);
  const style = chooseNumberStyle((s) => scoreLines(x.lines, s));
  if (style === "en") warnings.push(numberStyleWarning("phiếu"));
  const dated = lineDates(x.lines, date, today, dateOptions);
  warnings.push(...dated.warnings);
  const vatRateText = (x.vatRate ?? "").trim();
  const vatAmountText = toVnNumberText(x.vatAmount, style, MONEY);
  return {
    slipNumber: (x.slipNumber ?? "").trim(),
    date,
    dateText: x.date,
    receiverName: (x.receiverName ?? "").trim(),
    printedSupplierName: x.supplierName,
    printedSupplierTaxCode: x.supplierTaxCode,
    printedSubtotal: printedMoney(x.subtotal, style),
    printedTotal: printedMoney(x.totalAmount, style),
    vat: vatRateText || vatAmountText ? { rateText: vatRateText, amountText: vatAmountText } : null,
    lines: x.lines.map((l, i) => ({
      printedName: l.name,
      printedUnit: l.unit,
      itemId: suggestItem(l.name, items),
      ...lineCells(l, style),
      note: (l.note ?? "").trim(),
      unitConfirmed: false,
      ...dated.dates[i],
    })),
    warnings,
  };
}

export interface ParsedLine {
  qty: number | null;
  unitPrice: number | null;
  amount: number | null;
}

/** Số của một dòng (chữ kiểu Việt Nam); `NaN` khi có chữ mà không đọc được. */
export function parseLine(l: LineNumberCells): ParsedLine {
  return {
    qty: parseNumberText(l.qtyText, "vn"),
    unitPrice: parseNumberText(l.unitPriceText, "vn", MONEY),
    amount: parseNumberText(l.amountText, "vn", MONEY),
  };
}

/** Ô số để trống. Giấy hay gạch ngang thay ô trống, nên "-" cũng là trống: khi ghi, ô đó không có số. */
export const isBlankCell = (text: string): boolean => parseNumberText(text, "vn") === null;

const ok = (n: number | null): n is number => n !== null && !Number.isNaN(n);

/** Đối chiếu SL × ĐG với thành tiền in; null khi dòng thiếu một trong ba số. */
function arithmeticCheck(p: ParsedLine): { product: number; amount: number; matches: boolean } | null {
  if (!ok(p.qty) || !ok(p.unitPrice) || !ok(p.amount)) return null;
  const product = p.qty * p.unitPrice;
  return { product, amount: p.amount, matches: Math.abs(product - p.amount) <= ROUNDING_TOLERANCE };
}

export const MISSING_LINE_DATE = "chưa có ngày";

/**
 * Lý do chặn ghi của một dòng (rỗng = ghi được). ĐVT in khác ĐVT danh mục chặn cho tới khi người duyệt tick đã
 * đổi SL / ĐG về ĐVT danh mục: dòng được ghi theo ĐVT danh mục, và đơn giá còn thành báo giá tự tạo.
 */
export function lineProblems(l: DraftLine, items: ReadonlyMap<number, CatalogItem>): string[] {
  const p = parseLine(l);
  const problems: string[] = [];
  const item = l.itemId !== null ? items.get(l.itemId) : undefined;
  if (!isIsoDate(l.date)) problems.push(MISSING_LINE_DATE);
  if (l.itemId === null) problems.push("chưa gán vật tư");
  else if (!item) problems.push("vật tư không còn trong danh mục");
  if (p.qty === null) problems.push("thiếu số lượng");
  else if (Number.isNaN(p.qty)) problems.push(`không đọc được số lượng «${l.qtyText}»`);
  else if (p.qty <= 0) problems.push("số lượng phải > 0");
  else if (decimalsOf(l.qtyText) > QTY_DECIMALS) problems.push(`số lượng tối đa ${QTY_DECIMALS} chữ số thập phân`);
  if (p.unitPrice !== null && Number.isNaN(p.unitPrice)) problems.push(`không đọc được đơn giá «${l.unitPriceText}»`);
  else if (p.unitPrice !== null && p.unitPrice < 0) problems.push("đơn giá phải ≥ 0");
  else if (p.unitPrice !== null && decimalsOf(l.unitPriceText) > MONEY_DECIMALS) problems.push(`đơn giá tối đa ${MONEY_DECIMALS} chữ số thập phân`);
  if (p.amount !== null && Number.isNaN(p.amount)) problems.push(`không đọc được thành tiền «${l.amountText}»`);
  else if (p.amount !== null && p.amount < 0) problems.push("thành tiền phải ≥ 0");
  else if (p.amount !== null && decimalsOf(l.amountText) > MONEY_DECIMALS) problems.push(`thành tiền tối đa ${MONEY_DECIMALS} chữ số thập phân`);
  if (p.amount !== null && !Number.isNaN(p.amount) && p.unitPrice === null) problems.push("có thành tiền nhưng chưa có đơn giá");
  if (unitMismatch(l.printedUnit, item) && !l.unitConfirmed) {
    problems.push(`ĐVT in «${l.printedUnit}» khác ĐVT danh mục «${item!.unit}» — đổi SL / ĐG về «${item!.unit}» rồi tick xác nhận`);
  }
  return problems;
}

/**
 * Cảnh báo không chặn của một dòng: sai lệch số học, số lượng dễ đọc lệch 1000 lần. Dòng có đủ SL, ĐG, thành tiền
 * mà SL × ĐG khớp thành tiền thì SL đã được xác nhận (đọc lệch 1000 lần không thể còn khớp), nên bỏ cảnh báo mơ hồ.
 */
export function lineWarnings(l: DraftLine): string[] {
  const check = arithmeticCheck(parseLine(l));
  const warnings: string[] = [];
  if (check && !check.matches) {
    warnings.push(`SL × ĐG = ${formatPlain(check.product)}, khác thành tiền in ${formatPlain(check.amount)}`);
  }
  const qtyConfirmed = check !== null && check.matches && Math.abs(check.amount) >= MIN_CONFIRMING_AMOUNT;
  const ambiguity = qtyConfirmed ? null : qtyAmbiguity(l.qtyText);
  if (ambiguity) warnings.push(ambiguity);
  return warnings;
}

/**
 * Dòng đã có vật tư và ngày mà ô đơn giá trống: ghi được, nhưng công nợ chỉ nhận dòng có giá. Chưa đủ vật tư, ngày thì
 * chưa nói được vì giá theo báo giá còn chưa tra. Có thành tiền mà thiếu đơn giá thì đã bị chặn ở `lineProblems`.
 */
export const lacksPrice = (l: DraftLine): boolean =>
  l.itemId !== null && isIsoDate(l.date) && isBlankCell(l.unitPriceText) && isBlankCell(l.amountText);

/** Thành tiền của dòng như sẽ ghi (thành tiền in nếu có, không thì SL × ĐG). */
export function lineTotal(l: DraftLine): number | null {
  const p = parseLine(l);
  if (!ok(p.unitPrice) || !ok(p.qty)) return null;
  return ok(p.amount) ? p.amount : p.qty * p.unitPrice;
}

/** Tổng in trên tài liệu để kiểm với các dòng. */
export interface PrintedTotals {
  /** Tổng tiền hàng trước thuế in trên tài liệu. */
  subtotal: number | null;
  /** Tổng cộng in (đã gồm thuế nếu có). */
  total: number | null;
  /** Tiền thuế GTGT đang có trên trang duyệt; null khi trống hoặc không đọc được. */
  vat: number | null;
}

/**
 * Cảnh báo tổng (người duyệt phải tick). Tổng các dòng so với tổng tiền hàng in khi tài liệu in tổng tiền hàng, không
 * thì so với tổng cộng in — khi đó, tổng cộng bằng tổng các dòng cộng VAT 5 / 8 / 10 % (trong dung sai làm tròn) thì
 * nói thêm phần chênh có thể là VAT. Có đủ tổng tiền hàng, thuế và tổng cộng thì kiểm thêm tổng tiền hàng + thuế =
 * tổng cộng. Các câu nối bằng "; "; null khi không có gì lệch.
 */
export function totalWarning(lines: readonly DraftLine[], printed: PrintedTotals): string | null {
  const parts: string[] = [];
  const totals = lines.map(lineTotal);
  const sum = totals.some((t) => t === null) ? null : totals.reduce<number>((a, t) => a + (t ?? 0), 0);
  const tolerance = ROUNDING_TOLERANCE * Math.max(1, lines.length);
  if (sum !== null && printed.subtotal !== null) {
    if (Math.abs(sum - printed.subtotal) > tolerance) {
      parts.push(`Tổng các dòng ${formatPlain(sum)} khác tổng tiền hàng in ${formatPlain(printed.subtotal)}`);
    }
  } else if (sum !== null && printed.total !== null && Math.abs(sum - printed.total) > tolerance) {
    const total = printed.total;
    const mismatch = `Tổng các dòng ${formatPlain(sum)} khác tổng in ${formatPlain(total)}`;
    const vat = VAT_PERCENTS.find((pct) => Math.abs(sum * (1 + pct / 100) - total) <= tolerance);
    parts.push(vat === undefined ? mismatch : `${mismatch} — tổng in có thể gồm VAT ${vat}% = ${formatPlain(total - sum)}`);
  }
  if (printed.subtotal !== null && printed.vat !== null && printed.total !== null) {
    const withVat = printed.subtotal + printed.vat;
    if (Math.abs(withVat - printed.total) > ROUNDING_TOLERANCE) {
      parts.push(
        `Tổng tiền hàng in ${formatPlain(printed.subtotal)} + thuế ${formatPlain(printed.vat)} = ${formatPlain(withVat)}, khác tổng cộng in ${formatPlain(printed.total)}`,
      );
    }
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

/** Tiền gõ kiểu Việt Nam (ô tiền nghiêm ngặt); null khi trống hoặc không đọc được. */
export function parseMoney(text: string): number | null {
  const n = parseNumberText(text, "vn", MONEY);
  return n === null || Number.isNaN(n) ? null : n;
}

/** Số hóa đơn gợi ý cho dòng thuế khi chưa có hóa đơn GTGT thật: biên bản đối chiếu ngày của chứng từ. */
export function vatInvoiceSuggestion(docDate: string): string {
  return `BBĐC ${isoToDmy(docDate)}`;
}

/** Lý do chặn ghi dòng thuế GTGT khi người duyệt chọn ghi thuế vào công nợ NCC (rỗng = ghi được). */
export function vatProblems(amountText: string, invoiceNo: string): string[] {
  const problems: string[] = [];
  const amount = parseNumberText(amountText, "vn", MONEY);
  if (amount === null) problems.push("thiếu số thuế");
  else if (Number.isNaN(amount)) problems.push(`không đọc được số thuế «${amountText}»`);
  else if (amount <= 0) problems.push("số thuế phải > 0");
  else if (decimalsOf(amountText) > MONEY_DECIMALS) problems.push(`số thuế tối đa ${MONEY_DECIMALS} chữ số thập phân`);
  if (!invoiceNo.trim()) problems.push("chưa có số hóa đơn");
  return problems;
}

/** Số dòng tăng dần → khoảng liên tiếp: [1, 2, 3, 5] → "1–3, 5". */
function formatLineRanges(lineNumbers: readonly number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < lineNumbers.length; i++) {
    const start = lineNumbers[i];
    while (i + 1 < lineNumbers.length && lineNumbers[i + 1] === lineNumbers[i] + 1) i++;
    parts.push(lineNumbers[i] === start ? String(start) : `${start}–${lineNumbers[i]}`);
  }
  return parts.join(", ");
}

export function formatPlain(n: number): string {
  return new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 4 }).format(n);
}
