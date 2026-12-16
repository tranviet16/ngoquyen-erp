/**
 * Bản Excel của trang đối chiếu chi NCC: đúng các sheet, sheet "Chưa ghi nhận" có đúng số dòng và tổng tiền như view
 * model của trang, không có sheet chiều ngược với sổ một tài khoản, không chứa dòng ngoài những gì trang hiện. Dữ
 * liệu tổng hợp, NCC đánh số, số tiền giả.
 */
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { buildReconcileWorkbook, exportFilename } from "../bank-reconcile/reconcile-export-sheets";
import type { BankReconcileReport, ProjectRef } from "../bank-reconcile/reconcile-report-types";
import type { ReconcileResult } from "../bank-reconcile/reconcile-types";
import { splitSections, sumAmount } from "../bank-reconcile/reconcile-view";
import { cashPage, EAST, erp, RULES, run, SOUTH, unc, WEST } from "./bank-reconcile-fixture";

const PROJECTS: Record<number, ProjectRef> = {
  [EAST]: { id: EAST, code: "KD", name: "Khu Đông", status: "active", deleted: false },
  [WEST]: { id: WEST, code: "KT", name: "Khu Tây", status: "active", deleted: false },
  [SOUTH]: { id: SOUTH, code: "KN", name: "Khu Nam", status: "completed", deleted: false },
};

function reportOf(result: ReconcileResult, over: Partial<BankReconcileReport> = {}): BankReconcileReport {
  return {
    item: { id: 9, filename: "so-ngan-hang.xlsx" },
    ledger: {
      bookKind: "bank_all", wholeBook: true, hasPayee: false, encoding: "tcvn3", title: "Sổ tiền gửi Ngân hàng", periodFrom: "2026-01-01", periodTo: "2026-06-30",
      rowCount: 40, payableCount: result.rows.length, refundCount: 0, reversalCount: 0, skippedCount: 0, accountSummary: [],
      totals: { declaredThu: 0, declaredChi: 0, parsedThu: 0, parsedChi: 0, openingBalance: 0, closingBalance: 0, balanceBreaks: 0 },
    },
    cutoff: "2026-06-30", latestByProject: { [EAST]: "2026-03-01" }, reverseEnabled: true, cutover: null, cutoverError: null, mapping: null,
    content: { groups: [], autoOut: { count: 0, amount: 0 } }, projectFamilies: {}, result, projects: PROJECTS,
    suppliers: { 1: { id: 1, name: "NCC #1", deleted: false } }, entities: { 1: { id: 1, name: "Chủ thể #1", deleted: false } },
    rules: RULES.map((r) => ({ ...r, skipped: false })), rulesUpdatedAt: null, newerFile: null, ...over,
  };
}

const ELECTRICITY = "Nộp tiền điện tháng 2";
const SERVICE = "Thanh toán phí dịch vụ";

function sample(): ReconcileResult {
  return run(
    [
      unc("2026-03-01", 5_100_000), // đã ghi sổ
      unc("2026-03-05", 7_300_000), // chưa ghi nhận, khu Đông
      unc("2026-03-06", 2_200_000, "khu nam"), // chưa ghi nhận, khu Nam
      unc("2026-03-07", 4_400_000, ""), // chưa ghi nhận, chưa rõ công trình
      unc("2026-07-05", 3_300_000), // sau ngày dữ liệu ERP
      unc("2026-03-08", 6_600_000), // chỉ ở Chi tiền Dự án
      unc("2026-03-09", 1_500_000, "", { desc: ELECTRICITY }), // ngoài phạm vi
      unc("2026-03-10", 900_000, "", { desc: SERVICE }), // chưa xếp loại
    ],
    [erp(1, "2026-03-01", EAST, 5_100_000), erp(50, "2026-04-01", WEST, 8_800_000)],
    [cashPage(1, "2026-03-08", EAST, 6_600_000)],
  );
}

const rowsOf = (wb: XLSX.WorkBook, sheet: string) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheet], { header: 1, defval: "" });

/** Mở lại đúng như người dùng nhận: ghi ra .xlsx rồi đọc bằng SheetJS. */
const roundTrip = (wb: XLSX.WorkBook) => XLSX.read(XLSX.write(wb, { bookType: "xlsx", type: "buffer" }), { type: "buffer" });

