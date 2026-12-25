/**
 * Mức «chắc chắn» của phép so trùng: hai phiếu là hai bản chụp của cùng một tờ, không cần người nhìn. Đủ mọi điều sau:
 *   - cùng số phiếu, đúng từng cụm số, và AI không nghi ngờ số ở bên nào;
 *   - cùng các cặp (ngày, số lượng), không thừa không thiếu dòng nào;
 *   - không bên nào là bảng kê;
 *   - cùng NCC (nơi gọi kiểm: lúc ghi đã có NCC được chọn, lúc rà soát thì còn phải so tên in).
 * Tên hàng không xét: chữ viết tay bị đọc khác nhau giữa hai ảnh, còn vật tư là do người duyệt chọn.
 *
 * Lúc ghi, phiếu chắc chắn là bản chụp lại của phiếu **đã ghi** ở tệp khác thì được giữ lại chờ rà soát thay vì ghi lần
 * hai. Trang duyệt và server gọi cùng hàm này; server quyết định.
 *
 * Module thuần, dùng được ở client và server.
 */

import { groupByRecorded, separateKey, statementNos, type LedgerRowForMatch, type RecordedSlipRef, type ReviewedSlip } from "./delivery-duplicate-match";
import { identicalNumberParts, slipNumberParts, type NumberParts } from "./delivery-slip-number";
import type { ListedLine } from "./delivery-statement";

/** Phần của một phiếu mà mức chắc chắn xét tới. */
export interface PaperReading {
  number: NumberParts;
  /** AI nghi ngờ số phiếu và chưa ai xác nhận. */
  doubted: boolean;
  statement: boolean;
  lines: readonly ListedLine[];
}

function sameDatedQuantities(a: readonly ListedLine[], b: readonly ListedLine[]): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  if ([...a, ...b].some((l) => l.date === "" || !Number.isFinite(l.qty))) return false;
  const keys = (lines: readonly ListedLine[]) => lines.map((l) => `${l.date}|${l.qty}`).sort();
  const [x, y] = [keys(a), keys(b)];
  return x.every((key, i) => key === y[i]);
}

export const certainlySamePaper = (a: PaperReading, b: PaperReading): boolean =>
  !a.doubted && !b.doubted && !a.statement && !b.statement && identicalNumberParts(a.number, b.number) && sameDatedQuantities(a.lines, b.lines);

/**
 * Với mỗi phiếu đang duyệt chắc chắn là bản chụp lại: phiếu đã ghi của nó (tệp có id nhỏ nhất nếu có nhiều). `separate` là
 * các cặp chủ đã xác nhận là hai phiếu khác nhau.
 */
export function certainRecordedCopies(
  slips: readonly ReviewedSlip[], rows: readonly LedgerRowForMatch[], separate: ReadonlySet<string>,
): ReadonlyMap<number, RecordedSlipRef> {
  const statements = statementNos(slips, rows);
  const copies = new Map<number, RecordedSlipRef>();
  for (const slip of slips) {
    const own: PaperReading = { number: slipNumberParts(slip.slipNumber), doubted: slip.numberDoubted, statement: statements.has(slip.no), lines: slip.lines };
    const found = [...groupByRecorded(rows.filter((r) => r.supplierId === slip.supplierId)).values()]
      .filter(({ recorded, rows: live }) => live.length === recorded.liveLines && !separate.has(separateKey(slip.no, recorded)))
      .filter(({ recorded, rows: live }) => certainlySamePaper(own, {
        number: slipNumberParts(recorded.slipNumber), doubted: recorded.numberDoubted, statement: recorded.statement,
        lines: live.map((r) => ({ date: r.date, qty: Number(r.qty) })),
      }))
      .map(({ recorded }) => recorded)
      .sort((a, b) => a.fileId - b.fileId || a.no - b.no);
    if (found.length > 0) copies.set(slip.no, found[0]);
  }
  return copies;
}
