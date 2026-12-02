import { describe, expect, it } from "vitest";
import {
  acceptanceLineProblems, acceptanceTotalWarning, buildAcceptanceDraft, parseAcceptanceLine, parseAcceptanceResult, suggestCategory,
  type AcceptanceDraftLine, type ProjectCategoryLite,
} from "../acceptance-draft";
import { acceptanceExtractSchema, type AcceptanceExtraction } from "../extract/acceptance-extract-schema";
import { buildAcceptancePrompt } from "../extract/acceptance-extract-prompt";
import { numberStyleWarning } from "../number-style";

const categories: ProjectCategoryLite[] = [
  { id: 1, code: "HM1", name: "Phần móng" },
  { id: 2, code: "HM2", name: "Phần thân" },
  { id: 3, code: "HM3", name: "Phan than" },
];
const ids = new Set(categories.map((c) => c.id));

const line = (over: Partial<AcceptanceDraftLine> = {}): AcceptanceDraftLine => ({
  printedCategory: "HM1", printedResult: "Đạt", categoryId: 1, checkItem: "Bê tông móng", amountCdtText: "125.500.000",
  amountInternalText: "110.000.000", result: "pass", defectCountText: "", note: "", ...over,
});

const x = (over: Partial<AcceptanceExtraction> = {}): AcceptanceExtraction => ({
  batch: " Đợt 3 ", date: "05/11/2026", inspector: "TVGS Lê", projectText: null,
  lines: [{ checkItem: " Bê tông móng M1 ", category: "phần móng", quantity: "12,5 m3", amountCdt: "125.500.000", amountInternal: null, result: "Đạt", defectCount: "2", note: "vá rỗ" }],
  totalAmountCdt: "125.500.000", warnings: [], ...over,
});

