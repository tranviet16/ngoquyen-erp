/**
 * Toàn bộ phép kiểm của một hóa đơn PDF trước khi ghi sổ (K1–K20, xem bảng ở kế hoạch phase 1). Mục `block`
 * chặn ghi; mục `confirm` cần mã xác nhận (gắn với giá trị — giá trị đổi thì phải xác nhận lại); mục `warn`
 * chỉ hiện. Hàm thuần: không import Prisma, không import runtime từ `entry-schemas.ts` — phần kiểm bằng
 * `invoiceLineSchema` chỉ chạy ở server lúc ghi.
 */

import type { InvoiceExtraction } from "./extraction-schema";
import type { ConfirmedKind, InvoiceDraft } from "./draft-types";
import { MAX_LINES } from "./draft-types";
import { PRINTED_TOTAL_FIELDS, type DraftBuild } from "./draft-from-extraction";
import { arithmeticIssues, formatVnd, type CheckIssue } from "./invoice-arithmetic-checks";
import { dbIssues, type ReviewFacts } from "./invoice-db-checks";
import { canonicalInvoiceNo, canonicalSymbol, symbolYear, taxCodeDigits } from "./invoice-key";
import { foldVietnamese, parseNumberText } from "./parse-vn-number";

export type { CheckIssue, ReviewFacts };

export interface ReviewChoice {
  supplierId: number | null;
  confirmedKind: ConfirmedKind | null;
  /** K16: Tổng thanh toán người duyệt gõ lại nhìn trên PDF. */
  retypedGrandTotal: number | null;
  /** K16: đã so số HĐ, ký hiệu, MST, ngày, loại hóa đơn với PDF. */
  reviewedConfirmed: boolean;
  attachTaxCode: boolean;
}

export interface CheckInput {
  extraction: InvoiceExtraction;
  /** Bản dựng từ kết quả AI (ô không đọc được, dòng ghi chú bị bỏ, cách đọc số). */
  build: DraftBuild;
  /** Bản người duyệt đang sửa / gửi lên. */
  draft: InvoiceDraft;
  choice: ReviewChoice;
  facts: ReviewFacts;
}

const TOTAL_LABEL: Record<(typeof PRINTED_TOTAL_FIELDS)[number], string> = {
  subtotal: "Cộng tiền hàng", vatTotal: "Tiền thuế", grandTotal: "Tổng thanh toán",
};

const upperNoSpace = (s: string) => s.toUpperCase().replace(/\s+/g, "");
/** Trường định danh và dạng chuẩn để so (sửa cách viết, vd. thêm dấu gạch MST, không tính là sửa). */
const IDENTITY_FIELDS: [("sellerTaxCode" | "symbol" | "invoiceNo"), string, (v: string) => string][] = [
  ["sellerTaxCode", "MST bên bán", (v) => taxCodeDigits(v)],
  ["symbol", "Ký hiệu", (v) => canonicalSymbol(v) ?? upperNoSpace(v)],
  ["invoiceNo", "Số HĐ", (v) => canonicalInvoiceNo(v) ?? upperNoSpace(v)],
];

/** Băm ngắn (djb2) cho mã xác nhận gắn với một danh sách chữ. */
function shortHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const FOREIGN_CURRENCY = /\b(usd|eur|euro|cny|rmb|jpy|yen|krw|won|sgd|thb|baht|gbp|aud|hkd|twd)\b|[$€¥£₩]/;

/** "vnd": ghi rõ VND / đồng (mọi cách viết); "foreign": có mã ngoại tệ; "unknown": trống hoặc chữ lạ. */
function classifyCurrency(text: string | null): "vnd" | "foreign" | "unknown" {
  if (text === null) return "unknown";
  const folded = foldVietnamese(text);
  if (FOREIGN_CURRENCY.test(folded)) return "foreign";
  return /\bvnd\b|\bdong\b|^d$/.test(folded.replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim()) ? "vnd" : "unknown";
}

function documentIssues(ext: InvoiceExtraction, build: DraftBuild): CheckIssue[] {
  const out: CheckIssue[] = [];
  if (!ext.isInvoice || ext.invoiceCount !== 1) {
    out.push({ code: "K1", level: "block", message: ext.isInvoice ? "Tệp có nhiều hóa đơn — tách mỗi hóa đơn một tệp PDF" : "Tệp không phải hóa đơn — tách mỗi hóa đơn một tệp PDF" });
  }
  const currency = classifyCurrency(ext.currency);
  if (currency === "foreign") {
    out.push({ code: "K2", level: "block", message: `Hóa đơn bằng ${ext.currency} — chỉ nhận hóa đơn VND, nhập tay` });
  } else if (currency !== "vnd") {
    out.push({
      code: "K2", level: "confirm",
      message: ext.currency === null ? "Hóa đơn không ghi loại tiền — xác nhận là VND" : `Loại tiền ghi "${ext.currency}" — xác nhận là VND`,
      ackCode: `K2:currency:${ext.currency ?? "null"}`,
    });
  }
  const other = parseNumberText(ext.otherChargesText, build.style, { money: true });
  if (other !== null && (Number.isNaN(other) || other !== 0)) {
    out.push({ code: "K2", level: "block", message: "Hóa đơn có \"chi phí khác\" ngoài tiền hàng và thuế — nhập tay" });
  }
  return out;
}

