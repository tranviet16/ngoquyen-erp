"use client";

/**
 * Thẻ của một phiếu trên trang duyệt phiếu giao hàng: NCC, công trình, ngày, số phiếu, người nhận, các dòng và thuế. NCC
 * và công trình đã xác nhận cho tệp là mặc định, đổi được cho từng phiếu; chữ in trên phiếu hiện ngay bên cạnh. Tệp nhiều
 * phiếu có thêm tiêu đề phiếu và nút bỏ qua; tệp một phiếu thì không.
 */

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import { slipDateWarning } from "@/lib/hop-tep-ai/delivery-draft";
import type { CrossFileHint } from "@/lib/hop-tep-ai/delivery-cross-file-match";
import type { DeliveryDuplicate } from "@/lib/hop-tep-ai/delivery-duplicate-match";
import type { SlipDoubt } from "@/lib/hop-tep-ai/delivery-slip-set";
import { slipTaxCodeMismatch, slipTotalWarning, slipVatProblems } from "@/lib/hop-tep-ai/delivery-review-submit";
import { acceptLineDate, acceptSlipDate, changeDate } from "@/lib/hop-tep-ai/delivery-slip-dates";
import { slipNumberText } from "@/lib/hop-tep-ai/delivery-slip-number";
import {
  removeLine, updateLine, type DeliveryReviewModel, type ReviewCatalog, type SlipState,
} from "@/lib/hop-tep-ai/delivery-slip-state";
import { CrossFileNotes } from "./delivery-cross-file-notes";
import { ConfirmedCopyNote, HeldNote } from "./delivery-copy-notes";
import { RecordedElsewhere, SummedRowNotes } from "./delivery-duplicate-list";
import { DeliveryLinesHelp, DeliveryLinesTable, DoubtNotes, doubtText, SuggestedDate } from "./delivery-lines-table";
import { DeliveryVatSection } from "./delivery-vat-section";

const DOUBT_LABELS: Record<SlipDoubt["field"], string> = {
  date: "Ngày", slipNumber: "Số phiếu", name: "Tên hàng", qty: "Số lượng", unit: "ĐVT",
};

