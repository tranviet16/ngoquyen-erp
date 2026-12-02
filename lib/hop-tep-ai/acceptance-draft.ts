/**
 * Bản nháp biên bản nghiệm thu cho trang duyệt, dựng từ kết quả AI chép như in:
 *   - tiền đọc theo kiểu của tài liệu: viết kiểu Anh (`125,500,000`) thì ô tiền được đổi sang kiểu Việt Nam kèm thông
 *     báo (`number-style.ts`); người duyệt luôn gõ kiểu Việt Nam, ô tiền ở chế độ nghiêm ngặt. Ngày, kết luận (Đạt /
 *     Không đạt / Đạt một phần) và số lỗi parse theo quy tắc cố định, chữ không hiểu thì để người duyệt chọn;
 *   - gợi ý hạng mục của dự án khi chữ in trùng mã, hoặc trùng gần đúng tên, của đúng một hạng mục;
 *   - giá trị nội bộ không in trên giấy thì để trống — người duyệt bắt buộc gõ.
 *
 * `acceptanceLineProblems` là điều kiện chặn ghi. Module thuần, dùng được ở client và server.
 */

import { foldVietnamese, parseNumberText } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { findSimilarNames } from "@/lib/master-data/name-match";
import { parseSlipDate } from "./delivery-draft";
import type { AcceptanceExtraction } from "./extract/acceptance-extract-schema";
import { chooseNumberStyle, numberStyleWarning, toVnNumberText, unreadableCount, type NumberStyle, type NumberStyleScore } from "./number-style";

export interface ProjectCategoryLite {
  id: number;
  code: string;
  name: string;
}

export const ACCEPTANCE_RESULTS = ["pass", "fail", "partial"] as const;
export type AcceptanceResult = (typeof ACCEPTANCE_RESULTS)[number];
export const ACCEPTANCE_RESULT_LABELS: Record<AcceptanceResult, string> = { pass: "Đạt", fail: "Không đạt", partial: "Đạt một phần" };

/** Một dòng đang sửa trên trang duyệt (tiền dạng chữ để người duyệt gõ kiểu Việt Nam). */
export interface AcceptanceDraftLine {
  printedCategory: string | null;
  printedResult: string | null;
  categoryId: number | null;
  checkItem: string;
  amountCdtText: string;
  amountInternalText: string;
  result: AcceptanceResult | "";
  defectCountText: string;
  note: string;
}

export interface AcceptanceDraft {
  batch: string;
  /** Ngày nghiệm thu ISO; null khi không in hoặc không hiểu. */
  date: string | null;
  dateText: string | null;
  inspector: string;
  printedTotalCdt: number | null;
  lines: AcceptanceDraftLine[];
  warnings: string[];
}

const MONEY = { money: true } as const;
const ROUNDING_TOLERANCE = 1;
/** Cột tiền Decimal(18, 2): chặn trước số quá lớn / quá nhiều chữ số thập phân. */
export const MAX_MONEY = 1e15;
const moneyDecimals = (text: string) => /,(\d+)\s*(vnđ|vnd|đồng|đ)?\s*$/i.exec(text.replace(/\s+/g, ""))?.[1].length ?? 0;

