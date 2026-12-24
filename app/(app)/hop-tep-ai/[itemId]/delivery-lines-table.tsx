"use client";

/**
 * Bảng dòng của một phiếu trên trang duyệt phiếu giao hàng: ngày ghi dòng, tên như in, vật tư trong danh mục, SL, đơn
 * giá, thành tiền, ghi chú. Ô AI đọc không chắc có lời ghi màu vàng ngay bên dưới; ngày không chắc để trống kèm nút dùng
 * cách AI đọc.
 */

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import {
  formatPlain, isoToDmy, lacksPrice, lineProblems, lineWarnings, parseLine, slipDateWarning, unitMismatch, type DraftLine,
} from "@/lib/hop-tep-ai/delivery-draft";
import { suggestForSupplier } from "@/lib/hop-tep-ai/delivery-item-suggest";
import type { SlipDoubt } from "@/lib/hop-tep-ai/delivery-slip-set";
import { suggestedLineDate } from "@/lib/hop-tep-ai/delivery-slip-dates";
import { quotesOf, type ReviewCatalog, type SlipLine, type SlipState } from "@/lib/hop-tep-ai/delivery-slip-state";

const cell = "px-2 py-1.5 align-top";

/** Lời ghi của AI về một ô đọc không chắc; `label` nêu tên ô khi lời ghi không nằm ngay dưới ô đó. */
export const doubtText = (doubt: SlipDoubt, label?: string): string =>
  `${label ? `${label}: ` : ""}AI đọc chưa chắc — ${doubt.note || "kiểm lại với phiếu"}`;

export function DoubtNotes({ doubts, label }: { doubts: readonly SlipDoubt[]; label?: string }) {
  return doubts.map((d, i) => <span key={i} className="block text-xs text-amber-800 dark:text-amber-300">{doubtText(d, label)}</span>);
}

/** Ngày AI đọc mà chưa chắc: ô ngày để trống, người duyệt bấm mới dùng. */
export function SuggestedDate({ suggested, doubts, current, onAccept }: {
  suggested: string | null; doubts: readonly SlipDoubt[]; current: string; onAccept: () => void;
}) {
  if (suggested === null) return <DoubtNotes doubts={doubts} />;
  const why = doubts.map((d) => d.note).filter(Boolean).join("; ");
  return (
    <span className="block space-y-1 text-xs text-amber-800 dark:text-amber-300">
      <span className="block">AI đọc là {isoToDmy(suggested)}, chưa chắc{why && `: ${why}`}</span>
      {current !== suggested && <Button type="button" variant="outline" size="sm" onClick={onAccept}>Dùng ngày này</Button>}
    </span>
  );
}

interface DeliveryLinesTableProps {
  slip: SlipState;
  catalog: ReviewCatalog;
  itemOptions: readonly SearchableOption[];
  today: string;
  /** Các dòng (0-based) đang bị nhắc ở danh sách trùng. */
  duplicateLines: ReadonlySet<number>;
  /** " phiếu 3" với tệp nhiều phiếu, để tên ô đọc lên không trùng nhau. */
  labelSuffix: string;
  /** Sửa các ô khác vật tư. */
  onLine: (index: number, patch: Partial<Omit<DraftLine, "itemId">>) => void;
  onItem: (index: number, itemId: number | null) => void;
  onRemove: (index: number) => void;
  onAcceptDate: (index: number) => void;
  onReloadCatalog: () => void;
}

