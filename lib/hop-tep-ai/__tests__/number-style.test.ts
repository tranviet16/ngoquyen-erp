import { describe, expect, it } from "vitest";
import { parseNumberText } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { chooseNumberStyle, numberStyleWarning, toVnNumberText, unreadableCount, type NumberStyleScore } from "../number-style";

describe("number-style", () => {
  it("đổi số kiểu Anh sang kiểu Việt Nam bằng thao tác chuỗi", () => {
    expect(toVnNumberText("40.0", "en")).toBe("40");
    expect(toVnNumberText("1,500", "en")).toBe("1.500");
    expect(toVnNumberText("12,800,000", "en", { money: true })).toBe("12.800.000");
    expect(toVnNumberText("320,000.00", "en", { money: true })).toBe("320.000");
    expect(toVnNumberText("1,234.5", "en")).toBe("1.234,5");
    expect(toVnNumberText("0.125", "en")).toBe("0,125");
    expect(toVnNumberText(" 1234567.89 ", "en", { money: true })).toBe("1.234.567,89");
  });

  it("giữ phần thập phân toàn số 0 khi được yêu cầu", () => {
    expect(toVnNumberText("850.00", "en", { keepZeroFraction: true })).toBe("850,00");
    expect(toVnNumberText("1,234,567.00", "en", { money: true, keepZeroFraction: true })).toBe("1.234.567,00");
    expect(toVnNumberText("850.00", "en")).toBe("850");
  });

  it("số âm, ngoặc đơn, đơn vị tiền", () => {
    expect(toVnNumberText("-1,500", "en", { money: true })).toBe("-1.500");
    expect(toVnNumberText("(2,500,000)", "en", { money: true })).toBe("-2.500.000");
    expect(toVnNumberText("12,800,000 đ", "en", { money: true })).toBe("12.800.000");
    expect(toVnNumberText("1,500VND", "en", { money: true })).toBe("1.500");
    expect(toVnNumberText("−0.5", "en")).toBe("-0,5");
  });

  it("giữ chữ in khi không đổi được đúng số: tiền 3 chữ số thập phân, chữ lạ, ô trống, kiểu Việt Nam", () => {
    // "1.234,567" là tiền kiểu Việt Nam mơ hồ — giữ chữ in để ô vẫn bị chặn.
    expect(toVnNumberText("1,234.567", "en", { money: true })).toBe("1,234.567");
    expect(toVnNumberText("1,234.567", "en")).toBe("1.234,567");
    expect(toVnNumberText("1.450.000", "en", { money: true })).toBe("1.450.000");
    expect(toVnNumberText(" abc ", "en")).toBe("abc");
    expect(toVnNumberText("", "en")).toBe("");
    expect(toVnNumberText("   ", "en")).toBe("");
    expect(toVnNumberText(null, "en")).toBe("");
    expect(toVnNumberText(undefined, "en")).toBe("");
    expect(toVnNumberText(" 275,000 ", "vn", { money: true })).toBe("275,000");
  });

  it("đổi xong đọc kiểu Việt Nam ra đúng cùng một số, hoặc giữ nguyên chữ in", () => {
    const samples = [
      "0", "7", "40.0", "1,500", "12.5", "12.500", "1,234.5", "1,234.567", "12,800,000", "101,385,000", "320,000.00", "0.0001",
      "999,999,999,999.99", "(1,000)", "-3.25", "1,000,000.10", "007", "2,500 đ", "1.450.000", "12,5", "abc",
    ];
    for (const money of [false, true]) {
      for (const raw of samples) {
        const text = toVnNumberText(raw, "en", { money });
        const expected = parseNumberText(raw, "en", { money });
        if (text === raw.trim()) continue;
        expect(parseNumberText(text, "vn", { money }), `${raw} → ${text}`).toBe(expected);
      }
    }
  });

  it("chọn kiểu số: kiểu Việt Nam sạch thì giữ; hòa thì giữ kiểu Việt Nam; kiểu Anh phải tốt hơn hẳn", () => {
    const scores = (vn: NumberStyleScore, en: NumberStyleScore) => (s: "vn" | "en") => (s === "vn" ? vn : en);
    expect(chooseNumberStyle(scores([0, 0], [0, 0]))).toBe("vn");
    expect(chooseNumberStyle(scores([3, 0], [3, 0]))).toBe("vn");
    expect(chooseNumberStyle(scores([0, 1], [0, 1]))).toBe("vn");
    expect(chooseNumberStyle(scores([2, 0], [2, 1]))).toBe("vn");
    expect(chooseNumberStyle(scores([0, 2], [0, 1]))).toBe("en");
    // Một ô vẫn không đọc được nhưng mọi ô khác đã đọc được → vẫn chọn kiểu Anh.
    expect(chooseNumberStyle(scores([9, 0], [1, 0]))).toBe("en");
    expect(chooseNumberStyle(scores([2, 0], [1, 3]))).toBe("en");
  });

  it("kiểu Việt Nam sạch thì không chấm kiểu Anh", () => {
    const calls: string[] = [];
    chooseNumberStyle((s) => {
      calls.push(s);
      return [0, 0];
    });
    expect(calls).toEqual(["vn"]);
  });

  it("đếm ô không đọc được; thông báo nói rõ tài liệu", () => {
    expect(unreadableCount([1, null, Number.NaN, Number.NaN])).toBe(2);
    expect(numberStyleWarning("phiếu")).toBe("Số trên phiếu viết kiểu 1,234.5 — đã đổi sang kiểu Việt Nam; kiểm lại với phiếu");
    expect(numberStyleWarning("tài liệu")).toMatch(/^Số trên tài liệu .* kiểm lại với tài liệu$/);
  });
});
