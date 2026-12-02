import { describe, expect, it } from "vitest";
import {
  buildDeliveryDraft, lineProblems, lineTotal, lineWarnings, noteDateMismatchLines, noteDateWarning, parseLine, parseSlipDate, qtyAmbiguity,
  slipDateWarning, suggestItem, taxCodeMismatch, totalWarning, unitKey, unitMismatch, type CatalogItem, type DraftLine,
} from "../delivery-draft";
import { deliveryExtractSchema, type DeliveryExtractLine, type DeliveryExtraction } from "../extract/delivery-extract-schema";
import { buildDeliveryPrompt } from "../extract/delivery-extract-prompt";
import { numberStyleWarning } from "../number-style";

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

/** Phiếu in số kiểu Anh như phiếu thật đã gặp: SL "40.0", tiền "320,000", tổng in đã gồm VAT 8 %. */
const enLine = (name: string, qty: string, unitPrice: string, amount: string, note: string | null = null): DeliveryExtractLine => ({
  name, unit: "m3", qty, unitPrice, amount, note,
});
const enSlipLines = [
  enLine("Đá 1x2", "40.0", "320,000", "12,800,000"),
  enLine("Cát vàng", "60.0", "80,000", "4,800,000"),
  enLine("Cát đen", "16.0", "45,000", "720,000"),
];
/** Dòng thêm để tổng các dòng là 93.875.000: tổng in 101.385.000 = 93.875.000 + VAT 8 % 7.510.000. */
const enSlipRest = enLine("Đá 4x6", "5,037.0", "15,000", "75,555,000");
/** Gán vật tư cùng ĐVT (m3) cho mọi dòng, như người duyệt chọn trên trang. */
const assigned = (lines: readonly DraftLine[]) => lines.map((l) => ({ ...l, itemId: 2 }));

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

  it("phiếu in số kiểu Anh: ô số đổi sang kiểu Việt Nam, không còn lỗi đọc số, có thông báo, tổng in đọc kiểu Anh", () => {
    const d = buildDeliveryDraft(x({ lines: enSlipLines, totalAmount: "101,385,000", warnings: [] }), items);
    expect(d.lines.map((l) => [l.qtyText, l.unitPriceText, l.amountText])).toEqual([
      ["40", "320.000", "12.800.000"],
      ["60", "80.000", "4.800.000"],
      ["16", "45.000", "720.000"],
    ]);
    expect(d.warnings).toEqual([numberStyleWarning("phiếu")]);
    expect(d.printedTotal).toBe(101_385_000);
    for (const l of assigned(d.lines)) {
      expect(lineProblems(l, ids)).toEqual([]);
      expect(lineWarnings(l)).toEqual([]);
    }
  });

  it("tổng in gồm VAT: vẫn chọn kiểu Anh theo các dòng, cảnh báo tổng gợi ý phần VAT", () => {
    const d = buildDeliveryDraft(x({ lines: [...enSlipLines, enSlipRest], totalAmount: "101,385,000", warnings: [] }), items);
    expect(d.warnings).toEqual([numberStyleWarning("phiếu")]);
    expect(d.lines[3]).toMatchObject({ qtyText: "5.037", unitPriceText: "15.000", amountText: "75.555.000" });
    expect(totalWarning(d.lines, d.printedTotal)).toBe(
      "Tổng các dòng 93.875.000 khác tổng in 101.385.000 — tổng in có thể gồm VAT 8% = 7.510.000",
    );
    expect(totalWarning(d.lines, 93_875_000)).toBeNull();
    expect(totalWarning(d.lines, 100_000_000)).not.toMatch(/VAT/);
  });

  it("phiếu lẫn kiểu: SL «12,5» kiểu Việt Nam giữ nguyên, tiền kiểu Anh được đổi; phiếu kiểu Việt Nam không đổi gì", () => {
    const mixed = buildDeliveryDraft(
      x({ lines: [{ name: "xi mang pcb40", unit: "Tấn", qty: "12,5", unitPrice: "1,450,000", amount: "18,125,000", note: null }], totalAmount: "18,125,000" }),
      items,
    );
    expect(mixed.lines[0]).toMatchObject({ qtyText: "12,5", unitPriceText: "1.450.000", amountText: "18.125.000" });
    expect(mixed.printedTotal).toBe(18_125_000);
    expect(mixed.warnings).toContain(numberStyleWarning("phiếu"));
    expect(lineProblems(mixed.lines[0], ids)).toEqual([]);
    const vn = buildDeliveryDraft(
      x({ lines: [{ name: "xi mang pcb40", unit: "Tấn", qty: "12,5", unitPrice: "1.450.000", amount: "18.125.000", note: null }] }),
      items,
    );
    expect(vn.lines[0]).toMatchObject({ qtyText: "12,5", unitPriceText: "1.450.000", amountText: "18.125.000" });
    expect(vn.warnings).toEqual(["mờ"]);
  });

  it("phiếu kiểu Anh không đổi được hết: tiền 3 chữ số thập phân giữ chữ in và vẫn bị chặn", () => {
    const d = buildDeliveryDraft(x({ lines: [enLine("Cát vàng", "2.0", "1,234.567", "2,469.13"), ...enSlipLines], totalAmount: null }), items);
    expect(d.lines[0]).toMatchObject({ qtyText: "2", unitPriceText: "1,234.567", amountText: "2.469,13" });
    expect(lineProblems(assigned(d.lines)[0], ids)).toContain("không đọc được đơn giá «1,234.567»");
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

  it("SL mơ hồ: SL × ĐG khớp thành tiền thì không cảnh báo; không có gì để đối chiếu thì vẫn cảnh báo", () => {
    expect(lineWarnings(line({ qtyText: "1.500", unitPriceText: "100.000", amountText: "150.000.000" }))).toEqual([]);
    expect(lineWarnings(line({ qtyText: "12,500", unitPriceText: "1.000.000", amountText: "12.500.000" }))).toEqual([]);
    const enRest = buildDeliveryDraft(x({ lines: [...enSlipLines, enSlipRest], totalAmount: null }), items).lines[3];
    expect(qtyAmbiguity(enRest.qtyText)).not.toBeNull();
    expect(lineWarnings(enRest)).toEqual([]);
    // Chỉ có SL, hoặc thiếu thành tiền: không có phép đối chiếu.
    expect(lineWarnings(line({ qtyText: "1.500", unitPriceText: "", amountText: "" }))[0]).toMatch(/được đọc là 1\.500/);
    expect(lineWarnings(line({ qtyText: "1.500", unitPriceText: "100.000", amountText: "" }))[0]).toMatch(/được đọc là 1\.500/);
    // ĐG 0 khớp với mọi SL — không xác nhận được SL.
    expect(lineWarnings(line({ qtyText: "1.500", unitPriceText: "0", amountText: "0" }))[0]).toMatch(/được đọc là 1\.500/);
    // Số học sai: cảnh báo cả hai.
    expect(lineWarnings(line({ qtyText: "1.500", unitPriceText: "100.000", amountText: "150.000" }))).toHaveLength(2);
  });

  it("ghi chú dòng mang ngày khác ngày phiếu: liệt kê dòng, cần tick đồng ý", () => {
    const notes = (...ns: string[]) => ns.map((note) => ({ note }));
    const multiDay = notes("15/11/2026", "giao 17/11", "20/11/2026", "", "xe 29C-123.45", "20/11 và 18/11/2026", "31/02/2026");
    expect(noteDateMismatchLines(multiDay, "2026-11-20")).toEqual([1, 2, 6]);
    expect(noteDateMismatchLines(notes("19/11"), "2025-11-19")).toEqual([]); // dd/mm lấy năm của phiếu
    expect(noteDateMismatchLines(multiDay, null)).toEqual([]);
    expect(noteDateWarning(notes("15/11/2026", "16/11/2026", "17/11/2026", "", "18/11"), "2026-11-20")).toBe(
      "Dòng 1–3, 5 ghi ngày khác ngày phiếu; mọi dòng sẽ được ghi vào ngày 20/11/2026 — tick để đồng ý",
    );
    expect(noteDateWarning(notes("16/11/2026"), "2026-11-20")).toMatch(/^Dòng 1 ghi ngày khác ngày phiếu/);
    expect(noteDateWarning(notes("20/11/2026", "không ghi ngày"), "2026-11-20")).toBeNull();
    const d = buildDeliveryDraft(x({ lines: [enLine("Đá 1x2", "40.0", "320,000", "12,800,000", " 15/11/2026 ")] }), items);
    expect(noteDateMismatchLines(d.lines, d.date)).toEqual([1]);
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
