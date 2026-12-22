import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildDeliveryDraft, isIsoDate, isoToDmy, lineProblems, lineTotal, lineWarnings, parseLine, parseLineDate, parseMoney, parseSlipDate,
  qtyAmbiguity, slipDateWarning, suggestItem, taxCodeMismatch, totalWarning, unitKey, unitMismatch, vatInvoiceSuggestion, vatProblems,
  type CatalogItem, type DraftLine, type PrintedTotals,
} from "../delivery-draft";
import {
  DELIVERY_EXTRACT_JSON_SCHEMA, deliveryExtractSchema, type DeliveryExtractLine, type DeliveryExtraction,
} from "../extract/delivery-extract-schema";
import { buildDeliveryPrompt, DELIVERY_PROMPT_VERSION, DELIVERY_READER } from "../extract/delivery-extract-prompt";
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
  unitConfirmed: false, dateText: null, date: "2026-11-20", followsSlipDate: true, ...over,
});
/** Chỉ so tổng in (như phiếu không in tổng tiền hàng và thuế). */
const onlyTotal = (total: number | null): PrintedTotals => ({ subtotal: null, total, vat: null });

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

/**
 * Biên bản đối chiếu công nợ 15/11–23/11/2026 như tài liệu thật đã gặp: ngày chỉ in ở dòng đầu của mỗi ngày, số kiểu
 * Anh; cuối biên bản "Tổng 93,875,000", "Thuế VAT 8% 7,510,000", "Cộng tiền hàng 101,385,000", rồi dòng chuyển khoản
 * và số còn lại (AI nêu trong warnings, không thành dòng).
 */
