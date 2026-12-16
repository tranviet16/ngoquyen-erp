/**
 * Trang "Đối chiếu chi NCC" của một tệp sổ ngân hàng đã mở (server component, chỉ chủ — trang gọi trong nhánh chủ).
 * Tính lại mỗi lần mở với dữ liệu ERP, quy tắc và gán người nhận hiện tại. Mỗi dòng chi TK 331 của tệp nằm trong đúng
 * một mục mở xem được; các mục cần làm việc mở sẵn, mục đã ổn (và mục trước mốc chuyển đổi) thu gọn. Khu gán công trình
 * (theo nội dung chuyển khoản) và NCC (theo mã đối tượng, khi tệp có cột người nhận) ở trên các mục.
 */

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { bookLabelOf } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-types";
import { BANK_RULES_ANCHOR } from "@/lib/hop-tep-ai/bank-reconcile/content-groups";
import { getBankReconcileReport } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-data";
import type { BankReconcileReport as Report, ProjectRef } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-report-types";
import { money, projectName, ruleCatches, splitReverse, splitSections, sumAmount, viDate } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view";
import { partyCounts } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view-party";
import { formatDateTime } from "@/lib/utils/format";
import { MappingSection } from "./bank-mapping-section";
import { BankRereadButton } from "./bank-reread-button";
import { BankRulePanel, type RuleRowView } from "./bank-rule-panel";
import { CashPageTable, NUM, OpenRowsByProject, OutOfScopeRows, RecordedTable, TableFrame, TD, TH, UnclassifiedTable } from "./bank-reconcile-tables";
import { OutOfScopeTotals, ProjectTotalsTable, ReverseTables, Section } from "./bank-reconcile-summary";
import { HowToRead } from "./bank-reconcile-how-to-read";
import { isModuleReleased } from "@/lib/acl/module-availability";
import { loadBankPaymentBatches } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-batch-list";
import { pickCandidatesOf } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-view";
import { BankPaymentBatches } from "./bank-payment-batches";
import type { PreviewNames } from "./bank-payment-preview";
import { BankPaymentProvider } from "./bank-payment-select";

/** Tên NCC, công trình, Chủ thể cho bản xem trước ghi (máy chủ đã nạp sẵn trong báo cáo). */
function previewNamesOf(report: Report): PreviewNames {
  return {
    suppliers: Object.fromEntries(Object.entries(report.suppliers).map(([id, s]) => [id, s.name])),
    projects: Object.fromEntries(Object.entries(report.projects).map(([id, p]) => [id, `${p.code} — ${p.name}`])),
    entities: Object.fromEntries(Object.entries(report.entities).map(([id, e]) => [id, e.name])),
  };
}

/** Câu nói vì sao chưa ghi được từ tệp này (null: ghi được). */
function writeBlockedText(report: Report, ledgerReleased: boolean): string | null {
  if (!report.ledger.hasPayee) return "Tệp không có cột người nhận nên không ghi được vào sổ công nợ — chỉ đối chiếu.";
  if (!report.cutover) return "Chưa có mốc chuyển đổi công nợ vật tư nên chưa ghi được vào sổ công nợ.";
  if (!ledgerReleased) return "Sổ công nợ vật tư chưa phát hành — chưa ghi được từ sổ ngân hàng.";
  return null;
}

const STATUS_SUFFIX: Record<string, string> = { paused: " · tạm dừng", completed: " · đã xong" };
const projectOption = (p: ProjectRef) => ({ value: String(p.id), label: `${p.code} — ${p.name}${STATUS_SUFFIX[p.status] ?? ""}` });
const None = () => <p className="text-muted-foreground">Không có dòng nào.</p>;