export function DeliveryLinesTable({
  slip, catalog, itemOptions, today, duplicateLines, labelSuffix, onLine, onItem, onRemove, onAcceptDate, onReloadCatalog,
}: DeliveryLinesTableProps) {
  const { items } = catalog;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1060px] text-sm">
        <thead className="border-b text-left text-muted-foreground">
          <tr>
            <th className={cell}>#</th>
            <th className={`${cell} w-40`}>Ngày</th>
            <th className={`${cell} min-w-32`}>Như in</th>
            <th className={`${cell} w-72`}>
              Vật tư trong danh mục{" "}
              <button type="button" className="font-normal underline hover:text-foreground" onClick={onReloadCatalog}>Tải lại danh mục</button>
            </th>
            <th className={`${cell} w-28`}>SL</th>
            <th className={`${cell} w-32`}>Đơn giá</th>
            <th className={`${cell} w-36`}>Thành tiền</th>
            <th className={cell}>Ghi chú</th>
            <th className={cell} />
          </tr>
        </thead>
        <tbody>
          {slip.lines.map((l, i) => {
            const item = l.itemId !== null ? items.get(l.itemId) : undefined;
            const lineIssues = lineProblems(l, items);
            const warnings = lineWarnings(l);
            const qty = parseLine(l).qty;
            const lineDateWarning = l.date ? slipDateWarning(l.date, today, "dòng") : null;
            const doubts = (field: SlipDoubt["field"]) => slip.read.doubts.filter((d) => d.line === l.readNo && d.field === field);
            const named = (what: string) => `${what} dòng ${i + 1}${labelSuffix}`;
            return (
              <tr key={l.readNo} className={duplicateLines.has(i) ? "border-b bg-amber-50 dark:bg-amber-950/30" : "border-b"}>
                <td className={cell}>{i + 1}</td>
                <td className={cell}>
                  <Input
                    type="date" aria-label={named("Ngày")} value={l.date}
                    onChange={(e) => onLine(i, { date: e.target.value, followsSlipDate: false })}
                  />
                  {l.dateText && <span className="block text-xs text-muted-foreground">In: {l.dateText}</span>}
                  <SuggestedDate
                    suggested={suggestedLineDate(slip, l)} doubts={doubts("date")} current={l.date}
                    onAccept={() => onAcceptDate(i)}
                  />
                  {lineDateWarning && <span className="block text-xs text-amber-800 dark:text-amber-300">{lineDateWarning}</span>}
                </td>
                <td className={cell}>
                  <div>{l.printedName}</div>
                  {l.printedUnit && <div className="text-xs text-muted-foreground">ĐVT in: {l.printedUnit}</div>}
                  <DoubtNotes doubts={doubts("name")} />
                  <DoubtNotes doubts={doubts("unit")} label="ĐVT" />
                </td>
                <td className={cell}>
                  <SearchableSelect
                    name={`delivery-item-${slip.read.no}-${l.readNo}`} aria-label={named("Vật tư")}
                    options={itemOptions} value={l.itemId !== null ? String(l.itemId) : ""}
                    onChange={(v) => onItem(i, v ? Number(v) : null)}
                    placeholder="Tìm vật tư…"
                  />
                  <ItemHints slip={slip} line={l} catalog={catalog} name={named("Chọn nhanh vật tư")} onItem={(id) => onItem(i, id)} />
                  {unitMismatch(l.printedUnit, item) && (
                    <label className="mt-1 flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-300">
                      <input type="checkbox" className="mt-0.5" checked={l.unitConfirmed} onChange={(e) => onLine(i, { unitConfirmed: e.target.checked })} />
                      <span>Đã đổi SL / ĐG về «{item!.unit}»</span>
                    </label>
                  )}
                  {(lineIssues.length > 0 || warnings.length > 0) && (
                    <div className="mt-1 space-y-0.5 text-xs">
                      {lineIssues.map((p) => <div key={p} className="text-destructive">{p}</div>)}
                      {warnings.map((w) => <div key={w} className="text-amber-800 dark:text-amber-300">{w}</div>)}
                    </div>
                  )}
                </td>
                <td className={cell}>
                  <Input inputMode="decimal" aria-label={named("Số lượng")} value={l.qtyText} onChange={(e) => onLine(i, { qtyText: e.target.value })} />
                  {qty !== null && !Number.isNaN(qty) && (
                    <span className="text-xs text-muted-foreground">= {formatPlain(qty)}{item && ` ${item.unit}`}</span>
                  )}
                  <DoubtNotes doubts={doubts("qty")} />
                </td>
                <td className={cell}>
                  <Input inputMode="decimal" aria-label={named("Đơn giá")} value={l.unitPriceText} onChange={(e) => onLine(i, { unitPriceText: e.target.value })} />
                  {l.quotePrice && (
                    <span className="block text-xs text-muted-foreground">giá theo báo giá từ {isoToDmy(l.quotePrice.effectiveFrom)}</span>
                  )}
                  {lacksPrice(l) && (
                    <span className="block text-xs text-amber-800 dark:text-amber-300">chưa có đơn giá — ghi được, nhưng chưa vào công nợ</span>
                  )}
                </td>
                <td className={cell}>
                  <Input inputMode="decimal" aria-label={named("Thành tiền")} value={l.amountText} onChange={(e) => onLine(i, { amountText: e.target.value })} />
                </td>
                <td className={cell}>
                  <Input aria-label={named("Ghi chú")} value={l.note} maxLength={200} onChange={(e) => onLine(i, { note: e.target.value })} />
                </td>
                <td className={cell}>
                  <Button type="button" variant="ghost" size="sm" onClick={() => onRemove(i)} aria-label={`Bỏ dòng ${i + 1}${labelSuffix}`}>Bỏ</Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Dưới ô vật tư: nút chọn nhanh khi còn trống, hoặc cho biết vật tư được điền theo dòng nào. */
function ItemHints({ slip, line, catalog, name, onItem }: {
  slip: SlipState; line: SlipLine; catalog: ReviewCatalog; name: string; onItem: (itemId: number) => void;
}) {
  const { itemFrom } = line;
  if (line.itemId !== null) {
    if (!itemFrom || itemFrom === "reviewer") return null;
    const source = itemFrom.no === slip.read.no ? "một dòng khác của phiếu này" : `phiếu ${itemFrom.no}`;
    return <span className="block text-xs text-muted-foreground">điền theo vật tư đã chọn ở {source}, cùng tên in</span>;
  }
  const { choices } = suggestForSupplier(line.printedName, catalog.itemIndex, quotesOf(slip, catalog));
  if (choices.length === 0) return null;
  return (
    <div role="group" aria-label={name} className="mt-1 flex flex-wrap gap-1">
      {choices.map(({ item, quoted }) => (
        <Button
          key={item.id} type="button" variant="outline" size="sm"
          onClick={(e) => {
            // Nút mất sau khi chọn: đưa con trỏ bàn phím về ô vật tư của dòng.
            e.currentTarget.closest("td")?.querySelector("input")?.focus();
            onItem(item.id);
          }}
          className="h-auto min-h-6 max-w-full py-0.5 text-left text-xs whitespace-normal"
        >
          {item.name} ({item.unit}) · {quoted ? "có báo giá" : "chưa có báo giá"}
        </Button>
      ))}
    </div>
  );
}

/** Cách đọc bảng dòng; tệp nhiều phiếu chỉ hiện một lần. */
export function DeliveryLinesHelp() {
  return (
    <p className="text-xs text-muted-foreground">
      Mỗi dòng được ghi vào ngày ở cột Ngày: ô ngày in để trống thì lấy ngày của dòng trên, rồi ngày của phiếu. Số gõ kiểu
      Việt Nam: dấu chấm ngăn nghìn, dấu phẩy thập phân (1.250.000; 12,5). Dòng được ghi theo ĐVT của danh mục, và đơn giá
      mới thành báo giá tự tạo — ĐVT in khác thì đổi SL / ĐG cho khớp trước khi tick. Dòng không in đơn giá lẫn thành
      tiền được điền sẵn đơn giá theo báo giá của NCC ở ngày của dòng (sửa được; xóa trống nếu muốn để phiếu chờ giá). Vật tư chưa có trong danh mục: thêm
      ở <Link href="/master-data/items" className="underline" target="_blank">danh mục vật tư</Link> rồi bấm «Tải lại danh
      mục» ở đầu cột Vật tư (bản đang sửa giữ nguyên).
    </p>
  );
}
