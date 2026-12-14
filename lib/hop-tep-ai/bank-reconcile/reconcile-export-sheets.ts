/**
 * Bản Excel của trang "Đối chiếu chi NCC": dựng từ đúng view model của trang (`getBankReconcileReport`), nên số liệu
 * luôn khớp màn hình, và không chứa gì ngoài những gì trang hiện (chỉ dòng chi TK 331 và dòng ERP). Sheet: Tổng hợp,
 * Chưa ghi nhận (kèm "Có ở Chi tiền Dự án", "Sau ngày dữ liệu ERP" và "Trước mốc chuyển đổi", có cột trạng thái),
 * Chưa xếp loại, Đã ghi sổ, ERP có NH không có (chỉ sổ phủ mọi tài khoản), Cách đọc. Tệp có cột người nhận thì các
 * sheet dòng chi có thêm cột Người nhận, NCC (theo gán), Mã. Module thuần.
 */

import type * as XLSX from "xlsx";
import { addSheet, createWorkbook, type SheetColumn } from "@/lib/export/excel-exporter";
import { formatDateTime } from "@/lib/utils/format";
import { bookLabelOf } from "./bank-reconcile-types";
import { BEFORE_CUTOVER_LABEL, explainMatch, explainReverse, HOW_TO_READ, STATUS_LABELS } from "./reconcile-explain";
import type { BankReconcileReport } from "./reconcile-report-types";
import type { PayableResult } from "./reconcile-types";
import {
  flaggedFirst, groupByProject, groupReverse, hintText, isFlagged, nameOf, openReason, projectCode, projectLabel,
  projectName, recordedReason, splitReverse, splitSections, viDate,
} from "./reconcile-view";
import { latestPaymentOf, totalCell, totalColumns } from "./reconcile-view-totals";
import { codeText, mappedCodesOf, supplierText } from "./reconcile-view-party";

const VND = "#,##0";
const money = (key: string, header: string, width = 15): SheetColumn => ({ key, header, width, numFmt: VND });
const text = (key: string, header: string, width = 14): SheetColumn => ({ key, header, width });

type Row = Record<string, unknown>;

/** Cột Người nhận, NCC (theo gán), Mã — chỉ khi tệp có cột người nhận. */
function partyColumns(report: BankReconcileReport): SheetColumn[] {
  return report.ledger.hasPayee ? [text("payee", "Người nhận", 24), text("partySupplier", "NCC (theo gán)", 24), text("code", "Mã", 16)] : [];
}

function partyCells(r: PayableResult, report: BankReconcileReport, codes: ReadonlySet<string>): Row {
  if (!report.ledger.hasPayee) return {};
  return { payee: r.payable.payee ?? "", partySupplier: supplierText(r, report.suppliers), code: codeText(r, codes) };
}

function summaryRows(report: BankReconcileReport): Row[] {
  const columns = totalColumns(report.result.rows, report.cutover);
  return report.result.projectTotals.map((t) => {
    const all = totalCell(t);
    const row: Row = { project: projectLabel(t.candidates, report.projects), count: all.count, amount: all.amount };
    columns.forEach((c, i) => {
      const v = c.cell(t);
      row[`c${i}`] = v.count;
      row[`a${i}`] = v.amount;
    });
    const latest = latestPaymentOf(t, report.latestByProject);
    row.latest = latest ? viDate(latest) : "";
    return row;
  });
}

function summarySheet(wb: XLSX.WorkBook, report: BankReconcileReport, computedAt: Date): void {
  const { ledger } = report;
  const period = ledger.periodFrom && ledger.periodTo ? `${viDate(ledger.periodFrom)} – ${viDate(ledger.periodTo)}` : "không rõ kỳ";
  const cutover = report.cutover ? ` — mốc chuyển đổi ${viDate(report.cutover)}`
    : report.cutoverError ? ` — mốc chuyển đổi lỗi, không tách UNC trước mốc: ${report.cutoverError}` : "";
  const title = `Đối chiếu chi NCC — ${bookLabelOf(ledger)} — kỳ ${period} — dữ liệu ERP đến ${report.cutoff ? viDate(report.cutoff) : "—"}${cutover} — tính lúc ${formatDateTime(computedAt)}`;
  const columns: SheetColumn[] = [
    text("project", "Công trình", 26), { key: "count", header: "UNC", width: 8 }, money("amount", "Tổng tiền"),
    ...totalColumns(report.result.rows, report.cutover).flatMap((c, i) => [{ key: `c${i}`, header: `${c.label} (UNC)`, width: 10 }, money(`a${i}`, `${c.label} (tiền)`)]),
    text("latest", "Thanh toán gần nhất trong ERP", 16),
  ];
  const rows = summaryRows(report);
  const footer: Row = {};
  for (const c of columns.slice(1, -1)) footer[c.key] = rows.reduce((s, r) => s + (r[c.key] as number), 0);
  addSheet(wb, "Tổng hợp", columns, rows, { title, footerLabel: "Tổng", footerValues: footer });
}

const hints = (r: PayableResult, report: BankReconcileReport) => r.hints.map((h) => hintText(h, report)).join("; ");
const ruleNo = (r: PayableResult, numbers: ReadonlyMap<number, number>) => (r.ruleId === null ? "" : `#${numbers.get(r.ruleId) ?? r.ruleId}`);

function openNote(r: PayableResult, report: BankReconcileReport): string {
  if (r.status === "cash_page_only" && r.erp) {
    return `Chi tiền Dự án #${r.erp.ids.join(", #")} · ${projectCode(r.erp.projectId, report.projects)} · ${viDate(r.erp.date)} · ${explainMatch(r) ?? ""}`;
  }
  return openReason(r, report.cutoff);
}

