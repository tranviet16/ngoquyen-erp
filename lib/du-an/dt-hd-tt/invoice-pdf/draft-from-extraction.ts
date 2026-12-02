/**
 * Dựng bản nháp hóa đơn từ kết quả AI đã lưu, và so bản người duyệt gửi lên với bản dựng từ AI.
 *
 * - Bỏ dòng `ghi_chu` (K17 bắt xác nhận). Dòng `chiet_khau` in số dương → đổi thành âm (K20 cảnh báo).
 * - Số đọc theo kiểu Việt Nam; nếu cách đó có ô không đọc được hoặc trượt phép kiểm số học mà kiểu Anh đọc
 *   được hết và qua hết thì dùng kiểu Anh cho cả tài liệu (K20 cảnh báo).
 * - Chữ AI chép mà không đọc ra số / ngày → ô để trống và ghi vào `invalid` (K3 bắt gõ lại).
 *
 * Server gọi lại hàm này lúc mở trang duyệt và lúc ghi sổ (không gọi lại AI). Module thuần.
 */

import type { InvoiceExtraction } from "./extraction-schema";
import type { ConfirmedKind, DraftLine, DraftVatRow, InvalidField, InvoiceDraft } from "./draft-types";
import { arithmeticIssues } from "./invoice-arithmetic-checks";
import { parseDateText, parseNumberText, parseVatRate, type NumberStyle } from "./parse-vn-number";

export interface DraftBuild {
  draft: InvoiceDraft;
  style: NumberStyle;
  usedAltStyle: boolean;
  invalid: InvalidField[];
  droppedNoteLines: number;
  flippedDiscounts: number;
  suggestedKind: ConfirmedKind | null;
}

function buildDraft(ext: InvoiceExtraction, style: NumberStyle): Omit<DraftBuild, "style" | "usedAltStyle" | "suggestedKind"> {
  const invalid: InvalidField[] = [];
  /** `money`: ô tiền — đọc chặt (xem `parseNumberText`). SL không phải tiền. */
  const num = (text: string | null, scope: InvalidField["scope"], srcIndex: number | null, field: string, money = true): number | null => {
    const v = parseNumberText(text, style, { money });
    if (v !== null && Number.isNaN(v)) {
      invalid.push({ scope, srcIndex, field, text: text ?? "" });
      return null;
    }
    return v;
  };
  const rate = (text: string | null, scope: InvalidField["scope"], srcIndex: number | null) => {
    const r = parseVatRate(text, style);
    if (r === "invalid") {
      invalid.push({ scope, srcIndex, field: "vatRate", text: text ?? "" });
      return null;
    }
    return r;
  };

  const date = parseDateText(ext.dateText);
  if (date === "invalid") invalid.push({ scope: "header", srcIndex: null, field: "invoiceDate", text: ext.dateText ?? "" });

  let droppedNoteLines = 0;
  let flippedDiscounts = 0;
  const lines: DraftLine[] = [];
  ext.lines.forEach((l, i) => {
    if (l.lineKind === "ghi_chu") {
      droppedNoteLines++;
      return;
    }
    const line: DraftLine = {
      srcIndex: i,
      itemName: (l.itemName ?? "").trim(),
      unit: (l.unit ?? "").trim(),
      qty: num(l.qtyText, "line", i, "qty", false),
      unitPrice: num(l.unitPriceText, "line", i, "unitPrice"),
      amount: num(l.amountText, "line", i, "amount"),
      vatRate: rate(l.vatRateText, "line", i),
      vatAmount: num(l.vatAmountText, "line", i, "vatAmount"),
      lineKind: l.lineKind,
    };
    if (line.lineKind === "chiet_khau" && line.amount !== null && line.amount > 0) {
      flippedDiscounts++;
      line.amount = -line.amount;
      if (line.qty !== null && line.qty > 0) line.qty = -line.qty;
      if (line.vatAmount !== null && line.vatAmount > 0) line.vatAmount = -line.vatAmount;
    }
    lines.push(line);
  });

  const vatBreakdown: DraftVatRow[] = ext.vatBreakdown.map((r, i) => ({
    srcIndex: i,
    rate: rate(r.rateText, "vatRow", i),
    taxable: num(r.taxableText, "vatRow", i, "taxable"),
    vat: num(r.vatText, "vatRow", i, "vat"),
  }));

  const draft: InvoiceDraft = {
    sellerTaxCode: (ext.sellerTaxCode ?? "").trim(),
    formNo: ext.formNo?.trim() || null,
    symbol: (ext.symbol ?? "").trim(),
    invoiceNo: (ext.number ?? "").trim(),
    invoiceDate: date !== null && date !== "invalid" ? date.iso : null,
    subtotal: num(ext.subtotalText, "header", null, "subtotal"),
    vatTotal: num(ext.vatTotalText, "header", null, "vatTotal"),
    grandTotal: num(ext.grandTotalText, "header", null, "grandTotal"),
    lines,
    vatBreakdown,
  };
  return { draft, invalid, droppedNoteLines, flippedDiscounts };
}