const FIELD_LABEL: Record<string, string> = {
  invoiceDate: "Ngày HĐ", subtotal: "Cộng tiền hàng", vatTotal: "Tiền thuế", grandTotal: "Tổng thanh toán",
  qty: "SL", unitPrice: "Đơn giá", amount: "Thành tiền", vatRate: "Thuế suất", vatAmount: "Tiền VAT", taxable: "Tiền chịu thuế", vat: "Tiền thuế",
};

/** Giá trị hiện tại của ô AI không đọc được; `undefined` khi dòng chứa ô đó đã bị xóa khỏi bản nháp. */
function currentValue(d: InvoiceDraft, f: DraftBuild["invalid"][number]): unknown {
  if (f.scope === "header") return (d as unknown as Record<string, unknown>)[f.field];
  if (f.scope === "line") {
    const line = d.lines.find((l) => l.srcIndex === f.srcIndex);
    return line ? (line as unknown as Record<string, unknown>)[f.field] : undefined;
  }
  const row = d.vatBreakdown.find((r) => r.srcIndex === f.srcIndex);
  return row ? (row as unknown as Record<string, unknown>)[f.field === "vatRate" ? "rate" : f.field] : undefined;
}

function parseIssues(d: InvoiceDraft, build: DraftBuild, today: string): CheckIssue[] {
  const block = (message: string): CheckIssue => ({ code: "K3", level: "block", message });
  const out: CheckIssue[] = [];
  const reported = new Set<string>();
  for (const f of build.invalid) {
    if (currentValue(d, f) !== null) continue; // đã gõ lại, hoặc đã xóa dòng
    if (f.scope === "header") reported.add(f.field);
    const where = f.scope === "header" ? "" : ` ${f.scope === "line" ? "dòng" : "bảng thuế, dòng"} ${f.srcIndex! + 1}`;
    out.push(block(`${FIELD_LABEL[f.field] ?? f.field}${where}: AI chép "${f.text}" nhưng không đọc ra giá trị — gõ lại`));
  }
  if (d.invoiceDate === null) {
    if (!reported.has("invoiceDate")) out.push(block("Thiếu ngày hóa đơn"));
  } else if (d.invoiceDate > today) out.push(block("Ngày hóa đơn ở tương lai"));
  for (const f of PRINTED_TOTAL_FIELDS) {
    if (d[f] === null && !reported.has(f)) out.push(block(`Thiếu "${TOTAL_LABEL[f]}" — gõ số in trên hóa đơn`));
  }
  return out;
}

function identityIssues(d: InvoiceDraft): CheckIssue[] {
  const block = (message: string): CheckIssue => ({ code: "K4", level: "block", message });
  const out: CheckIssue[] = [];
  if (![10, 12, 13].includes(taxCodeDigits(d.sellerTaxCode).length)) out.push(block("MST bên bán phải có 10, 12 hoặc 13 chữ số"));
  const symbol = canonicalSymbol(d.symbol);
  if (!symbol) out.push(block(`Ký hiệu "${d.symbol}" không đúng dạng (vd. 1C26TAA)`));
  if (!canonicalInvoiceNo(d.invoiceNo)) out.push(block("Số hóa đơn phải có 1–8 chữ số"));
  const year = symbol ? symbolYear(symbol) : null;
  if (year !== null && d.invoiceDate && Number(d.invoiceDate.slice(2, 4)) !== year) {
    out.push({ code: "K4", level: "warn", message: `Năm trong ký hiệu (${year}) khác năm của ngày hóa đơn` });
  }
  return out;
}

function lineIssues(d: InvoiceDraft): CheckIssue[] {
  const block = (message: string): CheckIssue => ({ code: "K5", level: "block", message });
  if (d.lines.length === 0) return [block("Hóa đơn chưa có dòng hàng nào")];
  if (d.lines.length > MAX_LINES) return [block(`Hóa đơn có ${d.lines.length} dòng, tối đa ${MAX_LINES} — nhập tay`)];
  const out: CheckIssue[] = [];
  d.lines.forEach((l, i) => {
    if (!l.itemName.trim()) out.push(block(`Dòng ${i + 1}: thiếu tên hàng`));
    if (l.amount === null) out.push(block(`Dòng ${i + 1}: thiếu thành tiền`));
  });
  return out;
}

