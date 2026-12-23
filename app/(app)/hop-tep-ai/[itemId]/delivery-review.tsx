"use client";

/**
 * Trang duyệt phiếu giao hàng (hoặc bảng kê / biên bản đối chiếu nhiều ngày) AI đã đọc chi tiết. Một ảnh có thể có nhiều
 * phiếu: mỗi phiếu một thẻ (`delivery-slip-card.tsx`) với NCC, công trình, ngày, dòng và thuế riêng, bỏ qua được từng
 * phiếu, và một nút ghi cho cả tệp. Tệp một phiếu không có tiêu đề phiếu, nút bỏ qua hay dải tóm tắt.
 *
 * Trang chặn ghi khi còn thiếu ngày, NCC, công trình, vật tư, hay còn câu cảnh báo chưa tick; mọi quy tắc nằm ở
 * `delivery-slip-state.ts` và `delivery-review-submit.ts`. AI không tạo vật tư mới. Bản đang sửa chỉ nằm ở trình duyệt;
 * mất kết nối lúc bấm ghi thì bản sửa vẫn còn.
 *
 * Bấm ghi: server kiểm trùng ở mọi nguồn; có trường hợp chưa tick thì không ghi gì và trả danh sách để tick xác nhận
 * từng trường hợp, rồi ghi lại.
 */