/** Loại hóa đơn điền sẵn theo nhãn AI; `null` khi AI không rõ (người duyệt phải chọn). */
export function suggestKind(ext: Pick<InvoiceExtraction, "invoiceNature" | "adjustDirection">): ConfirmedKind | null {
  if (ext.invoiceNature === "goc") return "goc";
  if (ext.invoiceNature === "thay_the") return "thay_the";
  if (ext.invoiceNature === "dieu_chinh" && ext.adjustDirection === "tang") return "dieu_chinh_tang";
  if (ext.invoiceNature === "dieu_chinh" && ext.adjustDirection === "giam") return "dieu_chinh_giam";
  return null;
}

const hasProblems = (b: ReturnType<typeof buildDraft>) =>
  b.invalid.length > 0 || arithmeticIssues(b.draft).some((i) => i.level === "block");

export function draftFromExtraction(ext: InvoiceExtraction): DraftBuild {
  const suggestedKind = suggestKind(ext);
  const vn = buildDraft(ext, "vn");
  if (hasProblems(vn)) {
    const en = buildDraft(ext, "en");
    if (!hasProblems(en)) return { ...en, style: "en", usedAltStyle: true, suggestedKind };
  }
  return { ...vn, style: "vn", usedAltStyle: false, suggestedKind };
}

export interface ReviewOverride {
  path: string;
  ai: unknown;
  reviewer: unknown;
}

const HEADER_FIELDS = ["sellerTaxCode", "formNo", "symbol", "invoiceNo", "invoiceDate", "subtotal", "vatTotal", "grandTotal"] as const;
const LINE_FIELDS = ["itemName", "unit", "qty", "unitPrice", "amount", "vatRate", "vatAmount", "lineKind"] as const;
const ROW_FIELDS = ["rate", "taxable", "vat"] as const;
export const PRINTED_TOTAL_FIELDS = ["subtotal", "vatTotal", "grandTotal"] as const;

/** JSON với khóa object sắp xếp — so giá trị không phụ thuộc thứ tự khóa. */
function stable(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

const same = (a: unknown, b: unknown) => stable(a) === stable(b);

function diffRows<T extends { srcIndex: number | null }>(
  name: string, fields: readonly (keyof T & string)[], reviewer: readonly T[], ai: readonly T[],
): ReviewOverride[] {
  const out: ReviewOverride[] = [];
  const kept = new Set<number>();
  reviewer.forEach((r, i) => {
    const base = r.srcIndex === null ? undefined : ai.find((a) => a.srcIndex === r.srcIndex);
    if (!base) {
      out.push({ path: `${name}[+${i}]`, ai: null, reviewer: r });
      return;
    }
    kept.add(base.srcIndex!);
    for (const f of fields) if (!same(r[f], base[f])) out.push({ path: `${name}[${base.srcIndex}].${f}`, ai: base[f], reviewer: r[f] });
  });
  for (const a of ai) if (!kept.has(a.srcIndex!)) out.push({ path: `${name}[${a.srcIndex}]`, ai: a, reviewer: null });
  return out;
}

/** Các chỗ người duyệt đã sửa so với bản dựng từ AI (lưu vào `reviewOverrides`; K18 xét các tổng in). */
export function diffAgainstExtraction(reviewer: InvoiceDraft, ai: InvoiceDraft): ReviewOverride[] {
  const out: ReviewOverride[] = [];
  for (const f of HEADER_FIELDS) if (!same(reviewer[f], ai[f])) out.push({ path: f, ai: ai[f], reviewer: reviewer[f] });
  out.push(...diffRows("lines", LINE_FIELDS, reviewer.lines, ai.lines));
  out.push(...diffRows("vatBreakdown", ROW_FIELDS, reviewer.vatBreakdown, ai.vatBreakdown));
  return out;
}
