/**
 * Quy tắc trùng của phiếu giao hàng từ Hộp tệp AI, phần so thuần: nhận các phiếu đang duyệt và các dòng sổ phiếu ngày
 * còn sống (mỗi dòng kèm phiếu đã ghi của nó, nếu có), trả danh sách cảnh báo. Trang duyệt và server gọi cùng hàm này
 * nên hai bên không thể lệch nhau; nạp dữ liệu nằm ở `delivery-duplicates.ts`.
 *
 * Mỗi cảnh báo có khóa mang số thứ tự phiếu, để dấu tick của phiếu này không che một phiếu khác trùng đúng dòng đó:
 *   - `slip:<no>:<tệp>:<phiếu>`: phiếu đã ghi ở tệp khác, cùng NCC. Cùng số thì báo dù khác ngày hay khác công trình
 *     (hai ảnh của một phiếu có thể bị đọc ra hai ngày); số không rõ thì báo khi trùng nội dung; một bên là bảng kê
 *     (`delivery-statement.ts`) thì báo khi trùng nội dung ở cùng công trình, vì bảng kê mang số riêng của nó;
 *   - `pair:<a>:<b>`: hai phiếu sẽ ghi trong cùng ảnh, cùng NCC, theo cùng cách nghĩ;
 *   - `row:<no>:<dòng>`: dòng nhập tay hoặc import trùng cả công trình, ngày, vật tư, số lượng;
 *   - `sum:<dòng>:<các no>`: dòng nhập tay hoặc import đúng bằng tổng của các phiếu cùng công trình, ngày, vật tư
 *     (`delivery-summed-rows.ts`), kể cả phiếu ở ảnh khác;
 *   - `vat:<no>:<bút toán>`, `vat:<no>:d<phiếu ngày>`, `vatpair:<a>:<b>`: thuế cùng tháng đã có trong công nợ, ở phiếu ngày có
 *     mặt hàng thuế, hoặc ở phiếu khác của ảnh (dựng ở `delivery-duplicates.ts`);
 *   - `near:<no>:<dòng>`: dòng khác cùng NCC, ngày, vật tư. Chỉ để người duyệt nhìn thấy, không phải tick.
 *
 * Hai phiếu thường mang hai số khác hẳn nhau là hai lần giao: không báo gì.
 */

import { formatPlain, isoToDmy } from "./delivery-draft";
import { compareSlipNumbers, type SlipNumberMatch } from "./delivery-slip-number";
import { isStatement, type ListedLine } from "./delivery-statement";
import { waysToSum, type OtherShare, type SummedPart } from "./delivery-summed-rows";

/** Một phiếu đang duyệt, chỉ gồm những gì cần để so trùng. */
export interface ReviewedSlip {
  no: number;
  supplierId: number;
  projectId: number;
  slipNumber: string | null;
  /** AI nghi ngờ số phiếu và người duyệt chưa sửa. */
  numberDoubted: boolean;
  lines: readonly { itemId: number; qty: number; date: string }[];
  /** Các dòng như AI đọc trên giấy; không đổi khi người duyệt sửa hay bỏ dòng. */
  printed: readonly ListedLine[];
}

/** Phiếu đã ghi từ một tệp khác mà một dòng sổ thuộc về. */
export interface RecordedSlipRef {
  fileId: number;
  filename: string;
  no: number;
  slipNumber: string | null;
  numberDoubted: boolean;
  date: string;
  projectId: number;
  /** Số dòng đã ghi, và số dòng còn trong sổ. */
  totalLines: number;
  liveLines: number;
  /** Là bảng kê lúc ghi, hoặc các dòng còn sống nằm ở từ hai ngày trở lên. */
  statement: boolean;
}

export interface LedgerRowForMatch {
  id: number;
  supplierId: number;
  projectId: number | null;
  date: string;
  itemId: number;
  /** Số lượng dạng chữ như trong sổ. */
  qty: string;
  /** Nguồn của dòng: nhập tay, import, hoặc ghi chú hộp tệp. */
  source: string;
  recorded: RecordedSlipRef | null;
  /** Với dòng nhập tay hoặc import: các tờ phiếu khác ở đúng chỗ của dòng, có thể đã được nhập gộp vào nó. */
  others?: readonly OtherShare[];
}

export type DuplicateKind = "slip" | "pair" | "row" | "sum" | "vat" | "vatpair" | "near";

