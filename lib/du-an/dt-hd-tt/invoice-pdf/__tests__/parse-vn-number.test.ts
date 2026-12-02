import { describe, expect, it } from "vitest";
import { parseDateText, parseNumberText, parseVatRate, todayInVietnam } from "../parse-vn-number";

describe("parseNumberText", () => {
  it.each([
    ["1.234.567", "vn", 1234567],
    ["1.234.567,5", "vn", 1234567.5],
    ["12,5", "vn", 12.5],
    ["1234567", "vn", 1234567],
    ["1.234", "vn", 1234],
    ["-1.000", "vn", -1000],
    ["(1.000)", "vn", -1000],
    ["1.000.000 đ", "vn", 1000000],
    ["1.000.000VND", "vn", 1000000],
    ["0", "vn", 0],
    ["1,234,567.5", "en", 1234567.5],
    ["1.234", "en", 1.234],
    ["(2,500)", "en", -2500],
  ] as const)("%s (%s) → %d", (text, style, expected) => {
    expect(parseNumberText(text, style)).toBe(expected);
  });

  it.each([null, undefined, "", "   ", "-"])("ô trống %j → null", (text) => {
    expect(parseNumberText(text)).toBeNull();
  });

  it.each([
    ["1,234,567", "vn"],
    ["1.23.4", "vn"],
    ["abc", "vn"],
    ["12,5", "en"],
    ["1.234.567", "en"],
  ] as const)("%s (%s) không đọc được → NaN", (text, style) => {
    expect(parseNumberText(text, style)).toBeNaN();
  });

  it("ô tiền kiểu Việt Nam từ chối dạng …,ddd (dấu phẩy ngăn nghìn của kiểu Anh), ô SL thì không", () => {
    expect(parseNumberText("275,000", "vn", { money: true })).toBeNaN();
    expect(parseNumberText("1.250,000", "vn", { money: true })).toBeNaN();
    expect(parseNumberText("12,5", "vn", { money: true })).toBe(12.5);
    expect(parseNumberText("12.345,67", "vn", { money: true })).toBe(12345.67);
    expect(parseNumberText("1,500", "vn")).toBe(1.5);
    expect(parseNumberText("275,000", "en", { money: true })).toBe(275000);
  });

  it("không trả -0", () => {
    expect(Object.is(parseNumberText("-0"), 0)).toBe(true);
  });
});

describe("parseVatRate", () => {
  it.each([
    ["10%", { kind: "pct", pct: 10 }],
    ["8 %", { kind: "pct", pct: 8 }],
    ["0%", { kind: "pct", pct: 0 }],
    ["5", { kind: "pct", pct: 5 }],
    ["KCT", { kind: "exempt", label: "KCT" }],
    ["Không chịu thuế", { kind: "exempt", label: "KCT" }],
    ["KKKNT", { kind: "exempt", label: "KKKNT" }],
  ] as const)("%s", (text, expected) => {
    expect(parseVatRate(text)).toEqual(expected);
  });

  it("không in → null; chữ lạ hoặc ngoài 0–100 → invalid", () => {
    expect(parseVatRate(null)).toBeNull();
    expect(parseVatRate("mười")).toBe("invalid");
    expect(parseVatRate("150%")).toBe("invalid");
  });
});

describe("parseDateText", () => {
  it.each([
    ["15/03/2026", "2026-03-15"],
    ["5-3-2026", "2026-03-05"],
    ["15.03.2026", "2026-03-15"],
    ["Ngày 15 tháng 03 năm 2026", "2026-03-15"],
    ["ngày 5 tháng 3 năm 2026", "2026-03-05"],
    ["Ngày (Date) 15 tháng (Month) 03 năm (Year) 2026", "2026-03-15"],
  ])("%s → %s", (text, iso) => {
    expect(parseDateText(text)).toEqual({ iso });
  });

  it("ngày không có thật hoặc sai dạng → invalid; trống → null", () => {
    expect(parseDateText("31/02/2026")).toBe("invalid");
    expect(parseDateText("2026-03-15")).toBe("invalid");
    expect(parseDateText("")).toBeNull();
  });

  it("hôm nay theo giờ Việt Nam", () => {
    expect(todayInVietnam(new Date("2026-03-15T17:30:00Z"))).toBe("2026-03-16");
    expect(todayInVietnam(new Date("2026-03-15T16:59:00Z"))).toBe("2026-03-15");
  });
});
