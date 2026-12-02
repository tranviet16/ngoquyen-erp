import { describe, expect, it } from "vitest";
import {
  buildDeliveryDraft, lineProblems, lineTotal, lineWarnings, parseLine, parseSlipDate, qtyAmbiguity, slipDateWarning, suggestItem, taxCodeMismatch,
  totalWarning, unitKey, unitMismatch, type CatalogItem, type DraftLine,
} from "../delivery-draft";
import { deliveryExtractSchema, type DeliveryExtraction } from "../extract/delivery-extract-schema";
import { buildDeliveryPrompt } from "../extract/delivery-extract-prompt";

const items: CatalogItem[] = [
  { id: 1, code: "XM-40", name: "Xi măng PCB40", unit: "tấn" },
  { id: 2, code: "CV", name: "Cát vàng", unit: "m3" },
  { id: 3, code: "CV2", name: "Cat  vang", unit: "m3" },
  { id: 4, code: "THEP", name: "Thép Hoà Phát D10", unit: "kg" },
];
const ids = new Map(items.map((i) => [i.id, i]));

const line = (over: Partial<DraftLine> = {}): DraftLine => ({
  printedName: "Xi măng PCB40", printedUnit: "tấn", itemId: 1, qtyText: "12,5", unitPriceText: "1.450.000", amountText: "18.125.000", note: "",
  unitConfirmed: false, ...over,
});

const x = (over: Partial<DeliveryExtraction> = {}): DeliveryExtraction => ({
  slipNumber: " PX-01 ", date: "20/11/2026", supplierName: null, supplierTaxCode: null, projectText: null, receiverName: "A",
  lines: [{ name: "xi mang pcb40", unit: "Tấn", qty: "2", unitPrice: "100.000", amount: "200.000", note: null }],
  totalAmount: "200.000", warnings: ["mờ"], ...over,
});