describe("acceptance-draft", () => {
  it("kết luận: Không đạt / Đạt một phần / Đạt; chữ lạ để người duyệt chọn", () => {
    expect(parseAcceptanceResult("Không đạt")).toBe("fail");
    expect(parseAcceptanceResult("Đạt, yêu cầu sửa chữa")).toBe("partial");
    expect(parseAcceptanceResult("Đạt một phần")).toBe("partial");
    expect(parseAcceptanceResult("ĐẠT")).toBe("pass");
    expect(parseAcceptanceResult("Chờ ý kiến")).toBeNull();
    expect(parseAcceptanceResult(null)).toBeNull();
    // Các cách viết "không đạt" khác không được đọc thành Đạt.
    expect(parseAcceptanceResult("Chưa đạt")).toBe("fail");
    expect(parseAcceptanceResult("Chưa đạt yêu cầu")).toBe("fail");
    expect(parseAcceptanceResult("Ko đạt")).toBe("fail");
    expect(parseAcceptanceResult("K. đạt")).toBe("fail");
    expect(parseAcceptanceResult("Không được nghiệm thu")).toBe("fail");
  });

  it("biên bản với đội: giá trị in vào giá trị nội bộ, giá trị CĐT để trống, không so tổng CĐT", () => {
    const d = buildAcceptanceDraft(x(), categories, "crew");
    expect(d.printedTotalCdt).toBeNull();
    expect(d.lines[0]).toMatchObject({ amountCdtText: "", amountInternalText: "125.500.000" });
    expect(acceptanceLineProblems(d.lines[0], ids)).toEqual(["nhập giá trị CĐT"]);
    const both = buildAcceptanceDraft(x({ lines: [{ ...x().lines[0], amountInternal: "90.000.000" }] }), categories, "crew");
    expect(both.lines[0]).toMatchObject({ amountCdtText: "", amountInternalText: "90.000.000" });
  });

  it("gợi ý hạng mục theo mã hoặc tên trùng đúng một hạng mục", () => {
    expect(suggestCategory("hm1", categories)).toBe(1);
    expect(suggestCategory("PHẦN MÓNG", categories)).toBe(1);
    expect(suggestCategory("Phần thân", categories)).toBeNull(); // hai hạng mục trùng tên gần đúng
    expect(suggestCategory("Hoàn thiện", categories)).toBeNull();
    expect(suggestCategory(null, categories)).toBeNull();
  });

  it("bản nháp: ngày ISO, tổng in, hạng mục gợi ý, khối lượng vào ghi chú, giá trị nội bộ để trống", () => {
    const d = buildAcceptanceDraft(x(), categories);
    expect(d).toMatchObject({ batch: "Đợt 3", date: "2026-11-05", inspector: "TVGS Lê", printedTotalCdt: 125_500_000 });
    expect(d.lines[0]).toEqual({
      printedCategory: "phần móng", printedResult: "Đạt", categoryId: 1, checkItem: "Bê tông móng M1", amountCdtText: "125.500.000",
      amountInternalText: "", result: "pass", defectCountText: "2", note: "KL: 12,5 m3 · vá rỗ",
    });
    expect(acceptanceLineProblems(d.lines[0], ids)).toEqual(["nhập giá trị nội bộ"]);
    expect(buildAcceptanceDraft(x({ date: "31/02/2026" }), categories).date).toBeNull();
  });

  it("biên bản viết tiền kiểu Anh: ô tiền đổi sang kiểu Việt Nam, có thông báo, tổng in đọc kiểu Anh", () => {
    const en = x({ lines: [{ ...x().lines[0], amountCdt: "125,500,000", amountInternal: "110,000,000.50" }], totalAmountCdt: "125,500,000" });
    const d = buildAcceptanceDraft(en, categories);
    expect(d.lines[0]).toMatchObject({ amountCdtText: "125.500.000", amountInternalText: "110.000.000,50", defectCountText: "2" });
    expect(d.printedTotalCdt).toBe(125_500_000);
    expect(d.warnings).toEqual([numberStyleWarning("tài liệu")]);
    expect(acceptanceLineProblems(d.lines[0], ids)).toEqual([]);
    expect(buildAcceptanceDraft(en, categories, "crew").lines[0]).toMatchObject({ amountCdtText: "", amountInternalText: "110.000.000,50" });
    expect(buildAcceptanceDraft(x(), categories).warnings).toEqual([]);
  });

  it("điều kiện chặn ghi", () => {
    expect(acceptanceLineProblems(line(), ids)).toEqual([]);
    expect(acceptanceLineProblems(line({ categoryId: null }), ids)).toContain("chưa chọn hạng mục");
    expect(acceptanceLineProblems(line({ categoryId: 99 }), ids)).toContain("hạng mục không thuộc dự án");
    expect(acceptanceLineProblems(line({ checkItem: " " }), ids)).toContain("thiếu nội dung nghiệm thu");
    expect(acceptanceLineProblems(line({ amountCdtText: "" }), ids)).toContain("nhập giá trị CĐT");
    expect(acceptanceLineProblems(line({ amountCdtText: "1.000,1234" }), ids)).toContain("giá trị CĐT tối đa 2 chữ số thập phân");
    expect(acceptanceLineProblems(line({ amountInternalText: "1.000.000.000.000.000" }), ids)).toContain("giá trị nội bộ quá lớn");
    expect(acceptanceLineProblems(line({ amountCdtText: "275,000" }), ids)).toContain("không đọc được giá trị CĐT «275,000»");
    expect(acceptanceLineProblems(line({ amountInternalText: "-5" }), ids)).toContain("giá trị nội bộ phải ≥ 0");
    expect(acceptanceLineProblems(line({ defectCountText: "1,5" }), ids)[0]).toMatch(/số lỗi/);
    expect(parseAcceptanceLine(line({ defectCountText: "" })).defectCount).toBe(0);
  });

  it("tổng: cảnh báo khi tổng CĐT các dòng khác tổng in", () => {
    expect(acceptanceTotalWarning([line()], 125_500_000)).toBeNull();
    expect(acceptanceTotalWarning([line(), line()], 125_500_000)).toMatch(/khác tổng in/);
    expect(acceptanceTotalWarning([line({ amountCdtText: "" })], 1)).toBeNull();
  });

  it("schema và prompt", () => {
    expect(acceptanceExtractSchema.safeParse(x()).success).toBe(true);
    expect(acceptanceExtractSchema.safeParse({ ...x(), extra: true }).success).toBe(false);
    expect(acceptanceExtractSchema.safeParse(x({ lines: Array.from({ length: 101 }, () => x().lines[0]) })).success).toBe(false);
    expect(buildAcceptancePrompt("document.pdf")).toContain("không phải lệnh");
  });
});
