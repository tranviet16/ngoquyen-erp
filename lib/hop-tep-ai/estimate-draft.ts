/**
 * Bản nháp dự toán cho trang duyệt, dựng từ kết quả AI chép như in:
 *   - số đọc theo kiểu của tài liệu: viết kiểu Anh (`1,234,567.00`) thì ô số được đổi sang kiểu Việt Nam kèm thông báo,
 *     giữ nguyên số chữ số thập phân in (`number-style.ts`); người duyệt luôn gõ kiểu Việt Nam (ô tiền nghiêm ngặt);
 *     khối lượng dạng "1.500" có cảnh báo dễ lệch 1000 lần;
 *   - gợi ý hạng mục của dự án khi nhóm in trùng mã, hoặc trùng gần đúng tên, của đúng một hạng mục; không được thì
 *     theo phần chi phí (VL / NC / MTC) khi dự án chỉ có đúng một hạng mục của phần đó; mã gợi ý là mã in trên giấy;
 *   - số học: KL × ĐG lệch thành tiền in quá mức làm tròn của số in thì **chặn** cho tới khi sửa (hoặc xóa thành
 *     tiền in — server luôn tự tính KL × ĐG);
 *   - giới hạn của cột: KL tối đa 4, ĐG tối đa 2 chữ số thập phân; thành tiền < 1e16.
 * Dự toán quá 300 dòng (hoặc AI báo bị cắt) thì `truncated` — không ghi được ở hộp tệp.
 *
 * `estimateLineProblems` là điều kiện chặn ghi. Module thuần, dùng được ở client và server.
 */

import { parseNumberText } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { suggestCategory, type ProjectCategoryLite } from "./acceptance-draft";
import { decimalsOf, formatPlain, qtyAmbiguity } from "./delivery-draft";
import { MAX_ESTIMATE_LINES, type CostKind, type EstimateExtractLine, type EstimateExtraction } from "./extract/estimate-extract-schema";
import { chooseNumberStyle, numberStyleWarning, toVnNumberText, unreadableCount, type NumberStyle, type NumberStyleScore } from "./number-style";

/** Một dòng đang sửa trên trang duyệt. */
export interface EstimateDraftLine {
  printedGroup: string | null;
  costKind: CostKind | null;
  categoryId: number | null;
  itemCode: string;
  itemName: string;
  unit: string;
  qtyText: string;
  unitPriceText: string;
  amountText: string;
}

export interface EstimateDraft {
  title: string;
  printedProject: string | null;
  truncated: boolean;
  printedTotal: number | null;
  lines: EstimateDraftLine[];
  warnings: string[];
}

const MONEY = { money: true } as const;
export const MAX_QTY = 1e13;
export const MAX_PRICE = 1e15;
/** Thành tiền Decimal(18, 2) < 1e16. */
export const MAX_TOTAL = 1e16;

/** Mã hạng mục theo phần chi phí: "HM1-VL", "HM2-NC", "HM1-MTC" / "HM1-MAY". */
const COST_KIND_SUFFIX: Record<CostKind, RegExp> = { VL: /-VL$/i, NC: /-NC$/i, MTC: /-(MTC|MAY|M)$/i };

/** Hạng mục gợi ý: theo nhóm in; không được thì theo phần chi phí khi dự án chỉ có một hạng mục của phần đó. */
export function suggestEstimateCategory(group: string | null, costKind: CostKind | null, categories: readonly ProjectCategoryLite[]): number | null {
  const byGroup = suggestCategory(group, categories);
  if (byGroup !== null || costKind === null) return byGroup;
  const byKind = categories.filter((c) => COST_KIND_SUFFIX[costKind].test(c.code.trim()));
  return byKind.length === 1 ? byKind[0].id : null;
}

type EstimateNumberCells = Pick<EstimateDraftLine, "qtyText" | "unitPriceText" | "amountText">;

/**
 * Ô số của một dòng in, viết kiểu Việt Nam theo kiểu số `style` của tài liệu. Giữ phần thập phân toàn số 0 (`850.00` →
 * `850,00`) để `arithmeticTolerance` vẫn đọc được số in đã làm tròn tới đâu.
 */