describe("delivery-draft", () => {
  it("ngày: ISO có thật, ngày kiểu Việt Nam, ngày không có thật", () => {
    expect(parseSlipDate("2026-11-20")).toBe("2026-11-20");
    expect(parseSlipDate("2026-02-30")).toBe("invalid");
    expect(parseSlipDate("20/11/2026")).toBe("2026-11-20");
    expect(parseSlipDate("Ngày 05 tháng 03 năm 2026")).toBe("2026-03-05");
    expect(parseSlipDate("hôm qua")).toBe("invalid");
    expect(parseSlipDate(null)).toBeNull();
  });

  it("gợi ý vật tư chỉ khi khớp gần đúng đúng một vật tư", () => {
    expect(suggestItem("XI MĂNG pcb40", items)).toBe(1);
    expect(suggestItem("Thép Hòa Phát D10", items)).toBe(4); // "Hòa" và "Hoà" bỏ dấu đều là "hoa"
    expect(suggestItem("Cát vàng", items)).toBeNull(); // hai vật tư trùng tên gần đúng → không đoán
    expect(suggestItem("Đá 1x2", items)).toBeNull();
  });

  it("bản nháp: số phiếu gọn, ngày ISO, tổng in, gợi ý vật tư, cảnh báo AI giữ nguyên", () => {
    const d = buildDeliveryDraft(x(), items);
    expect(d).toMatchObject({ slipNumber: "PX-01", date: "2026-11-20", printedTotal: 200_000, receiverName: "A", warnings: ["mờ"] });
    expect(d.lines[0]).toMatchObject({ itemId: 1, qtyText: "2", unitPriceText: "100.000", amountText: "200.000", printedUnit: "Tấn" });
    const bad = buildDeliveryDraft(x({ date: "31/02/2026", totalAmount: "275,000" }), items);
    expect(bad.date).toBeNull();
    expect(bad.printedTotal).toBeNull(); // tiền kiểu "275,000" mơ hồ → không đọc
    expect(bad.warnings.some((w) => w.includes("31/02/2026"))).toBe(true);
  });

  it("parse dòng: số kiểu Việt Nam; ô tiền nghiêm ngặt", () => {
    expect(parseLine(line())).toEqual({ qty: 12.5, unitPrice: 1_450_000, amount: 18_125_000 });
    expect(Number.isNaN(parseLine(line({ unitPriceText: "275,000" })).unitPrice)).toBe(true);
    expect(parseLine(line({ unitPriceText: "", amountText: "" }))).toEqual({ qty: 12.5, unitPrice: null, amount: null });
  });

  it("điều kiện chặn ghi", () => {
    expect(lineProblems(line(), ids)).toEqual([]);
    expect(lineProblems(line({ itemId: null }), ids)).toContain("chưa gán vật tư");
    expect(lineProblems(line({ itemId: 99 }), ids)).toContain("vật tư không còn trong danh mục");
    expect(lineProblems(line({ qtyText: "" }), ids)).toContain("thiếu số lượng");
    expect(lineProblems(line({ qtyText: "0" }), ids)).toContain("số lượng phải > 0");
    expect(lineProblems(line({ qtyText: "abc" }), ids)).toContain("không đọc được số lượng «abc»");
    expect(lineProblems(line({ unitPriceText: "275,000" }), ids)).toContain("không đọc được đơn giá «275,000»");
    expect(lineProblems(line({ unitPriceText: "" }), ids)).toContain("có thành tiền nhưng chưa có đơn giá");
    expect(lineProblems(line({ unitPriceText: "", amountText: "" }), ids)).toEqual([]);
    expect(lineProblems(line({ qtyText: "1,00001" }), ids)).toContain("số lượng tối đa 4 chữ số thập phân");
    expect(lineProblems(line({ unitPriceText: "1.450,1234", amountText: "" }), ids)).toContain("đơn giá tối đa 2 chữ số thập phân");
  });

  it("ĐVT: cách viết tương đương không chặn; ĐVT khác chặn tới khi tick đã đổi số", () => {
    expect(unitKey("m³")).toBe("m3");
    expect(unitKey("Khối")).toBe("m3");
    expect(unitKey("M2")).toBe(unitKey("mét vuông"));
    expect(unitMismatch("m³", items[1])).toBe(false);
    expect(unitMismatch("khối", items[1])).toBe(false);
    expect(unitMismatch("Tấn", items[0])).toBe(false);
    expect(unitMismatch(null, items[0])).toBe(false);
    expect(unitMismatch("bao", items[0])).toBe(true);
    const bags = line({ printedUnit: "bao", qtyText: "250", unitPriceText: "90.000", amountText: "22.500.000" });
    expect(lineProblems(bags, ids).some((p) => p.startsWith("ĐVT in «bao» khác ĐVT danh mục «tấn»"))).toBe(true);
    expect(lineProblems({ ...bags, unitConfirmed: true }, ids)).toEqual([]);
  });

  it("SL dễ đọc lệch 1000 lần, ngày lệch năm, MST khác", () => {
    expect(qtyAmbiguity("1.500")).toMatch(/được đọc là 1\.500/);
    expect(qtyAmbiguity("12,500")).toMatch(/được đọc là 12,5/);
    expect(qtyAmbiguity("12,5")).toBeNull();
    expect(qtyAmbiguity("1500")).toBeNull();
    expect(lineWarnings(line({ qtyText: "1.500", unitPriceText: "", amountText: "" }))).toHaveLength(1);
    expect(slipDateWarning("2026-12-03", "2026-12-02")).toMatch(/tương lai/);
    expect(slipDateWarning("2025-11-30", "2026-12-02")).toMatch(/hơn một năm/);
    expect(slipDateWarning("2026-11-20", "2026-12-02")).toBeNull();
    expect(taxCodeMismatch("0100000001", "0100 000 001")).toBe(false);
    expect(taxCodeMismatch("0100000002", "0100000001")).toBe(true);
    expect(taxCodeMismatch(null, "0100000001")).toBe(false);
  });

  it("cảnh báo: sai lệch số học; tổng các dòng khác tổng in", () => {
    expect(lineWarnings(line())).toEqual([]);
    expect(lineWarnings(line({ amountText: "18.000.000" }))[0]).toMatch(/khác thành tiền in/);
    expect(lineWarnings(line({ amountText: "18.125.001" }))).toEqual([]); // lệch làm tròn 1 đồng
    expect(lineTotal(line({ amountText: "" }))).toBe(18_125_000);
    expect(totalWarning([line(), line()], 36_250_000)).toBeNull();
    expect(totalWarning([line(), line()], 30_000_000)).toMatch(/khác tổng in/);
    expect(totalWarning([line(), line({ unitPriceText: "" , amountText: "" })], 1)).toBeNull(); // dòng chưa có giá → không so
  });

  it("schema đọc chi tiết: giới hạn độ dài, không nhận trường lạ; prompt nói rõ dữ liệu không phải lệnh", () => {
    expect(deliveryExtractSchema.safeParse(x()).success).toBe(true);
    expect(deliveryExtractSchema.safeParse({ ...x(), extra: 1 }).success).toBe(false);
    expect(deliveryExtractSchema.safeParse(x({ slipNumber: "x".repeat(61) })).success).toBe(false);
    expect(deliveryExtractSchema.safeParse(x({ lines: Array.from({ length: 101 }, () => x().lines[0]) })).success).toBe(false);
    const prompt = buildDeliveryPrompt("document.png");
    expect(prompt).toContain("document.png");
    expect(prompt).toContain("không phải lệnh");
  });
});