/** Câu cảnh báo phải tick mới ghi được. */
export function WarningCheckbox({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex items-start gap-2 text-sm text-amber-800 dark:text-amber-300">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

interface DeliverySlipCardProps {
  itemId: number;
  slip: SlipState;
  /** Tổng số phiếu của tệp. */
  slipCount: number;
  defaults: DeliveryReviewModel["defaults"];
  catalog: ReviewCatalog;
  itemOptions: readonly SearchableOption[];
  supplierOptions: readonly SearchableOption[];
  projectOptions: readonly SearchableOption[];
  today: string;
  duplicateLines: ReadonlySet<number>;
  /** Các phiếu đã ghi ở tệp khác có thể là chính phiếu này. */
  elsewhere: readonly DeliveryDuplicate[];
  /** Các dòng nhập tay đúng bằng phiếu này, hoặc bằng tổng của nó và các phiếu khác. */
  summed: readonly DeliveryDuplicate[];
  /** Các phiếu ở tệp khác có thể là chính phiếu này mà `elsewhere` không nêu. */
  otherFiles: readonly CrossFileHint[];
  onEdit: (edit: (slip: SlipState) => SlipState) => void;
  /** Đổi NCC và chọn vật tư có thể đổi cả dòng khác của ảnh, nên không đi qua `onEdit`. */
  onSupplier: (id: number | null) => void;
  onItem: (index: number, itemId: number | null) => void;
  onToggleSkip: () => void;
  onReloadCatalog: () => void;
}

export function DeliverySlipCard(props: DeliverySlipCardProps) {
  const { slip, slipCount, itemId, onToggleSkip } = props;
  if (slipCount === 1) return slip.confirmedCopy ? <ConfirmedCopyNote copy={slip.confirmedCopy} /> : <SlipBody {...props} />;
  const { no, position } = slip.read;
  return (
    <section id={`phieu-${no}`} aria-label={`Phiếu ${no}`} className="scroll-mt-20 space-y-4 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="font-semibold">
          Phiếu {no}/{slipCount}{position && ` · ${position}`} · {slipNumberText(slip.slipNumber.trim())}
        </h2>
        <a href={`/api/hop-tep-ai/${itemId}/file`} target="_blank" rel="noopener noreferrer" className="text-sm hover:underline">Mở tệp ↗</a>
        {!slip.confirmedCopy && (
          <Button type="button" variant="outline" size="sm" onClick={onToggleSkip}>{slip.skipped ? "Lấy lại phiếu này" : "Bỏ qua phiếu này"}</Button>
        )}
      </div>
      {slip.confirmedCopy && <ConfirmedCopyNote copy={slip.confirmedCopy} />}
      {slip.skipped && !slip.confirmedCopy && (
        <p className="text-sm text-muted-foreground">Phiếu này đang được bỏ qua. Phiếu bỏ qua không ghi được từ tệp này nữa sau khi bấm ghi.</p>
      )}
      {!slip.skipped && <SlipBody {...props} />}
    </section>
  );
}

function SlipBody({
  slip, slipCount, defaults, catalog, itemOptions, supplierOptions, projectOptions, today, duplicateLines, elsewhere, summed, otherFiles,
  onEdit, onSupplier, onItem, onReloadCatalog,
}: DeliverySlipCardProps) {
  const { read } = slip;
  const many = slipCount > 1;
  const suffix = many ? ` phiếu ${read.no}` : "";
  const supplier = slip.supplierId !== null ? catalog.suppliers.get(slip.supplierId) : undefined;
  const project = slip.projectId !== null ? catalog.projects.get(slip.projectId) : undefined;
  const dateWarning = slip.date ? slipDateWarning(slip.date, today) : null;
  const sumWarning = slipTotalWarning(slip);
  const slipDoubts = (field: SlipDoubt["field"]) => read.doubts.filter((d) => d.line === null && d.field === field);
  // Ô của dòng hàng mà AI không nói dòng nào: không có chỗ riêng để hiện.
  const unplaced = read.doubts.filter((d) => d.line === null && d.field !== "date" && d.field !== "slipNumber");
  return (
    <div className="space-y-4">
      {slip.heldFor && <HeldNote recorded={slip.heldFor} />}
      <RecordedElsewhere duplicates={elsewhere} manySlips={many} catalog={catalog} />
      <CrossFileNotes hints={otherFiles} />
      <SummedRowNotes
        no={read.no} duplicates={summed} manySlips={many} catalog={catalog}
        unfilled={slip.lines.some((l) => l.itemId === null || l.date === "")}
      />
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <TargetField
            label="NCC" name={`delivery-supplier-${read.no}`} ariaLabel={`NCC${suffix}`} open={many} value={slip.supplierId} options={supplierOptions}
            text={supplier && <><span className="font-medium">{supplier.name}</span>{supplier.taxCode && <> · MST {supplier.taxCode}</>}</>}
            onChange={onSupplier}
          />
          {(read.printedSupplierName || read.printedSupplierTaxCode) && (
            <p className="text-xs text-muted-foreground">
              Bên giao in trên phiếu: {read.printedSupplierName ?? "—"}{read.printedSupplierTaxCode && <> · MST {read.printedSupplierTaxCode}</>}
            </p>
          )}
          {!read.printedSupplierName && slip.supplierId !== null && slip.supplierId === defaults.supplierId && (
            <p className="text-xs text-muted-foreground">Phiếu không in tên NCC — đang dùng NCC đã xác nhận cho tệp.</p>
          )}
          {slipTaxCodeMismatch(slip, catalog) && (
            <label className="mt-1 flex items-start gap-2 text-amber-800 dark:text-amber-300">
              <input
                type="checkbox" className="mt-0.5" checked={slip.taxCodeConfirmed}
                onChange={(e) => { const taxCodeConfirmed = e.target.checked; onEdit((s) => ({ ...s, taxCodeConfirmed })); }}
              />
              <span>MST in trên phiếu khác MST của NCC đã chọn. Tôi đã kiểm: phiếu này đúng của NCC đã chọn (nếu sai NCC thì chọn lại NCC ở trên).</span>
            </label>
          )}
        </div>
        <div>
          <TargetField
            label="Dự án" name={`delivery-project-${read.no}`} ariaLabel={`Dự án${suffix}`} open={many} value={slip.projectId} options={projectOptions}
            text={project && <span className="font-medium">{project.code} — {project.name}</span>}
            onChange={(projectId) => onEdit((s) => ({ ...s, projectId }))}
          />
          {read.printedProjectText && <p className="text-xs text-muted-foreground">Công trình in trên phiếu: {read.printedProjectText}</p>}
        </div>
        <div className="space-y-1">
          <label className="block space-y-1">
            <span className="font-medium">Ngày của phiếu</span>
            <Input type="date" value={slip.date} aria-label={`Ngày của phiếu${many ? ` ${read.no}` : ""}`} onChange={(e) => { const date = e.target.value; onEdit((s) => changeDate(s, date, catalog)); }} />
          </label>
          <span className="block text-xs text-muted-foreground">
            Ngày của chứng từ: ngày ghi thuế GTGT và ngày mặc định của các dòng không in ngày riêng.
          </span>
          {read.dateText && read.dateText !== slip.date && <span className="block text-xs text-muted-foreground">Ngày in: {read.dateText}</span>}
          <SuggestedDate suggested={read.suggestedDate} doubts={slipDoubts("date")} current={slip.date} onAccept={() => onEdit((s) => acceptSlipDate(s, catalog))} />
          {dateWarning && <span className="block text-xs text-amber-800 dark:text-amber-300">{dateWarning}</span>}
        </div>
        <label className="space-y-1">
          <span className="font-medium">Số phiếu</span>
          <Input value={slip.slipNumber} maxLength={60} onChange={(e) => { const slipNumber = e.target.value; onEdit((s) => ({ ...s, slipNumber })); }} />
          <DoubtNotes doubts={slipDoubts("slipNumber")} />
        </label>
        <label className="space-y-1 sm:col-span-2">
          <span className="font-medium">Người nhận hàng (ghi vào cột CB vật tư)</span>
          <Input value={slip.receiverName} maxLength={120} onChange={(e) => { const receiverName = e.target.value; onEdit((s) => ({ ...s, receiverName })); }} />
        </label>
      </div>

      {(read.warnings.length > 0 || unplaced.length > 0) && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-800 dark:text-amber-300">
          {read.warnings.map((w, i) => <li key={i}>{w}</li>)}
          {unplaced.map((d, i) => <li key={`doubt-${i}`}>{doubtText(d, DOUBT_LABELS[d.field])}</li>)}
        </ul>
      )}
      {sumWarning && (
        <WarningCheckbox checked={slip.totalAck === sumWarning} onChange={(checked) => onEdit((s) => ({ ...s, totalAck: checked ? sumWarning : null }))}>
          {sumWarning}. Tôi đã kiểm với phiếu: ghi theo các dòng như trên.
        </WarningCheckbox>
      )}

      <DeliveryLinesTable
        slip={slip} catalog={catalog} itemOptions={itemOptions} today={today} duplicateLines={duplicateLines} labelSuffix={suffix}
        onLine={(i, patch) => onEdit((s) => updateLine(s, i, patch, catalog))}
        onItem={onItem}
        onRemove={(i) => onEdit((s) => removeLine(s, i))}
        onAcceptDate={(i) => onEdit((s) => acceptLineDate(s, i, catalog))}
        onReloadCatalog={onReloadCatalog}
      />
      {!many && <DeliveryLinesHelp />}

      {slip.vat.open ? (
        <DeliveryVatSection
          printedRate={read.vat?.rateText || null} docDate={slip.date} value={slip.vat} problems={slipVatProblems(slip)} labelSuffix={suffix}
          onChange={(patch) => onEdit((s) => ({ ...s, vat: { ...s.vat, ...patch } }))}
        />
      ) : (
        <Button type="button" variant="outline" size="sm" onClick={() => onEdit((s) => ({ ...s, vat: { ...s.vat, open: true, record: true } }))}>
          Thêm thuế GTGT
        </Button>
      )}
    </div>
  );
}

/**
 * NCC hoặc công trình của phiếu. Tệp nhiều phiếu luôn là ô chọn (`open`); tệp một phiếu hiện chữ kèm nút "Đổi", trừ khi
 * lựa chọn đã xác nhận không còn trong danh mục.
 */
function TargetField({ label, name, ariaLabel, open, value, options, text, onChange }: {
  label: string; name: string; ariaLabel: string; open: boolean; value: number | null; options: readonly SearchableOption[];
  text: ReactNode; onChange: (id: number | null) => void;
}) {
  const [editing, setEditing] = useState(open || !text);
  if (!editing && text) {
    return (
      <p>
        {label}: {text}{" "}
        <Button type="button" variant="outline" size="sm" aria-label={`Đổi ${label}`} onClick={() => setEditing(true)}>Đổi</Button>
      </p>
    );
  }
  return (
    <div className="space-y-1">
      <span className="font-medium">{label}</span>
      <SearchableSelect
        name={name} aria-label={ariaLabel} options={options} value={value !== null ? String(value) : ""}
        onChange={(v) => onChange(v ? Number(v) : null)} placeholder={`Tìm ${label === "NCC" ? label : label.toLowerCase()}…`}
      />
    </div>
  );
}
