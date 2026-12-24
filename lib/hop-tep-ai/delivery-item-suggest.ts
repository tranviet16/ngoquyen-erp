/**
 * Vật tư điền sẵn cho một dòng của phiếu giao hàng, xét theo NCC trên phiếu.
 *
 * Tên in trùng đúng một vật tư chưa đủ để điền: giấy hay viết tắt, nên "Cát xây" trên phiếu có thể là loại "Cát xây" mà
 * NCC này không hề báo giá, trong khi NCC đang báo giá "Cát xây loại 1". Điền nhầm thì dòng được ghi không có giá và
 * không vào công nợ. Vì vậy vật tư trùng tên chỉ được điền khi NCC có báo giá cho nó, hoặc NCC không có báo giá cho vật
 * tư nào tên gần giống. Còn lại thì để trống và đưa các vật tư đó ra cho người duyệt bấm chọn.
 *
 * Module thuần, dùng được ở client và server.
 */

import { itemNameKey, type CatalogItem, type DraftLine } from "./delivery-draft";
import { applyQuotePrice, type SlipQuote } from "./delivery-quote-prefill";

/** Danh mục vật tư kèm tên đã chuẩn hóa, dựng một lần vì mỗi lần vẽ trang phải so mọi dòng với cả danh mục. */
export interface ItemIndex {
  byId: ReadonlyMap<number, CatalogItem>;
  keys: ReadonlyMap<number, string>;
}

export function indexItems(items: readonly CatalogItem[]): ItemIndex {
  return { byId: new Map(items.map((i) => [i.id, i])), keys: new Map(items.map((i) => [i.id, itemNameKey(i.name)])) };
}

export interface ItemChoice {
  item: CatalogItem;
  /** NCC trên phiếu đang có báo giá cho vật tư này. */
  quoted: boolean;
}

export interface ItemSuggestion {
  /** Vật tư đủ chắc để điền sẵn. */
  itemId: number | null;
  /** Các vật tư để bấm chọn khi dòng còn trống, vật tư NCC đang báo giá đứng trước. */
  choices: ItemChoice[];
}

/** Đủ để chọn nhanh; nhiều hơn thì ô tìm vật tư tiện hơn. */
const MAX_NEAR_CHOICES = 4;

const wordsOf = (key: string) => new Set(key.split(/[\s()+,;:–-]+/).filter(Boolean));
const allIn = (words: ReadonlySet<string>, others: ReadonlySet<string>) => words.size > 0 && [...words].every((w) => others.has(w));

/** Mọi từ của tên này nằm trong tên kia: "cát xây" và "cát xây loại 1". */
function nearNames(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  return allIn(x, y) || allIn(y, x);
}

export function suggestForSupplier(printedName: string, index: ItemIndex, quotes: readonly Pick<SlipQuote, "itemId">[]): ItemSuggestion {
  const key = itemNameKey(printedName);
  if (!key) return { itemId: null, choices: [] };
  const quoted = new Set(quotes.map((q) => q.itemId));
  const same = [...index.keys].flatMap(([id, itemKey]) => (itemKey === key ? [id] : []));
  const near = [...quoted].filter((id) => !same.includes(id) && nearNames(key, index.keys.get(id) ?? ""));
  return {
    itemId: same.length === 1 && (quoted.has(same[0]) || near.length === 0) ? same[0] : null,
    choices: [...near.slice(0, MAX_NEAR_CHOICES), ...same].flatMap((id) => {
      const item = index.byId.get(id);
      return item ? [{ item, quoted: quoted.has(id) }] : [];
    }).sort((a, b) => Number(b.quoted) - Number(a.quoted)),
  };
}

/** Vật tư đã chọn khi phiếu còn ở NCC khác có hợp với NCC này không: NCC báo giá nó, hoặc không báo giá vật tư nào tên gần giống. */
export const fitsSupplier = (printedName: string, itemId: number, index: ItemIndex, quotes: readonly Pick<SlipQuote, "itemId">[]): boolean =>
  quotes.some((q) => q.itemId === itemId) || suggestForSupplier(printedName, index, quotes).choices.every((c) => !c.quoted);

/**
 * Vật tư và giá điền sẵn của một dòng theo NCC trên phiếu. Vật tư người duyệt tự chọn giữ nguyên; vật tư điền sẵn hay
 * nhận theo dòng khác thì xét lại, vì lựa chọn cho NCC này chưa chắc đúng với NCC khác.
 */
export function prefillForSupplier<L extends DraftLine>(line: L, index: ItemIndex, quotes: readonly SlipQuote[]): L {
  if (line.itemFrom === "reviewer") return applyQuotePrice(line, quotes);
  const { itemId } = suggestForSupplier(line.printedName, index, quotes);
  const changed = itemId !== line.itemId || !!line.itemFrom;
  return applyQuotePrice(changed ? { ...line, itemId, itemFrom: null, unitConfirmed: itemId === line.itemId && line.unitConfirmed } : line, quotes);
}
