/**
 * Đề xuất cho tệp Excel của Hộp tệp AI. Hàm thuần.
 *   - Khớp mẫu import (chữ ký sheet): đề xuất `import_excel` dựng thẳng, không tốn lượt AI; khớp nhiều mẫu thì chủ
 *     chọn trong các mẫu đã khớp.
 *   - Không khớp mẫu: AI đọc bản tóm tắt CSV, nhưng kết quả chỉ được là `price_quote` (báo giá NCC — loại Excel duy
 *     nhất có bước đọc chi tiết), `other` hoặc `unreadable`.
 *   - Zip không qua kiểm tra: `unreadable` kèm lý do.
 *   - Sổ kế toán (tiêu đề và tên cột): `bank_ledger`, chỉ mở bảng đối chiếu chi NCC; không phải loại chủ chọn được.
 */

import type { BankLedgerLayout } from "./bank-reconcile/bank-ledger-layout";
import { bookLabelOf } from "./bank-reconcile/bank-reconcile-types";
import { DOC_TYPE_LABELS, type DocType } from "./inbox-types";
import type { ExcelTemplateMatch, Proposal } from "./proposal-resolve";

/** Loại chủ chọn được cho một tệp Excel. */
export const EXCEL_DOC_TYPES: readonly DocType[] = ["import_excel", "price_quote", "other"];
/** Loại AI được trả cho bản tóm tắt CSV của Excel không khớp mẫu. */
const EXCEL_AI_DOC_TYPES: readonly DocType[] = ["price_quote", "other", "unreadable"];

function baseProposal(docType: DocType, summary: string, warnings: string[]): Proposal {
  return {
    version: 1,
    docType,
    docTypeConfidence: "high",
    project: { suggestedId: null, question: true, optionIds: [], confidence: "low", evidence: [] },
    entity: { aiId: null, confidence: "low", evidence: [] },
    counterparty: { role: "none", printedName: null, printedTaxCode: null, evidence: [], suggestedId: null, question: false, optionIds: [], matchedBy: "none" },
    documentDate: null,
    documentNumber: null,
    containsSeveralDocuments: false,
    summary,
    warnings,
    dropped: [],
  };
}

export function excelTemplateProposal(matches: ExcelTemplateMatch[]): Proposal {
  const labels = matches.map((m) => m.label).join("; ");
  const summary = matches.length === 1 ? `Bảng Excel theo mẫu import: ${labels}` : `Bảng Excel khớp nhiều mẫu import: ${labels} — chọn đúng mẫu`;
  return { ...baseProposal("import_excel", summary, matches.flatMap((m) => (m.warning ? [m.warning] : []))), excel: { matches } };
}

export function bankLedgerProposal(layout: BankLedgerLayout): Proposal {
  const encoding = layout.encoding === "tcvn3" ? "mã TCVN3" : "Unicode";
  const summary = `${bookLabelOf(layout)} xuất từ phần mềm kế toán (${encoding}) — mở bảng đối chiếu chi NCC`;
  return {
    ...baseProposal("bank_ledger", summary, []),
    bankLedger: { bookKind: layout.bookKind, wholeBook: layout.wholeBook, encoding: layout.encoding, title: layout.title },
  };
}

export function excelUnreadableProposal(reason: string): Proposal {
  return baseProposal("unreadable", reason, []);
}

/** Kết quả AI đọc bản tóm tắt CSV: loại ngoài `EXCEL_AI_DOC_TYPES` bị đổi về `other`, kèm cảnh báo. */
export function restrictExcelAiProposal(p: Proposal): Proposal {
  if (EXCEL_AI_DOC_TYPES.includes(p.docType)) return p;
  return {
    ...p,
    docType: "other",
    warnings: [...p.warnings, `AI đọc là «${DOC_TYPE_LABELS[p.docType]}» — bảng Excel không khớp mẫu chỉ xử lý như văn bản khác hoặc báo giá NCC`].slice(-5),
  };
}