describe("bản Excel đối chiếu chi NCC", () => {
  it("đủ sheet theo thứ tự với sổ gộp mọi tài khoản", () => {
    const wb = roundTrip(buildReconcileWorkbook(reportOf(sample()), new Date("2026-12-07T03:00:00Z")));
    expect(wb.SheetNames).toEqual(["Tổng hợp", "Chưa ghi nhận", "Chưa xếp loại", "Đã ghi sổ", "ERP có, NH không có", "Cách đọc"]);
    const reverse = rowsOf(wb, "ERP có, NH không có");
    expect(reverse.slice(1).map((r) => [r[0], r[2], r[4]])).toEqual([["Chủ thể #1", "NCC #1", 8_800_000]]);
  });

  it("sổ một tài khoản: không có sheet chiều ngược", () => {
    const report = reportOf(run([unc("2026-03-05", 7_300_000)], [], [], { reverseEnabled: false }), { reverseEnabled: false });
    report.ledger.bookKind = "account_detail";
    expect(buildReconcileWorkbook(report, new Date()).SheetNames).not.toContain("ERP có, NH không có");
  });

  it("sheet «Chưa ghi nhận» có đúng số dòng và tổng tiền như trang, kèm hai nhóm chưa khớp khác có cột trạng thái", () => {
    const result = sample();
    const missing = splitSections(result.rows).missing;
    const rows = rowsOf(roundTrip(buildReconcileWorkbook(reportOf(result), new Date())), "Chưa ghi nhận");
    expect(rows[0]).toEqual(["Trạng thái", "Công trình", "Ngày", "Số CT", "Số tiền", "Diễn giải", "Quy tắc", "Ghi chú", "Gợi ý"]);
    const ofStatus = (label: string) => rows.slice(1).filter((r) => r[0] === label);
    expect(ofStatus("Chưa ghi nhận")).toHaveLength(missing.length);
    expect(ofStatus("Chưa ghi nhận").reduce((s, r) => s + (r[4] as number), 0)).toBe(sumAmount(missing));
    expect(sumAmount(missing)).toBe(13_900_000);
    expect(ofStatus("Chưa ghi nhận").map((r) => r[1])).toEqual(["KD", "KN", "Chưa rõ công trình"]);
    expect(ofStatus("Có ở Chi tiền Dự án, chưa có ở sổ công nợ NCC")).toHaveLength(1);
    expect(ofStatus("Sau ngày dữ liệu ERP")).toHaveLength(1);
  });

  it("sheet «Tổng hợp»: dòng Tổng của cột Chưa ghi nhận bằng tổng trên trang", () => {
    const result = sample();
    const rows = rowsOf(roundTrip(buildReconcileWorkbook(reportOf(result), new Date())), "Tổng hợp");
    const header = rows[1];
    const total = rows.find((r) => r[0] === "Tổng")!;
    expect(total[header.indexOf("Chưa ghi nhận (tiền)")]).toBe(sumAmount(splitSections(result.rows).missing));
    expect(total[header.indexOf("Chưa ghi nhận (UNC)")]).toBe(3);
  });

  it("chỉ chứa những gì trang hiện: dòng ngoài phạm vi không có trong tệp; dòng chưa xếp loại có", () => {
    const wb = roundTrip(buildReconcileWorkbook(reportOf(sample()), new Date()));
    const cells = wb.SheetNames.flatMap((n) => rowsOf(wb, n).flat().map(String));
    expect(cells).not.toContain(ELECTRICITY);
    expect(rowsOf(wb, "Chưa xếp loại").slice(1).map((r) => r[3])).toEqual([SERVICE]);
  });

  it("tệp có người nhận: thêm cột Người nhận, NCC (theo gán), Mã; tệp không có thì không", () => {
    const party = ["Người nhận", "NCC (theo gán)", "Mã"];
    const header = (report: BankReconcileReport, sheet: string) => rowsOf(roundTrip(buildReconcileWorkbook(report, new Date())), sheet)[0];
    const withPayee = reportOf(sample());
    withPayee.ledger.hasPayee = true;
    for (const sheet of ["Chưa ghi nhận", "Chưa xếp loại", "Đã ghi sổ"]) {
      expect(header(withPayee, sheet)).toEqual(expect.arrayContaining(party));
      expect(header(reportOf(sample()), sheet)).not.toEqual(expect.arrayContaining(["Người nhận"]));
    }
  });

  it("có mốc chuyển đổi: dòng chưa khớp trước mốc mang trạng thái riêng, sheet tổng hợp có cột «Trước mốc»", () => {
    const result = sample();
    const wb = roundTrip(buildReconcileWorkbook(reportOf(result, { cutover: "2026-03-05" }), new Date()));
    const open = rowsOf(wb, "Chưa ghi nhận").slice(1);
    expect(open.filter((r) => r[0] === "Trước mốc chuyển đổi").map((r) => r[4])).toEqual([7_300_000]);
    expect(open.filter((r) => r[0] === "Chưa ghi nhận")).toHaveLength(2);
    const summary = rowsOf(wb, "Tổng hợp");
    expect(summary[1]).toEqual(expect.arrayContaining(["Trước mốc (UNC)", "Trước mốc (tiền)"]));
    const total = summary.find((r) => r[0] === "Tổng")!;
    expect(total[summary[1].indexOf("Trước mốc (tiền)")]).toBe(7_300_000);
    expect(total[summary[1].indexOf("Chưa ghi nhận (tiền)")]).toBe(13_900_000 - 7_300_000);
  });

  it("tên tệp theo ngày cuối kỳ, hoặc số tệp khi không rõ kỳ", () => {
    const report = reportOf(sample());
    expect(exportFilename(report)).toBe("doi-chieu-chi-ncc-2026-06-30.xlsx");
    report.ledger.periodTo = null;
    expect(exportFilename(report)).toBe("doi-chieu-chi-ncc-tep-9.xlsx");
  });
});
