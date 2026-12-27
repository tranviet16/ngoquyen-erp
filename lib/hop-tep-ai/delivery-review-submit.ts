/**
 * Trang duyệt phiếu giao hàng: còn thiếu gì thì chưa ghi được, so với sổ thế nào, và gửi gì lên server.
 *
 *   - Dấu tick của một câu cảnh báo gắn với đúng câu đó: sửa làm câu đổi thì phải tick lại.
 *   - Dòng sổ "để so sánh" (`near:`) tính bằng cùng hàm với server, nên khóa gửi lên là đúng những dòng đang hiện.
 *
 * Module thuần, dùng được ở client và server.
 */

import { certainRecordedCopies } from "./delivery-certain-copy";
import type { DeliveryCommitPayload, DeliveryCommitSlip } from "./delivery-commit-schema";
import { similarNames, type CrossFileHint } from "./delivery-cross-file-match";
import { isIsoDate, lacksPrice, lineProblems, MISSING_LINE_DATE, parseLine, parseMoney, taxCodeMismatch, totalWarning, vatProblems } from "./delivery-draft";
import {
  matchDeliveryDuplicates, needsTick, summedRowDuplicate, type DeliveryDuplicate, type LedgerRowForMatch, type RecordedSlipRef, type ReviewedSlip,
} from "./delivery-duplicate-match";
import { withSuggestedDates } from "./delivery-slip-dates";
import { isNumberDoubted } from "./delivery-slip-number";
import { printedLinesOf, printedSupplierMismatches, targetsWarning, type PrintedSupplierMismatch, type SlipTarget } from "./delivery-slip-set";
import { recordsVat, type DeliveryReviewModel, type ReviewCatalog, type ReviewState, type ReviewSupplier, type SlipLine, type SlipState } from "./delivery-slip-state";
import { MAX_DELIVERY_LINES } from "./extract/delivery-extract-schema";

// ── Còn thiếu gì ────────────────────────────────────────────────────────────

export const slipTaxCodeMismatch = (slip: SlipState, catalog: ReviewCatalog): boolean =>
  slip.supplierId !== null && taxCodeMismatch(slip.read.printedSupplierTaxCode, catalog.suppliers.get(slip.supplierId)?.taxCode ?? null);

export const slipTotalWarning = (slip: SlipState): string | null =>
  totalWarning(slip.lines, { subtotal: slip.read.printedSubtotal, total: slip.read.printedTotal, vat: slip.vat.open ? parseMoney(slip.vat.amountText) : null });

export const slipVatProblems = (slip: SlipState): string[] => (recordsVat(slip) ? vatProblems(slip.vat.amountText, slip.vat.invoiceNo) : []);

/** Lý do phiếu chưa ghi được; rỗng với phiếu bị bỏ qua và phiếu sẽ được giữ lại (không vào sổ nên không cần điền nốt). */
export function slipProblems(slip: SlipState, catalog: ReviewCatalog): string[] {
  if (slip.skipped || slip.heldFor !== null) return [];
  const problems: string[] = [];
  if (slip.supplierId === null || !catalog.suppliers.has(slip.supplierId)) problems.push("chọn NCC");
  if (slip.projectId === null || !catalog.projects.has(slip.projectId)) problems.push("chọn công trình");
  if (!isIsoDate(slip.date)) problems.push("chọn ngày của phiếu");
  if (slipTaxCodeMismatch(slip, catalog) && !slip.taxCodeConfirmed) problems.push("tick xác nhận phiếu đúng của NCC đã chọn");
  if (slip.lines.length === 0) problems.push("phiếu cần ít nhất một dòng");
  // Dòng lấy ngày của phiếu thì chọn ngày của phiếu là xong, không phải một việc riêng.
  const dateProblem = isIsoDate(slip.date) ? null : MISSING_LINE_DATE;
  // Các dòng thiếu cùng một thứ gộp thành một việc: thường chỉ cần chọn vật tư một lần cho cả nhóm.
  const linesByProblem = new Map<string, number[]>();
  slip.lines.forEach((l, i) => {
    const missing = lineProblems(l, catalog.items).filter((x) => !(l.followsSlipDate && x === dateProblem)).join(", ");
    if (missing) linesByProblem.set(missing, [...(linesByProblem.get(missing) ?? []), i + 1]);
  });
  for (const [missing, lines] of linesByProblem) problems.push(`dòng ${lines.join(", ")}: ${missing}`);
  const sumWarning = slipTotalWarning(slip);
  if (sumWarning && slip.totalAck !== sumWarning) problems.push("tick xác nhận tổng các dòng khác tổng in");
  const vatIssues = slipVatProblems(slip);
  if (vatIssues.length > 0) problems.push(`thuế GTGT: ${vatIssues.join(", ")}`);
  return problems;
}