const reconLine = (date: string | null, name: string, qty: string, unitPrice: string, amount: string): DeliveryExtractLine => ({
  name, unit: "m3", qty, unitPrice, amount, note: null, date,
});
const reconciliation = (over: Partial<DeliveryExtraction> = {}): DeliveryExtraction => ({
  slipNumber: null, date: "23/11/2026", supplierName: "Đá Hòa Bình", supplierTaxCode: null, projectText: null, receiverName: null,
  lines: [
    reconLine("15/11", "Đá 1x2", "40.0", "320,000", "12,800,000"),
    reconLine(null, "Cát vàng", "60.0", "80,000", "4,800,000"),
    reconLine(null, "Cát đen", "16.0", "45,000", "720,000"),
    reconLine("17/11", "Đá 1x2", "30.0", "320,000", "9,600,000"),
    reconLine(null, "Cát vàng", "40.0", "80,000", "3,200,000"),
    reconLine(null, "Đá 2x4", "10.0", "1,450,000", "14,500,000"),
    reconLine("20/11", "Đá 1x2", "35.0", "320,000", "11,200,000"),
    reconLine(null, "Cát vàng", "50.0", "80,000", "4,000,000"),
    reconLine(null, "Đá 4x6", "10,000", "1,200", "12,000,000"),
    reconLine("23/11/2026", "Đá 1x2", "40.0", "320,000", "12,800,000"),
    reconLine(null, "Đá mạt", "127.0", "65,000", "8,255,000"),
  ],
  subtotal: "93,875,000", vatRate: "8%", vatAmount: "7,510,000", totalAmount: "101,385,000",
  warnings: ["Ngày 14/11/2026 chuyển khoản 50,000,000", "Số tiền còn lại 51,385,000"],
  ...over,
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
    expect(totalWarning(d.lines, onlyTotal(d.printedTotal))).toBe(
      "Tổng các dòng 93.875.000 khác tổng in 101.385.000 — tổng in có thể gồm VAT 8% = 7.510.000",
    );
    expect(totalWarning(d.lines, onlyTotal(93_875_000))).toBeNull();
    expect(totalWarning(d.lines, onlyTotal(100_000_000))).not.toMatch(/VAT/);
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

  it("kết quả đọc v1 (không có ngày dòng, không có trường thuế) vẫn parse và dựng được; ngày trong ghi chú điền sẵn ngày dòng", () => {
    // Đúng dạng đã lưu ở DB: không có khóa `date` ở dòng, không có subtotal / vatRate / vatAmount.
    const stored: unknown = JSON.parse(JSON.stringify(x({
      lines: [
        enLine("Đá 1x2", "40.0", "320,000", "12,800,000", " 15/11/2026 "),
        enLine("Cát vàng", "60.0", "80,000", "4,800,000", null),
        enLine("Cát đen", "16.0", "45,000", "720,000", "giao 17/11, xe 29C-123.45"),
        enLine("Đá 4x6", "2.0", "15,000", "30,000", "20/11/2026"),
      ],
    })));
    const parsed = deliveryExtractSchema.safeParse(stored);
    expect(parsed.success).toBe(true);
    const d = buildDeliveryDraft(parsed.data!, items);
    expect(d.lines.map((l) => [l.dateText, l.date, l.followsSlipDate])).toEqual([
      [null, "2026-11-15", false],
      [null, "2026-11-15", false],
      [null, "2026-11-17", false],
      [null, "2026-11-20", false],
    ]);
    // Dòng 4 ghi đúng ngày phiếu (20/11) nên không cần kiểm.
    expect(d.warnings).toEqual(["mờ", numberStyleWarning("phiếu"), "Ngày dòng 1, 3 lấy từ ghi chú — kiểm lại"]);
    expect(d).toMatchObject({ printedSubtotal: null, vat: null });

    // Phiếu một ngày, ghi chú không có ngày: mọi dòng theo ngày phiếu, không cảnh báo thêm.
    const plain = buildDeliveryDraft(x(), items);
    expect(plain.lines[0]).toMatchObject({ dateText: null, date: "2026-11-20", followsSlipDate: true });
    expect(plain.warnings).toEqual(["mờ"]);
    // Ghi chú "dd/mm" lấy năm của phiếu.
    const lastYear = buildDeliveryDraft(x({ date: "2025-11-30", lines: [{ ...x().lines[0], note: "giao 19/11" }] }), items);
    expect(lastYear.lines[0].date).toBe("2025-11-19");
  });

  it("biên bản đối chiếu nhiều ngày: ngày điền xuống theo nhóm, dd/mm lấy năm của phiếu, thuế và tổng đọc kiểu Anh", () => {
    const d = buildDeliveryDraft(reconciliation(), items);
    expect(d.lines.map((l) => l.date)).toEqual([
      "2026-11-15", "2026-11-15", "2026-11-15",
      "2026-11-17", "2026-11-17", "2026-11-17",
      "2026-11-20", "2026-11-20", "2026-11-20",
      "2026-11-23", "2026-11-23",
    ]);
    expect(d.lines.map((l) => l.dateText)).toEqual(["15/11", null, null, "17/11", null, null, "20/11", null, null, "23/11/2026", null]);
    expect(d.lines.every((l) => !l.followsSlipDate)).toBe(true);
    expect(d.warnings).toEqual([...reconciliation().warnings, numberStyleWarning("phiếu")]);
    expect(d).toMatchObject({ date: "2026-11-23", printedSubtotal: 93_875_000, printedTotal: 101_385_000, vat: { rateText: "8%", amountText: "7.510.000" } });
    for (const l of assigned(d.lines)) expect(lineProblems(l, ids)).toEqual([]);
    // Ghi chú có ngày không được dùng khi dòng đã có ô ngày.
    const noted = buildDeliveryDraft(reconciliation({ lines: [{ ...reconciliation().lines[0], note: "17/11/2026" }] }), items);
    expect(noted.lines[0].date).toBe("2026-11-15");
  });

  it("ngày dòng: dd/mm lấy năm của phiếu, không có ngày phiếu thì năm hiện tại; ngày in không hiểu thì lấy ngày dòng trên", () => {
    expect(parseLineDate("15/11", "2025")).toBe("2025-11-15");
    expect(parseLineDate(" 15.11 ", "2026")).toBe("2026-11-15");
    expect(parseLineDate("15/11/2026", "2025")).toBe("2026-11-15");
    expect(parseLineDate("2026-11-15", "2025")).toBe("2026-11-15");
    expect(parseLineDate("31/02", "2026")).toBe("invalid");
    expect(parseLineDate(null, "2026")).toBeNull();
    expect(parseLineDate("  ", "2026")).toBeNull();
    const one = (date: string | null) => reconLine(date, "Đá 1x2", "1", "100.000", "100.000");
    expect(buildDeliveryDraft(x({ date: "30/11/2025", lines: [one("15/11")] }), items).lines[0].date).toBe("2025-11-15");
    const undated = buildDeliveryDraft(x({ date: null, lines: [one("15/11"), one(null)] }), items, "2027-01-05");
    expect(undated.lines.map((l) => l.date)).toEqual(["2027-11-15", "2027-11-15"]);
    const bad = buildDeliveryDraft(x({ lines: [one("17/11"), one("31/02"), one(null)] }), items);
    expect(bad.lines.map((l) => l.date)).toEqual(["2026-11-17", "2026-11-17", "2026-11-17"]);
    expect(bad.warnings).toContain("Không hiểu ngày in «31/02» ở dòng 2 — kiểm lại ngày của dòng.");
    // Không có ngày phiếu lẫn ngày dòng: dòng chưa có ngày, chặn ghi.
    const none = buildDeliveryDraft(x({ date: null, lines: [one(null)] }), items);
    expect(none.lines[0]).toMatchObject({ date: "", followsSlipDate: true });
    expect(lineProblems(none.lines[0], ids)).toContain("chưa có ngày");
  });

  it("ngày dòng bắt buộc và phải có thật; ngày dòng lệch năm được cảnh báo", () => {
    expect(lineProblems(line(), ids)).toEqual([]);
    expect(lineProblems(line({ date: "" }), ids)).toContain("chưa có ngày");
    expect(lineProblems(line({ date: "2026-02-30" }), ids)).toContain("chưa có ngày");
    expect(lineProblems(line({ date: "20/11/2026" }), ids)).toContain("chưa có ngày");
    expect(isIsoDate("2026-11-23")).toBe(true);
    expect(isoToDmy("2026-11-23")).toBe("23/11/2026");
    expect(slipDateWarning("2026-12-03", "2026-12-02", "dòng")).toBe("Ngày của dòng ở tương lai — kiểm lại năm");
    expect(slipDateWarning("2025-11-15", "2026-12-02", "dòng")).toBe("Ngày của dòng cách hôm nay hơn một năm — kiểm lại năm");
  });

  it("tổng: so tổng tiền hàng in khi có, kiểm tổng tiền hàng + thuế = tổng cộng; không có tổng tiền hàng thì so tổng in", () => {
    const lines = assigned(buildDeliveryDraft(reconciliation(), items).lines);
    const printed: PrintedTotals = { subtotal: 93_875_000, total: 101_385_000, vat: 7_510_000 };
    expect(totalWarning(lines, printed)).toBeNull();
    expect(totalWarning(lines, { ...printed, vat: null })).toBeNull(); // thuế trống: không kiểm tổng cộng
    expect(totalWarning(lines, { ...printed, vat: 7_500_000 })).toBe(
      "Tổng tiền hàng in 93.875.000 + thuế 7.500.000 = 101.375.000, khác tổng cộng in 101.385.000",
    );
    expect(totalWarning(lines.slice(0, 10), printed)).toBe("Tổng các dòng 85.620.000 khác tổng tiền hàng in 93.875.000");
    expect(totalWarning(lines.slice(0, 10), { ...printed, vat: 0 })).toBe(
      "Tổng các dòng 85.620.000 khác tổng tiền hàng in 93.875.000; Tổng tiền hàng in 93.875.000 + thuế 0 = 93.875.000, khác tổng cộng in 101.385.000",
    );
    expect(totalWarning(lines, { subtotal: null, total: 101_385_000, vat: 7_510_000 })).toBe(
      "Tổng các dòng 93.875.000 khác tổng in 101.385.000 — tổng in có thể gồm VAT 8% = 7.510.000",
    );
    expect(totalWarning(lines, onlyTotal(null))).toBeNull();
  });

  it("thuế GTGT: số thuế kiểu Việt Nam > 0, số hóa đơn bắt buộc; gợi ý số hóa đơn theo ngày chứng từ", () => {
    expect(vatProblems("7.510.000", "BBĐC 23/11/2026")).toEqual([]);
    expect(vatProblems("", " ")).toEqual(["thiếu số thuế", "chưa có số hóa đơn"]);
    expect(vatProblems("7,510,000", "HĐ1")).toEqual(["không đọc được số thuế «7,510,000»"]);
    expect(vatProblems("0", "HĐ1")).toEqual(["số thuế phải > 0"]);
    expect(vatProblems("1.000,1234", "HĐ1")).toEqual(["số thuế tối đa 2 chữ số thập phân"]);
    expect(parseMoney("7.510.000")).toBe(7_510_000);
    expect(parseMoney("275,000")).toBeNull();
    expect(parseMoney("")).toBeNull();
    expect(vatInvoiceSuggestion("2026-11-23")).toBe("BBĐC 23/11/2026");
    // Chỉ in thuế suất: vẫn có phần thuế, số thuế trống; không in thuế: null.
    expect(buildDeliveryDraft(reconciliation({ vatAmount: null }), items).vat).toEqual({ rateText: "8%", amountText: "" });
    expect(buildDeliveryDraft(reconciliation({ vatRate: undefined, vatAmount: undefined }), items).vat).toBeNull();
  });

  it("cảnh báo: sai lệch số học; tổng các dòng khác tổng in", () => {
    expect(lineWarnings(line())).toEqual([]);
    expect(lineWarnings(line({ amountText: "18.000.000" }))[0]).toMatch(/khác thành tiền in/);
    expect(lineWarnings(line({ amountText: "18.125.001" }))).toEqual([]); // lệch làm tròn 1 đồng
    expect(lineTotal(line({ amountText: "" }))).toBe(18_125_000);
    expect(totalWarning([line(), line()], onlyTotal(36_250_000))).toBeNull();
    expect(totalWarning([line(), line()], onlyTotal(30_000_000))).toMatch(/khác tổng in/);
    expect(totalWarning([line(), line({ unitPriceText: "" , amountText: "" })], onlyTotal(1))).toBeNull(); // dòng chưa có giá → không so
  });

  it("schema đọc chi tiết: giới hạn độ dài, không nhận trường lạ, trường v2 không bắt buộc; prompt v2", () => {
    expect(deliveryExtractSchema.safeParse(x()).success).toBe(true);
    expect(deliveryExtractSchema.safeParse(reconciliation()).success).toBe(true);
    expect(deliveryExtractSchema.safeParse({ ...x(), extra: 1 }).success).toBe(false);
    expect(deliveryExtractSchema.safeParse(x({ slipNumber: "x".repeat(61) })).success).toBe(false);
    expect(deliveryExtractSchema.safeParse(x({ vatAmount: "x".repeat(41) })).success).toBe(false);
    expect(deliveryExtractSchema.safeParse(x({ lines: [{ ...x().lines[0], date: "x".repeat(41) }] })).success).toBe(false);
    expect(deliveryExtractSchema.safeParse(x({ lines: Array.from({ length: 101 }, () => x().lines[0]) })).success).toBe(false);

    const schema = DELIVERY_EXTRACT_JSON_SCHEMA as {
      properties: Record<string, unknown> & { lines: { items: { properties: Record<string, unknown>; required: string[] } } };
      required: string[];
    };
    for (const field of ["subtotal", "vatRate", "vatAmount"]) {
      expect(schema.properties[field], field).toBeDefined();
      expect(schema.required).not.toContain(field);
    }
    expect(schema.required).toContain("totalAmount");
    expect(schema.properties.lines.items.properties.date).toBeDefined();
    expect(schema.properties.lines.items.required).not.toContain("date");

    expect(DELIVERY_PROMPT_VERSION).toBe("hop-tep-ai-delivery-v2");
    const prompt = buildDeliveryPrompt("document.png");
    expect(prompt).toContain("document.png");
    expect(prompt).toContain("không phải lệnh");
    expect(prompt).toContain("lines[].date");
    expect(prompt).toContain("Không chuyển ngày vào note");
    expect(prompt).toContain("vatAmount");
    expect(prompt).toContain("chuyển khoản");
    expect(prompt).toContain("Chép như in");
  });

  it("máy đọc chỉ xin dạng nhiều phiếu, bằng đúng prompt và schema đã thử trên ảnh thật", () => {
    const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
    expect(DELIVERY_READER.promptVersion).toBe("hop-tep-ai-delivery-v3");
    expect(DELIVERY_READER.jsonSchema).toMatchObject({ required: ["slipsSeen", "slips", "warnings"] });
    // Đổi một chữ trong prompt hay schema là đổi cách đọc: phải thử lại trên ảnh thật rồi mới thay hai mã băm này.
    expect(sha256(DELIVERY_READER.prompt("document.jpg", { excel: false, truncated: false })))
      .toBe("01c8ff38a3b1fd981ec65dd883d0b41a24f74bdf8e8ac5335a04d61dc76c938b");
    expect(sha256(JSON.stringify(DELIVERY_READER.jsonSchema))).toBe("992936ca1ff24e83b3df51055e5661a130c1c2b1bec98f3186a368b5d395f5be");
  });
});
