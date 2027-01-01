/**
 * Mặt hàng thuế: kế toán ghi thuế của hóa đơn vào nợ thực tế bằng một phiếu ngày có mặt hàng «Thuế GTGT». Phiếu đó đi vào
 * sổ như lấy hàng, nên chỗ nào cần biết "đã ghi thuế chưa" hoặc "tiền hàng chưa thuế" phải nhận ra nó theo tên.
 *
 * So tên còn dấu: bỏ dấu thì «Thuê máy xúc» cũng thành thuế. Module thuần, dùng ở cả client và server.
 */

const STARTS_WITH_TAX = /^thuế(?!\p{L})/u;
const VAT_WORD = /(?<![\p{L}\p{N}])vat(?![\p{L}\p{N}])/u;

/** Tên mặt hàng là thuế: bắt đầu bằng «thuế», có «GTGT», hoặc có «VAT» đứng riêng. */
export function isTaxItemName(name: string | null | undefined): boolean {
  if (!name) return false;
  const s = name.normalize("NFC").trim().toLowerCase();
  return STARTS_WITH_TAX.test(s) || s.includes("gtgt") || VAT_WORD.test(s);
}

interface ItemNameReader {
  item: { findMany(args: { select: { id: true; name: true } }): PromiseLike<{ id: number; name: string }[]> };
}

/** Id mọi mặt hàng thuế trong danh mục, kể cả mặt hàng đã xóa (phiếu cũ vẫn trỏ tới). */
export async function loadTaxItemIds(client: ItemNameReader): Promise<number[]> {
  const items = await client.item.findMany({ select: { id: true, name: true } });
  return items.filter((i) => isTaxItemName(i.name)).map((i) => i.id);
}
