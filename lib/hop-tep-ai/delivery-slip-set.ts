/**
 * Mọi phiếu của một tệp thành danh sách bản nháp cho trang duyệt. Mỗi phiếu là một `DeliveryDraft` riêng
 * (`buildDeliveryDraft`): kiểu số, ngày, tổng và thuế của phiếu nào chỉ tính trên phiếu đó, nên không phiếu nào mượn
 * ngày của phiếu khác.
 *
 * Điều AI đọc không chắc (`unsure`) được giữ lại để người duyệt thấy. Riêng ngày thì ô ngày để trống (chặn ghi) và cách
 * đọc nằm ở `suggestedDate` / `suggestedLineDates`, vì một ngày sai mà điền sẵn thì dễ bị ghi luôn.
 *
 * Hai câu kiểm của cả tệp — số phiếu thấy khác số phiếu chép (`slipCountWarning`), và NCC / công trình in không hợp với
 * lựa chọn (`targetsWarning`: in khác nhau mà chung một lựa chọn, hoặc in đúng tên một NCC khác trong danh mục) — là hàm
 * thuần để trang và server tính ra cùng một kết quả.
 *
 * Module thuần, dùng được ở client và server.
 */

import { todayInVietnam } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { normalizeRecordName } from "@/lib/master-data/name-match";
import { buildDeliveryDraft, parseLine, parseLineDate, parseSlipDate, type CatalogItem, type DeliveryDraft } from "./delivery-draft";
import type { ListedLine } from "./delivery-statement";
import type { StoredDelivery, StoredSlip, UnsureField } from "./extract/delivery-extract-schema";

/** Một ô AI đọc không chắc. `line` là số thứ tự dòng (từ 1); null khi là ô đầu phiếu. */
export interface SlipDoubt {
  field: UnsureField;
  line: number | null;
  note: string;
}

export interface SlipDraft extends DeliveryDraft {
  /** Số thứ tự phiếu (từ 1) trong kết quả đọc. */
  no: number;
  /** Chỗ của phiếu trong ảnh; "" với kết quả đọc một phiếu mỗi tệp. */
  position: string;
  printedProjectText: string | null;
  /** Ngày phiếu đọc được nhưng còn nghi ngờ; khi đó `date` là null. */
  suggestedDate: string | null;
  /** Như trên cho ngày của từng dòng, theo số thứ tự dòng (từ 1). */
  suggestedLineDates: Record<number, string>;
  doubts: SlipDoubt[];
}

export interface DeliverySlipSet {
  slips: SlipDraft[];
  slipsSeen: number | null;
  /** Câu báo số phiếu thấy khác số phiếu chép (người duyệt phải tick); null khi khớp. */
  countWarning: string | null;
  /** Cảnh báo của AI cho cả tệp. Kết quả đọc một phiếu mỗi tệp để cảnh báo trong chính phiếu đó. */
  warnings: string[];
}

/** Cách viết "nửa ca" trên giấy biên nhận ca máy, sau khi bỏ dấu và viết thường. */
const HALF_QUANTITIES: ReadonlySet<string> = new Set(["nua", "nua ca", "1/2", "1/2 ca", "½"]);
const HALF_QTY_TEXT = "0,5";

const isHalfQuantity = (qty: string | null) => qty !== null && HALF_QUANTITIES.has(normalizeRecordName(qty));

/** Kết quả đọc ngày (`parseSlipDate`, `parseLineDate`), coi ngày không hiểu được như không có. */
export const isoOrNull = (parsed: string | null | "invalid"): string | null => (parsed === "invalid" ? null : parsed);

/**
 * Đưa mỗi nghi ngờ về đúng ô có thật: số phiếu chỉ ở đầu phiếu; ngày của một dòng không in ngày là ngày in gần nhất phía
 * trên mà dòng đó theo (bảng kê), không có thì là ngày phiếu; ô của dòng hàng không nêu dòng nào thì là dòng duy nhất của
 * phiếu một dòng.
 */
function placedDoubts(slip: StoredSlip): SlipDoubt[] {
  const datedLine = (line: number | null) => {
    for (let no = line ?? 0; no >= 1; no--) if (slip.lines[no - 1].date?.trim()) return no;
    return null;
  };
  return slip.unsure.map(({ field, line, note }) => {
    const known = line !== null && line <= slip.lines.length ? line : null;
    if (field === "slipNumber") return { field, line: null, note };
    if (field === "date") return { field, line: datedLine(known), note };
    return { field, line: known ?? (slip.lines.length === 1 ? 1 : null), note };
  });
}