export interface DeliveryDuplicate {
  key: string;
  kind: DuplicateKind;
  /** Phiếu đang duyệt được nhắc tới, kèm các dòng (0-based) trùng hoặc góp vào tổng; danh sách dòng rỗng khi trùng theo số phiếu. */
  at: { no: number; lineIndexes: number[] }[];
  /** Dòng phiếu ngày (`row`, `sum`, `near`), tệp đã ghi phiếu (`slip`), bút toán Thuế HĐ (`vat`); null với `pair`, `vatpair`. */
  targetId: number | null;
  itemId: number | null;
  qty: string | null;
  date: string | null;
  projectId: number | null;
  /** Tiền thuế của `vat`; null khi phiếu thuế chưa có giá. */
  amount: string | null;
  /** Với `vat`: thuế đã ghi bằng mặt hàng thuế, ở một phiếu ngày (`slip`) hoặc một dòng lấy hàng (`item`); bỏ trống = dòng Thuế HĐ. */
  taxFrom?: "slip" | "item";
  /** Nguồn của dòng; tên tệp với `slip`; số hóa đơn với `vat`, `vatpair`. */
  source: string;
  /** Phiếu đã ghi ở tệp khác (`slip`): số thứ tự, số phiếu, và còn bao nhiêu dòng trong sổ. */
  recorded: { no: number; slipNumber: string | null; liveLines: number; totalLines: number } | null;
  /** Với `sum`: các cách cộng ra đúng số lượng của dòng sổ; null với loại khác. */
  ways: SummedPart[][] | null;
}

/** Cảnh báo người duyệt phải tick (`near` chỉ để xem). */
export const needsTick = (d: Pick<DeliveryDuplicate, "kind">): boolean => d.kind !== "near";

/** Khoản thuế đã có mà cảnh báo `vat` trỏ tới. */
export function vatTargetText(d: Pick<DeliveryDuplicate, "targetId" | "date" | "amount" | "source" | "taxFrom">): string {
  const on = d.date ? ` ngày ${isoToDmy(d.date)}` : "";
  const amount = d.amount !== null ? `${formatPlain(Number(d.amount))} đ` : "chưa có giá";
  if (d.taxFrom === "slip") return `Sổ phiếu ngày đã có phiếu Thuế GTGT #${d.targetId}${on} (${amount})`;
  if (d.taxFrom === "item") return `Công nợ NCC đã có dòng lấy hàng mặt hàng thuế #${d.targetId}${on} (${amount})`;
  return `Công nợ NCC đã có dòng Thuế HĐ #${d.targetId}${on} (số hóa đơn «${d.source || "—"}», ${amount})`;
}

/** Các trường chưa có gì của một cảnh báo; mỗi loại chỉ điền phần của nó. */
export const NO_TARGET = { targetId: null, itemId: null, qty: null, date: null, projectId: null, amount: null, source: "", recorded: null, ways: null } as const;

/** So số phiếu; số còn bị nghi ngờ thì không đủ để kết luận là hai phiếu khác nhau. */
function numberMatch(a: Pick<ReviewedSlip, "slipNumber" | "numberDoubted">, b: Pick<ReviewedSlip, "slipNumber" | "numberDoubted">): SlipNumberMatch {
  const match = compareSlipNumbers(a.slipNumber, b.slipNumber);
  return match === "different" && (a.numberDoubted || b.numberDoubted) ? "unknown" : match;
}

const sameDayAndItem = (l: ReviewedSlip["lines"][number], row: LedgerRowForMatch) => l.date === row.date && l.itemId === row.itemId;

/** Các dòng của phiếu trùng ngày, vật tư và số lượng với một dòng sổ. */
const contentMatches = (slip: ReviewedSlip, row: LedgerRowForMatch): number[] =>
  slip.lines.flatMap((l, i) => (sameDayAndItem(l, row) && Number(row.qty) === l.qty ? [i] : []));

const rowFacts = (row: LedgerRowForMatch) =>
  ({ targetId: row.id, itemId: row.itemId, qty: row.qty, date: row.date, projectId: row.projectId, source: row.source });

const recordedKey = (r: Pick<RecordedSlipRef, "fileId" | "no">) => `${r.fileId}:${r.no}`;

/** Khóa của cặp (phiếu `no` đang duyệt, một phiếu ở tệp khác) mà chủ đã xác nhận là hai phiếu khác nhau. */
export const separateKey = (no: number, other: Pick<RecordedSlipRef, "fileId" | "no">): string => `${no}:${recordedKey(other)}`;
const NONE: ReadonlySet<string> = new Set();

export interface RecordedGroup {
  recorded: RecordedSlipRef;
  rows: LedgerRowForMatch[];
}