/**
 * Dòng chưa khớp: "Chưa ghi nhận", rồi "Có ở Chi tiền Dự án", "Sau ngày dữ liệu ERP", "Trước mốc chuyển đổi"; trong
 * mỗi mục nhóm theo công trình.
 */
export function openSheetRows(report: BankReconcileReport, numbers: ReadonlyMap<number, number>): Row[] {
  const s = splitSections(report.result.rows, report.cutover);
  const codes = mappedCodesOf(report.mapping);
  const groups: [PayableResult[], string | null][] = [[s.missing, null], [s.cash_page_only, null], [s.after_cutoff, null], [s.before_cutover, BEFORE_CUTOVER_LABEL]];
  return groups.flatMap(([rows, label]) =>
    groupByProject(rows, report.projects).flatMap((g) => g.rows.map((r) => ({
      status: label ?? STATUS_LABELS[r.status], project: g.label, date: viDate(r.payable.date), voucher: r.payable.voucher, amount: r.payable.amount,
      desc: r.payable.desc, ...partyCells(r, report, codes), rule: ruleNo(r, numbers), note: openNote(r, report), hints: hints(r, report),
    }))));
}

export function buildReconcileWorkbook(report: BankReconcileReport, computedAt: Date): XLSX.WorkBook {
  const wb = createWorkbook();
  const numbers = new Map(report.rules.map((r, i) => [r.id, i + 1]));
  const s = splitSections(report.result.rows, report.cutover);
  const codes = mappedCodesOf(report.mapping);
  const party = partyColumns(report);
  summarySheet(wb, report, computedAt);

  addSheet(wb, "Chưa ghi nhận", [
    text("status", "Trạng thái", 22), text("project", "Công trình", 20), text("date", "Ngày", 11), text("voucher", "Số CT", 10),
    money("amount", "Số tiền"), text("desc", "Diễn giải", 50), ...party, text("rule", "Quy tắc", 8), text("note", "Ghi chú", 40), text("hints", "Gợi ý", 50),
  ], openSheetRows(report, numbers));

  addSheet(wb, "Chưa xếp loại", [
    text("date", "Ngày", 11), text("voucher", "Số CT", 10), money("amount", "Số tiền"), text("desc", "Diễn giải", 60), ...party,
  ], s.unclassified.map((r) => ({
    date: viDate(r.payable.date), voucher: r.payable.voucher, amount: r.payable.amount, desc: r.payable.desc, ...partyCells(r, report, codes),
  })));

  addSheet(wb, "Đã ghi sổ", [
    text("date", "Ngày UNC", 11), money("amount", "Số tiền"), text("desc", "Diễn giải", 45), ...party, text("supplier", report.ledger.hasPayee ? "NCC (dòng ERP)" : "NCC", 24),
    text("project", "Công trình ERP", 14), text("erpDate", "Ngày ERP", 11), money("tt", "TT"), money("hd", "HĐ"), text("entity", "Chủ thể", 18),
    text("reason", "Lý do", 45), text("flag", "Cờ", 10),
  ], flaggedFirst(s.recorded).map((r) => ({
    date: viDate(r.payable.date), amount: r.payable.amount, desc: r.payable.desc, ...partyCells(r, report, codes),
    supplier: r.erp ? nameOf(r.erp.supplierId, report.suppliers, "NCC") : "", project: r.erp ? projectCode(r.erp.projectId, report.projects) : "",
    erpDate: r.erp ? viDate(r.erp.date) : "", tt: r.erp?.tt ?? "", hd: r.erp?.hd ?? "",
    entity: r.erp ? nameOf(r.erp.entityId, report.entities, "Chủ thể") : "", reason: recordedReason(r, report.suppliers), flag: isFlagged(r) ? "Cần xem" : "",
  })));

  if (report.reverseEnabled) {
    const { before, after } = splitReverse(report.result.reverse, report.cutover);
    const reverseRows = (items: typeof before, mark: string) => groupReverse(items).flatMap((g) => g.projects.flatMap((p) => p.items.map((it) => ({
      entity: nameOf(g.entityId, report.entities, "Chủ thể"), project: projectName(p.projectId, report.projects),
      supplier: nameOf(it.supplierId, report.suppliers, "NCC"), date: viDate(it.date), tt: it.tt, hd: it.hd,
      ids: `#${it.ids.join(", #")}`, reason: explainReverse(it), cutover: mark,
    }))));
    addSheet(wb, "ERP có, NH không có", [
      text("entity", "Chủ thể", 20), text("project", "Công trình", 26), text("supplier", "NCC", 24), text("date", "Ngày", 11),
      money("tt", "TT"), money("hd", "HĐ"), text("ids", "Dòng sổ", 12), text("reason", "Lý do", 45),
      ...(report.cutover ? [text("cutover", "Mốc", 20)] : []),
    ], [...reverseRows(after, ""), ...reverseRows(before, BEFORE_CUTOVER_LABEL)]);
  }


  addSheet(wb, "Cách đọc", [text("term", "Mục", 22), text("text", "Nghĩa", 110)], HOW_TO_READ.map(([term, t]) => ({ term, text: t })));
  return wb;
}

/** Tên tệp tải về: theo ngày cuối kỳ của sổ, hoặc số tệp khi sổ không rõ kỳ. */
export const exportFilename = (report: BankReconcileReport): string =>
  `doi-chieu-chi-ncc-${report.ledger.periodTo ?? `tep-${report.item.id}`}.xlsx`;
