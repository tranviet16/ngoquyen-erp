/**
 * Hai việc sửa một lần cho cả ảnh trên trang duyệt phiếu giao hàng:
 *   - chọn vật tư cho một dòng (`pickItem`): các dòng còn trống cùng tên in, cùng NCC ở mọi phiếu của ảnh nhận theo;
 *   - đổi NCC của một hay nhiều phiếu (`switchSupplier`).
 *
 * Dòng nhận theo nhớ dòng gốc (`itemFrom`): sửa hay xóa trống dòng gốc thì nó đổi theo, nên chọn nhầm chỉ phải sửa một
 * chỗ. Dòng người duyệt tự chọn và dòng hệ thống đã điền sẵn không bao giờ bị thay; chọn vật tư khác ở một dòng ngoại lệ
 * không kéo các dòng đang theo dòng gốc.
 *
 * Module thuần, dùng được ở client và server.
 */

import { itemNameKey } from "./delivery-draft";
import { fitsSupplier } from "./delivery-item-suggest";
import { applyQuotePrice } from "./delivery-quote-prefill";
import {
  changeSupplier, quotesOf, updateLine, withSlips, type ReviewCatalog, type ReviewState, type SlipLine, type SlipState,
} from "./delivery-slip-state";

/** Một dòng người duyệt đã tự chọn vật tư. */
interface PickedLine {
  no: number;
  readNo: number;
  supplierId: number | null;
  /** Tên in đã chuẩn hóa. */
  key: string;
  itemId: number | null;
}

const pickedLine = (slip: SlipState, line: SlipLine): PickedLine =>
  ({ no: slip.read.no, readNo: line.readNo, supplierId: slip.supplierId, key: itemNameKey(line.printedName), itemId: line.itemId });

/** Dòng trống mà chưa ai đụng tới (dòng người duyệt tự xóa trống thì để yên). */
const isUntouchedEmpty = (line: SlipLine) => line.itemId === null && !line.itemFrom;
const follows = ({ itemFrom }: SlipLine, picked: PickedLine) =>
  typeof itemFrom === "object" && itemFrom !== null && itemFrom.no === picked.no && itemFrom.readNo === picked.readNo;

/** Dòng gốc cho một dòng, `sameName` nhận các dòng gốc cùng NCC và cùng tên in với nó; null thì dòng giữ nguyên. */
type SourceOf = (line: SlipLine, sameName: (p: PickedLine) => boolean, slip: SlipState) => PickedLine | null;

function followPicks(slips: readonly SlipState[], catalog: ReviewCatalog, sourceOf: SourceOf): SlipState[] {
  return slips.map((slip) => {
    const quotes = quotesOf(slip, catalog);
    const lines = slip.lines.map((line) => {
      const key = itemNameKey(line.printedName);
      const source = sourceOf(line, (p) => key !== "" && p.key === key && p.supplierId === slip.supplierId, slip);
      if (!source) return line;
      const itemFrom = source.itemId === null ? null : { no: source.no, readNo: source.readNo };
      return applyQuotePrice({ ...line, itemId: source.itemId, itemFrom, unitConfirmed: false }, quotes);
    });
    return lines.some((l, i) => l !== slip.lines[i]) ? { ...slip, lines } : slip;
  });
}

/** Người duyệt chọn (hoặc xóa trống) vật tư của dòng `index` ở phiếu `no`. */
export function pickItem(state: ReviewState, no: number, index: number, itemId: number | null, catalog: ReviewCatalog): ReviewState {
  const slips = state.slips.map((s) => (s.read.no === no ? updateLine(s, index, { itemId }, catalog) : s));
  const slip = slips.find((s) => s.read.no === no);
  if (!slip?.lines[index]) return state;
  const picked = pickedLine(slip, slip.lines[index]);
  return withSlips(state, followPicks(slips, catalog, (line, sameName) =>
    (sameName(picked) && (follows(line, picked) || (picked.itemId !== null && isUntouchedEmpty(line))) ? picked : null)));
}

/** Số dòng khác dòng `index` của phiếu `no` vừa đổi vật tư: phần lớn nằm ở thẻ khác, ngoài màn hình, nên phải báo. */
export const followerCount = (before: ReviewState, after: ReviewState, no: number, index: number): number =>
  after.slips.reduce((sum, slip, s) =>
    sum + slip.lines.filter((l, i) => l.itemId !== before.slips[s].lines[i].itemId && !(slip.read.no === no && i === index)).length, 0);

/**
 * Đổi NCC của các phiếu `nos`. Vật tư điền sẵn và vật tư nhận theo của các phiếu đó được xét lại theo NCC mới; dòng còn
 * trống thì nhận theo lựa chọn đã có cho cùng tên in ở phiếu của NCC mới. Chỉ các phiếu vừa đổi NCC được điền, và chỉ khi
 * mọi lựa chọn đã có là một vật tư: đã có dòng ngoại lệ thì không đoán được phiếu này theo bên nào. Lựa chọn từ lúc phiếu
 * còn ở NCC cũ chỉ được tính khi hợp với NCC mới.
 */
export function switchSupplier(state: ReviewState, nos: readonly number[], supplierId: number | null, catalog: ReviewCatalog): ReviewState {
  const moved = new Set(state.slips.filter((s) => nos.includes(s.read.no) && s.supplierId !== supplierId).map((s) => s.read.no));
  if (moved.size === 0) return state;
  const slips = state.slips.map((s) => (moved.has(s.read.no) ? changeSupplier(s, supplierId, catalog) : s));
  const picks = slips.flatMap((s) => s.lines.flatMap((l) => {
    if (l.itemFrom !== "reviewer" || l.itemId === null) return [];
    return !moved.has(s.read.no) || fitsSupplier(l.printedName, l.itemId, catalog.itemIndex, quotesOf(s, catalog)) ? [pickedLine(s, l)] : [];
  }));
  return withSlips(state, followPicks(slips, catalog, (line, sameName, slip) => {
    if (!moved.has(slip.read.no) || !isUntouchedEmpty(line)) return null;
    const [first, ...rest] = picks.filter(sameName);
    return first && rest.every((p) => p.itemId === first.itemId) ? first : null;
  }));
}
