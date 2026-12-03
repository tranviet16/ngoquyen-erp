import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { compareQuotesWithDeliveries, lineStatus, type CompareDelivery, type CompareQuoteDocument } from "../quote-vs-delivery";

const D = (iso: string) => new Date(`${iso}T00:00:00Z`);
const dec = (n: string | number) => new Prisma.Decimal(n);
const P = 23;
const OTHER = 24;

type LineIn = { id: number; itemId: number; unit: string; catalogUnit?: string; quantity: string | null };

function doc(id: number, date: string, lines: LineIn[]): CompareQuoteDocument {
  return {
    id, quoteDate: D(date),
    lines: lines.map((l, i) => ({ ...l, catalogUnit: l.catalogUnit ?? l.unit, lineIndex: i, quantity: l.quantity === null ? null : dec(l.quantity) })),
  };
}

const slip = (itemId: number, date: string, qty: string, unit = "m", projectId: number | null = P): CompareDelivery => ({
  projectId, itemId, date: D(date), unit, qty: dec(qty),
});

describe("lineStatus", () => {
  it("phân loại theo SL đặt và đã nhập", () => {
    expect(lineStatus(null, dec(5))).toBe("khong_doc_duoc");
    expect(lineStatus(dec(10), dec(0))).toBe("chua_nhap");
    expect(lineStatus(dec(10), dec(4))).toBe("con_thieu");
    expect(lineStatus(dec(10), dec("10.000"))).toBe("du");
    expect(lineStatus(dec(10), dec("10.5"))).toBe("nhap_vuot");
    expect(lineStatus(dec(0), dec(0))).toBe("du");
  });
});

