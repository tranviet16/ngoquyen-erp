/**
 * Biến kết quả phân loại của AI thành đề xuất cho thẻ xác nhận của chủ. Hàm thuần — ứng viên do server nạp.
 *
 *   - Id ngoài tập ứng viên (hoặc không còn hoạt động) bị đổi thành null; mỗi lần loại được ghi vào `dropped`.
 *   - Dự án LUÔN là câu hỏi, trừ khi gợi ý của người tải trùng với lựa chọn của AI VÀ người tải xem được dự án
 *     đó. Độ tin AI tự báo không bao giờ xóa được câu hỏi.
 *   - NCC: khớp MST trước (`matchSupplierByMst`), rồi khớp tên (`findSimilarNames`); đội: theo xếp hạng của
 *     `resolveContractor` (điểm 1 = trùng mọi từ). Đúng một kết quả thì điền sẵn; 0 hoặc nhiều thì thành câu hỏi.
 *   - Chủ thể không phải câu hỏi: lấy theo dự án được chọn; AI chỉ dùng để cảnh báo khi bên mua trên giấy khác.
 *
 * Đề xuất chỉ lưu id; tên hiện ra lúc dựng thẻ (tên trong ERP có thể đổi).
 */

import { findSimilarNames } from "@/lib/master-data/name-match";
import { matchSupplierByMst, type SupplierLite } from "@/lib/du-an/dt-hd-tt/invoice-pdf/supplier-match";
import type { BankBookKind, LedgerEncoding } from "./bank-reconcile/bank-reconcile-types";
import type { Classification } from "./classify-schema";
import type { Confidence, DocType } from "./inbox-types";

const MAX_OPTIONS = 3;

export interface ResolveContext {
  /** Dự án đang hoạt động. */
  projectIds: ReadonlySet<number>;
  /** Chủ thể còn hiệu lực. */
  entityIds: ReadonlySet<number>;
  /** NCC đang hoạt động. */
  suppliers: readonly SupplierLite[];
  /** Xếp hạng đội theo tên in trên giấy (`resolveContractor`); `null` khi không phải đội. */
  contractorMatches: readonly { id: number; score: number }[] | null;
  hint: { projectId: number | null; uploaderCanView: boolean };
}

export interface DroppedId {
  field: string;
  id: number;
  reason: "not_candidate";
}

export interface ChoiceProposal {
  /** Điền sẵn khi không phải câu hỏi. */
  suggestedId: number | null;
  question: boolean;
  /** Tối đa 3 lựa chọn lấy từ ERP (thẻ thêm "Khác…" và "Không có trong danh sách"). */
  optionIds: number[];
}

export interface Proposal extends Record<string, unknown> {
  version: 1;
  docType: DocType;
  docTypeConfidence: Confidence;
  project: ChoiceProposal & { confidence: Confidence; evidence: string[] };
  entity: { aiId: number | null; confidence: Confidence; evidence: string[] };
  counterparty: ChoiceProposal & {
    role: Classification["counterparty"]["role"];
    printedName: string | null;
    printedTaxCode: string | null;
    evidence: string[];
    matchedBy: "mst" | "name" | "none";
  };
  documentDate: string | null;
  documentNumber: string | null;
  containsSeveralDocuments: boolean;
  summary: string;
  warnings: string[];
  dropped: DroppedId[];
  /** Tệp Excel khớp mẫu import (nhận diện bằng chữ ký sheet, không qua AI). */
  excel?: ExcelTemplateProposal;
  /** Sổ kế toán xuất từ phần mềm kế toán (nhận diện bằng tiêu đề và tên cột, không qua AI). */
  /** `wholeBook` vắng ở đề xuất ghi trước khi bộ đọc nhận "Sổ chi tiết tài khoản". */
  bankLedger?: { bookKind: BankBookKind; wholeBook?: boolean; encoding: LedgerEncoding; title: string };
}

/** Một mẫu import khớp với workbook, kèm điều chủ cần biết trước khi chuyển sang màn preview. */
export interface ExcelTemplateMatch {
  adapter: string;
  label: string;
  /** Mẫu chỉ nhập cho một công trình cố định (mã công trình). */
  fixedProjectCode: string | null;
  /** Mã công trình đọc được trong tệp (mẫu Quản lý Dự án Xây dựng). */
  fileProjectCode: string | null;
  /** Tên công trình ghi trong tệp (dòng "Công trình: …" của mẫu cố định công trình). */
  fileProjectName: string | null;
  /** Cảnh báo riêng của mẫu (có thể tạo công trình / chủ thể…). */
  warning: string | null;
}

