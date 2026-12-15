/**
 * Bảng dòng chi TK 331 của trang đối chiếu (server component): dòng chưa khớp nhóm theo công trình (rồi theo NCC khi
 * tệp có người nhận), dòng chưa xếp loại, dòng chỉ có ở Chi tiền Dự án, dòng đã ghi sổ (có cờ xếp đầu). Tệp có cột
 * người nhận thì có thêm cột Người nhận, NCC (theo gán), Mã. Diễn giải và tên hiện dạng chữ thường.
 */

import Link from "next/link";
import type { ReactNode } from "react";
import type { BankReconcileReport } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-report-types";
import { explainMatch, SCOPE_CONFLICT_TEXT } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-explain";
import type { PayableResult } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-types";
import {
  flaggedFirst, groupByProject, hintText, isFlagged, money, nameOf, openReason, projectCode, projectLabel, recordedReason, viDate,
} from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view";
import { codeText, groupBySupplier, mappedCodesOf, supplierText } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view-party";
import { AddRuleButton } from "./bank-rule-form";
import { PickCell } from "./bank-payment-select";

export const TH = "px-2 py-1 text-left font-medium";
export const TD = "px-2 py-1 align-top";
export const NUM = "px-2 py-1 text-right align-top tabular-nums";

export function TableFrame({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="max-h-[32rem] overflow-auto rounded border">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-background"><tr className="border-b">{head}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** Thứ tự hiện ra (1, 2, …) của mỗi quy tắc, theo id. */
export type RuleNumbers = ReadonlyMap<number, number>;

function ruleText(r: PayableResult, numbers: RuleNumbers): string {
  if (r.ruleId === null) return "—";
  return `#${numbers.get(r.ruleId) ?? r.ruleId}`;
}

/** Tiêu đề cột Người nhận, NCC (theo gán), Mã — chỉ khi tệp có cột người nhận. */
function PartyHead({ report }: { report: BankReconcileReport }) {
  if (!report.ledger.hasPayee) return null;
  return <><th className={TH}>Người nhận</th><th className={TH}>NCC (theo gán)</th><th className={TH}>Mã</th></>;
}

function PartyCells({ r, report, codes }: { r: PayableResult; report: BankReconcileReport; codes: ReadonlySet<string> }) {
  if (!report.ledger.hasPayee) return null;
  return (
    <>
      <td className={TD}>{r.payable.payee ?? "—"}</td>
      <td className={TD}>{supplierText(r, report.suppliers)}</td>
      <td className={`${TD} whitespace-nowrap`}>{codeText(r, codes)}</td>
    </>
  );
}

/** Dòng chưa khớp hoặc chưa xếp loại: ngày, số tiền, diễn giải, quy tắc, ghi chú, gợi ý; `pick` thêm cột "Ghi" (ô tick ghi vào sổ công nợ). */
function OpenTable({ rows, report, numbers, addRule, pick }: { rows: PayableResult[]; report: BankReconcileReport; numbers: RuleNumbers; addRule: boolean; pick?: boolean }) {
  const codes = mappedCodesOf(report.mapping);
  return (
    <TableFrame head={<>
      {pick && <th className={TH}>Ghi</th>}<th className={TH}>Ngày</th><th className={TH}>Số CT</th><th className={`${TH} text-right`}>Số tiền</th><th className={TH}>Diễn giải</th>
      <PartyHead report={report} />
      <th className={TH}>Quy tắc</th><th className={TH}>Ghi chú</th><th className={TH}>Gợi ý</th>{addRule && <th className={TH} />}
    </>}>
      {rows.map((r) => (
        <tr key={r.payable.row} className="border-b">
          {pick && <PickCell bankKey={r.bankKey} />}
          <td className={`${TD} whitespace-nowrap`}>{viDate(r.payable.date)}</td>
          <td className={TD}>{r.payable.voucher}</td>
          <td className={NUM}>{money(r.payable.amount)}</td>
          <td className={TD}>{r.payable.desc}</td>
          <PartyCells r={r} report={report} codes={codes} />
          <td className={TD}>{ruleText(r, numbers)}</td>
          <td className={TD}>{openReason(r, report.cutoff) || "—"}</td>
          <td className={TD}>{r.hints.length === 0 ? "—" : r.hints.map((h, i) => <div key={i}>{hintText(h, report)}</div>)}</td>
          {addRule && <td className={TD}><AddRuleButton desc={r.payable.desc} /></td>}
        </tr>
      ))}
    </TableFrame>
  );
}

/**
 * Dòng chưa khớp nhóm theo công trình suy ra (rồi theo NCC đã gán khi tệp có người nhận); nhóm "Chưa rõ công trình"
 * có nút "Thêm quy tắc" ở từng dòng. `pick`: cột "Ghi" để chọn UNC ghi vào sổ công nợ.
 */
export function OpenRowsByProject({ rows, report, numbers, pick }: { rows: PayableResult[]; report: BankReconcileReport; numbers: RuleNumbers; pick?: boolean }) {
  return (
    <>
      {groupByProject(rows, report.projects).map((g) => (
        <div key={g.key} className="space-y-1">
          <h4 className="font-medium">{g.label} <span className="text-xs font-normal text-muted-foreground">— {g.rows.length} UNC · {money(g.amount)}</span></h4>
          {report.ledger.hasPayee ? groupBySupplier(g.rows, report.suppliers).map((sg) => (
            <div key={sg.key} className="space-y-1 pl-3">
              <h5 className="text-xs font-medium">{sg.label} <span className="font-normal text-muted-foreground">— {sg.rows.length} UNC · {money(sg.amount)}</span></h5>
              <OpenTable rows={sg.rows} report={report} numbers={numbers} addRule={g.key === "unknown"} pick={pick} />
            </div>
          )) : <OpenTable rows={g.rows} report={report} numbers={numbers} addRule={g.key === "unknown"} pick={pick} />}
        </div>
      ))}
    </>
  );
}

export function UnclassifiedTable({ rows, report, numbers }: { rows: PayableResult[]; report: BankReconcileReport; numbers: RuleNumbers }) {
  return <OpenTable rows={rows} report={report} numbers={numbers} addRule />;
}

/** Dòng ngoài phạm vi, để mở xem từng dòng; dòng người nhận đã gán NCC mà quy tắc loại thì tô màu, xếp đầu. */
export function OutOfScopeRows({ rows, report, numbers }: { rows: PayableResult[]; report: BankReconcileReport; numbers: RuleNumbers }) {
  const codes = mappedCodesOf(report.mapping);
  const ordered = [...rows.filter((r) => r.scopeConflict), ...rows.filter((r) => !r.scopeConflict)];
  return (
    <TableFrame head={<>
      <th className={TH}>Ngày</th><th className={`${TH} text-right`}>Số tiền</th><th className={TH}>Diễn giải</th><PartyHead report={report} />
      <th className={TH}>Nhóm</th><th className={TH}>Quy tắc</th>
    </>}>
      {ordered.map((r) => (
        <tr key={r.payable.row} className={`border-b ${r.scopeConflict ? "bg-amber-50 dark:bg-amber-500/10" : ""}`}>
          <td className={`${TD} whitespace-nowrap`}>{viDate(r.payable.date)}</td>
          <td className={NUM}>{money(r.payable.amount)}</td>
          <td className={TD}>{r.payable.desc}</td>
          <PartyCells r={r} report={report} codes={codes} />
          <td className={TD}>{r.outLabel ?? "Ngoài phạm vi"}{r.scopeConflict && <div className="text-amber-800">{SCOPE_CONFLICT_TEXT}</div>}</td>
          <td className={TD}>{ruleText(r, numbers)}</td>
        </tr>
      ))}
    </TableFrame>
  );
}

export function CashPageTable({ rows, report }: { rows: PayableResult[]; report: BankReconcileReport }) {
  const codes = mappedCodesOf(report.mapping);
  return (
    <TableFrame head={<>
      <th className={TH}>Ngày UNC</th><th className={`${TH} text-right`}>Số tiền</th><th className={TH}>Diễn giải</th><PartyHead report={report} />
      <th className={TH}>Công trình</th><th className={TH}>Dòng Chi tiền Dự án</th><th className={TH}>Lý do</th>
    </>}>
      {rows.map((r) => (
        <tr key={r.payable.row} className="border-b">
          <td className={`${TD} whitespace-nowrap`}>{viDate(r.payable.date)}</td>
          <td className={NUM}>{money(r.payable.amount)}</td>
          <td className={TD}>{r.payable.desc}</td>
          <PartyCells r={r} report={report} codes={codes} />
          <td className={TD}>{projectLabel(r.candidates, report.projects)}</td>
          <td className={TD}>{r.erp ? `#${r.erp.ids.join(", #")} · ${projectCode(r.erp.projectId, report.projects)} · ${viDate(r.erp.date)}` : "—"}</td>
          <td className={TD}>{explainMatch(r) ?? "—"}</td>
        </tr>
      ))}
    </TableFrame>
  );
}

function SupplierCell({ id, report }: { id: number | null; report: BankReconcileReport }) {
  if (id === null) return <>—</>;
  const s = report.suppliers[id];
  if (!s || s.deleted) return <>{nameOf(id, report.suppliers, "NCC")}</>;
  return <Link href={`/vat-tu-ncc/${id}/thanh-toan`} className="hover:underline">{s.name}</Link>;
}

/** Dòng đã ghi sổ: dòng có cờ (lệch nhiều ngày, khác công trình, số tròn dễ nhầm, khớp NCC khác) xếp đầu và tô màu. */
export function RecordedTable({ rows, report }: { rows: PayableResult[]; report: BankReconcileReport }) {
  const codes = mappedCodesOf(report.mapping);
  return (
    <TableFrame head={<>
      <th className={TH}>Ngày UNC</th><th className={`${TH} text-right`}>Số tiền</th><th className={TH}>Diễn giải</th><PartyHead report={report} />
      <th className={TH}>{report.ledger.hasPayee ? "NCC (dòng ERP)" : "NCC"}</th>
      <th className={TH}>Công trình ERP</th><th className={TH}>Ngày ERP</th><th className={`${TH} text-right`}>TT</th><th className={`${TH} text-right`}>HĐ</th>
      <th className={TH}>Chủ thể</th><th className={TH}>Lý do</th>
    </>}>
      {flaggedFirst(rows).map((r) => (
        <tr key={r.payable.row} className={`border-b ${isFlagged(r) ? "bg-amber-50 dark:bg-amber-500/10" : ""}`}>
          <td className={`${TD} whitespace-nowrap`}>{viDate(r.payable.date)}</td>
          <td className={NUM}>{money(r.payable.amount)}</td>
          <td className={TD}>{r.payable.desc}</td>
          <PartyCells r={r} report={report} codes={codes} />
          <td className={TD}><SupplierCell id={r.erp?.supplierId ?? null} report={report} /></td>
          <td className={TD}>{r.erp ? projectCode(r.erp.projectId, report.projects) : "—"}</td>
          <td className={`${TD} whitespace-nowrap`}>{r.erp ? viDate(r.erp.date) : "—"}</td>
          <td className={NUM}>{r.erp ? money(r.erp.tt) : "—"}</td>
          <td className={NUM}>{r.erp ? money(r.erp.hd) : "—"}</td>
          <td className={TD}>{r.erp ? nameOf(r.erp.entityId, report.entities, "Chủ thể") : "—"}</td>
          <td className={TD}>{recordedReason(r, report.suppliers)}</td>
        </tr>
      ))}
    </TableFrame>
  );
}