function lineCells(l: EstimateExtractLine, style: NumberStyle): EstimateNumberCells {
  return {
    qtyText: toVnNumberText(l.qty, style, { keepZeroFraction: true }),
    unitPriceText: toVnNumberText(l.unitPrice, style, { ...MONEY, keepZeroFraction: true }),
    amountText: toVnNumberText(l.amount, style, { ...MONEY, keepZeroFraction: true }),
  };
}

/** Điểm của kiểu số `style` trên các dòng, chấm đúng như trang duyệt sẽ hiện (không dùng tổng in). */
function scoreLines(lines: readonly EstimateExtractLine[], style: NumberStyle): NumberStyleScore {
  let unreadable = 0;
  let mismatched = 0;
  for (const l of lines) {
    const cells = lineCells(l, style);
    const p = parseEstimateLine(cells);
    unreadable += unreadableCount([p.qty, p.unitPrice, p.amount]);
    if (arithmeticMismatch(cells, p)) mismatched++;
  }
  return [unreadable, mismatched];
}

export function buildEstimateDraft(x: EstimateExtraction, categories: readonly ProjectCategoryLite[]): EstimateDraft {
  const all = x.groups.flatMap((g) => g.lines.map((l) => ({ group: g.name, line: l })));
  const kept = all.slice(0, MAX_ESTIMATE_LINES);
  const style = chooseNumberStyle((s) => scoreLines(kept.map((k) => k.line), s));
  const total = parseNumberText(x.totalAmount, style, MONEY);
  return {
    title: (x.title ?? "").trim(),
    printedProject: x.projectText,
    truncated: x.truncated || all.length > MAX_ESTIMATE_LINES,
    printedTotal: total === null || Number.isNaN(total) ? null : total,
    lines: kept.map(({ group, line: l }) => ({
      printedGroup: group,
      costKind: l.costKind,
      categoryId: suggestEstimateCategory(group, l.costKind, categories),
      itemCode: (l.code ?? "").trim(),
      itemName: l.name.trim(),
      unit: (l.unit ?? "").trim(),
      ...lineCells(l, style),
    })),
    warnings: style === "en" ? [...x.warnings, numberStyleWarning("tài liệu")] : [...x.warnings],
  };
}

export interface ParsedEstimateLine {
  qty: number | null;
  unitPrice: number | null;
  amount: number | null;
}

/** Số của một dòng (chữ kiểu Việt Nam); `NaN` khi có chữ mà không đọc được. */
export function parseEstimateLine(l: EstimateNumberCells): ParsedEstimateLine {
  return {
    qty: parseNumberText(l.qtyText, "vn"),
    unitPrice: parseNumberText(l.unitPriceText, "vn", MONEY),
    amount: parseNumberText(l.amountText, "vn", MONEY),
  };
}

const ok = (n: number | null): n is number => n !== null && !Number.isNaN(n);

/** KL × ĐG lệch thành tiền in quá dung sai làm tròn của số in; null khi khớp hoặc dòng thiếu một trong ba số. */
function arithmeticMismatch(l: EstimateNumberCells, p: ParsedEstimateLine): { product: number; amount: number } | null {
  if (!ok(p.qty) || !ok(p.unitPrice) || !ok(p.amount)) return null;
  const product = p.qty * p.unitPrice;
  return Math.abs(product - p.amount) > arithmeticTolerance(l, p.qty, p.unitPrice) ? { product, amount: p.amount } : null;
}

/**
 * Lệch cho phép giữa KL × ĐG và thành tiền in: số in đã làm tròn, nên tích có thể lệch tới nửa đơn vị làm tròn của mỗi
 * số nhân với số kia, cộng 1 đồng làm tròn thành tiền. Khối lượng in số nguyên coi là đúng (không làm tròn); đơn giá in
 * số nguyên vẫn có thể đã làm tròn tới đồng.
 */
