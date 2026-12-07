/**
 * Giải mã chữ TCVN3 (bảng mã ABC, font .VnTime / .VnTimeH) sang Unicode. Phần mềm kế toán của công ty xuất sổ
 * (sổ tiền gửi ngân hàng, sổ chi tiết tài khoản) bằng bảng mã này: chữ tiếng Việt nằm trong các byte 0x80–0xFF
 * và hiện ra như "Sæ tiÒn göi Ng©n hµng".
 *
 * Bảng 1:1 gồm 74 ký tự: 67 chữ thường có dấu (font .VnTimeH dùng cùng mã cho chữ hoa) và 7 chữ hoa riêng
 * `ĂÂĐÊÔƠƯ`. Ký tự ngoài bảng giữ nguyên. Lưu ý `U+00AD` (soft hyphen) là chữ `ư`.
 *
 * Module thuần: không import gì.
 */

const TCVN3_CODES = "¸µ¶·¹¨¾»¼½Æ©ÊÇÈÉË®ÐÌÎÏÑªÕÒÓÔÖÝ×ØÜÞãßáâä«èåæçé¬íêëìîóïñòô­øõö÷ùýúûüþ¡¢§£¤¥¦";
const UNICODE_LETTERS = "áàảãạăắằẳẵặâấầẩẫậđéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵĂÂĐÊÔƠƯ";

/** Mã TCVN3 → chữ Unicode (74 cặp). */
export const TCVN3_TO_UNICODE: ReadonlyMap<string, string> = new Map(
  [...TCVN3_CODES].map((code, i) => [code, [...UNICODE_LETTERS][i]] as const),
);

/** Chữ tiếng Việt có sẵn trong Latin-1: xuất hiện cả trong chữ Unicode đúng, nên không bao giờ là dấu vết TCVN3. */
const VIETNAMESE_LATIN1 = new Set("àáâãèéêìíòóôõùúýÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝ");

/**
 * Ký tự chỉ chữ TCVN3 mới sinh ra: mọi ký tự U+0080–U+00FF (gồm ký tự điều khiển C1 và U+00AD) trừ các chữ tiếng
 * Việt Latin-1 và khoảng trắng không ngắt U+00A0 (bản xuất Unicode hay có). Chữ đúng như á, ô, ê không bao giờ
 * thuộc tập này.
 */
export const TCVN3_RESIDUE: ReadonlySet<string> = new Set(
  Array.from({ length: 0x80 }, (_, i) => String.fromCharCode(0x80 + i)).filter((c) => c !== " " && !VIETNAMESE_LATIN1.has(c)),
);

export function decodeTcvn3(s: string): string {
  let out = "";
  for (const c of s) out += TCVN3_TO_UNICODE.get(c) ?? c;
  return out;
}

/** Số ký tự của `s` thuộc `TCVN3_RESIDUE`. */
export function countResidue(s: string): number {
  let n = 0;
  for (const c of s) if (TCVN3_RESIDUE.has(c)) n++;
  return n;
}

/** Số mã TCVN3 có trong bảng mà không phải chữ Unicode hợp lệ (bằng chứng chữ là TCVN3). */
export function countTcvn3Codes(s: string): number {
  let n = 0;
  for (const c of s) if (TCVN3_RESIDUE.has(c) && TCVN3_TO_UNICODE.has(c)) n++;
  return n;
}

/** Số chữ tiếng Việt chỉ có ở Unicode (ngoài Latin-1: ă, đ, ơ, ư, ạ…ỹ) — chữ TCVN3 không bao giờ có. */
export function countVietnameseUnicode(s: string): number {
  let n = 0;
  for (const c of s) {
    const code = c.codePointAt(0)!;
    if (code === 0x102 || code === 0x103 || code === 0x110 || code === 0x111 || code === 0x128 || code === 0x129
      || code === 0x168 || code === 0x169 || code === 0x1a0 || code === 0x1a1 || code === 0x1af || code === 0x1b0
      || (code >= 0x1ea0 && code <= 0x1ef9)) n++;
  }
  return n;
}
