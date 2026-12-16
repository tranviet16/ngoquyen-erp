/**
 * Khu "Gán công trình và NCC" của trang đối chiếu (server component): hai bảng riêng — nội dung chuyển khoản → công
 * trình, và mã đối tượng → NCC (chỉ khi tệp có cột người nhận). Chỉ gửi xuống trình duyệt phần hai bảng cần, không gửi
 * cả báo cáo. Mở sẵn khi còn việc phải gán.
 */

import type { SearchableOption } from "@/components/ui/searchable-select";
import type { BankReconcileReport as Report, PayeeMappingView } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-report-types";
import { nameOf, projectName } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view";
import { BankCodeSupplierTable } from "./bank-code-supplier-table";
import { BankContentProjectTable } from "./bank-content-project-table";
import { BankMappingSaved, NOT_SUPPLIER } from "./bank-mapping-saved";

const supplierLabelOf = (m: PayeeMappingView, report: Report) =>
  (m.outcome === "supplier" ? nameOf(m.supplierId, report.suppliers, "NCC") : "Không phải NCC");

export function MappingSection({ itemId, report, projects }: { itemId: number; report: Report; projects: SearchableOption[] }) {
  const { content, mapping } = report;
  const openGroups = content.groups.filter((g) => g.kind !== "saved");
  const savedGroupLabels = Object.fromEntries(content.groups.filter((g) => g.kind === "saved").map((g) =>
    [g.key, g.outLabel === null ? g.projectIds.map((id) => projectName(id, report.projects)).join(" hoặc ") : `Ngoài phạm vi: ${g.outLabel}`]));
  const payeeKeys = new Set(mapping?.rows.flatMap((r) => r.payees.map((p) => p.payeeKey)));
  const savedSuppliers = Object.fromEntries((mapping?.payees ?? []).filter((m) => payeeKeys.has(m.payeeKey)).map((m) => [m.payeeKey, supplierLabelOf(m, report)]));
  const openPayees = payeeKeys.size - Object.keys(savedSuppliers).length;
  const payeeOptions: SearchableOption[] = [
    { value: NOT_SUPPLIER, label: "— Không phải NCC —" }, ...(mapping?.supplierOptions ?? []).map((s) => ({ value: String(s.id), label: s.name })),
  ];
  return (
    <details open={openGroups.length + openPayees > 0} className="rounded-lg border">
      <summary className="cursor-pointer select-none px-4 py-2 font-semibold">
        Gán công trình và NCC
        <span className="ml-2 text-xs font-normal text-muted-foreground">
          ({openGroups.length} nội dung chưa có công trình{mapping && ` · ${openPayees} người nhận chưa có NCC`})
        </span>
      </summary>
      <div className="space-y-5 px-4 pb-4 pt-1 text-sm">
        <p className="text-muted-foreground">
          Chỉ những gì đã lưu mới có hiệu lực, và dùng chung cho mọi tệp sổ ngân hàng. Gợi ý chỉ điền sẵn, chưa tick — kiểm rồi tick và lưu.
        </p>
        <section className="space-y-2">
          <h3 className="font-semibold">1. Nội dung → Công trình</h3>
          <BankContentProjectTable
            itemId={itemId} content={content} projects={projects} savedLabels={savedGroupLabels} families={report.projectFamilies}
            projectCodes={Object.fromEntries(Object.values(report.projects).map((p) => [p.id, p.code]))}
          />
        </section>
        <section className="space-y-2">
          <h3 className="font-semibold">2. Mã đối tượng → NCC</h3>
          {mapping === null ? <p className="text-muted-foreground">Tệp không có cột người nhận nên không gán được NCC.</p> : (
            <>
              <BankCodeSupplierTable itemId={itemId} rows={mapping.rows} prefills={mapping.prefills} savedLabels={savedSuppliers} payeeOptions={payeeOptions} />
              <BankMappingSaved
                itemId={itemId} payeeOptions={payeeOptions}
                payees={mapping.payees.map((m) => ({ id: m.id, label: m.payeeLabel, outcome: m.outcome, supplierId: m.supplierId, targetLabel: supplierLabelOf(m, report) }))}
              />
            </>
          )}
        </section>
      </div>
    </details>
  );
}
