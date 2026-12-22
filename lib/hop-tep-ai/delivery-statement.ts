/**
 * Nhận ra bảng kê: chứng từ liệt kê nhiều lần giao đã có phiếu riêng, nên số của nó luôn khác số các phiếu đó và phải so
 * trùng theo nội dung. Hai dấu hiệu: có từ hai ngày trở lên, hoặc chứa trọn ít nhất hai chứng từ khác (bảng kê của một
 * ngày).
 *
 * Xét cả các dòng **như in trên giấy**: cảnh báo trùng bảo người duyệt bỏ các dòng đã có trong sổ, và một bảng kê bị bỏ
 * bớt dòng vẫn là bảng kê — các dòng còn lại của nó vẫn có thể trùng.
 *
 * Module thuần, dùng được ở client và server.
 */

export interface ListedLine {
  /** Ngày ISO; "" khi không đọc được. */
  date: string;
  qty: number;
}

const severalDays = (lines: readonly ListedLine[]) => new Set(lines.map((l) => l.date).filter(Boolean)).size > 1;

function countByLine(lines: readonly ListedLine[]): Map<string, number> {
  const counts = new Map<string, number>();
  // Không so vật tư: dòng in trên giấy chỉ có tên, chưa gán danh mục.
  for (const l of lines) {
    const key = `${l.date}|${l.qty}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * Chứa trọn hai chứng từ khác nhau, mỗi chứng từ ở những dòng riêng. Đếm số lần: ba chuyến cát cùng khối lượng trong một
 * ngày là ba phiếu, phiếu thứ ba không phải bảng kê của hai phiếu đầu.
 */
function listsTwoDocuments(lines: readonly ListedLine[], documents: readonly (readonly ListedLine[])[]): boolean {
  const available = countByLine(lines);
  const contains = (doc: readonly ListedLine[]) => [...countByLine(doc)].every(([key, count]) => (available.get(key) ?? 0) >= count);
  const inside = documents.filter((d) => d.length > 0 && contains(d));
  return inside.some((a, i) => inside.slice(i + 1).some((b) => contains([...a, ...b])));
}

/** `documents`: dòng của từng chứng từ khác cùng NCC, công trình. */
export function isStatement(
  slip: { lines: readonly ListedLine[]; printed: readonly ListedLine[] }, documents: readonly (readonly ListedLine[])[],
): boolean {
  return [slip.printed, slip.lines].some((lines) => severalDays(lines) || listsTwoDocuments(lines, documents));
}