/** Tình trạng một phiếu cho dải tóm tắt. */
export function slipStatus(slip: SlipState, catalog: ReviewCatalog): "Bỏ qua" | "Giữ lại" | "Thiếu ngày" | "Còn thiếu" | "Có chỗ chưa chắc" | "Đủ" {
  if (slip.skipped) return "Bỏ qua";
  if (slip.heldFor !== null) return "Giữ lại";
  if (!isIsoDate(slip.date) || slip.lines.some((l) => !isIsoDate(l.date))) return "Thiếu ngày";
  if (slipProblems(slip, catalog).length > 0) return "Còn thiếu";
  return slip.read.doubts.length > 0 ? "Có chỗ chưa chắc" : "Đủ";
}

/** Phiếu sẽ vào sổ: không bị bỏ qua, không được giữ lại. */
const isWritten = (slip: SlipState): boolean => !slip.skipped && slip.heldFor === null;

/** Phần của trang mà câu về NCC và công trình cần tới. */
type TargetFacts = Pick<DeliveryReviewModel, "defaults" | "suppliers">;

/** NCC, công trình đang chọn của mọi phiếu; phiếu không vào sổ mang lựa chọn mặc định. */
const slipTargets = (state: ReviewState, defaults: DeliveryReviewModel["defaults"]): SlipTarget[] => state.slips.map((s) => ({
  no: s.read.no, skipped: !isWritten(s), printedSupplierName: s.read.printedSupplierName, printedProjectText: s.read.printedProjectText,
  ...(isWritten(s) ? { supplierId: s.supplierId, projectId: s.projectId } : defaults),
}));

/** Câu về NCC và công trình của các phiếu mà người duyệt phải tick (`targetsWarning`). */
export const targetsWarningOf = (state: ReviewState, model: TargetFacts): string | null =>
  targetsWarning(slipTargets(state, model.defaults), model.suppliers);

/** Các phiếu in đúng tên một NCC khác với NCC đang chọn, để đổi một lần. */
export const supplierMismatchesOf = (state: ReviewState, model: TargetFacts): PrintedSupplierMismatch<ReviewSupplier>[] =>
  printedSupplierMismatches(slipTargets(state, model.defaults), model.suppliers);

/** Các phiếu sẽ ghi, và các phiếu sẽ được giữ lại vì chắc chắn trùng phiếu đã ghi. */
export const written = (state: ReviewState): SlipState[] => state.slips.filter(isWritten);
export const heldBack = (state: ReviewState): SlipState[] => state.slips.filter((s) => !s.skipped && s.heldFor !== null);
/** Mọi phiếu đã xác nhận là bản chụp lại: tệp đóng được mà không ghi gì. */
export const onlyConfirmedCopies = (state: ReviewState): boolean => state.slips.every((s) => s.confirmedCopy !== null);
export const writtenLineCount = (state: ReviewState): number => written(state).reduce((sum, s) => sum + s.lines.length, 0);
/** Số dòng sẽ ghi mà chưa có đơn giá: vào sổ phiếu ngày nhưng chưa vào công nợ. */
export const unpricedLineCount = (state: ReviewState): number => written(state).reduce((sum, s) => sum + s.lines.filter(lacksPrice).length, 0);

