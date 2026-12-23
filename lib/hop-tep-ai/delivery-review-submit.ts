/**
 * Trang duyệt phiếu giao hàng: còn thiếu gì thì chưa ghi được, so với sổ thế nào, và gửi gì lên server.
 *
 *   - Dấu tick của một câu cảnh báo gắn với đúng câu đó: sửa làm câu đổi thì phải tick lại.
 *   - Dòng sổ "để so sánh" (`near:`) tính bằng cùng hàm với server, nên khóa gửi lên là đúng những dòng đang hiện.
 *
 * Module thuần, dùng được ở client và server.
 */

import type { DeliveryCommitPayload } from "./delivery-commit-schema";
import { isIsoDate, lineProblems, parseLine, parseMoney, taxCodeMismatch, totalWarning, vatProblems } from "./delivery-draft";
import { matchDeliveryDuplicates, needsTick, type DeliveryDuplicate, type LedgerRowForMatch, type ReviewedSlip } from "./delivery-duplicate-match";
import { isNumberDoubted } from "./delivery-slip-number";
import { printedLinesOf, sharedTargetWarning } from "./delivery-slip-set";
import { recordsVat, type DeliveryReviewModel, type ReviewCatalog, type ReviewState, type SlipState } from "./delivery-slip-state";
import { MAX_DELIVERY_LINES } from "./extract/delivery-extract-schema";

// ── Còn thiếu gì ────────────────────────────────────────────────────────────

export const slipTaxCodeMismatch = (slip: SlipState, catalog: ReviewCatalog): boolean =>
  slip.supplierId !== null && taxCodeMismatch(slip.read.printedSupplierTaxCode, catalog.suppliers.get(slip.supplierId)?.taxCode ?? null);

export const slipTotalWarning = (slip: SlipState): string | null =>
  totalWarning(slip.lines, { subtotal: slip.read.printedSubtotal, total: slip.read.printedTotal, vat: slip.vat.open ? parseMoney(slip.vat.amountText) : null });

export const slipVatProblems = (slip: SlipState): string[] => (recordsVat(slip) ? vatProblems(slip.vat.amountText, slip.vat.invoiceNo) : []);

/** Lý do phiếu chưa ghi được; rỗng với phiếu bị bỏ qua. */
export function slipProblems(slip: SlipState, catalog: ReviewCatalog): string[] {
  if (slip.skipped) return [];
  const problems: string[] = [];
  if (slip.supplierId === null || !catalog.suppliers.has(slip.supplierId)) problems.push("chọn NCC");
  if (slip.projectId === null || !catalog.projects.has(slip.projectId)) problems.push("chọn công trình");
  if (!isIsoDate(slip.date)) problems.push("chọn ngày của phiếu");
  if (slipTaxCodeMismatch(slip, catalog) && !slip.taxCodeConfirmed) problems.push("tick xác nhận phiếu đúng của NCC đã chọn");
  if (slip.lines.length === 0) problems.push("phiếu cần ít nhất một dòng");
  slip.lines.forEach((l, i) => {
    const p = lineProblems(l, catalog.items);
    if (p.length > 0) problems.push(`dòng ${i + 1}: ${p.join(", ")}`);
  });
  const sumWarning = slipTotalWarning(slip);
  if (sumWarning && slip.totalAck !== sumWarning) problems.push("tick xác nhận tổng các dòng khác tổng in");
  const vatIssues = slipVatProblems(slip);
  if (vatIssues.length > 0) problems.push(`thuế GTGT: ${vatIssues.join(", ")}`);
  return problems;
}

/** Tình trạng một phiếu cho dải tóm tắt. */
export function slipStatus(slip: SlipState, catalog: ReviewCatalog): "Bỏ qua" | "Thiếu ngày" | "Còn thiếu" | "Có chỗ chưa chắc" | "Đủ" {
  if (slip.skipped) return "Bỏ qua";
  if (!isIsoDate(slip.date) || slip.lines.some((l) => !isIsoDate(l.date))) return "Thiếu ngày";
  if (slipProblems(slip, catalog).length > 0) return "Còn thiếu";
  return slip.read.doubts.length > 0 ? "Có chỗ chưa chắc" : "Đủ";
}

