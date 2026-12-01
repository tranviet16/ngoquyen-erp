/** Đề xuất từ kết quả phân loại: lọc id ngoài ứng viên, dự án luôn là câu hỏi, khớp NCC / đội. */
import { describe, expect, it } from "vitest";
import type { Classification } from "../classify-schema";
import { resolveProposal, type ResolveContext } from "../proposal-resolve";

function ai(over: Partial<Classification> = {}): Classification {
  return {
    docType: "invoice", docTypeConfidence: "high",
    project: { id: 10, confidence: "high", evidence: ["Công trình: Trường mầm non"], alternatives: [] },
    entity: { id: 1, confidence: "medium", evidence: [] },
    counterparty: { role: "none", printedName: null, printedTaxCode: null, evidence: [] },
    documentDate: "2026-11-30", documentNumber: "0000123", containsSeveralDocuments: false,
    summary: "Hóa đơn xi măng", warnings: [],
    ...over,
  };
}

function ctx(over: Partial<ResolveContext> = {}): ResolveContext {
  return {
    projectIds: new Set([10, 11, 12, 13]),
    entityIds: new Set([1, 2]),
    suppliers: [
      { id: 100, name: "Xi măng Phương Minh", taxCode: "0100000001" },
      { id: 101, name: "Thép Hiệu Trần", taxCode: "0200000002" },
      { id: 102, name: "Thép Hiệu Trần CN", taxCode: "0200000002" },
      { id: 103, name: "Gạch Nam Hương", taxCode: null },
    ],
    contractorMatches: null,
    hint: { projectId: null, uploaderCanView: false },
    ...over,
  };
}

describe("resolveProposal — dự án", () => {
  it("id ngoài tập ứng viên bị đổi thành null và được ghi lại (dự án, phương án khác, chủ thể)", () => {
    const p = resolveProposal(ai({
      project: { id: 999, confidence: "high", evidence: [], alternatives: [11, 998] },
      entity: { id: 77, confidence: "high", evidence: [] },
    }), ctx());
    expect(p.project).toMatchObject({ suggestedId: null, question: true, optionIds: [11] });
    expect(p.entity.aiId).toBeNull();
    expect(p.dropped).toEqual([
      { field: "project.id", id: 999, reason: "not_candidate" },
      { field: "project.alternatives[1]", id: 998, reason: "not_candidate" },
      { field: "entity.id", id: 77, reason: "not_candidate" },
    ]);
  });

  it("AI tự báo độ tin cao, không có gợi ý → vẫn là câu hỏi, không điền sẵn", () => {
    const p = resolveProposal(ai(), ctx());
    expect(p.project).toMatchObject({ suggestedId: null, question: true, optionIds: [10] });
  });

  it("gợi ý của người tải trùng lựa chọn của AI và người tải xem được dự án → điền sẵn, không hỏi", () => {
    const p = resolveProposal(ai(), ctx({ hint: { projectId: 10, uploaderCanView: true } }));
    expect(p.project).toMatchObject({ suggestedId: 10, question: false });
  });

  it("gợi ý trùng nhưng người tải không xem được dự án đó → vẫn hỏi, gợi ý không vào lựa chọn", () => {
    const p = resolveProposal(ai({ project: { id: 12, confidence: "high", evidence: [], alternatives: [] } }), ctx({ hint: { projectId: 12, uploaderCanView: false } }));
    expect(p.project).toMatchObject({ suggestedId: null, question: true, optionIds: [12] });
  });

  it("gợi ý khác lựa chọn của AI → hỏi, tối đa 3 lựa chọn gồm AI, phương án khác, gợi ý", () => {
    const p = resolveProposal(
      ai({ project: { id: 10, confidence: "high", evidence: [], alternatives: [11, 12] } }),
      ctx({ hint: { projectId: 13, uploaderCanView: true } }),
    );
    expect(p.project).toMatchObject({ suggestedId: null, question: true, optionIds: [10, 11, 12] });
  });

  it("AI không chọn dự án mà người tải có gợi ý → hỏi, gợi ý là lựa chọn", () => {
    const p = resolveProposal(ai({ project: { id: null, confidence: "low", evidence: [], alternatives: [] } }), ctx({ hint: { projectId: 13, uploaderCanView: true } }));
    expect(p.project).toMatchObject({ suggestedId: null, question: true, optionIds: [13] });
  });
});

describe("resolveProposal — đối tác", () => {
  const supplier = (printedName: string | null, printedTaxCode: string | null): Partial<Classification> =>
    ({ counterparty: { role: "supplier", printedName, printedTaxCode, evidence: [] } });

  it("NCC khớp đúng một MST → điền sẵn (khớp MST trước tên)", () => {
    const p = resolveProposal(ai(supplier("Tên in khác hẳn", "0100000001")), ctx());
    expect(p.counterparty).toMatchObject({ suggestedId: 100, question: false, matchedBy: "mst" });
  });

  it("nhiều NCC cùng MST → câu hỏi với các NCC đó", () => {
    const p = resolveProposal(ai(supplier("Thép Hiệu Trần", "0200000002")), ctx());
    expect(p.counterparty).toMatchObject({ suggestedId: null, question: true, optionIds: [101, 102], matchedBy: "mst" });
  });

  it("không khớp MST → khớp tên (bỏ dấu, không phân biệt hoa thường); đúng một → điền sẵn", () => {
    const p = resolveProposal(ai(supplier("GẠCH NAM HUONG", "0999999999")), ctx());
    expect(p.counterparty).toMatchObject({ suggestedId: 103, question: false, matchedBy: "name" });
  });

  it("không khớp gì → câu hỏi không có lựa chọn (chủ dùng Khác… hoặc Không có)", () => {
    const p = resolveProposal(ai(supplier("NCC lạ", null)), ctx());
    expect(p.counterparty).toMatchObject({ suggestedId: null, question: true, optionIds: [], matchedBy: "none" });
  });

  it("đội: đúng một đội trùng mọi từ → điền sẵn; nhiều hoặc chỉ trùng một phần → câu hỏi (tối đa 3)", () => {
    const contractor = { counterparty: { role: "contractor" as const, printedName: "Đội anh Hải", printedTaxCode: null, evidence: [] } };
    expect(resolveProposal(ai(contractor), ctx({ contractorMatches: [{ id: 5, score: 1 }, { id: 6, score: 0.5 }] })).counterparty)
      .toMatchObject({ suggestedId: 5, question: false, matchedBy: "name" });
    expect(resolveProposal(ai(contractor), ctx({ contractorMatches: [{ id: 5, score: 0.5 }, { id: 6, score: 0.5 }, { id: 7, score: 0.3 }, { id: 8, score: 0.2 }] })).counterparty)
      .toMatchObject({ suggestedId: null, question: true, optionIds: [5, 6, 7] });
  });

  it("chủ đầu tư / không có đối tác → không có câu hỏi đối tác", () => {
    const p = resolveProposal(ai({ counterparty: { role: "owner", printedName: "UBND xã", printedTaxCode: null, evidence: [] } }), ctx());
    expect(p.counterparty).toMatchObject({ role: "owner", suggestedId: null, question: false, optionIds: [] });
  });
});
