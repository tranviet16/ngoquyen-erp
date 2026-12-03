"use client";

/**
 * Một dòng của trang duyệt báo giá NCC: tick ghi, chữ in (tên, ĐVT, SL, giá in, %CK), giá ghi trước VAT (tính sẵn từ
 * giá in, %CK và VAT đã chọn; gõ đè được, "Theo giá tính" để bỏ số đã gõ) và vật tư — chọn trong danh mục, hoặc tick
 * "Tạo vật tư mới" với tên và ĐVT in (sửa được).
 */

import { Input } from "@/components/ui/input";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import { formatPlain, type CatalogItem } from "@/lib/hop-tep-ai/delivery-draft";
import {
  computedQuotePrice, MAX_NEW_ITEM_NAME, MAX_NEW_ITEM_UNIT, quoteLineProblems, quoteLineWarnings, quotePriceText,
  type QuoteDraftLine, type QuoteVatChoice,
} from "@/lib/hop-tep-ai/price-quote-draft";

const cell = "px-2 py-1.5 align-top";

interface Props {
  line: QuoteDraftLine;
  vat: QuoteVatChoice | null;
  itemOptions: readonly SearchableOption[];
  itemById: ReadonlyMap<number, CatalogItem>;
  /** Vật tư gợi ý lúc dựng bản nháp — chọn lại khi bỏ tick "Tạo vật tư mới". */
  suggestedItemId: number | null;
  /** Dòng có báo giá cùng ngày hiệu lực (tô nền). */
  duplicate: boolean;
  onChange: (patch: Partial<QuoteDraftLine>) => void;
}

export function PriceQuoteLineRow({ line, vat, itemOptions, itemById, suggestedItemId, duplicate, onChange }: Props) {
  const n = line.index + 1;
  const issues = line.include ? quoteLineProblems(line, vat, itemById) : [];
  const warnings = line.include ? quoteLineWarnings(line) : [];
  const computed = computedQuotePrice(line, vat);
  const newItem = line.item.mode === "new" ? line.item : null;
  const existingId = line.item.mode === "existing" ? line.item.itemId : null;
  const rowClass = !line.include ? "border-b text-muted-foreground" : duplicate ? "border-b bg-amber-50 dark:bg-amber-950/30" : "border-b";

  return (
    <tr className={rowClass}>
      <td className={cell}>
        <input type="checkbox" className="mt-1" aria-label={`Ghi dòng ${n}`} checked={line.include} onChange={(e) => onChange({ include: e.target.checked })} />
      </td>
      <td className={cell}>{n}</td>
      <td className={cell}>
        <div>{line.printedName || "—"}</div>
        {line.note && <div className="text-xs text-muted-foreground">{line.note}</div>}
      </td>
      <td className={cell}>{line.printedUnit || "—"}</td>
      <td className={`${cell} text-right tabular-nums`}>{line.qtyText || "—"}</td>
      <td className={`${cell} text-right tabular-nums`}>{line.priceText || "—"}</td>
      <td className={`${cell} text-right tabular-nums`}>{line.discountText || "0"}</td>
      <td className={cell}>
        <Input
          inputMode="numeric" aria-label={`Giá ghi dòng ${n}`} value={quotePriceText(line, vat)} disabled={!line.include}
          onChange={(e) => onChange({ priceEdit: e.target.value })}
        />
        {line.priceEdit !== null && (
          <button type="button" className="mt-0.5 text-xs text-muted-foreground underline" onClick={() => onChange({ priceEdit: null })}>
            Theo giá tính{computed !== null ? ` (${formatPlain(computed)})` : ""}
          </button>
        )}
      </td>
      <td className={cell}>
        <label className="mb-1 flex items-center gap-1.5 text-xs">
          <input
            type="checkbox" checked={newItem !== null} disabled={!line.include}
            onChange={(e) => onChange({
              item: e.target.checked ? { mode: "new", name: line.printedName, unit: line.printedUnit } : { mode: "existing", itemId: suggestedItemId },
            })}
          />
          <span>Tạo vật tư mới</span>
        </label>
        {newItem ? (
          <div className="grid grid-cols-[1fr_5.5rem] gap-1">
            <Input
              aria-label={`Tên vật tư mới dòng ${n}`} value={newItem.name} maxLength={MAX_NEW_ITEM_NAME} disabled={!line.include}
              onChange={(e) => onChange({ item: { ...newItem, name: e.target.value } })}
            />
            <Input
              aria-label={`ĐVT vật tư mới dòng ${n}`} value={newItem.unit} maxLength={MAX_NEW_ITEM_UNIT} disabled={!line.include}
              onChange={(e) => onChange({ item: { ...newItem, unit: e.target.value } })}
            />
          </div>
        ) : (
          <SearchableSelect
            name={`quote-item-${line.index}`} aria-label={`Vật tư dòng ${n}`}
            options={itemOptions} value={existingId !== null ? String(existingId) : ""}
            onChange={(v) => onChange({ item: { mode: "existing", itemId: v ? Number(v) : null } })}
            placeholder="Tìm vật tư…"
          />
        )}
        {(issues.length > 0 || warnings.length > 0) && (
          <div className="mt-1 space-y-0.5 text-xs">
            {issues.map((p) => <div key={p} className="text-destructive">{p}</div>)}
            {warnings.map((w) => <div key={w} className="text-amber-800">{w}</div>)}
          </div>
        )}
      </td>
    </tr>
  );
}