function Warnings({ report }: { report: Report }) {
  const { ledger, result } = report;
  const items = [
    result.skippedRuleIds.length > 0 && `${result.skippedRuleIds.length} quy tắc công trình không còn dự án chính (đã xóa) nên đang bị bỏ qua — sửa ở bảng quy tắc.`,
    report.newerFile && (
      <>Đã có tệp sổ ngân hàng mới hơn, phủ kỳ dài hơn: <Link href={`/hop-tep-ai/${report.newerFile.id}`} className="underline">{report.newerFile.filename}</Link> — bỏ tệp này ở danh sách Hộp tệp AI.</>
    ),
    ledger.refundCount > 0 && `${ledger.refundCount} dòng Thu có TK 331 (NCC hoàn tiền) không đối chiếu.`,
    ledger.reversalCount > 0 && `${ledger.reversalCount} dòng Chi âm có TK 331 (bút toán đảo) không đối chiếu — xem trong tệp gốc.`,
    result.comboCapHits > 0 && `${result.comboCapHits} lần bỏ thử tổ hợp vì quá nhiều dòng — các dòng đó có gợi ý «xem tay».`,
    ledger.skippedCount > 0 && `${ledger.skippedCount} dòng của tệp bị bỏ qua khi đọc (không có ngày hợp lệ).`,
    report.cutoverError && `Mốc chuyển đổi công nợ vật tư lỗi nên không tách UNC trước mốc: ${report.cutoverError}`,
  ].filter(Boolean);
  if (items.length === 0) return null;
  return <ul className="ml-4 list-disc space-y-0.5 text-sm text-amber-800">{items.map((w, i) => <li key={i}>{w}</li>)}</ul>;
}

/** Số đếm theo mốc chuyển đổi và theo gán người nhận / công trình. */
function Counts({ report }: { report: Report }) {
  const s = splitSections(report.result.rows, report.cutover);
  const parts = report.cutover ? [
    `Mốc chuyển đổi ${viDate(report.cutover)}`,
    `Chưa ghi nhận sau mốc ${s.missing.length}`,
    `Sau ngày dữ liệu ERP ${s.after_cutoff.length}`,
    `Trước mốc ${s.before_cutover.length}`,
  ] : ["Chưa có mốc chuyển đổi công nợ vật tư — không tách UNC trước mốc"];
  const c = partyCounts(report.result.rows);
  if (report.ledger.hasPayee) parts.push(`UNC chưa có NCC ${c.noSupplier.count}`);
  parts.push(`UNC chưa rõ công trình ${c.unknownProject.count}`);
  return <p className="text-muted-foreground">{parts.join(" · ")}</p>;
}

function Header({ report, computedAt }: { report: Report; computedAt: Date }) {
  const { ledger } = report;
  const period = ledger.periodFrom && ledger.periodTo ? `${viDate(ledger.periodFrom)} – ${viDate(ledger.periodTo)}` : "không rõ kỳ";
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Đối chiếu chi NCC</h2>
        {ledger.payableCount > 0 && (
          <a href={`/api/hop-tep-ai/${report.item.id}/bank-reconcile-export`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Tải Excel
          </a>
        )}
      </div>
      <p>
        {bookLabelOf(ledger)} · “{ledger.title}” · kỳ {period} · {ledger.rowCount} dòng bút toán ·{" "}
        <span className="font-medium">{ledger.payableCount} dòng chi TK 331</span>
      </p>
      <p className="flex flex-wrap items-center gap-2">
        <StatusBadge tone="success" label="Đã đọc đủ dòng — tổng phát sinh và số dư khớp" />
        <span>Số dư cuối kỳ: <span className="font-medium tabular-nums">{ledger.totals.closingBalance === null ? "—" : money(ledger.totals.closingBalance)}</span> (so với app ngân hàng)</span>
      </p>
      <p className="text-muted-foreground">
        Dữ liệu ERP đến {report.cutoff ? viDate(report.cutoff) : "— (chưa có khoản thanh toán vật tư nào)"} (khoản thanh toán vật tư mới nhất)
        · tính lúc {formatDateTime(computedAt)}
        {report.rulesUpdatedAt && <> · quy tắc sửa lần cuối {formatDateTime(report.rulesUpdatedAt)}</>}
      </p>
      <Counts report={report} />
      <Warnings report={report} />
      {ledger.accountSummary.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer select-none text-muted-foreground">TK đối ứng của các dòng chi</summary>
          <div className="mt-1 max-w-md">
            <TableFrame head={<><th className={TH}>TK</th><th className={`${TH} text-right`}>Dòng</th><th className={`${TH} text-right`}>Tổng chi</th></>}>
              {ledger.accountSummary.map((a) => (
                <tr key={a.tk} className="border-b"><td className={TD}>{a.tk}</td><td className={NUM}>{a.count}</td><td className={NUM}>{money(a.chi)}</td></tr>
              ))}
            </TableFrame>
          </div>
        </details>
      )}
    </div>
  );
}

