/** Bản tóm tắt CSV của Excel không khớp mẫu: giới hạn sheet / dòng / cột / dung lượng; đề xuất AI cho Excel bị giới hạn loại. */
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { restrictExcelAiProposal, excelTemplateProposal } from "../excel-proposal";
import { CSV_LIMITS, workbookToCsv } from "../excel-to-csv";
import { resolveProposal } from "../proposal-resolve";

function wb(sheets: Record<string, unknown[][]>): XLSX.WorkBook {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  return book;
}

describe("workbookToCsv", () => {
  it("mỗi sheet một khối có tiêu đề; ô có dấu phẩy / ngoặc kép được đặt trong ngoặc, xuống dòng gộp lại", () => {
    const { text, truncated } = workbookToCsv(wb({ "Vật tư": [["Tên", "Ghi chú"], ["Cát, đá", 'loại "A"\nhạt to']] }));
    expect(truncated).toBe(false);
    expect(text).toBe('### Sheet: Vật tư\nTên,Ghi chú\n"Cát, đá","loại ""A"" hạt to"\n');
  });

  it("cắt còn 10 sheet × 60 dòng × 30 cột và báo đã cắt", () => {
    const rows = Array.from({ length: 100 }, (_, r) => Array.from({ length: 40 }, (_, c) => `r${r}c${c}`));
    const sheets = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`S${i}`, i === 0 ? rows : [["x"]]]));
    const { text, truncated } = workbookToCsv(wb(sheets));
    expect(truncated).toBe(true);
    expect(text.match(/^### Sheet:/gm)).toHaveLength(10);
    const first = text.split("### Sheet: S1")[0].trim().split("\n").slice(1);
    expect(first).toHaveLength(CSV_LIMITS.rows);
    expect(first[0].split(",")).toHaveLength(CSV_LIMITS.cols);
  });

  it("không vượt 200 KB", () => {
    const big = Array.from({ length: 60 }, () => Array.from({ length: 30 }, () => "x".repeat(200)));
    const { text, truncated } = workbookToCsv(wb({ A: big, B: big }));
    expect(truncated).toBe(true);
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(CSV_LIMITS.bytes);
  });
});

describe("đề xuất cho Excel", () => {
  const ai = (docType: "invoice" | "other" | "unreadable") => resolveProposal({
    docType, docTypeConfidence: "high",
    project: { id: null, confidence: "low", evidence: [], alternatives: [] },
    entity: { id: null, confidence: "low", evidence: [] },
    counterparty: { role: "none", printedName: null, printedTaxCode: null, evidence: [] },
    documentDate: null, documentNumber: null, containsSeveralDocuments: false, summary: "", warnings: [],
  }, { projectIds: new Set(), entityIds: new Set(), suppliers: [], contractorMatches: null, hint: { projectId: null, uploaderCanView: false } });

  it("AI đọc bản tóm tắt CSV chỉ trả được văn bản khác / không đọc được; loại khác bị đổi về văn bản khác kèm cảnh báo", () => {
    expect(restrictExcelAiProposal(ai("other")).docType).toBe("other");
    expect(restrictExcelAiProposal(ai("unreadable")).docType).toBe("unreadable");
    const forced = restrictExcelAiProposal(ai("invoice"));
    expect(forced.docType).toBe("other");
    expect(forced.warnings.at(-1)).toContain("Hóa đơn đầu vào");
  });

  it("đề xuất theo mẫu không qua AI: dự án vẫn là câu hỏi, không có đối tác", () => {
    const p = excelTemplateProposal([{ adapter: "sl-dt", label: "SL - DT", fixedProjectCode: null, fileProjectCode: null, fileProjectName: null, warning: null }]);
    expect(p).toMatchObject({ docType: "import_excel", project: { question: true }, counterparty: { role: "none", question: false }, excel: { matches: [{ adapter: "sl-dt" }] } });
  });
});
