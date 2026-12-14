/**
 * Phần tổng hợp của trang đối chiếu (server component): khung mục thu gọn được, tổng theo công trình, chiều ngược
 * (ERP có, sổ ngân hàng không có) và tổng ngoài phạm vi.
 */

import type { ReactNode } from "react";
import type { BankReconcileReport } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-report-types";
import { explainReverse } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-explain";
import type { PayableResult, ReverseItem } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-types";
import {
  groupReverse, money, nameOf, outOfScopeByLabel, projectLabel, projectName, viDate,
} from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view";
import { latestPaymentOf, totalCell, totalColumns } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view-totals";
import { NUM, TableFrame, TD, TH } from "./bank-reconcile-tables";

export function Section({ title, count, amount, open = true, className = "", children }: {
  title: string; count: number; amount?: number; open?: boolean; className?: string; children: ReactNode;
}) {
  return (
    <details open={open} className={`rounded-lg border ${className}`}>
      <summary className="cursor-pointer select-none px-4 py-2 font-semibold">
        {title}
        <span className="ml-2 text-xs font-normal text-muted-foreground">({count} dòng{amount !== undefined && ` · ${money(amount)}`})</span>
      </summary>
      <div className="space-y-3 px-4 pb-4 pt-1 text-sm">{children}</div>
    </details>
  );
}

/** Số UNC và tổng tiền theo trạng thái cho từng công trình suy ra; không có cột chênh lệch thô. */
export function ProjectTotalsTable({ report }: { report: BankReconcileReport }) {
  const columns = totalColumns(report.result.rows, report.cutover);
  return (
    <TableFrame head={<>
      <th className={TH}>Công trình</th><th className={`${TH} text-right`}>UNC</th><th className={`${TH} text-right`}>Tổng tiền</th>
      {columns.map((c) => <th key={c.label} className={`${TH} text-right`}>{c.label}</th>)}
      <th className={TH}>Thanh toán gần nhất trong ERP</th>
    </>}>
      {report.result.projectTotals.map((t) => {
        const all = totalCell(t);
        const latest = latestPaymentOf(t, report.latestByProject);
        return (
          <tr key={t.key} className="border-b">
            <td className={TD} title={t.candidates.map((id) => projectName(id, report.projects)).join("; ")}>{projectLabel(t.candidates, report.projects)}</td>
            <td className={NUM}>{all.count}</td>
            <td className={NUM}>{money(all.amount)}</td>
            {columns.map((c) => {
              const v = c.cell(t);
              return <td key={c.label} className={NUM}>{v.count > 0 ? <>{v.count} · {money(v.amount)}</> : "—"}</td>;
            })}
            <td className={TD}>{latest ? viDate(latest) : "—"}</td>
          </tr>
        );
      })}
    </TableFrame>
  );
}

/** Chiều ngược nhóm theo Chủ thể rồi công trình. */
export function ReverseTables({ report, items }: { report: BankReconcileReport; items: readonly ReverseItem[] }) {
  return (
    <>
      {groupReverse(items).map((g) => (
        <div key={g.entityId} className="space-y-1">
          <h4 className="font-medium">
            {nameOf(g.entityId, report.entities, "Chủ thể")}
            <span className="text-xs font-normal text-muted-foreground"> — TT {money(g.tt)} · HĐ {money(g.hd)}</span>
          </h4>
          <TableFrame head={<><th className={TH}>NCC</th><th className={TH}>Ngày</th><th className={`${TH} text-right`}>TT</th><th className={`${TH} text-right`}>HĐ</th><th className={TH}>Dòng sổ</th><th className={TH}>Lý do</th></>}>
            {g.projects.flatMap((p) => [
              <tr key={`p${p.projectId}`} className="border-b bg-muted/40">
                <td colSpan={6} className={`${TD} font-medium`}>{projectName(p.projectId, report.projects)} — {p.items.length} dòng · TT {money(p.tt)}</td>
              </tr>,
              ...p.items.map((it) => (
                <tr key={it.ids.join("-")} className="border-b">
                  <td className={TD}>{nameOf(it.supplierId, report.suppliers, "NCC")}</td>
                  <td className={`${TD} whitespace-nowrap`}>{viDate(it.date)}</td>
                  <td className={NUM}>{money(it.tt)}</td>
                  <td className={NUM}>{money(it.hd)}</td>
                  <td className={TD}>#{it.ids.join(", #")}</td>
                  <td className={TD}>{explainReverse(it)}</td>
                </tr>
              )),
            ])}
          </TableFrame>
        </div>
      ))}
    </>
  );
}

/** Tổng ngoài phạm vi theo nhãn nhóm. */
export function OutOfScopeTotals({ rows }: { rows: PayableResult[] }) {
  return (
    <TableFrame head={<><th className={TH}>Nhóm</th><th className={`${TH} text-right`}>Dòng</th><th className={`${TH} text-right`}>Tổng tiền</th></>}>
      {outOfScopeByLabel(rows).map((g) => (
        <tr key={g.label} className="border-b">
          <td className={TD}>{g.label}</td>
          <td className={NUM}>{g.count}</td>
          <td className={NUM}>{money(g.amount)}</td>
        </tr>
      ))}
    </TableFrame>
  );
}
