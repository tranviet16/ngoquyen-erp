/**
 * Bản nháp phiếu giao hàng cho trang duyệt, dựng từ kết quả AI chép như in:
 *   - số đọc theo kiểu của phiếu: phiếu viết kiểu Anh (`12,800,000`) thì ô số được đổi sang kiểu Việt Nam kèm thông
 *     báo (`number-style.ts`); người duyệt luôn gõ kiểu Việt Nam (ô tiền ở chế độ nghiêm ngặt). Ngày và chữ không đọc
 *     được thì để trống và báo;
 *   - gợi ý vật tư trong danh mục khi tên in trùng gần đúng đúng một vật tư (`findSimilarNames`); AI không
 *     tạo vật tư mới;
 *   - kiểm số học (SL × ĐG ≈ thành tiền, tổng các dòng ≈ tổng in, gợi ý khi tổng in gồm VAT) và SL dễ đọc lệch 1000
 *     lần khi không có thành tiền để đối chiếu — chỉ cảnh báo;
 *   - ĐVT in khác ĐVT danh mục (sau khi coi "m³" = "m3" = "khối"…) thì chặn cho tới khi người duyệt tick đã đổi số.
 *
 * `lineProblems` là điều kiện chặn ghi, dùng chung cho trang duyệt và để kiểm bản sửa của người duyệt.
 * Module thuần, dùng được ở client và server.
 */

import { parseDateText, parseNumberText } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { findSimilarNames, normalizeRecordName } from "@/lib/master-data/name-match";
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
  qtyText: string;
  unitPriceText: string;
  amountText: string;
  note: string;
  /** Người duyệt đã đổi SL / ĐG về ĐVT của danh mục khi ĐVT in khác (bỏ khi đổi vật tư). */
  unitConfirmed: boolean;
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
  printedTotal: number | null;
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

/** Khóa so ĐVT: "m³" = "M3" = "khối"; "Tấn" = "tấn". */
export function unitKey(unit: string): string {
  const flat = normalizeRecordName(unit.replace(/³/g, "3").replace(/²/g, "2")).replace(/[\s.]/g, "");
  return UNIT_ALIASES[flat] ?? flat;
}

