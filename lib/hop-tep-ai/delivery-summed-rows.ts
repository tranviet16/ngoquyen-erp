/**
 * Dòng sổ nhập tay gộp: người nhập thường ghi cả một phiếu nhiều chuyến, hoặc các phiếu của cả ngày, thành **một dòng**. Từng
 * dòng của phiếu không bằng dòng đó nên phép so từng dòng (`row:` ở `delivery-duplicate-match.ts`) không thấy. Ở đây so tổng:
 * phần của các tờ phiếu cùng NCC, công trình, ngày và vật tư cộng lại có đúng bằng dòng sổ không.
 *
 * Tờ phiếu góp vào tổng có thể nằm ở ảnh khác, đang chờ hay đã bị bỏ qua: bỏ qua phiếu thứ nhất vì đã nhập gộp thì phiếu thứ
 * hai vẫn phải được báo. Mỗi tờ chỉ tính một lần dù chụp nhiều ảnh.
 *
 * Chỉ để báo, không tự bỏ phiếu nào: hai phiếu khác nhau cũng có thể tình cờ cộng đúng bằng một dòng.
 *
 * Module thuần, dùng được ở client và server.
 */

import { similarNames, type OtherSlipState } from "./delivery-cross-file-match";
import { formatPlain } from "./delivery-draft";
import { KEEP_RANK, prepare, slipKey, type PoolSlip } from "./delivery-duplicate-resolve";
import type { DuplicateReview } from "./delivery-duplicate-groups";

/** Các phiếu của Hộp tệp AI cùng quan hệ giữa chúng. */
export interface SharePool {
  slips: readonly PoolSlip[];
  review: Pick<DuplicateReview, "relatives"> & { settled: Pick<DuplicateReview["settled"], "paperOf"> };
}

/** Chỗ của một dòng sổ: phiếu phải cùng NCC, công trình, ngày và mặt hàng mới góp vào tổng. */
export interface RowPlace {
  supplierId: number;
  projectId: number | null;
  date: string;
  itemName: string;
}

/** Một tờ phiếu ở chỗ của dòng sổ. */
export interface PaperShare {
  /** Mọi bản chụp của tờ; bản đã vào sổ, rồi tới bản đã duyệt, đứng đầu. */
  copies: PoolSlip[];
  qty: number;
}

/** Một tờ phiếu ngoài các phiếu sắp ghi, gửi kèm dòng sổ xuống trang duyệt. */
export interface OtherShare {
  /** null: phiếu của chính ảnh đang duyệt. */
  fileId: number | null;
  no: number;
  slipNumber: string | null;
  state: OtherSlipState;
  qty: number;
  /** Các phiếu của ảnh đang duyệt là bản chụp của tờ này: phiếu đó sắp được ghi thì tờ này đã được tính ở nó. */
  ownNos: number[];
}

/** Một phần trong một cách cộng: phiếu sắp ghi (`state` null) hoặc một tờ phiếu khác. */
export type SummedPart = Omit<OtherShare, "ownNos" | "state"> & { state: OtherSlipState | null };

/** Nhiều phần hơn từng này thì chỉ xét các phần đầu, để số cách cộng phải thử không bùng nổ. */
const MAX_PARTS = 12;
/** So số lượng theo đơn vị nhỏ nhất của cột (4 chữ số thập phân), để 0,1 + 0,2 bằng 0,3. */
const units = (qty: number): number => Math.round(qty * 10_000);

/**
 * Các cách cộng lại đúng bằng `total`: với từng phần thỏa `must`, những cách **ít phần nhất** có phần đó. Một phiếu 8 và hai
 * phiếu 4 đều có thể là dòng 8, nên phiếu nào cũng phải được nêu; phần đã được nêu thì không kể thêm cách ghép dài hơn của nó.
 */
export function waysToSum<T extends { qty: number }>(parts: readonly T[], total: number, must: (part: T) => boolean): T[][] {
  const target = units(total);
  const fits = parts.filter((p) => units(p.qty) > 0 && units(p.qty) <= target);
  const required = fits.filter(must).slice(0, MAX_PARTS);
  const usable = [...required, ...fits.filter((p) => !must(p))].slice(0, MAX_PARTS);
  const found: T[][] = [];
  const unplaced = new Set(required);
  for (let size = 1; size <= usable.length && unplaced.size > 0; size++) {
    const ways: T[][] = [];
    const pick = (from: number, left: number, chosen: T[]) => {
      if (chosen.length === size) {
        if (left === 0) ways.push(chosen);
        return;
      }
      // Phần bắt buộc đứng đầu danh sách, nên cách nào có phần bắt buộc thì phần đầu tiên của nó là phần bắt buộc.
      const end = chosen.length === 0 ? required.length : usable.length;
      for (let i = from; i < end; i++) if (units(usable[i].qty) <= left) pick(i + 1, left - units(usable[i].qty), [...chosen, usable[i]]);
    };
    pick(0, target, []);
    const added = ways.filter((way) => way.some((p) => unplaced.has(p)));
    found.push(...added);
    for (const p of added.flat()) unplaced.delete(p);
  }
  return found;
}