/** Câu báo các phiếu in NCC / công trình khác nhau mà để chung một lựa chọn; phiếu bỏ qua mang lựa chọn mặc định. */
export function targetsWarningOf(state: ReviewState, defaults: DeliveryReviewModel["defaults"]): string | null {
  return sharedTargetWarning(state.slips.map((s) => ({
    no: s.read.no, printedSupplierName: s.read.printedSupplierName, printedProjectText: s.read.printedProjectText,
    ...(s.skipped ? defaults : { supplierId: s.supplierId, projectId: s.projectId }),
  })));
}

/** Các phiếu sẽ ghi. */
export const written = (state: ReviewState): SlipState[] => state.slips.filter((s) => !s.skipped);
export const writtenLineCount = (state: ReviewState): number => written(state).reduce((sum, s) => sum + s.lines.length, 0);

/** Lý do chưa ghi được của cả tệp, ngoài phần của từng phiếu. */
export function fileProblems(state: ReviewState, model: Pick<DeliveryReviewModel, "set" | "defaults">): string[] {
  const problems: string[] = [];
  if (model.set.countWarning !== null && !state.countConfirmed) problems.push("tick xác nhận số phiếu của tệp");
  const targets = targetsWarningOf(state, model.defaults);
  if (targets !== null && state.targetsAck !== targets) problems.push("tick xác nhận NCC và công trình của các phiếu");
  if (written(state).length === 0) problems.push("ghi ít nhất một phiếu (bỏ qua hết thì chọn chỉ giữ tóm tắt)");
  const lineCount = writtenLineCount(state);
  if (lineCount > MAX_DELIVERY_LINES) problems.push(`bỏ qua bớt phiếu: cả tệp có ${lineCount} dòng, mỗi lần ghi tối đa ${MAX_DELIVERY_LINES}`);
  if (state.duplicates.some((d) => needsTick(d) && !state.acks.has(d.key))) problems.push("tick xác nhận từng trường hợp trùng");
  return problems;
}

/** Câu cạnh nút ghi. Tệp nhiều phiếu chỉ nêu việc đầu tiên của từng phiếu chưa đủ. */
export function reviewProblems(state: ReviewState, model: Pick<DeliveryReviewModel, "set" | "defaults">, catalog: ReviewCatalog): string[] {
  const perSlip = state.slips.length === 1
    ? slipProblems(state.slips[0], catalog)
    : state.slips.flatMap((s) => slipProblems(s, catalog).slice(0, 1).map((p) => `phiếu ${s.read.no}: ${p}`));
  return [...perSlip, ...fileProblems(state, model)];
}

// ── So với sổ và gửi ────────────────────────────────────────────────────────

const PAGE_OUTDATED = "Ứng dụng vừa được cập nhật nên trang này không dùng tiếp được, và chưa có gì được ghi. Tải lại trang rồi duyệt lại.";

/**
 * Gọi server mà không để lỗi mạng làm mất bản đang sửa: không có kết quả thì trả câu báo như một lần từ chối. Trang mở từ
 * trước khi thay bản ứng dụng thì bấm lại cũng vô ích, nên có câu riêng.
 */
export async function orFailure<T>(call: () => Promise<T>, isOutdatedPage: (error: unknown) => boolean, lost: string): Promise<T | { ok: false; message: string }> {
  try {
    return await call();
  } catch (error) {
    return { ok: false, message: isOutdatedPage(error) ? PAGE_OUTDATED : lost };
  }
}

/** Phiếu sẽ ghi, ở dạng hàm so trùng cần. Ô chưa điền không khớp với dòng sổ nào. */
function reviewedSlips(state: ReviewState): ReviewedSlip[] {
  return written(state).flatMap((s) => (s.supplierId === null ? [] : [{
    no: s.read.no, supplierId: s.supplierId, projectId: s.projectId ?? 0, slipNumber: s.slipNumber.trim() || null,
    numberDoubted: isNumberDoubted(s.read.doubts, s.read.slipNumber, s.slipNumber),
    lines: s.lines.map((l) => ({ itemId: l.itemId ?? 0, qty: parseLine(l).qty ?? NaN, date: l.date })),
    printed: printedLinesOf(s.read),
  }]));
}