describe("compareQuotesWithDeliveries", () => {
  it("đã nhập chỉ cộng phiếu của cặp, cùng vật tư, cùng ĐVT, từ ngày báo giá; còn thiếu / nhập vượt", () => {
    const docs = [doc(1, "2026-11-20", [
      { id: 11, itemId: 100, unit: "m", quantity: "360" },
      { id: 12, itemId: 101, unit: "m³", quantity: "10" },
      { id: 13, itemId: 102, unit: "Cái", quantity: "450" },
    ])];
    const deliveries = [
      slip(100, "2026-11-21", "100"),
      slip(100, "2026-11-26", "60.5"),
      slip(100, "2026-11-19", "999"), // trước ngày báo giá — bỏ
      slip(101, "2026-11-21", "6", "m3"), // "m3" = "m³"
      slip(101, "2026-11-22", "6", "khối"),
    ];
    const [d] = compareQuotesWithDeliveries(P, docs, deliveries).documents;
    expect(d.lines.map((l) => [l.lineId, l.quoted, l.delivered, l.remaining, l.over, l.status])).toEqual([
      [11, "360", "160.5", "199.5", null, "con_thieu"],
      [12, "10", "12", "0", "2", "nhap_vuot"],
      [13, "450", "0", "450", null, "chua_nhap"],
    ]);
    expect(d.totals).toEqual({ chua_nhap: 1, con_thieu: 1, du: 0, nhap_vuot: 1, khong_doc_duoc: 0 });
  });

  it("khác ĐVT và công trình khác chỉ hiện theo từng ĐVT, không cộng", () => {
    const docs = [doc(1, "2026-11-20", [{ id: 11, itemId: 100, unit: "m", quantity: "100" }])];
    const deliveries = [
      slip(100, "2026-11-21", "30"),
      slip(100, "2026-11-21", "5", "cây"),
      slip(100, "2026-11-22", "2", "Cây"),
      slip(100, "2026-11-21", "40", "m", OTHER),
      slip(100, "2026-11-23", "1", "cây", OTHER),
      slip(100, "2026-11-10", "7", "m", OTHER), // trước ngày báo giá — bỏ
    ];
    const [line] = compareQuotesWithDeliveries(P, docs, deliveries).documents[0].lines;
    expect(line).toMatchObject({
      delivered: "30", remaining: "70", status: "con_thieu",
      otherUnits: [{ unit: "cây", qty: "7" }],
      otherProjects: [{ unit: "m", qty: "40" }, { unit: "cây", qty: "1" }],
    });
  });

  it("ĐVT báo giá khác ĐVT danh mục: ghi rõ ĐVT danh mục, phiếu theo ĐVT danh mục ở cột khác ĐVT (không quy đổi)", () => {
    const docs = [doc(1, "2026-11-20", [
      { id: 11, itemId: 100, unit: "kg", catalogUnit: "tấn", quantity: "500" },
      { id: 12, itemId: 101, unit: "m3", catalogUnit: "khối", quantity: "5" },
    ])];
    const deliveries = [slip(100, "2026-11-21", "0.3", "tấn"), slip(101, "2026-11-21", "2", "khối")];
    const [kg, m3] = compareQuotesWithDeliveries(P, docs, deliveries).documents[0].lines;
    expect(kg).toMatchObject({ catalogUnitDiffers: "tấn", delivered: "0", otherUnits: [{ unit: "tấn", qty: "0.3" }] });
    expect(m3).toMatchObject({ catalogUnitDiffers: null, delivered: "2" });
  });

  it("SL không đọc được: không so, vẫn hiện đã nhập", () => {
    const docs = [doc(1, "2026-11-20", [{ id: 11, itemId: 100, unit: "m", quantity: null }])];
    const [line] = compareQuotesWithDeliveries(P, docs, [slip(100, "2026-11-21", "3")]).documents[0].lines;
    expect(line).toMatchObject({ quoted: null, delivered: "3", remaining: null, over: null, status: "khong_doc_duoc" });
  });

  it("vật tư có ở hai báo giá của cặp: gắn cờ, mỗi báo giá tính đủ số đã nhập từ ngày của nó (không phân bổ)", () => {
    const docs = [
      doc(2, "2026-11-25", [{ id: 21, itemId: 100, unit: "m", quantity: "50" }, { id: 22, itemId: 200, unit: "m", quantity: "5" }]),
      doc(1, "2026-11-20", [{ id: 11, itemId: 100, unit: "m", quantity: "100" }]),
    ];
    const deliveries = [slip(100, "2026-11-21", "30"), slip(100, "2026-11-26", "40")];
    const [newer, older] = compareQuotesWithDeliveries(P, docs, deliveries).documents;
    expect(newer.documentId).toBe(2);
    expect(newer.lines.map((l) => [l.lineId, l.delivered, l.inOtherQuote])).toEqual([[21, "40", true], [22, "0", false]]);
    expect(older.lines.map((l) => [l.lineId, l.delivered, l.inOtherQuote])).toEqual([[11, "70", true]]);
  });

  it("phiếu của cặp có vật tư không thuộc báo giá nào (từ ngày báo giá sớm nhất), gộp theo vật tư + ĐVT", () => {
    const docs = [doc(1, "2026-11-20", [{ id: 11, itemId: 100, unit: "m", quantity: "100" }])];
    const deliveries = [
      slip(300, "2026-11-26", "4", "bao"),
      slip(300, "2026-11-21", "6", "Bao"),
      slip(300, "2026-11-22", "1", "kg"),
      slip(300, "2026-11-19", "9", "bao"), // trước báo giá sớm nhất — bỏ
      slip(301, "2026-11-21", "2", "m", OTHER), // công trình khác — bỏ
      slip(100, "2026-11-21", "1"), // có trong báo giá — không ở bảng này
    ];
    expect(compareQuotesWithDeliveries(P, docs, deliveries).unquoted).toEqual([
      { itemId: 300, unit: "bao", qty: "10", firstDate: "2026-11-21", lastDate: "2026-11-26", count: 2 },
      { itemId: 300, unit: "kg", qty: "1", firstDate: "2026-11-22", lastDate: "2026-11-22", count: 1 },
    ]);
  });

  it("không có phiếu: mọi dòng Chưa nhập; không có báo giá: không có gì để so", () => {
    const docs = [doc(1, "2026-11-20", [{ id: 11, itemId: 100, unit: "m", quantity: "1" }, { id: 12, itemId: 101, unit: "m", quantity: "2" }])];
    expect(compareQuotesWithDeliveries(P, docs, []).documents[0].lines.map((l) => l.status)).toEqual(["chua_nhap", "chua_nhap"]);
    expect(compareQuotesWithDeliveries(P, [], [slip(100, "2026-11-21", "1")])).toEqual({ documents: [], unquoted: [] });
  });
});