/** Các dòng còn sống gom theo phiếu đã ghi của chúng. */
export function groupByRecorded(rows: readonly LedgerRowForMatch[]): Map<string, RecordedGroup> {
  const groups = new Map<string, RecordedGroup>();
  for (const row of rows) {
    if (row.recorded === null) continue;
    const group = groups.get(recordedKey(row.recorded)) ?? { recorded: row.recorded, rows: [] };
    group.rows.push(row);
    groups.set(recordedKey(row.recorded), group);
  }
  return groups;
}

/** Số thứ tự các phiếu đang duyệt là bảng kê, xét cùng phiếu đã ghi và phiếu khác trong ảnh. */
export function statementNos(slips: readonly ReviewedSlip[], rows: readonly LedgerRowForMatch[]): ReadonlySet<number> {
  return new Set(slips.filter((slip) => {
    const recorded = groupByRecorded(rows.filter((r) => r.supplierId === slip.supplierId && r.projectId === slip.projectId));
    const inPhoto = slips.filter((s) => s.no !== slip.no && s.supplierId === slip.supplierId && s.projectId === slip.projectId);
    return isStatement(slip, [
      ...[...recorded.values()].map((g) => g.rows.map((r) => ({ date: r.date, qty: Number(r.qty) }))), ...inPhoto.map((s) => s.lines),
    ]);
  }).map((s) => s.no));
}

/** Cảnh báo của một phiếu đang duyệt với một phiếu đã ghi; null khi không trùng. */
function recordedSlipDuplicate(slip: ReviewedSlip, statement: boolean, { recorded, rows }: RecordedGroup): DeliveryDuplicate | null {
  const match = numberMatch(slip, recorded);
  const matched = rows.map((row) => ({ row, lines: contentMatches(slip, row) })).filter((m) => m.lines.length > 0);
  const anywhere = match === "same" || (match === "unknown" && matched.length > 0);
  const relevant = anywhere ? matched : matched.filter((m) => m.row.projectId === slip.projectId);
  if (!anywhere && !((statement || recorded.statement) && relevant.length > 0)) return null;
  return {
    ...NO_TARGET,
    key: `slip:${slip.no}:${recordedKey(recorded)}`, kind: "slip",
    at: [{ no: slip.no, lineIndexes: [...new Set(relevant.flatMap((m) => m.lines))].sort((a, b) => a - b) }],
    targetId: recorded.fileId, date: recorded.date, projectId: recorded.projectId, source: recorded.filename,
    recorded: { no: recorded.no, slipNumber: recorded.slipNumber, liveLines: recorded.liveLines, totalLines: recorded.totalLines },
  };
}

/** Mọi cảnh báo của một phiếu với các dòng trong sổ. */
function ledgerDuplicates(
  slip: ReviewedSlip, statement: boolean, supplierRows: readonly LedgerRowForMatch[], separate: ReadonlySet<string>,
): DeliveryDuplicate[] {
  const slips: DeliveryDuplicate[] = [];
  // Phiếu đã được nêu cả tờ, hoặc chắc chắn là lần giao khác: các dòng của nó không cần nhắc nữa.
  const settled = new Set<string>();
  for (const [key, group] of groupByRecorded(supplierRows)) {
    if (separate.has(separateKey(slip.no, group.recorded))) {
      settled.add(key);
      continue;
    }
    const duplicate = recordedSlipDuplicate(slip, statement, group);
    if (duplicate) slips.push(duplicate);
    const separateDelivery = numberMatch(slip, group.recorded) === "different" && !statement && !group.recorded.statement;
    if (duplicate || separateDelivery) settled.add(key);
  }

  const exact: DeliveryDuplicate[] = [];
  const near: DeliveryDuplicate[] = [];
  for (const row of supplierRows) {
    if (row.recorded !== null && settled.has(recordedKey(row.recorded))) continue;
    const same = row.recorded === null && row.projectId === slip.projectId ? contentMatches(slip, row) : [];
    if (same.length > 0) {
      exact.push({ ...NO_TARGET, ...rowFacts(row), key: `row:${slip.no}:${row.id}`, kind: "row", at: [{ no: slip.no, lineIndexes: same }] });
      continue;
    }
    const nearby = slip.lines.flatMap((l, i) => (sameDayAndItem(l, row) ? [i] : []));
    if (nearby.length > 0) {
      near.push({ ...NO_TARGET, ...rowFacts(row), key: `near:${slip.no}:${row.id}`, kind: "near", at: [{ no: slip.no, lineIndexes: nearby }] });
    }
  }
  return [...slips, ...exact, ...near];
}