export async function BankReconcileReport({ itemId }: { itemId: number }) {
  const load = await getBankReconcileReport(itemId);
  if (!load.ok) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-amber-800">{load.error}</p>
        {load.canReread && <BankRereadButton itemId={itemId} />}
      </div>
    );
  }
  const report = load.report;
  const { ledger, result } = report;
  const s = splitSections(result.rows, report.cutover);
  const reverse = splitReverse(result.reverse, report.cutover);
  const numbers = new Map(report.rules.map((r, i) => [r.id, i + 1]));
  const catches = ruleCatches(result.rows);
  const ruleRows: RuleRowView[] = report.rules.map((r, i) => ({
    id: r.id, number: i + 1, anyPhrases: r.anyPhrases, allPhrases: r.allPhrases, excludePhrases: r.excludePhrases,
    outcome: r.outcome, label: r.label, note: r.note, skipped: r.skipped,
    projects: r.projects.map((p) => ({ label: `${projectName(p.projectId, report.projects)}${STATUS_SUFFIX[report.projects[p.projectId]?.status] ?? ""}`, related: p.related })),
    caught: catches.get(r.id)?.count ?? 0, amount: catches.get(r.id)?.amount ?? 0,
  }));
  const projectOptions = Object.values(report.projects).filter((p) => !p.deleted)
    .sort((a, b) => a.code.localeCompare(b.code, "vi")).map(projectOption);
  const [ledgerReleased, batches] = await Promise.all([isModuleReleased("cong-no-vt"), loadBankPaymentBatches()]);
  const blockedText = writeBlockedText(report, ledgerReleased);
  const pick = blockedText === null;

  return (
    <BankPaymentProvider
      itemId={itemId} candidates={pick ? pickCandidatesOf(result.rows, report.cutover) : []} projects={projectOptions} names={previewNamesOf(report)}
    >
    <div className="space-y-4">
      <Header report={report} computedAt={new Date()} />
      {ledger.payableCount > 0 && <MappingSection itemId={itemId} report={report} projects={projectOptions} />}
      {ledger.payableCount > 0 && (
        <p className="text-sm text-muted-foreground">
          {blockedText ?? "Tick cột «Ghi» ở mục Chưa ghi nhận / Sau ngày dữ liệu ERP để ghi UNC vào sổ công nợ vật tư (tối đa 25 dòng một lô, xem trước rồi mới ghi)."}
        </p>
      )}
      {ledger.payableCount === 0 ? (
        <p className="text-sm">Tệp này không có khoản chi TK 331 nên không có gì để đối chiếu với NCC.</p>
      ) : (
        <>
          <section className="space-y-1">
            <h3 className="font-semibold">Tổng hợp theo công trình</h3>
            <ProjectTotalsTable report={report} />
          </section>
          <Section title="Chưa ghi nhận" count={s.missing.length} amount={sumAmount(s.missing)} className="border-red-300">
            <p className="text-muted-foreground">Chi ngân hàng trả NCC chưa thấy ở sổ công nợ NCC lẫn trang Chi tiền Dự án — cần nhập.</p>
            {s.missing.length === 0 ? <None /> : <OpenRowsByProject rows={s.missing} report={report} numbers={numbers} pick={pick} />}
          </Section>
          <Section title="Chi TK 331 chưa xếp loại" count={s.unclassified.length} amount={sumAmount(s.unclassified)}>
            <p className="text-muted-foreground">Diễn giải không theo cách viết trả NCC và không quy tắc nào bắt. Thêm quy tắc để xếp vào công trình hoặc ngoài phạm vi.</p>
            {s.unclassified.length === 0 ? <None /> : <UnclassifiedTable rows={s.unclassified} report={report} numbers={numbers} />}
          </Section>
          <Section title="Có ở Chi tiền Dự án, chưa có ở sổ công nợ NCC" count={s.cash_page_only.length} amount={sumAmount(s.cash_page_only)} className="border-sky-300">
            {s.cash_page_only.length === 0 ? <None /> : <CashPageTable rows={s.cash_page_only} report={report} />}
          </Section>
          <Section title="Sau ngày dữ liệu ERP" count={s.after_cutoff.length} amount={sumAmount(s.after_cutoff)}>
            <p className="text-muted-foreground">Sau khoản thanh toán vật tư mới nhất trong ERP — có thể chỉ là chưa kịp nhập, chưa phải thiếu.</p>
            {s.after_cutoff.length === 0 ? <None /> : <OpenRowsByProject rows={s.after_cutoff} report={report} numbers={numbers} pick={pick} />}
          </Section>
          {report.cutover && (
            <Section title="Trước mốc chuyển đổi — chỉ xem, đối chiếu tay" count={s.before_cutover.length} amount={sumAmount(s.before_cutover)} open={false}>
              <p className="text-muted-foreground">
                UNC chưa khớp có ngày ≤ mốc chuyển đổi {viDate(report.cutover)}: công nợ trước mốc đã chốt bằng số dư chuyển đổi, nên
                không nhập thêm vào sổ — chỉ đối chiếu tay khi cần.
              </p>
              {s.before_cutover.length === 0 ? <None /> : <OpenRowsByProject rows={s.before_cutover} report={report} numbers={numbers} />}
            </Section>
          )}
          <Section title="Đã ghi sổ" count={s.recorded.length} amount={sumAmount(s.recorded)} open={false}>
            <p className="text-muted-foreground">
              Sổ ngân hàng không ghi NCC: «đã ghi sổ» nghĩa là sổ công nợ NCC có dòng cùng công trình, cùng số tiền, gần ngày — không
              khẳng định đúng NCC. Dòng tô màu (lệch nhiều ngày, khác công trình, số tròn dễ nhầm) xếp đầu, nên liếc lại.
            </p>
            {s.recorded.length === 0 ? <None /> : <RecordedTable rows={s.recorded} report={report} />}
          </Section>
          {report.reverseEnabled ? (
            <Section title="ERP có, sổ ngân hàng không có" count={reverse.after.length}>
              <p className="text-muted-foreground">Khoản thanh toán NCC trong ERP, ngày trong kỳ của tệp, không khớp UNC nào. Thường là đội trả tiền mặt hoặc ghi khác ngày.</p>
              {reverse.after.length === 0 ? <None /> : <ReverseTables report={report} items={reverse.after} />}
              {reverse.before.length > 0 && (
                <details>
                  <summary className="cursor-pointer select-none text-muted-foreground">Trước mốc chuyển đổi ({reverse.before.length} dòng) — chỉ xem</summary>
                  <div className="mt-2 space-y-3"><ReverseTables report={report} items={reverse.before} /></div>
                </details>
              )}
            </Section>
          ) : (
            <p className="text-sm text-muted-foreground">Tệp là sổ một tài khoản — chiều ngược (ERP có, sổ không có) chỉ có với sổ phủ mọi tài khoản ngân hàng: sổ tiền gửi gộp, hoặc «Sổ chi tiết tài khoản» xuất cho toàn bộ TK 112.</p>
          )}
          <Section title="Ngoài phạm vi" count={s.out_of_scope.length} amount={sumAmount(s.out_of_scope)} open={false}>
            {s.out_of_scope.length === 0 ? <None /> : (
              <>
                <OutOfScopeTotals rows={s.out_of_scope} />
                <details>
                  <summary className="cursor-pointer select-none text-muted-foreground">Xem từng dòng</summary>
                  <div className="mt-2"><OutOfScopeRows rows={s.out_of_scope} report={report} numbers={numbers} /></div>
                </details>
              </>
            )}
          </Section>
        </>
      )}
      {(batches.length > 0 || pick) && <BankPaymentBatches batches={batches} />}
      <section id={BANK_RULES_ANCHOR} className="scroll-mt-4 space-y-2">
        <h3 className="font-semibold">Quy tắc diễn giải ({ruleRows.length})</h3>
        <BankRulePanel itemId={itemId} rules={ruleRows} projects={projectOptions} />
      </section>
      <HowToRead />
    </div>
    </BankPaymentProvider>
  );
}
