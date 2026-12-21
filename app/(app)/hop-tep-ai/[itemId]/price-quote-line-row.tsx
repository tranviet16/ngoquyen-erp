"use client";

/**
 * Một dòng của trang duyệt báo giá NCC: tick ghi, chữ in (tên, ĐVT, SL, giá in, %CK), giá sau CK như in (ĐG × (1 − CK),
 * chưa trừ VAT) kèm trạng thái đối chiếu với thành tiền in (chữ, không chỉ màu), giá ghi trước VAT và vật tư — chọn
 * trong danh mục (có nút chọn nhanh các vật tư giống tên), hoặc tick "Tạo vật tư mới" với tên và ĐVT in (sửa được). Vật
 * tư có sẵn khác ĐVT in phải tick đã đổi giá ghi về ĐVT danh mục.
 *
 * Giá ghi chỉ tính sẵn khi số in khớp (hoặc không có gì để đối chiếu); dòng Lệch để trống, hiện số tính và số in, và hai
 * nút chọn giá theo ĐG × CK hoặc theo thành tiền in ÷ SL — số đầu trên nút là số như in, đã chọn thuế suất thì thêm
 * "→ ghi" giá trước VAT sẽ lưu. Gõ đè được; "Theo giá tính" bỏ số đã gõ.
 */

import { Input } from "@/components/ui/input";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import { formatPlain, unitMismatch, type CatalogItem } from "@/lib/hop-tep-ai/delivery-draft";
import {
  amountBasisPrice, computedQuotePrice, MAX_NEW_ITEM_NAME, MAX_NEW_ITEM_UNIT, quoteLineCheck, quoteLinePrice, quoteLineProblems,
  quoteLineWarnings, quotePriceText, type QuoteDraftLine, type QuoteLineCheck, type QuotePriceBasis, type QuoteVatChoice,
} from "@/lib/hop-tep-ai/price-quote-draft";

const cell = "px-2 py-1.5 align-top";
/** Số như in: giá sau CK chưa trừ VAT. */
const AS_PRINTED: QuoteVatChoice = { included: false };

/** Nhãn trạng thái đối chiếu (chữ đủ nghĩa, màu chỉ để nhìn nhanh). */
function checkLabel(check: QuoteLineCheck): { text: string; className: string } {
  switch (check.status) {
    case "match": return { text: "Khớp", className: "text-emerald-700" };
    case "listOnly": return { text: "Khớp ĐG — %CK chưa đối chiếu", className: "text-amber-800" };
    case "unverifiable": return { text: `Không đối chiếu được: ${check.reason}`, className: "text-muted-foreground" };
    case "mismatch": return { text: "Lệch", className: "text-destructive" };
  }
}

interface Props {
  line: QuoteDraftLine;
  vat: QuoteVatChoice | null;
  itemOptions: readonly SearchableOption[];
  itemById: ReadonlyMap<number, CatalogItem>;
  /** Dòng có báo giá cùng ngày hiệu lực (tô nền). */
  duplicate: boolean;
  onChange: (patch: Partial<QuoteDraftLine>) => void;
}

