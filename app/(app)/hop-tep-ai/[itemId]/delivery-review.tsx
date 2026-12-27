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
 * từng trường hợp, rồi ghi lại. Phiếu chắc chắn là bản chụp lại của phiếu đã ghi thì không vào sổ và không phải tick: nó
 * được giữ lại, xem lại ở «Rà soát trùng».
 */

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { unstable_isUnrecognizedActionError as isOutdatedPage, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { commitDeliverySlip, reloadDeliveryReview } from "@/lib/hop-tep-ai/inbox-service";
import { cn } from "@/lib/utils";
import { todayInVietnam } from "@/lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number";
import { needsTick } from "@/lib/hop-tep-ai/delivery-duplicate-match";
import { DUPLICATE_REVIEW_PATH } from "@/lib/hop-tep-ai/inbox-types";
import { followerCount, pickItem, switchSupplier } from "@/lib/hop-tep-ai/delivery-photo-edits";
import {
  commitPayloadOf, heldBack, ledgerComparisons, ledgerMatchesOf, onlyConfirmedCopies, openTasks, orFailure, otherFileHints, recordedElsewhere, summedRows, supplierMismatchesOf, targetsWarningOf, unpricedLineCount,
  withHolds, written, writtenLineCount,
} from "@/lib/hop-tep-ai/delivery-review-submit";
import {
  editSlip, initialReview, receiveCatalog, receiveConfirmedCopies, receiveDuplicates, recordsVat, reviewCatalogOf, toggleAck, toggleSkip,
  type DeliveryReviewModel, type ReviewState,
} from "@/lib/hop-tep-ai/delivery-slip-state";
import { DeliveryDuplicateList, LedgerComparisonList } from "./delivery-duplicate-list";
import { DeliveryLinesHelp } from "./delivery-lines-table";
import { RemainingTasks, SlipSummary, SupplierSwitches } from "./delivery-review-summary";
import { DeliverySlipCard, WarningCheckbox } from "./delivery-slip-card";

// Bấm lại an toàn: tệp đã ghi rồi thì server từ chối lần thứ hai.
const COMMIT_LOST = "Chưa nhận được kết quả, bản sửa còn nguyên — bấm ghi lại.";
const RELOAD_LOST = "Chưa tải lại được danh mục, bản sửa còn nguyên — thử lại.";

export function DeliveryReview({ model: opened }: { model: DeliveryReviewModel }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [model, setModel] = useState(opened);
  const [draft, setState] = useState<ReviewState>(() => initialReview(model));
  const [result, setResult] = useState<{ ok: boolean; text: string; held?: boolean } | null>(null);
  const state = useMemo(() => withHolds(draft, model), [draft, model]);

  const catalog = useMemo(() => reviewCatalogOf(model), [model]);
  const options = useMemo(() => ({
    items: model.items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.unit}) · ${i.code}` })),
    suppliers: model.suppliers.map((s) => ({ value: String(s.id), label: s.taxCode ? `${s.name} · MST ${s.taxCode}` : s.name })),
    projects: model.projects.map((p) => ({ value: String(p.id), label: `${p.code} — ${p.name}` })),
  }), [model]);
  const today = todayInVietnam();

  const slipCount = state.slips.length;
  const many = slipCount > 1;
  const tasks = openTasks(state, model, catalog);
  const targetsWarning = targetsWarningOf(state, model);
  const unpriced = unpricedLineCount(state);
  // Báo sớm từ dữ liệu trang; server kiểm lại lúc ghi và khi đó mới phải tick.
  const elsewhere = recordedElsewhere(state, model);
  const otherFiles = otherFileHints(state, model.crossFileHints, elsewhere);
  const summed = summedRows(state, model, catalog);
  const mustTick = state.duplicates.filter(needsTick);
  const comparisons = ledgerComparisons(state, ledgerMatchesOf(state, model));
  const duplicateLinesOf = (no: number) =>
    new Set(state.duplicates.flatMap((d) => d.at.filter((a) => a.no === no).flatMap((a) => a.lineIndexes)));

  function submit() {
    if (tasks.length > 0) return;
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
      const writtenText = res.slips.length > 0 ? `Đã ghi ${many ? `${res.slips.length} phiếu (${lineCount} dòng)` : `${lineCount} dòng`} vào sổ phiếu ngày${vatText}.` : "Không ghi dòng nào vào sổ.";
      const heldText = res.held.length > 0 ? ` Giữ lại ${many ? `${res.held.length} phiếu` : "phiếu này"} vì trùng phiếu đã ghi.` : "";
      setResult({ ok: true, text: `${writtenText}${heldText}`, held: res.held.length > 0 });
      router.refresh();
    });
  }

  /** Các dòng nhận theo phần lớn nằm ở thẻ khác, nên báo số dòng ở góc màn hình. */
  function pick(no: number, index: number, itemId: number | null) {
    setState((s) => pickItem(s, no, index, itemId, catalog));
    const others = followerCount(state, pickItem(state, no, index, itemId, catalog), no, index);
    if (others > 0) toast.success(itemId === null ? `Đã để trống lại ${others} dòng khác cùng tên in` : `Đã điền cùng vật tư cho ${others} dòng khác cùng tên in`);
  }

  /** Nút nằm trong từng thẻ, xa câu báo cạnh nút ghi, nên kết quả hiện ở góc màn hình. */
  function reloadCatalog() {
    start(async () => {
      const res = await orFailure(() => reloadDeliveryReview(model.itemId, model.readToken), isOutdatedPage, RELOAD_LOST);
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setState((s) => receiveConfirmedCopies(receiveCatalog(s, catalog, reviewCatalogOf(res.model)), res.model.confirmedCopies));
      setModel(res.model);
      toast.success("Đã tải lại danh mục, bản sửa còn nguyên");
    });
  }

  return (
    <fieldset disabled={pending} tabIndex={-1} className={cn("min-w-0 space-y-4 outline-none", !many && "rounded-lg border p-4")}>
      {model.set.countWarning && (
        <WarningCheckbox checked={state.countConfirmed} onChange={(countConfirmed) => setState((s) => ({ ...s, countConfirmed }))}>
          {model.set.countWarning} Tôi đã so với ảnh.
        </WarningCheckbox>
      )}
      {model.set.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-800 dark:text-amber-300">{model.set.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
      )}
      {many && <SlipSummary state={state} catalog={catalog} recordedNos={new Set(elsewhere.map((d) => d.at[0].no))} otherFiles={otherFiles} summedNos={new Set(summed.flatMap((d) => d.at.map((a) => a.no)))} />}
      {targetsWarning && (
        <WarningCheckbox
          checked={state.targetsAck === targetsWarning}
          onChange={(checked) => setState((s) => ({ ...s, targetsAck: checked ? targetsWarning : null }))}
        >
          {targetsWarning} Tôi đã kiểm: chọn như vậy là đúng.
        </WarningCheckbox>
      )}
      <SupplierSwitches
        mismatches={supplierMismatchesOf(state, model)} manySlips={many}
        onSwitch={(nos, supplier) => {
          setState((s) => switchSupplier(s, nos, supplier.id, catalog));
          toast.success(`Đã đổi ${many ? `phiếu ${nos.join(", ")} ` : ""}sang «${supplier.name}»`);
        }}
      />

      {state.slips.map((slip) => (
        <DeliverySlipCard
          key={slip.read.no} itemId={model.itemId} slip={slip} slipCount={slipCount} defaults={model.defaults} catalog={catalog}
          itemOptions={options.items} supplierOptions={options.suppliers} projectOptions={options.projects} today={today}
          duplicateLines={duplicateLinesOf(slip.read.no)} elsewhere={elsewhere.filter((d) => d.at[0].no === slip.read.no)}
          otherFiles={otherFiles.filter((h) => h.no === slip.read.no)} summed={summed.filter((d) => d.at.some((a) => a.no === slip.read.no))}
          onEdit={(edit) => setState((s) => editSlip(s, slip.read.no, edit))}
          onSupplier={(id) => setState((s) => switchSupplier(s, [slip.read.no], id, catalog))}
          onItem={(index, id) => pick(slip.read.no, index, id)}
          onToggleSkip={() => setState((s) => toggleSkip(s, slip.read.no))}
          onReloadCatalog={reloadCatalog}
        />
      ))}
      {many && <DeliveryLinesHelp />}

      <LedgerComparisonList comparisons={comparisons} catalog={catalog} showSupplier={many} />
      <DeliveryDuplicateList duplicates={mustTick} acks={state.acks} manySlips={many} catalog={catalog} onToggle={(key) => setState((s) => toggleAck(s, key))} />

      {unpriced > 0 && (
        <p className="text-sm text-amber-800 dark:text-amber-300">
          {unpriced} dòng chưa có đơn giá: vẫn ghi được, nhưng chưa vào công nợ NCC cho tới khi có giá.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={submit} disabled={pending || tasks.length > 0} className="h-auto min-h-8 max-w-full py-1 whitespace-normal">
          {commitLabel(state)}
        </Button>
        <RemainingTasks tasks={tasks} manySlips={many} />
      </div>
      {result && (
        <p role="status" className={result.ok ? "text-sm text-emerald-700 dark:text-emerald-300" : "text-sm text-destructive"}>
          {result.text}{result.held && <> <Link href={DUPLICATE_REVIEW_PATH} className="underline">Mở «Rà soát trùng»</Link></>}
        </p>
      )}
    </fieldset>
  );
}

function commitLabel(state: ReviewState): string {
  const slips = written(state);
  if (onlyConfirmedCopies(state)) return "Đóng tệp, không ghi gì vào sổ";
  const held = heldBack(state).length;
  const lines = `${writtenLineCount(state)} dòng`;
  const vat = slips.some(recordsVat) ? " và thuế GTGT" : "";
  if (state.slips.length === 1) return held > 0 ? "Giữ lại phiếu này chờ rà soát trùng" : `Ghi ${lines} vào sổ phiếu ngày${vat}`;
  const skipped = state.slips.length - slips.length - held;
  const parts = [
    ...(slips.length > 0 || held === 0 ? [`Ghi ${slips.length} phiếu (${lines}) vào sổ phiếu ngày${vat}`] : []),
    ...(held > 0 ? [`giữ lại ${held} phiếu trùng`] : []), ...(skipped > 0 ? [`bỏ qua ${skipped}`] : []),
  ].join(" · ");
  return parts[0].toUpperCase() + parts.slice(1);
}
