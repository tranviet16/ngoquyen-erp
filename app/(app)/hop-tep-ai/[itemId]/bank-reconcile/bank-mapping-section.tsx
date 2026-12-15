/**
 * Khu "Gán người nhận và mã đối tượng" của trang đối chiếu (server component, chỉ khi tệp có cột người nhận): dựng
 * dữ liệu gọn cho khu gán phía trình duyệt — chỉ id, nhãn, tổng và gợi ý, không gửi cả báo cáo. Mở sẵn khi còn mục
 * chưa gán.
 */

import type { ProjectPick, SupplierPick } from "@/lib/hop-tep-ai/bank-reconcile/mapping-pair-view";
import type {
  BankReconcileReport as Report, CodeMappingView, MappingPanelData, PayeeMappingView,
} from "@/lib/hop-tep-ai/bank-reconcile/reconcile-report-types";
import { nameOf, projectName } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view";
import { BankMappingPanel } from "./bank-mapping-panel";

const payeeTargetLabel = (m: PayeeMappingView, report: Report) =>
  (m.outcome === "supplier" ? nameOf(m.supplierId, report.suppliers, "NCC") : "Không phải NCC");
const codeTargetLabel = (m: CodeMappingView, report: Report) =>
  (m.outcome === "project" && m.projectId !== null ? projectName(m.projectId, report.projects) : "Không mang công trình");

export function MappingSection({ itemId, mapping, report, projects }: {
  itemId: number; mapping: MappingPanelData; report: Report; projects: { value: string; label: string }[];
}) {
  const open = mapping.unmappedPayees.length + mapping.unmappedCodes.length;
  // Gán đã lưu của người nhận / mã có trong tệp, để bảng cặp hiện đích đã lưu và lọc theo nó.
  const payeeKeys = new Set(mapping.pairs.map((p) => p.payeeKey));
  const codes = new Set(mapping.pairs.map((p) => p.code));
  const savedPayeeTargets = Object.fromEntries(mapping.payees.filter((m) => payeeKeys.has(m.payeeKey)).map((m) => {
    const pick: SupplierPick = m.outcome === "supplier" ? m.supplierId : "not_supplier";
    return [m.payeeKey, { pick, label: payeeTargetLabel(m, report) }];
  }));
  const savedCodeTargets = Object.fromEntries(mapping.codes.filter((m) => codes.has(m.code)).map((m) => {
    const pick: ProjectPick = m.outcome === "project" ? m.projectId : "by_description";
    return [m.code, { pick, label: codeTargetLabel(m, report) }];
  }));
  return (
    <details open={open > 0} className="rounded-lg border">
      <summary className="cursor-pointer select-none px-4 py-2 font-semibold">
        Gán người nhận và mã đối tượng
        <span className="ml-2 text-xs font-normal text-muted-foreground">({mapping.unmappedPayees.length} người nhận · {mapping.unmappedCodes.length} mã chưa gán)</span>
      </summary>
      <div className="px-4 pb-4 pt-1">
        <BankMappingPanel
          itemId={itemId}
          pairs={mapping.pairs}
          payeeSuggestions={mapping.payeeSuggestions}
          codeClasses={mapping.codeClasses}
          savedPayeeTargets={savedPayeeTargets}
          savedCodeTargets={savedCodeTargets}
          savedPayees={mapping.payees.map((m) => ({
            id: m.id, label: m.payeeLabel, outcome: m.outcome, supplierId: m.supplierId, targetLabel: payeeTargetLabel(m, report),
          }))}
          savedCodes={mapping.codes.map((m) => ({
            id: m.id, code: m.code, outcome: m.outcome, projectId: m.projectId, targetLabel: codeTargetLabel(m, report),
          }))}
          suppliers={mapping.supplierOptions.map((s) => ({ value: String(s.id), label: s.name }))}
          projects={projects}
        />
      </div>
    </details>
  );
}
