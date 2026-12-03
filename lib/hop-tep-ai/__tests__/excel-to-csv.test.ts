/** Bản tóm tắt CSV của Excel không khớp mẫu: giới hạn sheet / dòng / cột / dung lượng; đề xuất AI cho Excel bị giới hạn loại. */
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { restrictExcelAiProposal, excelTemplateProposal } from "../excel-proposal";
import { CSV_LIMITS, DETAIL_CSV_LIMITS, workbookBufferToDetailCsv, workbookToCsv } from "../excel-to-csv";
import { resolveProposal } from "../proposal-resolve";

function wb(sheets: Record<string, unknown[][]>): XLSX.WorkBook {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  return book;
}
const xlsx = (sheets: Record<string, unknown[][]>) => XLSX.write(wb(sheets), { type: "buffer", bookType: "xlsx" }) as Buffer;
/** Báo giá dạng tệp thật (67 dòng với 52 dòng hàng): 9 dòng đầu trang, các dòng hàng, tổng, câu VAT, ký tên ở cuối. */
const quoteRows = (lines: number) => [
  ["CÔNG TY VẬT TƯ ÁNH DƯƠNG"], ["Địa chỉ"], ["Mã số thuế"], ["Điện thoại"], ["PHIẾU BÁO GIÁ"], ["Ngày 23 tháng 11 năm 2026"],
  ["Kính gửi: Công ty xây dựng"], ["Người liên hệ"], ["STT", "Tên sản phẩm", "ĐVT", "SL", "Đơn giá"],
  ...Array.from({ length: lines }, (_, i) => [i + 1, `Hàng ${i + 1}`, "m", 10, "1,000"]),
  ["TỔNG CỘNG", "", "", "", "52,000"], ["Giá trên đã bao gồm VAT"], ["Trân trọng"], ["Người lập", "Giám đốc"], [""], ["Ký tên"],
];

describe("workbookBufferToDetailCsv (đọc chi tiết, cả workbook)", () => {
  it("báo giá 52 dòng hàng gửi đủ, kể cả tổng và câu VAT ở cuối (bản phân loại cắt ở 60 dòng)", () => {
    const buf = xlsx({ "Báo giá": quoteRows(52) });
    const detail = workbookBufferToDetailCsv(buf);
    expect(detail.truncated).toBe(false);
    expect(detail.text).toContain('52,Hàng 52,m,10,"1,000"');
    expect(detail.text).toContain("Giá trên đã bao gồm VAT");
    expect(detail.text).toContain("Ký tên");
    const classify = workbookToCsv(XLSX.read(buf, { type: "buffer", sheetRows: 61 }));
    expect(classify.truncated).toBe(true);
    expect(classify.text).not.toContain("Hàng 52");
    expect(classify.text).not.toContain("Giá trên đã bao gồm VAT");
  });

  it(`dài hơn ${DETAIL_CSV_LIMITS.rows} dòng / ${DETAIL_CSV_LIMITS.cols} cột thì cắt và báo đã cắt`, () => {
    const long = workbookBufferToDetailCsv(xlsx({ A: quoteRows(450) }));
    expect(long.truncated).toBe(true);
    expect(long.text.trim().split("\n").slice(1)).toHaveLength(DETAIL_CSV_LIMITS.rows);
    const wide = workbookBufferToDetailCsv(xlsx({ A: [Array.from({ length: 45 }, (_, c) => `c${c}`)] }));
    expect(wide.truncated).toBe(true);
    expect(wide.text.trim().split("\n")[1].split(",")).toHaveLength(DETAIL_CSV_LIMITS.cols);
  });

  it("tệp không qua kiểm tra zip hoặc workbook trống bị từ chối", () => {
    expect(() => workbookBufferToDetailCsv(Buffer.from("PK\u0003\u0004hỏng"))).toThrow(/Excel/);
    expect(() => workbookBufferToDetailCsv(xlsx({ A: [] }))).toThrow("Workbook trống — không có gì để AI đọc");
  });
});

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
  const ai = (docType: "invoice" | "price_quote" | "other" | "unreadable") => resolveProposal({
    docType, docTypeConfidence: "high",
    project: { id: null, confidence: "low", evidence: [], alternatives: [] },
    entity: { id: null, confidence: "low", evidence: [] },
    counterparty: { role: "none", printedName: null, printedTaxCode: null, evidence: [] },
    documentDate: null, documentNumber: null, containsSeveralDocuments: false, summary: "", warnings: [],
  }, { projectIds: new Set(), entityIds: new Set(), suppliers: [], contractorMatches: null, hint: { projectId: null, uploaderCanView: false } });

  it("AI đọc bản tóm tắt CSV chỉ trả được báo giá NCC / văn bản khác / không đọc được; loại khác bị đổi về văn bản khác kèm cảnh báo", () => {
    expect(restrictExcelAiProposal(ai("price_quote")).docType).toBe("price_quote");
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