export interface ExcelTemplateProposal {
  matches: ExcelTemplateMatch[];
}

const uniq = (ids: (number | null)[]) => [...new Set(ids.filter((id): id is number => id !== null))];

function keepCandidate(field: string, id: number | null, valid: ReadonlySet<number>, dropped: DroppedId[]): number | null {
  if (id === null) return null;
  if (valid.has(id)) return id;
  dropped.push({ field, id, reason: "not_candidate" });
  return null;
}

function resolveProject(ai: Classification["project"], ctx: ResolveContext, dropped: DroppedId[]): Proposal["project"] {
  const aiId = keepCandidate("project.id", ai.id, ctx.projectIds, dropped);
  const alternatives = ai.alternatives.map((id, i) => keepCandidate(`project.alternatives[${i}]`, id, ctx.projectIds, dropped));
  const hintId = ctx.hint.projectId !== null && ctx.hint.uploaderCanView && ctx.projectIds.has(ctx.hint.projectId) ? ctx.hint.projectId : null;
  const agreed = aiId !== null && hintId === aiId;
  return {
    suggestedId: agreed ? aiId : null,
    question: !agreed,
    optionIds: uniq([aiId, ...alternatives, hintId]).slice(0, MAX_OPTIONS),
    confidence: ai.confidence,
    evidence: ai.evidence,
  };
}

const settled = (id: number, matchedBy: "mst" | "name"): ChoiceProposal & { matchedBy: "mst" | "name" } =>
  ({ suggestedId: id, question: false, optionIds: [id], matchedBy });
const ask = (ids: number[], matchedBy: "mst" | "name" | "none"): ChoiceProposal & { matchedBy: "mst" | "name" | "none" } =>
  ({ suggestedId: null, question: true, optionIds: ids.slice(0, MAX_OPTIONS), matchedBy });

function resolveCounterparty(ai: Classification["counterparty"], ctx: ResolveContext): Proposal["counterparty"] {
  const base = { role: ai.role, printedName: ai.printedName, printedTaxCode: ai.printedTaxCode, evidence: ai.evidence };
  if (ai.role === "supplier") {
    const byMst = matchSupplierByMst(ai.printedTaxCode, ctx.suppliers);
    if (byMst.kind === "exact") return { ...base, ...settled(byMst.supplierId, "mst") };
    if (byMst.kind !== "none") return { ...base, ...ask(byMst.candidateIds, "mst") };
    const byName = ai.printedName ? findSimilarNames(ai.printedName, ctx.suppliers).map((s) => s.id) : [];
    if (byName.length === 1) return { ...base, ...settled(byName[0], "name") };
    return { ...base, ...ask(byName, byName.length ? "name" : "none") };
  }
  if (ai.role === "contractor") {
    const ranked = ctx.contractorMatches ?? [];
    const full = ranked.filter((c) => c.score >= 1);
    if (full.length === 1) return { ...base, ...settled(full[0].id, "name") };
    return { ...base, ...ask(ranked.map((c) => c.id), ranked.length ? "name" : "none") };
  }
  return { ...base, suggestedId: null, question: false, optionIds: [], matchedBy: "none" };
}

export function resolveProposal(ai: Classification, ctx: ResolveContext): Proposal {
  const dropped: DroppedId[] = [];
  const project = resolveProject(ai.project, ctx, dropped);
  const entityId = keepCandidate("entity.id", ai.entity.id, ctx.entityIds, dropped);
  return {
    version: 1,
    docType: ai.docType,
    docTypeConfidence: ai.docTypeConfidence,
    project,
    entity: { aiId: entityId, confidence: ai.entity.confidence, evidence: ai.entity.evidence },
    counterparty: resolveCounterparty(ai.counterparty, ctx),
    documentDate: ai.documentDate,
    documentNumber: ai.documentNumber,
    containsSeveralDocuments: ai.containsSeveralDocuments,
    summary: ai.summary,
    warnings: ai.warnings,
    dropped,
  };
}
