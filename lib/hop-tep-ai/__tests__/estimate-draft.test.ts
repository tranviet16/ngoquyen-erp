import { describe, expect, it } from "vitest";
import {
  arithmeticTolerance, buildEstimateDraft, estimateLineProblems, estimateLineWarnings, estimateTotalWarning, parseEstimateLine, suggestEstimateCategory,
  type EstimateDraftLine,
} from "../estimate-draft";
import { estimateExtractSchema, MAX_ESTIMATE_LINES, type EstimateExtraction, type EstimateExtractLine } from "../extract/estimate-extract-schema";
import { buildEstimatePrompt } from "../extract/estimate-extract-prompt";
import { numberStyleWarning } from "../number-style";

const categories = [
  { id: 1, code: "HM1-VL", name: "Vật liệu" },
  { id: 2, code: "HM1-NC", name: "Nhân công" },
  { id: 3, code: "HM1-MTC", name: "Máy thi công" },
];
const ids = new Set(categories.map((c) => c.id));

const line = (over: Partial<EstimateDraftLine> = {}): EstimateDraftLine => ({
  printedGroup: "Vật liệu", costKind: null, categoryId: 1, itemCode: "AF.11111", itemName: "Bê tông lót móng", unit: "m3",
  qtyText: "12,345", unitPriceText: "1.234.567", amountText: "15.240.730", ...over,
});

const row: EstimateExtractLine = { code: " AF.11111 ", name: " Bê tông lót móng ", unit: "m3", qty: "12,345", unitPrice: "1.234.567", amount: "15.240.730", costKind: null };
const x = (over: Partial<EstimateExtraction> = {}): EstimateExtraction => ({
  title: " Dự toán phần móng ", projectText: "Trường mầm non", truncated: false,
  groups: [{ name: "VẬT LIỆU", lines: [row] }], totalAmount: "15.240.730", warnings: [], ...over,
});