/** Lý do chưa ghi được của cả tệp, ngoài phần của từng phiếu. */
export function fileProblems(state: ReviewState, model: Pick<DeliveryReviewModel, "set"> & TargetFacts): string[] {
  const problems: string[] = [];
  if (model.set.countWarning !== null && !state.countConfirmed) problems.push("tick xác nhận số phiếu của tệp");
  const targets = targetsWarningOf(state, model);
  if (targets !== null && state.targetsAck !== targets) problems.push("tick xác nhận NCC và công trình của các phiếu");
  if (state.slips.every((s) => s.skipped) && !onlyConfirmedCopies(state)) problems.push("ghi ít nhất một phiếu (bỏ qua hết thì chọn chỉ giữ tóm tắt)");
  const lineCount = [...written(state), ...heldBack(state)].reduce((sum, s) => sum + s.lines.length, 0);
  if (lineCount > MAX_DELIVERY_LINES) problems.push(`bỏ qua bớt phiếu: cả tệp có ${lineCount} dòng, mỗi lần ghi tối đa ${MAX_DELIVERY_LINES}`);
  if (state.duplicates.some((d) => needsTick(d) && !state.acks.has(d.key))) problems.push("tick xác nhận từng trường hợp trùng");
  return problems;
}

/** Việc còn thiếu của một phiếu, hoặc của cả tệp (`no` null). */
export interface OpenTasks {
  no: number | null;
  problems: string[];
}

/** Mọi việc còn thiếu, gom theo phiếu rồi đến cả tệp; rỗng khi ghi được. */
export const openTasks = (state: ReviewState, model: Pick<DeliveryReviewModel, "set"> & TargetFacts, catalog: ReviewCatalog): OpenTasks[] => [
  ...state.slips.map((s) => ({ no: s.read.no, problems: slipProblems(s, catalog) })),
  { no: null, problems: fileProblems(state, model) },
].filter((t) => t.problems.length > 0);

/** Mọi việc còn thiếu thành từng câu; việc của từng phiếu mang số thứ tự phiếu khi tệp có nhiều phiếu. */
export const reviewProblems = (state: ReviewState, model: Pick<DeliveryReviewModel, "set"> & TargetFacts, catalog: ReviewCatalog): string[] =>
  openTasks(state, model, catalog).flatMap(({ no, problems }) =>
    problems.map((p) => (no !== null && state.slips.length > 1 ? `phiếu ${no}: ${p}` : p)));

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

/** Phiếu ở dạng hàm so trùng cần. Ô chưa điền không khớp với dòng sổ nào. */
function reviewedSlips(slips: readonly SlipState[]): ReviewedSlip[] {
  return slips.flatMap((s) => (s.supplierId === null ? [] : [{
    no: s.read.no, supplierId: s.supplierId, projectId: s.projectId ?? 0, slipNumber: s.slipNumber.trim() || null,
    numberDoubted: isNumberDoubted(s.read.doubts, s.read.slipNumber, s.slipNumber),
    lines: s.lines.map((l) => ({ itemId: l.itemId ?? 0, qty: parseLine(l).qty ?? NaN, date: l.date })),
    printed: printedLinesOf(s.read),
  }]));
}

/** Phần của trang mà phép so với sổ cần tới. */
type LedgerFacts = Pick<DeliveryReviewModel, "comparisonRows" | "separate">;

/**
 * Bản đang sửa kèm phiếu nào sẽ được giữ lại (`heldFor`): chắc chắn là bản chụp lại của một phiếu đã ghi, theo cùng hàm với
 * server. Trang vẽ và gửi từ bản này; sửa số, ngày hay số lượng thì tính lại.
 */
export function withHolds(state: ReviewState, model: LedgerFacts): ReviewState {
  const copies = certainRecordedCopies(reviewedSlips(state.slips.filter((s) => !s.skipped)), model.comparisonRows, new Set(model.separate));
  return copies.size === 0 ? state : { ...state, slips: state.slips.map((s) => ({ ...s, heldFor: copies.get(s.read.no) ?? null })) };
}

/** Cảnh báo trùng của các phiếu sẽ ghi, tính từ dữ liệu trang bằng cùng hàm với server. */
const pageDuplicates = (state: ReviewState, model: LedgerFacts): DeliveryDuplicate[] =>
  matchDeliveryDuplicates(reviewedSlips(written(state)), model.comparisonRows, new Set(model.separate));