/** ĐVT in khác ĐVT danh mục (theo `unitKey`); không in thì không so. */
export function unitMismatch(printedUnit: string | null, item: CatalogItem | undefined): boolean {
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

/** Vật tư gợi ý cho tên in: chỉ khi khớp gần đúng đúng một vật tư. */
export function suggestItem(printedName: string, items: readonly CatalogItem[]): number | null {
  const matches = findSimilarNames(printedName, items);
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

export function buildDeliveryDraft(x: DeliveryExtraction, items: readonly CatalogItem[]): DeliveryDraft {
  const date = parseSlipDate(x.date);
  const warnings = [...x.warnings];
  if (date === "invalid") warnings.push(`Không hiểu ngày in «${x.date}» — chọn ngày của phiếu.`);
  const style = chooseNumberStyle((s) => scoreLines(x.lines, s));
  if (style === "en") warnings.push(numberStyleWarning("phiếu"));
  const total = parseNumberText(x.totalAmount, style, MONEY);
  return {
    slipNumber: (x.slipNumber ?? "").trim(),
    date: date === "invalid" ? null : date,
    dateText: x.date,
    receiverName: (x.receiverName ?? "").trim(),
    printedSupplierName: x.supplierName,
    printedSupplierTaxCode: x.supplierTaxCode,
    printedTotal: total === null || Number.isNaN(total) ? null : total,
    lines: x.lines.map((l) => ({
      printedName: l.name,
      printedUnit: l.unit,
      itemId: suggestItem(l.name, items),
      ...lineCells(l, style),
      note: (l.note ?? "").trim(),
      unitConfirmed: false,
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

const ok = (n: number | null): n is number => n !== null && !Number.isNaN(n);

/** Đối chiếu SL × ĐG với thành tiền in; null khi dòng thiếu một trong ba số. */
function arithmeticCheck(p: ParsedLine): { product: number; amount: number; matches: boolean } | null {
  if (!ok(p.qty) || !ok(p.unitPrice) || !ok(p.amount)) return null;
  const product = p.qty * p.unitPrice;
  return { product, amount: p.amount, matches: Math.abs(product - p.amount) <= ROUNDING_TOLERANCE };
}

/**
 * Lý do chặn ghi của một dòng (rỗng = ghi được). ĐVT in khác ĐVT danh mục chặn cho tới khi người duyệt tick đã
 * đổi SL / ĐG về ĐVT danh mục: dòng được ghi theo ĐVT danh mục, và đơn giá còn thành báo giá tự tạo.
 */
export function lineProblems(l: DraftLine, items: ReadonlyMap<number, CatalogItem>): string[] {
  const p = parseLine(l);
  const problems: string[] = [];
  const item = l.itemId !== null ? items.get(l.itemId) : undefined;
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

/** Thành tiền của dòng như sẽ ghi (thành tiền in nếu có, không thì SL × ĐG). */
export function lineTotal(l: DraftLine): number | null {
  const p = parseLine(l);
  if (!ok(p.unitPrice) || !ok(p.qty)) return null;
  return ok(p.amount) ? p.amount : p.qty * p.unitPrice;
}

/**
 * Cảnh báo tổng: tổng các dòng khác tổng in ở cuối phiếu. Tổng in bằng tổng các dòng cộng VAT 5 / 8 / 10 % (trong dung
 * sai làm tròn) thì nói thêm phần chênh có thể là VAT.
 */
export function totalWarning(lines: readonly DraftLine[], printedTotal: number | null): string | null {
  if (printedTotal === null) return null;
  const totals = lines.map(lineTotal);
  if (totals.some((t) => t === null)) return null;
  const sum = totals.reduce<number>((a, t) => a + (t ?? 0), 0);
  const tolerance = ROUNDING_TOLERANCE * Math.max(1, lines.length);
  if (Math.abs(sum - printedTotal) <= tolerance) return null;
  const mismatch = `Tổng các dòng ${formatPlain(sum)} khác tổng in ${formatPlain(printedTotal)}`;
  const vat = VAT_PERCENTS.find((pct) => Math.abs(sum * (1 + pct / 100) - printedTotal) <= tolerance);
  return vat === undefined ? mismatch : `${mismatch} — tổng in có thể gồm VAT ${vat}% = ${formatPlain(printedTotal - sum)}`;
}

/** Ngày trong ghi chú dòng: dd/mm/yyyy, hoặc dd/mm (lấy năm của phiếu). */
const NOTE_DATE = /(?<!\d)(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?![\d/])/g;

/**
 * Số thứ tự (từ 1) các dòng có ghi chú chứa ngày khác ngày phiếu `slipDate` (ISO). Mọi dòng được ghi vào ngày của
 * phiếu, nên phiếu gom nhiều ngày giao cần người duyệt đồng ý trước khi ghi. Không có ngày phiếu thì không so.
 */
export function noteDateMismatchLines(lines: readonly Pick<DraftLine, "note">[], slipDate: string | null): number[] {
  if (!slipDate) return [];
  const year = slipDate.slice(0, 4);
  const lineNumbers: number[] = [];
  lines.forEach((l, i) => {
    const differs = [...l.note.matchAll(NOTE_DATE)].some((m) => {
      const parsed = parseDateText(`${m[1]}/${m[2]}/${m[3] ?? year}`);
      return parsed !== null && parsed !== "invalid" && parsed.iso !== slipDate;
    });
    if (differs) lineNumbers.push(i + 1);
  });
  return lineNumbers;
}

/** Câu cần tick đồng ý khi có dòng ghi ngày khác ngày phiếu (`noteDateMismatchLines`); null khi không có. */
export function noteDateWarning(lines: readonly Pick<DraftLine, "note">[], slipDate: string | null): string | null {
  const lineNumbers = noteDateMismatchLines(lines, slipDate);
  if (lineNumbers.length === 0 || !slipDate) return null;
  const [year, month, day] = slipDate.split("-");
  return `Dòng ${formatLineRanges(lineNumbers)} ghi ngày khác ngày phiếu; mọi dòng sẽ được ghi vào ngày ${day}/${month}/${year} — tick để đồng ý`;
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