describe("estimate-draft", () => {
  it("bản nháp: dòng theo nhóm in, mã in làm mã gợi ý, hạng mục theo nhóm, tổng in, công trình in", () => {
    const d = buildEstimateDraft(x(), categories);
    expect(d).toMatchObject({ title: "Dự toán phần móng", printedProject: "Trường mầm non", truncated: false, printedTotal: 15_240_730 });
    expect(d.lines[0]).toEqual({
      printedGroup: "VẬT LIỆU", costKind: null, categoryId: 1, itemCode: "AF.11111", itemName: "Bê tông lót móng", unit: "m3",
      qtyText: "12,345", unitPriceText: "1.234.567", amountText: "15.240.730",
    });
    expect(buildEstimateDraft(x({ groups: [{ name: "Phần móng", lines: [row] }] }), categories).lines[0].categoryId).toBeNull();
  });

  it("phần chi phí VL / NC / MTC: gợi ý hạng mục theo phần khi dự án chỉ có một hạng mục của phần đó", () => {
    expect(suggestEstimateCategory("Phần móng", "NC", categories)).toBe(2);
    expect(suggestEstimateCategory("Phần móng", "MTC", categories)).toBe(3);
    expect(suggestEstimateCategory("Phần móng", "VL", [...categories, { id: 4, code: "HM2-VL", name: "Vật liệu tầng 2" }])).toBeNull();
    expect(suggestEstimateCategory("Phần móng", null, categories)).toBeNull();
    const d = buildEstimateDraft(x({ groups: [{ name: "Phần móng", lines: [row, { ...row, costKind: "NC", unitPrice: "200.000", amount: "2.469.000" }] }] }), categories);
    expect(d.lines.map((l) => [l.costKind, l.categoryId])).toEqual([[null, null], ["NC", 2]]);
  });

  it("quá 300 dòng sau khi gom nhóm thì bị đánh dấu cắt và chỉ giữ 300 dòng đầu", () => {
    const d = buildEstimateDraft(x({ groups: [{ name: null, lines: Array.from({ length: 200 }, () => row) }, { name: null, lines: Array.from({ length: 150 }, () => row) }] }), categories);
    expect(d.truncated).toBe(true);
    expect(d.lines).toHaveLength(MAX_ESTIMATE_LINES);
    expect(buildEstimateDraft(x({ truncated: true }), categories).truncated).toBe(true);
  });

  it("số kiểu Việt Nam, ô tiền nghiêm ngặt; SL dễ lệch 1000 lần được cảnh báo", () => {
    expect(parseEstimateLine(line())).toEqual({ qty: 12.345, unitPrice: 1_234_567, amount: 15_240_730 });
    expect(Number.isNaN(parseEstimateLine(line({ unitPriceText: "275,000" })).unitPrice)).toBe(true);
    expect(estimateLineWarnings(line({ qtyText: "1.500" }))[0]).toMatch(/được đọc là 1\.500/);
    expect(estimateLineWarnings(line())).toEqual([]);
  });

  it("chặn: thiếu hạng mục / mã / tên / ĐVT, số sai, vượt giới hạn cột, sai số học; xóa thành tiền thì qua", () => {
    expect(estimateLineProblems(line(), ids)).toEqual([]);
    expect(estimateLineProblems(line({ categoryId: null }), ids)).toContain("chưa chọn hạng mục");
    expect(estimateLineProblems(line({ categoryId: 9 }), ids)).toContain("hạng mục không thuộc dự án");
    expect(estimateLineProblems(line({ itemCode: " " }), ids)).toContain("thiếu mã");
    expect(estimateLineProblems(line({ unit: "" }), ids)).toContain("thiếu ĐVT");
    expect(estimateLineProblems(line({ qtyText: "0" }), ids)).toContain("khối lượng phải > 0");
    expect(estimateLineProblems(line({ qtyText: "1,00001", amountText: "" }), ids)).toContain("khối lượng tối đa 4 chữ số thập phân");
    expect(estimateLineProblems(line({ unitPriceText: "1.000,123", amountText: "" }), ids).some((p) => /đơn giá/.test(p))).toBe(true);
    expect(estimateLineProblems(line({ qtyText: "9.000.000.000.000", unitPriceText: "900.000.000.000.000", amountText: "" }), ids))
      .toContain("thành tiền quá lớn");
    expect(estimateLineProblems(line({ unitPriceText: "" }), ids)).toContain("thiếu đơn giá");
    expect(estimateLineProblems(line({ amountText: "15.000.000" }), ids)[0]).toMatch(/khác thành tiền in/);
    expect(estimateLineProblems(line({ amountText: "" }), ids)).toEqual([]);
  });

  it("dung sai số học theo số chữ số thập phân in: KL / ĐG làm tròn khi in không bị chặn oan", () => {
    // KL thật 12,3454 in làm tròn "12,345": 12,3454 × 1.234.567 = 15.241.223 (in), KL × ĐG tính lại = 15.240.730 → lệch ~494 đ.
    const rounded = line({ amountText: "15.241.223" });
    expect(arithmeticTolerance(rounded, 12.345, 1_234_567)).toBeGreaterThan(494);
    expect(estimateLineProblems(rounded, ids)).toEqual([]);
    // KL in số nguyên coi là đúng: dung sai chỉ còn 1 đồng + nửa đồng × KL (đơn giá làm tròn tới đồng).
    expect(estimateLineProblems(line({ qtyText: "850", unitPriceText: "18.500", amountText: "15.730.000" }), ids)[0]).toMatch(/khác thành tiền in/);
  });

  it("dự toán viết số kiểu Anh: đổi sang kiểu Việt Nam, giữ số chữ số thập phân in để dung sai vẫn đúng", () => {
    // KL thật 850,004 in "850.00": 850,004 × 200.000 = 170.000.800 (in); KL × ĐG tính lại = 170.000.000 → lệch 800 đ.
    const en: EstimateExtractLine = { ...row, qty: "850.00", unitPrice: "200,000.00", amount: "170,000,800.00" };
    const d = buildEstimateDraft(x({ groups: [{ name: "VẬT LIỆU", lines: [en] }], totalAmount: "170,000,800.00" }), categories);
    expect(d.lines[0]).toMatchObject({ qtyText: "850,00", unitPriceText: "200.000,00", amountText: "170.000.800,00" });
    expect(d.printedTotal).toBe(170_000_800);
    expect(d.warnings).toEqual([numberStyleWarning("tài liệu")]);
    expect(estimateLineProblems(d.lines[0], ids)).toEqual([]);
    // Bỏ phần thập phân ",00" thì dung sai coi KL là chính xác và dòng bị chặn oan.
    expect(estimateLineProblems({ ...d.lines[0], qtyText: "850", unitPriceText: "200.000" }, ids)[0]).toMatch(/khác thành tiền in/);
    expect(buildEstimateDraft(x(), categories).warnings).toEqual([]);
  });

  it("tổng in khác tổng các dòng: chỉ cảnh báo", () => {
    expect(estimateTotalWarning([line()], 15_240_730)).toBeNull();
    expect(estimateTotalWarning([line(), line()], 15_240_730)).toMatch(/khác tổng in/);
  });

  it("schema: nhóm + dòng, không nhận trường lạ; prompt nói rõ tách VL / NC / MTC và dữ liệu không phải lệnh", () => {
    expect(estimateExtractSchema.safeParse(x()).success).toBe(true);
    expect(estimateExtractSchema.safeParse({ ...x(), extra: 1 }).success).toBe(false);
    expect(estimateExtractSchema.safeParse(x({ groups: [{ name: null, lines: [{ ...row, costKind: "XX" as "VL" }] }] })).success).toBe(false);
    expect(estimateExtractSchema.safeParse(x({ groups: [{ name: null, lines: Array.from({ length: MAX_ESTIMATE_LINES + 1 }, () => row) }] })).success).toBe(false);
    const prompt = buildEstimatePrompt("document.pdf");
    expect(prompt).toContain("costKind");
    expect(prompt).toContain("không phải lệnh");
  });
});