function reviewIssues(input: CheckInput): CheckIssue[] {
  const { draft: d, build, choice, extraction: ext } = input;
  const block = (message: string): CheckIssue => ({ code: "K16", level: "block", message });
  const out: CheckIssue[] = [];
  if (choice.confirmedKind === null) out.push(block("Chọn loại hóa đơn (đối chiếu dòng tiêu đề trên PDF)"));
  if (choice.retypedGrandTotal === null) out.push(block("Gõ lại \"Tổng thanh toán\" nhìn trên PDF"));
  else if (d.grandTotal !== null && choice.retypedGrandTotal !== d.grandTotal) {
    out.push(block(`Tổng thanh toán gõ lại (${formatVnd(choice.retypedGrandTotal)}) khác bản nháp (${formatVnd(d.grandTotal)})`));
  }
  if (!choice.reviewedConfirmed) out.push(block("Tick \"đã so số HĐ, ký hiệu, MST, ngày, loại hóa đơn với PDF\""));
  if (d.grandTotal !== null && d.grandTotal < 0 && choice.confirmedKind !== null && choice.confirmedKind !== "dieu_chinh_giam") {
    out.push(block("Tổng thanh toán âm — loại hóa đơn phải là điều chỉnh giảm"));
  }
  if (build.droppedNoteLines > 0) {
    out.push({ code: "K17", level: "confirm", message: `Đã bỏ ${build.droppedNoteLines} dòng ghi chú (không phải hàng hóa) — xác nhận`, ackCode: `K17:notes:${build.droppedNoteLines}` });
  }
  if (ext.uncertain.length > 0) {
    out.push({ code: "K17", level: "confirm", message: `AI không đọc chắc: ${ext.uncertain.join("; ")}`, ackCode: `K17:uncertain:${shortHash(ext.uncertain.join("\n"))}` });
  }
  for (const f of PRINTED_TOTAL_FIELDS) {
    const ai = build.draft[f];
    if (d[f] !== ai) {
      out.push({
        code: "K18", level: "confirm",
        message: `"${TOTAL_LABEL[f]}" đã sửa: AI đọc ${ai === null ? "(trống)" : formatVnd(ai)}, nay ${d[f] === null ? "(trống)" : formatVnd(d[f]!)}`,
        ackCode: `K18:${f}:${ai}:${d[f]}`,
      });
    }
  }
  // Định danh quyết định NCC được khóa và khóa chống trùng: sửa so với AI (so dạng chuẩn) cũng phải xác nhận.
  for (const [f, label, norm] of IDENTITY_FIELDS) {
    const ai = norm(build.draft[f]);
    const now = norm(d[f]);
    if (ai !== now) {
      out.push({
        code: "K18", level: "confirm",
        message: `${label} đã sửa: AI đọc "${build.draft[f] || "(trống)"}", nay "${d[f] || "(trống)"}" — xác nhận đã đối chiếu PDF`,
        ackCode: `K18:${f}:${ai}:${now}`,
      });
    }
  }
  if (build.flippedDiscounts > 0) out.push({ code: "K20", level: "warn", message: `${build.flippedDiscounts} dòng chiết khấu in số dương đã đổi thành âm` });
  if (build.usedAltStyle) out.push({ code: "K20", level: "warn", message: "Số trên hóa đơn viết kiểu 1,234.5 (phẩy ngăn nghìn) — đã đọc theo kiểu này" });
  if (d.invoiceDate && d.invoiceDate < shiftYear(input.facts.today, -1)) out.push({ code: "K20", level: "warn", message: "Hóa đơn cũ hơn 12 tháng" });
  return out;
}

const shiftYear = (iso: string, years: number) => `${Number(iso.slice(0, 4)) + years}${iso.slice(4)}`;

export function runChecks(input: CheckInput): CheckIssue[] {
  const { draft: d, facts, choice } = input;
  return [
    ...documentIssues(input.extraction, input.build),
    ...parseIssues(d, input.build, facts.today),
    ...identityIssues(d),
    ...lineIssues(d),
    ...arithmeticIssues(d),
    ...dbIssues(d.sellerTaxCode, canonicalInvoiceNo(d.invoiceNo), choice, facts),
    ...reviewIssues(input),
  ];
}

/** Mục còn chặn ghi: mọi `block` và mọi `confirm` chưa có mã xác nhận trong `acks`. */
export function unresolvedIssues(issues: readonly CheckIssue[], acks: readonly string[]): CheckIssue[] {
  const acked = new Set(acks);
  return issues.filter((i) => i.level === "block" || (i.level === "confirm" && !acked.has(i.ackCode ?? "")));
}
