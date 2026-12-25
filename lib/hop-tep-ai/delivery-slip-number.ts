/**
 * So hai số phiếu như viết trên giấy, để biết hai ảnh có phải cùng một phiếu không. Cùng một số được viết nhiều kiểu
 * ("Số 0071", "PXK 0071", "Quyển 05 số 0071"), nên so theo từng cụm số và bỏ các chữ nhãn.
 *
 * Nhận nhầm "same" chỉ tốn một lần tick; nhận nhầm "different" có thể ghi một phiếu hai lần. Vì vậy quy tắc nghiêng
 * về "same", và trả "unknown" (nội dung phiếu quyết định) khi số không đủ rõ để kết luận.
 *
 * Hàm thuần, dùng được ở client và server.
 */

import { normalizeRecordName } from "@/lib/master-data/name-match";

export type SlipNumberMatch = "same" | "different" | "unknown";

/** Chữ nhãn in quanh số phiếu, không phân biệt phiếu này với phiếu khác. */
const LABEL_WORDS: ReadonlySet<string> = new Set([
  "so", "phieu", "no", "n", "ma", "quyen", "xuat", "nhap", "kho", "giao", "hang", "seri", "ky", "hieu",
]);

/** Số phiếu đã tách, để so một phiếu với nhiều phiếu mà chỉ tách một lần. */
export interface NumberParts {
  /** Cụm số đã bỏ số 0 đầu ("0071" → "71"). */
  digits: string[];
  /** Mọi chữ số viết liền, giữ số 0 đầu. */
  joined: string;
  /** Các chữ còn lại sau khi bỏ nhãn. */
  letters: string;
  /** Một chữ cái đứng sau cụm số cuối ("0071A"); null khi không có. */
  trailingLetter: string | null;
}

export function slipNumberParts(raw: string | null): NumberParts {
  const tokens = (normalizeRecordName(raw ?? "").match(/[a-z]+|\d+/g) ?? []).filter((t) => !LABEL_WORDS.has(t));
  const runs = tokens.filter((t) => /^\d/.test(t));
  const last = tokens.at(-1);
  return {
    digits: runs.map((r) => r.replace(/^0+(?=\d)/, "")),
    joined: runs.join(""),
    letters: tokens.filter((t) => !/^\d/.test(t)).join(""),
    trailingLetter: runs.length > 0 && last !== undefined && /^[a-z]$/.test(last) ? last : null,
  };
}

const equalRuns = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((r, i) => r === b[i]);

/** `short` nằm liền nhau trong `long` ("71" trong "quyển 5 số 71/2026"). */
const runsInside = (short: readonly string[], long: readonly string[]) =>
  long.some((_, i) => i + short.length <= long.length && equalRuns(short, long.slice(i, i + short.length)));

/** Có cụm số chung nhưng lệch chỗ cả khi đếm từ đầu lẫn từ cuối ("quyển 5 số 71" và "71/2026"): mỗi bên thiếu một phần khác. */
const sharesShiftedRun = (a: readonly string[], b: readonly string[]) =>
  a.some((r, i) => b.some((s, j) => r === s && i !== j && a.length - i !== b.length - j));

/** So hai dãy cụm số: cùng số khi bằng nhau, đảo thứ tự ("số 71 quyển 5"), hoặc một bên thiếu quyển / năm. */
function compareRuns(a: readonly string[], b: readonly string[]): SlipNumberMatch {
  if (equalRuns([...a].sort(), [...b].sort()) || runsInside(a, b) || runsInside(b, a)) return "same";
  return sharesShiftedRun(a, b) ? "unknown" : "different";
}

export const compareSlipNumbers = (a: string | null, b: string | null): SlipNumberMatch => compareNumberParts(slipNumberParts(a), slipNumberParts(b));

export function compareNumberParts(x: NumberParts, y: NumberParts): SlipNumberMatch {
  if (x.digits.length === 0 || y.digits.length === 0) return "unknown";
  // "0071234" và "0071 234": có thể chỉ là khoảng trắng đọc thừa.
  const runs = compareRuns(x.digits, y.digits);
  if (runs !== "same") return x.joined === y.joined ? "unknown" : runs;
  if (x.trailingLetter && y.trailingLetter && x.trailingLetter !== y.trailingLetter) return "different";
  return x.letters === y.letters || x.letters === "" || y.letters === "" ? "same" : "unknown";
}

/**
 * Cùng số mà không phải suy đoán: đúng từng cụm số theo đúng thứ tự, không bên nào thiếu quyển hay năm. Dùng khi kết luận
 * "same" sai cũng gây hại, không chỉ tốn một lần tick.
 */
export const identicalNumberParts = (a: NumberParts, b: NumberParts): boolean => compareNumberParts(a, b) === "same" && equalRuns(a.digits, b.digits);

/**
 * AI nghi ngờ số phiếu và người duyệt để nguyên cách đọc đó. Sửa số (hoặc xóa trống) nghĩa là đã xem giấy, nên không
 * còn nghi ngờ.
 */
export function isNumberDoubted(doubts: readonly { field: string }[], read: string | null, current: string | null): boolean {
  return doubts.some((d) => d.field === "slipNumber") && (read ?? "").trim() === (current ?? "").trim();
}

/** Số phiếu trong câu chữ của trang: "số 0071", hoặc "không có số". */
export const slipNumberText = (slipNumber: string | null): string => (slipNumber ? `số ${slipNumber}` : "không có số");
