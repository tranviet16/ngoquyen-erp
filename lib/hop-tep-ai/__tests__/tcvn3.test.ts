/**
 * Giải mã TCVN3: bảng 74 ký tự khứ hồi đủ; ký tự ngoài bảng giữ nguyên; chữ Unicode đúng (á, ô, ê) không bao giờ bị
 * coi là ký tự sót; mã hóa của cả tệp chọn theo mã chỉ TCVN3 mới có.
 */
import { describe, expect, it } from "vitest";
import { countResidue, decodeTcvn3, TCVN3_RESIDUE, TCVN3_TO_UNICODE } from "@/lib/text/tcvn3";
import { detectEncoding } from "../bank-reconcile/bank-ledger-layout";
import { encodeTcvn3 } from "./bank-ledger-fixture";

describe("decodeTcvn3", () => {
  it("bảng có đủ 74 cặp 1:1 và khứ hồi đủ mọi chữ", () => {
    expect(TCVN3_TO_UNICODE.size).toBe(74);
    const letters = [...TCVN3_TO_UNICODE.values()];
    expect(new Set(letters).size).toBe(74);
    for (const letter of letters) expect(decodeTcvn3(encodeTcvn3(letter))).toBe(letter);
    expect(decodeTcvn3("­")).toBe("ư");
  });

  it("ký tự ngoài bảng giữ nguyên", () => {
    expect(decodeTcvn3("UNC 33105 - 1.500.000 / ABC")).toBe("UNC 33105 - 1.500.000 / ABC");
  });

  it("chữ thật giải mã đúng và không còn ký tự sót", () => {
    for (const s of ["Thanh toán tiền vật tư công trình", "nhà lớp học", "HĐ số 1", "Sổ tiền gửi Ngân hàng", "Ưu tiên ĐƯỜNG Ơn"]) {
      const decoded = decodeTcvn3(encodeTcvn3(s));
      expect(decoded.toLowerCase()).toBe(s.toLowerCase());
      expect(countResidue(decoded)).toBe(0);
    }
  });

  it("chữ Unicode đúng (á, ô, ê, à…) không bao giờ là ký tự sót; mã ngoài bảng thì có", () => {
    expect(countResidue("Thanh toán áo ô ê à Ý")).toBe(0);
    expect(TCVN3_RESIDUE.has(" ")).toBe(false);
    expect(countResidue("chữ Ä lạ")).toBe(1);
    expect(countResidue("\u0085")).toBe(1);
  });
});

describe("detectEncoding", () => {
  it("chữ TCVN3 → tcvn3; chữ Unicode → unicode, kể cả khi lẫn một ký hiệu Latin-1 trùng mã TCVN3", () => {
    expect(detectEncoding([encodeTcvn3("Sổ tiền gửi Ngân hàng"), encodeTcvn3("Diễn giải")])).toBe("tcvn3");
    expect(detectEncoding(["Sổ chi tiết TK", "Thanh toán tiền vật tư"])).toBe("unicode");
    expect(detectEncoding(["Sổ chi tiết TK", "Ngày", "Chi"])).toBe("unicode");
    expect(detectEncoding(["Sổ tiền gửi Ngân hàng", "Kích thước 3×4 m · thép ống"])).toBe("unicode");
  });
});
