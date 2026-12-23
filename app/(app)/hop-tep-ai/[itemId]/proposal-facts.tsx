/**
 * Phần chỉ đọc của đề xuất AI: tóm tắt, số / ngày tài liệu, trích dẫn, cảnh báo. Trích dẫn và mọi chữ của AI
 * hiện dạng chữ thường (React tự thoát ký tự) — không bao giờ là HTML hay link.
 */

import type { Proposal } from "@/lib/hop-tep-ai/proposal-resolve";
import { CONFIDENCE_LABELS, DOC_TYPE_LABELS } from "@/lib/hop-tep-ai/inbox-types";

function Quotes({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="text-xs text-muted-foreground">
      <span className="font-medium">{label}:</span>
      <ul className="ml-4 list-disc">{items.map((q, i) => <li key={i}>“{q}”</li>)}</ul>
    </div>
  );
}

export function ProposalFacts({ proposal }: { proposal: Proposal }) {
  return (
    <div className="space-y-2 rounded-md bg-muted/40 p-3 text-sm">
      <div>
        <span className="font-medium">AI đọc là: </span>
        {DOC_TYPE_LABELS[proposal.docType]} (độ tin {CONFIDENCE_LABELS[proposal.docTypeConfidence]})
        {proposal.documentNumber && <> · số {proposal.documentNumber}</>}
        {proposal.documentDate && <> · ngày {proposal.documentDate}</>}
      </div>
      {proposal.summary && <p className="whitespace-pre-line">{proposal.summary}</p>}
      <Quotes label="Căn cứ chọn dự án" items={proposal.project.evidence} />
      <Quotes label="Căn cứ về đối tác" items={proposal.counterparty.evidence} />
      {(proposal.counterparty.printedName || proposal.counterparty.printedTaxCode) && (
        <div className="text-xs text-muted-foreground">
          Đối tác in trên giấy: {proposal.counterparty.printedName ?? "—"}
          {proposal.counterparty.printedTaxCode && <> · MST {proposal.counterparty.printedTaxCode}</>}
        </div>
      )}
      {proposal.containsSeveralDocuments && (
        <p className="text-amber-800">
          {proposal.docType === "delivery_slip"
            ? "AI thấy nhiều phiếu — bước đọc chi tiết chép từng phiếu."
            : "AI thấy tệp gồm nhiều tài liệu — cân nhắc tách tệp."}
        </p>
      )}
      {proposal.warnings.length > 0 && (
        <ul className="ml-4 list-disc text-amber-800">{proposal.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
      )}
      {proposal.dropped.length > 0 && (
        <p className="text-xs text-muted-foreground">AI nêu {proposal.dropped.length} mã không có trong danh sách ERP — đã bỏ qua.</p>
      )}
    </div>
  );
}