/** Dòng sổ cùng NCC, ngày, vật tư với ảnh này: từ dữ liệu trang, cộng những dòng server vừa trả mà trang chưa có. */
export function ledgerMatchesOf(state: ReviewState, model: LedgerFacts): DeliveryDuplicate[] {
  const found = [...pageDuplicates(state, model), ...state.duplicates].filter((d) => d.kind === "near" || d.kind === "row");
  return [...new Map(found.map((d) => [d.key, d])).values()];
}

/** Phiếu của ảnh có thể đã được ghi ở tệp khác, trừ trường hợp server đã trả về để tick. Chỉ để báo sớm: server vẫn kiểm lại lúc ghi. */
export function recordedElsewhere(state: ReviewState, model: LedgerFacts): DeliveryDuplicate[] {
  const listed = new Set(state.duplicates.map((d) => d.key));
  return pageDuplicates(state, model).filter((d) => d.kind === "slip" && !listed.has(d.key));
}

/**
 * Dòng nhập tay hoặc import đúng bằng một phiếu, hoặc bằng tổng vài phiếu, trừ phiếu mà server đã trả về để tick. Báo sớm như
 * `recordedElsewhere`, và báo cả khi phiếu chưa điền xong: ô vật tư còn trống thì so theo tên in, ô ngày còn trống thì theo ngày
 * AI đọc mà chưa chắc. Ô đã điền thì so đúng như server.
 */
export function summedRows(state: ReviewState, model: LedgerFacts, catalog: ReviewCatalog): DeliveryDuplicate[] {
  const slips = written(state).map((s) => withSuggestedDates(s, catalog));
  const rows = model.comparisonRows.filter((r) => r.recorded === null && slips.some((s) => s.supplierId === r.supplierId && s.projectId === r.projectId));
  const listed = new Set(state.duplicates.filter((d) => d.kind === "sum" || d.kind === "row").flatMap((d) => d.at.map((a) => `${d.targetId}:${a.no}`)));
  return rows.flatMap((row) => {
    const itemName = catalog.items.get(row.itemId)?.name;
    const couldBe = (l: SlipLine) => l.itemId === null && l.date === row.date && itemName !== undefined && similarNames(l.printedName, itemName);
    const guessed = slips.map((s) => ({ ...s, lines: s.lines.map((l) => (couldBe(l) ? { ...l, itemId: row.itemId } : l)) }));
    const found = summedRowDuplicate(reviewedSlips(guessed), row, true);
    const at = found?.at.filter((a) => !listed.has(`${row.id}:${a.no}`)) ?? [];
    return found && at.length > 0 ? [{ ...found, at }] : [];
  });
}

/**
 * Phiếu của ảnh có thể có cả ở tệp khác theo kết quả đọc, trừ phiếu không vào sổ và những phiếu trang đã báo bằng phép so
 * với sổ (`elsewhere`, hoặc danh sách server trả về để tick).
 */
export function otherFileHints(state: ReviewState, hints: readonly CrossFileHint[], elsewhere: readonly DeliveryDuplicate[]): CrossFileHint[] {
  const nos = new Set(written(state).map((s) => s.read.no));
  const shown = new Set([...elsewhere, ...state.duplicates].flatMap((d) => (d.recorded ? [`${d.at[0].no}:${d.targetId}:${d.recorded.no}`] : [])));
  return hints.filter((h) => nos.has(h.no) && !(h.state === "recorded" && shown.has(`${h.no}:${h.fileId}:${h.otherNo ?? 1}`)));
}

/** Khóa của các dòng "để so sánh" đang hiện; dòng trùng hệt phải tick nên không nằm ở đây. */
export const nearKeysOf = (state: ReviewState, model: LedgerFacts): string[] =>
  ledgerMatchesOf(state, model).filter((d) => d.kind === "near").map((d) => d.key);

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
  const slips = reviewedSlips(written(state));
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

/** Số tiền gửi lên được; ô không đọc được, âm hay quá hai chữ số thập phân thì bỏ trống. */
const moneyOrNull = (n: number | null): number | null => (n !== null && n >= 0 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? n : null);