/**
 * Các tờ phiếu ở đúng chỗ của dòng sổ. Bảng kê không tính: nó liệt kê lại các phiếu lẻ, cộng vào là tính hai lần. Hai phiếu
 * là một tờ khi mọi bản của chúng giống nhau: một phiếu không số giống cả hai phiếu khác số thì hai phiếu kia vẫn là hai tờ.
 */
export function paperSharesAt(place: RowPlace, { slips, review }: SharePool): PaperShare[] {
  const samePaper = (a: PoolSlip, b: PoolSlip) =>
    [...(review.relatives.get(slipKey(a)) ?? []), ...review.settled.paperOf(a)].some((s) => slipKey(s) === slipKey(b));
  const papers: PaperShare[] = [];
  const near = slips.filter((s) => s.supplierId === place.supplierId && s.projectId === place.projectId);
  for (const slip of [...near].sort((a, b) => KEEP_RANK[b.state] - KEEP_RANK[a.state] || a.fileId - b.fileId || a.no - b.no)) {
    const { statement, lines } = prepare(slip).final;
    const here = lines.filter((l) => l.date === place.date && Number.isFinite(l.qty) && similarNames(l.name, place.itemName));
    if (statement || here.length === 0) continue;
    const paper = papers.find((p) => p.copies.every((copy) => samePaper(copy, slip)));
    if (paper) paper.copies.push(slip);
    else papers.push({ copies: [slip], qty: here.reduce((sum, l) => sum + l.qty, 0) });
  }
  return papers;
}

const numberOf = (s: PoolSlip): string | null => (s.recorded ? s.recorded.slipNumber : s.slipNumber);

/** Các tờ phiếu ở chỗ của dòng sổ, nhìn từ tệp đang duyệt `fileId`. */
export const otherSharesAt = (place: RowPlace, pool: SharePool, fileId: number): OtherShare[] =>
  paperSharesAt(place, pool).map(({ copies, qty }) => ({
    fileId: copies[0].fileId === fileId ? null : copies[0].fileId, no: copies[0].no, slipNumber: numberOf(copies[0]), state: copies[0].state, qty,
    ownNos: copies.filter((s) => s.fileId === fileId).map((s) => s.no),
  }));

export const partOf = ({ copies: [first], qty }: PaperShare): SummedPart => ({ fileId: first.fileId, no: first.no, slipNumber: numberOf(first), state: first.state, qty });

const STATE_TEXT: Record<OtherSlipState, string> = { recorded: "đã ghi sổ", held: "đang giữ lại", waiting: "đang chờ duyệt", skipped: "đã bỏ qua" };
/** Số cách cộng nêu trong một câu. */
const SHOWN_WAYS = 3;

/** `manySlips`: ảnh đang duyệt có nhiều phiếu, nên phiếu sắp ghi phải được gọi bằng số thứ tự. */
export function partName({ fileId, no, slipNumber, state }: SummedPart, manySlips: boolean): string {
  const number = slipNumber ? ` số ${slipNumber}` : "";
  if (state === null) return manySlips ? `phiếu ${no}${number}` : "phiếu này";
  if (fileId !== null) return `phiếu ${no}${number} của tệp #${fileId}, ${STATE_TEXT[state]}`;
  // Phiếu của ảnh đang duyệt mà không sắp ghi thì đang được người duyệt bỏ qua.
  return `phiếu ${no}${number} cùng ảnh, ${state === "waiting" ? "đang bỏ qua" : STATE_TEXT[state]}`;
}

/** "phiếu 1 số 0071 (4) + phiếu 2 của tệp #9, đang chờ duyệt (5); hoặc …". */
export function waysText(ways: readonly (readonly SummedPart[])[], manySlips: boolean): string {
  const texts = ways.slice(0, SHOWN_WAYS).map((way) => way.map((p) => `${partName(p, manySlips)} (${formatPlain(p.qty)})`).join(" + "));
  return [...texts, ...(ways.length > SHOWN_WAYS ? [`${ways.length - SHOWN_WAYS} cách cộng khác`] : [])].join("; hoặc ");
}