function slipDraft(slip: StoredSlip, no: number, items: readonly CatalogItem[], today: string, legacyWarnings: string[] | null): SlipDraft {
  const doubts = placedDoubts(slip);
  const readDate = isoOrNull(parseSlipDate(slip.date));
  const dateDoubted = doubts.some((d) => d.field === "date" && d.line === null);
  const lineYear = (readDate ?? today).slice(0, 4);

  const doubtedDateLines = new Set(doubts.flatMap((d) => (d.field === "date" && d.line !== null ? [d.line] : [])));
  if (legacyWarnings === null) {
    // Ngày in ở dòng mà không hiểu được cũng là ngày không chắc: không mượn ngày của dòng trên.
    slip.lines.forEach((l, i) => {
      if (parseLineDate(l.date, lineYear) === "invalid") doubtedDateLines.add(i + 1);
    });
  }
  const suggestedLineDates: Record<number, string> = {};
  for (const line of doubtedDateLines) {
    const read = isoOrNull(parseLineDate(slip.lines[line - 1].date, lineYear));
    if (read !== null) suggestedLineDates[line] = read;
  }

  // "nửa ca" ẩn khỏi phép chọn kiểu số của phiếu (chữ thì kiểu nào cũng không đọc được) rồi mới điền số.
  const halfLines = slip.lines.flatMap((l, i) => (isHalfQuantity(l.qty) ? [i] : []));
  const draft = buildDeliveryDraft(
    {
      ...slip,
      // Ngày hiểu được mà còn nghi ngờ thì để trống; ngày không hiểu được giữ nguyên để có câu báo.
      date: dateDoubted && readDate !== null ? null : slip.date,
      lines: slip.lines.map((l, i) => (halfLines.includes(i) ? { ...l, qty: null } : l)),
      warnings: legacyWarnings ?? [],
    },
    items, today, { datesFromNotes: legacyWarnings !== null, lineYearFrom: readDate, doubtedDateLines },
  );
  return {
    ...draft,
    dateText: slip.date,
    lines: draft.lines.map((l, i) => (halfLines.includes(i) ? { ...l, qtyText: HALF_QTY_TEXT } : l)),
    warnings: [...draft.warnings, ...halfLines.map((i) => `SL in «${slip.lines[i].qty}» ở dòng ${i + 1} — đọc là ${HALF_QTY_TEXT}`)],
    no,
    position: slip.position.trim(),
    printedProjectText: slip.projectText,
    suggestedDate: dateDoubted ? readDate : null,
    suggestedLineDates,
    doubts,
  };
}

export function buildDeliverySlipSet(
  x: StoredDelivery, items: readonly CatalogItem[],
  opts: { severalDocuments: boolean; readerCopiesAll: boolean; today?: string },
): DeliverySlipSet {
  const today = opts.today ?? todayInVietnam();
  return {
    slips: x.slips.map((slip, i) => slipDraft(slip, i + 1, items, today, x.legacy ? x.warnings : null)),
    slipsSeen: x.slipsSeen,
    countWarning: slipCountWarning({ slipsSeen: x.slipsSeen, copied: x.slips.length, legacy: x.legacy, ...opts }),
    warnings: x.legacy ? [] : x.warnings,
  };
}

/** Ngày và số lượng các dòng như in trên giấy (ngày còn nghi ngờ cũng tính), để nhận ra bảng kê dù người duyệt đã bỏ bớt dòng. */
export function printedLinesOf(read: SlipDraft): ListedLine[] {
  return read.lines.map((l, i) => ({
    date: l.date || read.suggestedLineDates[i + 1] || (l.followsSlipDate && read.suggestedDate) || "", qty: parseLine(l).qty ?? NaN,
  }));
}

/**
 * Số phiếu thấy trong ảnh khác số phiếu chép được, hoặc bước phân loại thấy nhiều chứng từ mà kết quả chỉ có một
 * phiếu. Khuyên đọc lại chỉ khi máy đọc đang chép mọi phiếu (`readerCopiesAll`) và kết quả đang lưu còn thiếu theo chính
 * nó: đọc từ thời một phiếu mỗi tệp (`legacy`), hoặc thấy nhiều hơn số đã chép. Máy đọc mới đã thấy đúng một phiếu thì
 * đọc lại cũng vậy.
 */
export function slipCountWarning(c: {
  slipsSeen: number | null; copied: number; legacy: boolean; severalDocuments: boolean; readerCopiesAll: boolean;
}): string | null {
  const differs = c.slipsSeen !== null && c.slipsSeen !== c.copied;
  if (!differs && !(c.severalDocuments && c.copied === 1)) return null;
  const found = differs
    ? `AI thấy ${c.slipsSeen} phiếu, chép được ${c.copied}`
    : "Bước phân loại thấy tệp có nhiều chứng từ, nhưng AI chỉ chép được 1 phiếu";
  if (c.copied > 1) return `${found} — so lại với ảnh, phiếu nào thiếu thì nhập tay.`;
  return c.readerCopiesAll && (c.legacy || (c.slipsSeen ?? 0) > c.copied)
    ? `${found} — nếu ảnh có thêm phiếu, bấm «Đọc lại» để AI chép đủ.`
    : `${found} — nếu ảnh có thêm phiếu, nhập tay các phiếu còn lại.`;
}

/**
 * NCC và công trình của một phiếu, cho phép kiểm dùng chung lựa chọn. Gồm **mọi** phiếu của ảnh: phiếu bị bỏ qua mang
 * lựa chọn mặc định đã xác nhận, vì bỏ qua phiếu của NCC X không làm phiếu còn lại đang để ở X thành đúng.
 */