/** Dòng sổ cùng NCC, ngày, vật tư với ảnh này: từ dữ liệu trang, cộng những dòng server vừa trả mà trang chưa có. */
export function ledgerMatchesOf(state: ReviewState, comparisonRows: readonly LedgerRowForMatch[]): DeliveryDuplicate[] {
  const found = [...matchDeliveryDuplicates(reviewedSlips(state), comparisonRows), ...state.duplicates].filter((d) => d.kind === "near" || d.kind === "row");
  return [...new Map(found.map((d) => [d.key, d])).values()];
}

/** Khóa của các dòng "để so sánh" đang hiện; dòng trùng hệt phải tick nên không nằm ở đây. */
export const nearKeysOf = (state: ReviewState, comparisonRows: readonly LedgerRowForMatch[]): string[] =>
  ledgerMatchesOf(state, comparisonRows).filter((d) => d.kind === "near").map((d) => d.key);

/** Các dòng sổ và các dòng của ảnh này vào cùng NCC, ngày, vật tư. */
export interface LedgerComparison {
  key: string;
  supplierId: number;
  date: string;
  itemId: number;
  ledger: { id: number; qty: number; projectId: number | null; source: string }[];
  /** Số lượng các dòng của ảnh này; NaN bị bỏ. */
  photo: number[];
}

/**
 * Gộp theo NCC, ngày, vật tư. Chỉ có mục khi sổ có dòng khác số lượng hay công trình; khi đó dòng trùng hệt cũng được
 * cộng vào, để tổng của sổ là tổng thật.
 */
export function ledgerComparisons(state: ReviewState, matches: readonly DeliveryDuplicate[]): LedgerComparison[] {
  const slips = reviewedSlips(state);
  const groups = new Map<string, LedgerComparison>();
  for (const d of [...matches.filter((m) => m.kind === "near"), ...matches.filter((m) => m.kind === "row")]) {
    const supplierId = slips.find((s) => s.no === d.at[0].no)?.supplierId;
    if (supplierId === undefined || d.date === null || d.itemId === null || d.targetId === null) continue;
    const key = `${supplierId}|${d.date}|${d.itemId}`;
    if (d.kind === "row" && !groups.has(key)) continue;
    const group = groups.get(key) ?? {
      key, supplierId, date: d.date, itemId: d.itemId, ledger: [],
      photo: slips.filter((s) => s.supplierId === supplierId)
        .flatMap((s) => s.lines.filter((l) => l.date === d.date && l.itemId === d.itemId && !Number.isNaN(l.qty)).map((l) => l.qty)),
    };
    // Một dòng sổ có thể được nhắc ở nhiều phiếu của ảnh.
    if (!group.ledger.some((r) => r.id === d.targetId)) group.ledger.push({ id: d.targetId, qty: Number(d.qty), projectId: d.projectId, source: d.source });
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Dữ liệu gửi ghi. Chỉ gọi khi `reviewProblems` rỗng. */
export function commitPayloadOf(state: ReviewState, model: Pick<DeliveryReviewModel, "defaults" | "comparisonRows">): DeliveryCommitPayload {
  const targets = targetsWarningOf(state, model.defaults);
  return {
    slips: written(state).map((s) => ({
      no: s.read.no, supplierId: s.supplierId!, projectId: s.projectId!, date: s.date,
      slipNumber: s.slipNumber.trim() || null, receiverName: s.receiverName.trim() || null, taxCodeConfirmed: s.taxCodeConfirmed,
      lines: s.lines.map((l) => {
        const p = parseLine(l);
        return { date: l.date, itemId: l.itemId!, qty: p.qty!, unitPrice: p.unitPrice, totalAmount: p.amount, note: l.note.trim() || null };
      }),
      vat: recordsVat(s) ? { amount: parseMoney(s.vat.amountText)!, invoiceNo: s.vat.invoiceNo.trim() } : null,
    })),
    skipped: state.slips.filter((s) => s.skipped).map((s) => s.read.no),
    countConfirmed: state.countConfirmed,
    targetsConfirmed: targets !== null && state.targetsAck === targets,
    acks: [...new Set([...state.acks, ...nearKeysOf(state, model.comparisonRows)])],
  };
}