import { useMemo, useState, useTransition } from "react";
import { unstable_isUnrecognizedActionError as isOutdatedPage, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { commitDeliverySlip, reloadDeliveryReview } from "@/lib/hop-tep-ai/inbox-service";
import { todayInVietnam } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { isoToDmy } from "@/lib/hop-tep-ai/delivery-draft";
import { needsTick } from "@/lib/hop-tep-ai/delivery-duplicate-match";
import {
  commitPayloadOf, ledgerComparisons, ledgerMatchesOf, orFailure, reviewProblems, slipStatus, targetsWarningOf, written, writtenLineCount,
} from "@/lib/hop-tep-ai/delivery-review-submit";
import { slipNumberText } from "@/lib/hop-tep-ai/delivery-slip-number";
import {
  editSlip, initialReview, receiveCatalog, receiveDuplicates, recordsVat, reviewCatalogOf, toggleAck, toggleSkip,
  type DeliveryReviewModel, type ReviewCatalog, type ReviewState,
} from "@/lib/hop-tep-ai/delivery-slip-state";
import { DeliveryDuplicateList, LedgerComparisonList } from "./delivery-duplicate-list";
import { DeliveryLinesHelp } from "./delivery-lines-table";
import { DeliverySlipCard, WarningCheckbox } from "./delivery-slip-card";

// Bấm lại an toàn: tệp đã ghi rồi thì server từ chối lần thứ hai.
const COMMIT_LOST = "Chưa nhận được kết quả, bản sửa còn nguyên — bấm ghi lại.";
const RELOAD_LOST = "Chưa tải lại được danh mục, bản sửa còn nguyên — thử lại.";

export function DeliveryReview({ model: opened }: { model: DeliveryReviewModel }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [model, setModel] = useState(opened);
  const [state, setState] = useState<ReviewState>(() => initialReview(model));
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const catalog = useMemo(() => reviewCatalogOf(model), [model]);
  const options = useMemo(() => ({
    items: model.items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.unit}) · ${i.code}` })),
    suppliers: model.suppliers.map((s) => ({ value: String(s.id), label: s.taxCode ? `${s.name} · MST ${s.taxCode}` : s.name })),
    projects: model.projects.map((p) => ({ value: String(p.id), label: `${p.code} — ${p.name}` })),
  }), [model]);
  const today = todayInVietnam();

  const slipCount = state.slips.length;
  const many = slipCount > 1;
  const problems = reviewProblems(state, model, catalog);
  const targetsWarning = targetsWarningOf(state, model.defaults);
  const mustTick = state.duplicates.filter(needsTick);
  const comparisons = ledgerComparisons(state, ledgerMatchesOf(state, model.comparisonRows));
  const duplicateLinesOf = (no: number) =>
    new Set(state.duplicates.flatMap((d) => d.at.filter((a) => a.no === no).flatMap((a) => a.lineIndexes)));

  function submit() {
    if (problems.length > 0) return;
    const payload = commitPayloadOf(state, model);
    start(async () => {
      const res = await orFailure(() => commitDeliverySlip(model.itemId, payload), isOutdatedPage, COMMIT_LOST);
      if (!res.ok) {
        setResult({ ok: false, text: res.message });
        return;
      }
      if (!res.committed) {
        const { duplicates } = res;
        setState((s) => receiveDuplicates(s, duplicates));
        const count = duplicates.filter(needsTick).length;
        setResult({
          ok: false,
          text: count > 0
            ? `Có ${count} trường hợp trùng — xem lại, tick xác nhận từng trường hợp rồi ghi lại.`
            : "Sổ đã có dòng cùng ngày, cùng vật tư — xem mục «Sổ đã có — để so sánh» rồi bấm ghi lại.",
        });
        return;
      }
      const lineCount = res.slips.reduce((sum, s) => sum + s.deliveryIds.length, 0);
      const taxCount = res.slips.filter((s) => s.vatTransactionId !== null).length;
      const vatText = taxCount > 0 ? ` và ${taxCount === 1 ? "một" : taxCount} dòng Thuế HĐ vào công nợ NCC` : "";
      setResult({ ok: true, text: `Đã ghi ${many ? `${res.slips.length} phiếu (${lineCount} dòng)` : `${lineCount} dòng`} vào sổ phiếu ngày${vatText}.` });
      router.refresh();
    });
  }

  /** Nút nằm trong từng thẻ, xa câu báo cạnh nút ghi, nên kết quả hiện ở góc màn hình. */
  function reloadCatalog() {
    start(async () => {
      const res = await orFailure(() => reloadDeliveryReview(model.itemId), isOutdatedPage, RELOAD_LOST);
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setState((s) => receiveCatalog(s, catalog, reviewCatalogOf(res.model)));
      setModel(res.model);
      toast.success("Đã tải lại danh mục, bản sửa còn nguyên");
    });
  }

  return (
    <fieldset disabled={pending} className={many ? "min-w-0 space-y-4" : "min-w-0 space-y-4 rounded-lg border p-4"}>
      {model.set.countWarning && (
        <WarningCheckbox checked={state.countConfirmed} onChange={(countConfirmed) => setState((s) => ({ ...s, countConfirmed }))}>
          {model.set.countWarning} Tôi đã so với ảnh.
        </WarningCheckbox>
      )}
      {model.set.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-800 dark:text-amber-300">{model.set.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
      )}
      {many && <SlipSummary state={state} catalog={catalog} />}
      {targetsWarning && (
        <WarningCheckbox
          checked={state.targetsAck === targetsWarning}
          onChange={(checked) => setState((s) => ({ ...s, targetsAck: checked ? targetsWarning : null }))}
        >
          {targetsWarning} Tôi đã kiểm: chọn như vậy là đúng.
        </WarningCheckbox>
      )}

      {state.slips.map((slip) => (
        <DeliverySlipCard
          key={slip.read.no} itemId={model.itemId} slip={slip} slipCount={slipCount} defaults={model.defaults} catalog={catalog}
          itemOptions={options.items} supplierOptions={options.suppliers} projectOptions={options.projects} today={today}
          duplicateLines={duplicateLinesOf(slip.read.no)}
          onEdit={(edit) => setState((s) => editSlip(s, slip.read.no, edit))}
          onToggleSkip={() => setState((s) => toggleSkip(s, slip.read.no))}
          onReloadCatalog={reloadCatalog}
        />
      ))}
      {many && <DeliveryLinesHelp />}

      <LedgerComparisonList comparisons={comparisons} catalog={catalog} showSupplier={many} />
      <DeliveryDuplicateList duplicates={mustTick} acks={state.acks} manySlips={many} catalog={catalog} onToggle={(key) => setState((s) => toggleAck(s, key))} />

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={submit} disabled={pending || problems.length > 0} className="h-auto min-h-8 max-w-full py-1 whitespace-normal">
          {commitLabel(state)}
        </Button>
        {problems.length > 0 && <span className="text-sm text-muted-foreground">Cần {problems.join("; ")}.</span>}
      </div>
      {result && <p role="status" className={result.ok ? "text-sm text-emerald-700 dark:text-emerald-300" : "text-sm text-destructive"}>{result.text}</p>}
    </fieldset>
  );
}

function commitLabel(state: ReviewState): string {
  const slips = written(state);
  const lines = `${writtenLineCount(state)} dòng`;
  const vat = slips.some(recordsVat) ? " và thuế GTGT" : "";
  if (state.slips.length === 1) return `Ghi ${lines} vào sổ phiếu ngày${vat}`;
  const skipped = state.slips.length - slips.length;
  return `Ghi ${slips.length} phiếu (${lines}) vào sổ phiếu ngày${vat}${skipped > 0 ? ` · bỏ qua ${skipped}` : ""}`;
}

/** Dải tóm tắt của tệp nhiều phiếu: mỗi phiếu một dòng, bấm thì nhảy tới thẻ. */
function SlipSummary({ state, catalog }: { state: ReviewState; catalog: ReviewCatalog }) {
  return (
    <ol className="divide-y rounded-lg border text-sm" aria-label="Các phiếu trong tệp">
      {state.slips.map((slip) => {
        const status = slipStatus(slip, catalog);
        const facts = [
          slip.read.position, slipNumberText(slip.slipNumber.trim()),
          slip.date ? isoToDmy(slip.date) : "chưa có ngày",
          (slip.supplierId !== null && catalog.suppliers.get(slip.supplierId)?.name) || "chưa chọn NCC",
        ].filter(Boolean);
        return (
          <li key={slip.read.no}>
            <a href={`#phieu-${slip.read.no}`} className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-1.5 hover:bg-muted/50">
              <span><span className="font-medium">Phiếu {slip.read.no}</span> · {facts.join(" · ")}</span>
              <span className={status === "Đủ" ? "text-emerald-700 dark:text-emerald-300" : status === "Bỏ qua" ? "text-muted-foreground" : "text-amber-800 dark:text-amber-300"}>{status}</span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}