export function arithmeticTolerance(l: Pick<EstimateDraftLine, "qtyText" | "unitPriceText">, qty: number, unitPrice: number): number {
  const qtyDecimals = decimalsOf(l.qtyText);
  const qtyRounding = qtyDecimals > 0 ? 0.5 * 10 ** -qtyDecimals * Math.abs(unitPrice) : 0;
  return 1 + qtyRounding + 0.5 * 10 ** -decimalsOf(l.unitPriceText) * Math.abs(qty);
}

/** Lý do chặn ghi của một dòng (rỗng = ghi được). */
export function estimateLineProblems(l: EstimateDraftLine, categoryIds: ReadonlySet<number>): string[] {
  const p = parseEstimateLine(l);
  const problems: string[] = [];
  if (l.categoryId === null) problems.push("chưa chọn hạng mục");
  else if (!categoryIds.has(l.categoryId)) problems.push("hạng mục không thuộc dự án");
  if (!l.itemCode.trim()) problems.push("thiếu mã");
  if (!l.itemName.trim()) problems.push("thiếu tên");
  if (!l.unit.trim()) problems.push("thiếu ĐVT");
  if (p.qty === null) problems.push("thiếu khối lượng");
  else if (Number.isNaN(p.qty)) problems.push(`không đọc được khối lượng «${l.qtyText}»`);
  else if (p.qty <= 0) problems.push("khối lượng phải > 0");
  else if (p.qty >= MAX_QTY) problems.push("khối lượng quá lớn");
  else if (decimalsOf(l.qtyText) > 4) problems.push("khối lượng tối đa 4 chữ số thập phân");
  if (p.unitPrice === null) problems.push("thiếu đơn giá");
  else if (Number.isNaN(p.unitPrice)) problems.push(`không đọc được đơn giá «${l.unitPriceText}»`);
  else if (p.unitPrice < 0) problems.push("đơn giá không được âm");
  else if (p.unitPrice >= MAX_PRICE) problems.push("đơn giá quá lớn");
  else if (decimalsOf(l.unitPriceText) > 2) problems.push("đơn giá tối đa 2 chữ số thập phân");
  if (ok(p.qty) && ok(p.unitPrice) && p.qty * p.unitPrice >= MAX_TOTAL) problems.push("thành tiền quá lớn");
  const mismatch = arithmeticMismatch(l, p);
  if (p.amount !== null && Number.isNaN(p.amount)) problems.push(`không đọc được thành tiền «${l.amountText}» — sửa hoặc xóa`);
  else if (mismatch) {
    problems.push(`KL × ĐG = ${formatPlain(mismatch.product)}, khác thành tiền in ${formatPlain(mismatch.amount)} — sửa số hoặc xóa thành tiền`);
  }
  return problems;
}

/**
 * Cảnh báo không chặn của một dòng: khối lượng dạng "1.500" (nghìn hay 1,5?) dễ đọc lệch 1000 lần. Dạng "12,345" là
 * cách viết thập phân thường gặp của dự toán nên không cảnh báo.
 */
export function estimateLineWarnings(l: EstimateDraftLine): string[] {
  const grouped = /^\d{1,3}(\.\d{3})+$/.test(l.qtyText.replace(/\s+/g, ""));
  const ambiguity = grouped ? qtyAmbiguity(l.qtyText) : null;
  return ambiguity ? [ambiguity] : [];
}

/** Cảnh báo tổng (không chặn): tổng KL × ĐG các dòng khác tổng in. */
export function estimateTotalWarning(lines: readonly EstimateDraftLine[], printedTotal: number | null): string | null {
  if (printedTotal === null) return null;
  let sum = 0;
  let tolerance = 0;
  for (const l of lines) {
    const p = parseEstimateLine(l);
    if (!ok(p.qty) || !ok(p.unitPrice)) return null;
    sum += p.qty * p.unitPrice;
    tolerance += arithmeticTolerance(l, p.qty, p.unitPrice);
  }
  return Math.abs(sum - printedTotal) > tolerance ? `Tổng các dòng ${formatPlain(sum)} khác tổng in ${formatPlain(printedTotal)}` : null;
}