/**
 * Dòng nhập tay hoặc import đúng bằng tổng của các phiếu sắp ghi, có thể cộng thêm phiếu ở ảnh khác; null khi không phải.
 * `withSingleLines`: tính cả phiếu chỉ có một dòng bằng đúng dòng sổ, vốn đã có cảnh báo `row:` lúc ghi.
 */
export function summedRowDuplicate(slips: readonly ReviewedSlip[], row: LedgerRowForMatch, withSingleLines = false): DeliveryDuplicate | null {
  if (row.recorded !== null) return null;
  const own = slips.filter((s) => s.supplierId === row.supplierId && s.projectId === row.projectId).flatMap((slip) => {
    const lineIndexes = slip.lines.flatMap((l, i) => (sameDayAndItem(l, row) ? [i] : []));
    const qty = lineIndexes.reduce((sum, i) => sum + slip.lines[i].qty, 0);
    const alreadyExact = !withSingleLines && lineIndexes.length === 1 && qty === Number(row.qty);
    return lineIndexes.length === 0 || alreadyExact ? [] : [{ fileId: null, no: slip.no, slipNumber: slip.slipNumber, state: null, qty, lineIndexes }];
  });
  if (own.length === 0) return null;
  const nos = new Set(slips.map((s) => s.no));
  const others = (row.others ?? []).filter((o) => !o.ownNos.some((no) => nos.has(no)));
  const ways = waysToSum<SummedPart>([...own, ...others], Number(row.qty), (p) => p.state === null);
  const inWays = own.filter((s) => ways.some((way) => way.some((p) => p.state === null && p.no === s.no))).sort((a, b) => a.no - b.no);
  if (inWays.length === 0) return null;
  return {
    ...NO_TARGET, ...rowFacts(row), key: `sum:${row.id}:${inWays.map((s) => s.no).join(".")}`, kind: "sum",
    at: inWays.map(({ no, lineIndexes }) => ({ no, lineIndexes })),
    ways: ways.map((way) => way.map(({ fileId, no, slipNumber, state, qty }) => ({ fileId, no, slipNumber, state, qty }))),
  };
}

const contentKey = (l: ReviewedSlip["lines"][number]) => `${l.date}|${l.itemId}|${l.qty}`;

/** Các dòng của `slip` có trong `other`. */
function sharedLines(slip: ReviewedSlip, other: ReviewedSlip): number[] {
  const keys = new Set(other.lines.map(contentKey));
  return slip.lines.flatMap((l, i) => (keys.has(contentKey(l)) ? [i] : []));
}

/**
 * Hai phiếu của cùng ảnh có thể là một lần giao chép hai lần (phiếu nhỏ nằm trọn trong phiếu lớn), hoặc bảng kê và phiếu
 * lẻ của nó (chỉ cần chung một dòng: dòng khác có thể đã bị bỏ hay đọc sai).
 */
function pairDuplicate(a: ReviewedSlip, b: ReviewedSlip, withStatement: boolean): DeliveryDuplicate | null {
  if (a.supplierId !== b.supplierId) return null;
  const match = numberMatch(a, b);
  const [inA, inB] = [sharedLines(a, b), sharedLines(b, a)];
  const contained = match === "unknown" && (inA.length === a.lines.length || inB.length === b.lines.length);
  const sameContent = a.projectId === b.projectId && (contained || (withStatement && inA.length > 0));
  if (match !== "same" && !sameContent) return null;
  return { ...NO_TARGET, key: `pair:${a.no}:${b.no}`, kind: "pair", at: [{ no: a.no, lineIndexes: inA }, { no: b.no, lineIndexes: inB }] };
}

/**
 * Cảnh báo trùng của mọi phiếu sẽ ghi. `rows` là dòng còn sống; dòng của NCC khác được bỏ qua. `separate`: các cặp phiếu chủ
 * đã xác nhận là hai lần giao khác nhau (`separateKey`), không báo lại.
 */
export function matchDeliveryDuplicates(
  slips: readonly ReviewedSlip[], rows: readonly LedgerRowForMatch[], separate: ReadonlySet<string> = NONE,
): DeliveryDuplicate[] {
  const ordered = [...slips].sort((a, b) => a.no - b.no);
  const statements = statementNos(slips, rows);
  const pairs = ordered.flatMap((a, i) => ordered.slice(i + 1).flatMap((b) => pairDuplicate(a, b, statements.has(a.no) || statements.has(b.no)) ?? []));
  const summed = rows.flatMap((row) => summedRowDuplicate(ordered, row) ?? []);
  return [...pairs, ...summed, ...ordered.flatMap((slip) => ledgerDuplicates(slip, statements.has(slip.no), rows.filter((r) => r.supplierId === slip.supplierId), separate))];
}
