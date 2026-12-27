/**
 * Đổi ngày trên trang duyệt phiếu giao hàng: ngày của phiếu, ngày của từng dòng, và dùng ngày AI đọc mà chưa chắc.
 *
 *   - Dòng không có ngày riêng đi theo ngày của phiếu.
 *   - Dòng in "dd/mm" lấy năm của phiếu: chọn lại năm của phiếu thì ngày các dòng đó đổi theo, trừ dòng người duyệt đã
 *     sửa. Nếu không, năm AI đọc sai ở đầu phiếu sẽ còn nằm lại ở các dòng.
 *
 * Module thuần, dùng được ở client và server.
 */

import { isIsoDate, parseLineDate } from "./delivery-draft";
import { applyQuotePrice } from "./delivery-quote-prefill";
import { isoOrNull } from "./delivery-slip-set";
import { quotesOf, updateLine, type ReviewCatalog, type SlipLine, type SlipState } from "./delivery-slip-state";

const yearOf = (iso: string) => iso.slice(0, 4);

/** Số thứ tự dòng in ngày mà dòng `readNo` theo: chính nó, hoặc dòng gần nhất phía trên có in (bảng kê chỉ in ngày ở dòng đầu của mỗi ngày). */
function datedLineOf({ read }: SlipState, readNo: number): number | null {
  for (let no = readNo; no >= 1; no--) if (read.lines[no - 1].dateText !== null) return no;
  return null;
}

/** Ngày của một dòng có ngày in, sau khi ngày phiếu đổi thành `date`. */
function lineDateWithYearOf(slip: SlipState, line: SlipLine, date: string): string {
  const source = datedLineOf(slip, line.readNo);
  if (source === null || line.date === "" || !isIsoDate(date)) return line.date;
  const printed = slip.read.lines[source - 1].dateText;
  const unedited = [
    slip.read.lines[line.readNo - 1].date, slip.read.suggestedLineDates[source], isoOrNull(parseLineDate(printed, yearOf(slip.date))),
  ].includes(line.date);
  return (unedited && isoOrNull(parseLineDate(printed, yearOf(date)))) || line.date;
}

/** Ngày của chứng từ là ngày mặc định của các dòng chưa có ngày riêng, và là năm của các dòng chỉ in ngày, tháng. */
export function changeDate(slip: SlipState, date: string, catalog: ReviewCatalog): SlipState {
  const quotes = quotesOf(slip, catalog);
  return {
    ...slip, date,
    lines: slip.lines.map((l) => {
      const next = l.followsSlipDate ? date : lineDateWithYearOf(slip, l, date);
      return next === l.date ? l : applyQuotePrice({ ...l, date: next }, quotes);
    }),
  };
}

/** Dùng ngày AI đọc mà chưa chắc cho ngày của phiếu. */
export const acceptSlipDate = (slip: SlipState, catalog: ReviewCatalog): SlipState =>
  slip.read.suggestedDate === null ? slip : changeDate(slip, slip.read.suggestedDate, catalog);

/** Ngày AI đọc mà chưa chắc của một dòng, theo năm của ngày phiếu đang chọn; null khi dòng không có. */
export function suggestedLineDate(slip: SlipState, line: SlipLine): string | null {
  const read = slip.read.suggestedLineDates[line.readNo];
  if (read === undefined) return null;
  return (isIsoDate(slip.date) && isoOrNull(parseLineDate(line.dateText, yearOf(slip.date)))) || read;
}

/** Phiếu khi mọi ô ngày còn trống đã dùng ngày AI đọc mà chưa chắc, nếu có: như người duyệt bấm nhận hết các ngày đó. */
export function withSuggestedDates(slip: SlipState, catalog: ReviewCatalog): SlipState {
  let next = slip.date === "" ? acceptSlipDate(slip, catalog) : slip;
  for (let i = 0; i < next.lines.length; i++) if (next.lines[i].date === "") next = acceptLineDate(next, i, catalog);
  return next;
}

/** Dùng ngày đó cho dòng `index` và các dòng trống ngay dưới (bảng kê chỉ in ngày ở dòng đầu của mỗi ngày). */
export function acceptLineDate(slip: SlipState, index: number, catalog: ReviewCatalog): SlipState {
  const date = suggestedLineDate(slip, slip.lines[index]);
  if (date === null) return slip;
  let next = updateLine(slip, index, { date, followsSlipDate: false }, catalog);
  for (let i = index + 1; i < slip.lines.length && slip.lines[i].date === "" && slip.lines[i].dateText === null; i++) {
    next = updateLine(next, i, { date, followsSlipDate: false }, catalog);
  }
  return next;
}