/**
 * Vật tư cho từng dòng của phiếu sẽ được giữ lại: ô còn trống thì lấy của dòng cùng ngày, cùng số lượng ở phiếu đã ghi, để
 * người duyệt không phải gán lại vật tư cho một phiếu không vào sổ.
 */
function heldItemIds(slip: SlipState, rows: readonly LedgerRowForMatch[]): (number | null)[] {
  const left = [...rows];
  const take = (l: SlipState["lines"][number], itemId: number | null): number | null => {
    const at = left.findIndex((r) => r.date === l.date && Number(r.qty) === parseLine(l).qty && (itemId === null || r.itemId === itemId));
    return at < 0 ? null : left.splice(at, 1)[0].itemId;
  };
  // Dòng đã có vật tư nhận dòng sổ của đúng vật tư đó trước; phần còn lại mới chia cho các dòng trống.
  for (const l of slip.lines) if (l.itemId !== null) take(l, l.itemId);
  return slip.lines.map((l) => l.itemId ?? take(l, null));
}

/** Phiếu sẽ được giữ lại: chỗ chưa điền lấy từ phiếu đã ghi mà nó trùng; giá và thuế không dùng được thì để trống. */
function heldPayload(slip: SlipState, recorded: RecordedSlipRef, comparisonRows: readonly LedgerRowForMatch[]): DeliveryCommitSlip {
  const rows = comparisonRows.filter((r) => r.recorded?.fileId === recorded.fileId && r.recorded.no === recorded.no);
  const itemIds = heldItemIds(slip, rows);
  return {
    ...reviewedFields(slip), projectId: slip.projectId ?? recorded.projectId, date: isIsoDate(slip.date) ? slip.date : recorded.date,
    lines: slip.lines.map((l, i) => {
      const p = parseLine(l);
      const unitPrice = moneyOrNull(p.unitPrice);
      return { date: l.date, itemId: itemIds[i]!, qty: p.qty!, unitPrice, totalAmount: unitPrice === null ? null : moneyOrNull(p.amount), note: l.note.trim() || null };
    }),
    vat: slipVatProblems(slip).length > 0 ? null : vatPayload(slip),
  };
}

const reviewedFields = (s: SlipState) => ({
  no: s.read.no, supplierId: s.supplierId!, slipNumber: s.slipNumber.trim() || null, receiverName: s.receiverName.trim() || null,
  taxCodeConfirmed: s.taxCodeConfirmed,
});

const vatPayload = (s: SlipState): DeliveryCommitSlip["vat"] =>
  (recordsVat(s) ? { amount: parseMoney(s.vat.amountText)!, invoiceNo: s.vat.invoiceNo.trim() } : null);

const writtenPayload = (s: SlipState): DeliveryCommitSlip => ({
  ...reviewedFields(s), projectId: s.projectId!, date: s.date,
  lines: s.lines.map((l) => {
    const p = parseLine(l);
    return { date: l.date, itemId: l.itemId!, qty: p.qty!, unitPrice: p.unitPrice, totalAmount: p.amount, note: l.note.trim() || null };
  }),
  vat: vatPayload(s),
});

/** Dữ liệu gửi ghi. Chỉ gọi khi `reviewProblems` rỗng, với bản đã qua `withHolds`. */
export function commitPayloadOf(state: ReviewState, model: Pick<DeliveryReviewModel, "readToken"> & LedgerFacts & TargetFacts): DeliveryCommitPayload {
  const targets = targetsWarningOf(state, model);
  return {
    readToken: model.readToken,
    slips: state.slips.filter((s) => !s.skipped)
      .map((s) => (s.heldFor === null ? writtenPayload(s) : heldPayload(s, s.heldFor, model.comparisonRows))),
    held: heldBack(state).map((s) => s.read.no),
    skipped: state.slips.filter((s) => s.skipped).map((s) => s.read.no),
    copies: state.slips.filter((s) => s.skipped && s.confirmedCopy !== null).map((s) => s.read.no),
    countConfirmed: state.countConfirmed,
    targetsConfirmed: targets !== null && state.targetsAck === targets,
    acks: [...new Set([...state.acks, ...nearKeysOf(state, model)])],
  };
}