export function PriceQuoteLineRow({ line, vat, itemOptions, itemById, duplicate, onChange }: Props) {
  const n = line.index + 1;
  const issues = line.include ? quoteLineProblems(line, vat, itemById) : [];
  const warnings = line.include ? quoteLineWarnings(line) : [];
  const check = quoteLineCheck(line);
  const label = checkLabel(check);
  const afterDiscount = computedQuotePrice(line, AS_PRINTED);
  const linePrice = quoteLinePrice(line, vat);
  const unchosen = check.status === "mismatch" && line.priceBasis === null;
  const newItem = line.item.mode === "new" ? line.item : null;
  const existingId = line.item.mode === "existing" ? line.item.itemId : null;
  const existing = existingId !== null ? itemById.get(existingId) : undefined;
  const candidates = line.candidates.flatMap((id) => itemById.get(id) ?? []);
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
      <td className={`${cell} text-right`}>
        <div className="tabular-nums">{afterDiscount !== null ? formatPlain(afterDiscount) : "—"}</div>
        <div className={`text-xs ${label.className}`}>{label.text}</div>
      </td>
      <td className={cell}>
        <Input
          inputMode="numeric" aria-label={`Giá ghi dòng ${n}`} value={quotePriceText(line, vat)} disabled={!line.include}
          placeholder={unchosen ? "chọn giá" : !vat ? "chọn VAT" : undefined}
          onChange={(e) => onChange({ priceEdit: e.target.value })}
        />
        {line.priceEdit !== null && (
          <button type="button" className="mt-0.5 text-xs text-muted-foreground underline" onClick={() => onChange({ priceEdit: null })}>
            Theo giá tính{linePrice !== null ? ` (${formatPlain(linePrice)})` : ""}
          </button>
        )}
        {check.status === "mismatch" && <MismatchChoice line={line} check={check} vat={vat} onChange={onChange} />}
      </td>
      <td className={cell}>
        <label className="mb-1 flex items-center gap-1.5 text-xs">
          <input
            type="checkbox" checked={newItem !== null} disabled={!line.include}
            onChange={(e) => onChange({
              item: e.target.checked ? { mode: "new", name: line.printedName, unit: line.printedUnit } : { mode: "existing", itemId: null },
            })}
          />
          <span>Tạo vật tư mới</span>
        </label>
        {newItem ? (
          <>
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
            {candidates.length > 0 && (
              <div className="mt-1 text-xs text-amber-800">Danh mục đã có {candidates.length} vật tư giống tên — kiểm trước khi tạo mới.</div>
            )}
          </>
        ) : (
          <SearchableSelect
            name={`quote-item-${line.index}`} aria-label={`Vật tư dòng ${n}`}
            options={itemOptions} value={existingId !== null ? String(existingId) : ""}
            onChange={(v) => onChange({ item: { mode: "existing", itemId: v ? Number(v) : null } })}
            placeholder="Tìm vật tư…"
          />
        )}
        {!newItem && existingId === null && candidates.length > 0 && (
          <div className="mt-1 flex flex-wrap items-center gap-1 text-xs">
            <span className="text-muted-foreground">Giống tên:</span>
            {candidates.map((c) => (
              <button
                key={c.id} type="button" disabled={!line.include} className="rounded border px-1.5 py-0.5 hover:bg-muted"
                onClick={() => onChange({ item: { mode: "existing", itemId: c.id } })}
              >
                {c.name} ({c.unit}) · {c.code}
              </button>
            ))}
          </div>
        )}
        {existing && unitMismatch(line.printedUnit, existing) && (
          <label className="mt-1 flex items-start gap-1.5 text-xs text-amber-800">
            <input
              type="checkbox" className="mt-0.5" checked={line.unitConfirmed} disabled={!line.include}
              onChange={(e) => onChange({ unitConfirmed: e.target.checked })}
            />
            <span>Đã đổi giá ghi về giá theo «{existing.unit}» (ĐVT in «{line.printedUnit}»)</span>
          </label>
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

type MismatchCheck = Extract<QuoteLineCheck, { status: "mismatch" }>;

/**
 * Dòng Lệch: số tính và số in, rồi hai nút chọn cơ sở giá (vẫn ở lại sau khi chọn để đổi). Số đầu trên nút là số như
 * in để so với giấy; đã chọn thuế suất thì thêm giá trước VAT sẽ lưu — không thì người duyệt dễ gõ tay số như in (đã
 * gồm VAT) vào ô giá trước VAT.
 */
function MismatchChoice({ line, check, vat, onChange }: {
  line: QuoteDraftLine;
  check: MismatchCheck;
  vat: QuoteVatChoice | null;
  onChange: (patch: Partial<QuoteDraftLine>) => void;
}) {
  const options: { basis: QuotePriceBasis; label: string; printed: number | null }[] = [
    { basis: "list", label: "Theo ĐG × CK", printed: computedQuotePrice(line, AS_PRINTED) },
    {
      basis: "amount",
      label: check.against === "after" ? "Theo thành tiền sau CK in ÷ SL" : "Theo thành tiền in × (1 − CK) ÷ SL",
      printed: amountBasisPrice(line, AS_PRINTED),
    },
  ];
  return (
    <div className="mt-1 space-y-1 text-xs">
      <div className="text-destructive">
        Tính {formatPlain(check.computed)} ≠ in {formatPlain(check.printed)} ({check.against === "after" ? "thành tiền sau CK" : "thành tiền"})
      </div>
      {options.map(({ basis, label, printed }) => {
        const saved = vat?.included && printed !== null ? quoteLinePrice({ ...line, priceBasis: basis, priceEdit: null }, vat) : null;
        const pressed = line.priceBasis === basis && line.priceEdit === null;
        return (
          <button
            key={basis} type="button" aria-pressed={pressed} disabled={!line.include || printed === null}
            className={`block w-full rounded border px-1.5 py-0.5 text-left hover:bg-muted disabled:opacity-50 ${pressed ? "border-primary bg-muted font-medium" : ""}`}
            onClick={() => onChange({ priceBasis: basis, priceEdit: null })}
          >
            {label}: {printed !== null ? formatPlain(printed) : "—"}{saved !== null ? ` → ghi ${formatPlain(saved)}` : ""}
          </button>
        );
      })}
    </div>
  );
}