export interface SlipTarget {
  no: number;
  /** Phiếu không được ghi. */
  skipped: boolean;
  printedSupplierName: string | null;
  printedProjectText: string | null;
  /** null khi lựa chọn mặc định đã bị xóa: không tính. */
  supplierId: number | null;
  projectId: number | null;
}

/** Khóa so tên NCC, công trình in trên giấy: dấu câu tính như khoảng trắng ("Khu A, lô 2" = "Khu A - lô 2"). */
export const printedTextKey = (text: string): string => normalizeRecordName(text.replace(/[^\p{L}\p{M}\p{N}]+/gu, " "));

/** Hai chữ in khác nhau thật: không bằng nhau và không chữ nào chứa chữ kia. */
function differentText(a: string, b: string): boolean {
  const x = printedTextKey(a);
  const y = printedTextKey(b);
  return x !== "" && y !== "" && !x.includes(y) && !y.includes(x);
}

interface SharedChoice {
  /** Phiếu có in chữ. */
  printed: { no: number; text: string }[];
  /** Phiếu không in chữ mà đang dùng cùng lựa chọn. */
  unprinted: number[];
}

/** Các lựa chọn đang gánh từ hai chữ in khác nhau trở lên. */
function conflictingChoices(slips: readonly SlipTarget[], idOf: (s: SlipTarget) => number | null, textOf: (s: SlipTarget) => string | null): SharedChoice[] {
  const byChoice = new Map<number, SharedChoice>();
  for (const slip of slips) {
    const choice = idOf(slip);
    if (choice === null) continue;
    const group = byChoice.get(choice) ?? { printed: [], unprinted: [] };
    const text = textOf(slip)?.trim();
    if (text) group.printed.push({ no: slip.no, text });
    else group.unprinted.push(slip.no);
    byChoice.set(choice, group);
  }
  return [...byChoice.values()].filter((g) => g.printed.some((a, i) => g.printed.slice(i + 1).some((b) => differentText(a.text, b.text))));
}

/** Câu báo các phiếu in NCC hoặc công trình khác nhau mà để chung một lựa chọn (người duyệt phải tick); null khi không có. */
export function sharedTargetWarning(slips: readonly SlipTarget[]): string | null {
  const printedList = (g: SharedChoice) => g.printed.map((p) => `phiếu ${p.no} in «${p.text}»`).join(", ");
  const parts = [
    ...conflictingChoices(slips, (s) => s.supplierId, (s) => s.printedSupplierName).map((g) =>
      `Các phiếu in tên NCC khác nhau nhưng đang chọn chung một NCC: ${printedList(g)}`
      + (g.unprinted.length > 0 ? `; phiếu ${g.unprinted.join(", ")} không in tên NCC cũng đang dùng lựa chọn này` : "")),
    ...conflictingChoices(slips, (s) => s.projectId, (s) => s.printedProjectText).map((g) =>
      `Các phiếu in công trình khác nhau nhưng đang chọn chung một công trình: ${printedList(g)}`),
  ];
  return parts.length > 0 ? `${parts.join(". ")}.` : null;
}

interface NamedSupplier { id: number; name: string }

/** Các phiếu in đúng tên một NCC trong danh mục mà đang chọn NCC khác. */
export interface PrintedSupplierMismatch<S extends NamedSupplier = NamedSupplier> {
  supplier: S;
  nos: number[];
}

/**
 * Chỉ tính khi tên in bằng tên của đúng một NCC: tên bãi, tên thương hiệu không có trong danh mục thì không nói được gì.
 * Phiếu bị bỏ qua không được ghi nên không tính.
 */
export function printedSupplierMismatches<S extends NamedSupplier>(slips: readonly SlipTarget[], suppliers: readonly S[]): PrintedSupplierMismatch<S>[] {
  const groups = new Map<number, PrintedSupplierMismatch<S>>();
  for (const slip of slips) {
    const key = printedTextKey(slip.printedSupplierName ?? "");
    if (slip.skipped || slip.supplierId === null || key === "") continue;
    const named = suppliers.filter((s) => printedTextKey(s.name) === key);
    if (named.length !== 1 || named[0].id === slip.supplierId) continue;
    const group = groups.get(named[0].id) ?? { supplier: named[0], nos: [] };
    group.nos.push(slip.no);
    groups.set(named[0].id, group);
  }
  return [...groups.values()];
}

/**
 * Mọi câu về NCC và công trình của các phiếu mà người duyệt phải tick; null khi không có. Trang và server cùng gọi hàm
 * này nên không thể lệch nhau.
 */
export function targetsWarning(slips: readonly SlipTarget[], suppliers: readonly NamedSupplier[]): string | null {
  const named = printedSupplierMismatches(slips, suppliers).map(({ supplier, nos }) =>
    `Phiếu${slips.length > 1 ? ` ${nos.join(", ")}` : ""} in tên «${supplier.name}» — NCC này có trong danh mục, nhưng đang chọn NCC khác.`);
  return [...named, sharedTargetWarning(slips)].filter(Boolean).join(" ") || null;
}