/** Kết luận in → một trong ba giá trị; `null` khi không in hoặc không hiểu. */
export function parseAcceptanceResult(raw: string | null | undefined): AcceptanceResult | null {
  const s = foldVietnamese(raw ?? "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  // "Không đạt", "Chưa đạt (yêu cầu)", "Ko đạt", "K đạt", "Không được nghiệm thu"… đều là không đạt.
  if (/\b(khong|chua|ko|k|kh)\s+dat\b/.test(s) || /\bkhong (duoc )?nghiem thu\b/.test(s)) return "fail";
  if (/\b(mot phan|co dieu kien|yeu cau sua|sua chua|khac phuc)\b/.test(s)) return "partial";
  if (/\bdat\b/.test(s)) return "pass";
  return null;
}

/** Hạng mục gợi ý cho chữ in: trùng mã, hoặc trùng gần đúng tên, của đúng một hạng mục. */
export function suggestCategory(printed: string | null, categories: readonly ProjectCategoryLite[]): number | null {
  const s = (printed ?? "").trim();
  if (!s) return null;
  const byCode = categories.filter((c) => c.code.trim().toUpperCase() === s.toUpperCase());
  if (byCode.length === 1) return byCode[0].id;
  const byName = findSimilarNames(s, categories);
  return byName.length === 1 ? byName[0].id : null;
}

/**
 * Phía của biên bản theo đối tác chủ đã xác nhận: `crew` = nghiệm thu với đội thi công (giá trị in là giá trị nội bộ,
 * giá trị CĐT phải gõ); `owner` = nghiệm thu với chủ đầu tư hoặc chưa rõ (giá trị in là giá trị CĐT).
 */
export type AcceptanceSide = "owner" | "crew";

type AcceptanceExtractLine = AcceptanceExtraction["lines"][number];
type AcceptanceNumberCells = Pick<AcceptanceDraftLine, "amountCdtText" | "amountInternalText" | "defectCountText">;

/** Ô số của một dòng in: tiền viết kiểu Việt Nam theo kiểu số `style` của tài liệu, số lỗi giữ như in. */
function lineCells(l: AcceptanceExtractLine, side: AcceptanceSide, style: NumberStyle): AcceptanceNumberCells {
  return {
    amountCdtText: side === "crew" ? "" : toVnNumberText(l.amountCdt, style, MONEY),
    amountInternalText: toVnNumberText(side === "crew" ? l.amountInternal ?? l.amountCdt : l.amountInternal, style, MONEY),
    defectCountText: (l.defectCount ?? "").trim(),
  };
}

/**
 * Điểm của kiểu số `style`: chỉ đếm ô không đọc được (giá trị CĐT, giá trị nội bộ, số lỗi) như trang duyệt sẽ hiện —
 * biên bản không có phép kiểm số học theo dòng, và không dùng tổng in.
 */
function scoreLines(lines: readonly AcceptanceExtractLine[], side: AcceptanceSide, style: NumberStyle): NumberStyleScore {
  let unreadable = 0;
  for (const l of lines) {
    const p = parseAcceptanceLine(lineCells(l, side, style));
    unreadable += unreadableCount([p.amountCdt, p.amountInternal, p.defectCount]);
  }
  return [unreadable, 0];
}

export function buildAcceptanceDraft(x: AcceptanceExtraction, categories: readonly ProjectCategoryLite[], side: AcceptanceSide = "owner"): AcceptanceDraft {
  const date = parseSlipDate(x.date);
  const warnings = [...x.warnings];
  if (date === "invalid") warnings.push(`Không hiểu ngày in «${x.date}» — chọn ngày nghiệm thu.`);
  const style = chooseNumberStyle((s) => scoreLines(x.lines, side, s));
  if (style === "en") warnings.push(numberStyleWarning("tài liệu"));
  const total = parseNumberText(x.totalAmountCdt, style, MONEY);
  return {
    batch: (x.batch ?? "").trim(),
    date: date === "invalid" ? null : date,
    dateText: x.date,
    inspector: (x.inspector ?? "").trim(),
    // Biên bản với đội: tổng in là giá trị nội bộ, không so với giá trị CĐT.
    printedTotalCdt: side === "crew" || total === null || Number.isNaN(total) ? null : total,
    lines: x.lines.map((l) => ({
      printedCategory: l.category,
      printedResult: l.result,
      categoryId: suggestCategory(l.category, categories),
      checkItem: l.checkItem.trim(),
      ...lineCells(l, side, style),
      result: parseAcceptanceResult(l.result) ?? "",
      note: [l.quantity?.trim() ? `KL: ${l.quantity.trim()}` : null, l.note?.trim() || null].filter(Boolean).join(" · "),
    })),
    warnings,
  };
}

export interface ParsedAcceptanceLine {
  amountCdt: number | null;
  amountInternal: number | null;
  /** Số lỗi; trống = 0; `NaN` khi không phải số nguyên ≥ 0. */
  defectCount: number;
}

export function parseAcceptanceLine(l: Pick<AcceptanceDraftLine, "amountCdtText" | "amountInternalText" | "defectCountText">): ParsedAcceptanceLine {
  const defects = l.defectCountText.trim();
  return {
    amountCdt: parseNumberText(l.amountCdtText, "vn", MONEY),
    amountInternal: parseNumberText(l.amountInternalText, "vn", MONEY),
    defectCount: defects === "" ? 0 : /^\d{1,6}$/.test(defects) ? Number(defects) : Number.NaN,
  };
}

/** Lý do chặn ghi của một dòng (rỗng = ghi được). */
export function acceptanceLineProblems(l: AcceptanceDraftLine, categoryIds: ReadonlySet<number>): string[] {
  const p = parseAcceptanceLine(l);
  const problems: string[] = [];
  if (l.categoryId === null) problems.push("chưa chọn hạng mục");
  else if (!categoryIds.has(l.categoryId)) problems.push("hạng mục không thuộc dự án");
  if (!l.checkItem.trim()) problems.push("thiếu nội dung nghiệm thu");
  if (p.amountCdt === null) problems.push("nhập giá trị CĐT");
  else if (Number.isNaN(p.amountCdt)) problems.push(`không đọc được giá trị CĐT «${l.amountCdtText}»`);
  else if (p.amountCdt < 0) problems.push("giá trị CĐT phải ≥ 0");
  else if (p.amountCdt >= MAX_MONEY) problems.push("giá trị CĐT quá lớn");
  else if (moneyDecimals(l.amountCdtText) > 2) problems.push("giá trị CĐT tối đa 2 chữ số thập phân");
  if (p.amountInternal === null) problems.push("nhập giá trị nội bộ");
  else if (Number.isNaN(p.amountInternal)) problems.push(`không đọc được giá trị nội bộ «${l.amountInternalText}»`);
  else if (p.amountInternal < 0) problems.push("giá trị nội bộ phải ≥ 0");
  else if (p.amountInternal >= MAX_MONEY) problems.push("giá trị nội bộ quá lớn");
  else if (moneyDecimals(l.amountInternalText) > 2) problems.push("giá trị nội bộ tối đa 2 chữ số thập phân");
  if (Number.isNaN(p.defectCount)) problems.push(`số lỗi phải là số nguyên ≥ 0 («${l.defectCountText}»)`);
  return problems;
}

/** Cảnh báo tổng: tổng giá trị CĐT các dòng khác tổng in. */
export function acceptanceTotalWarning(lines: readonly AcceptanceDraftLine[], printedTotal: number | null): string | null {
  if (printedTotal === null) return null;
  const amounts = lines.map((l) => parseAcceptanceLine(l).amountCdt);
  if (amounts.some((a) => a === null || Number.isNaN(a))) return null;
  const sum = amounts.reduce<number>((a, b) => a + (b ?? 0), 0);
  return Math.abs(sum - printedTotal) > ROUNDING_TOLERANCE * Math.max(1, lines.length)
    ? `Tổng giá trị CĐT các dòng ${new Intl.NumberFormat("vi-VN").format(sum)} khác tổng in ${new Intl.NumberFormat("vi-VN").format(printedTotal)}`
    : null;
}
