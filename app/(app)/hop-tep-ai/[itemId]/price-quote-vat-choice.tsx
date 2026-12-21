"use client";

/**
 * Cách hiểu giá in trên trang duyệt báo giá NCC: "Giá in đã gồm VAT" kèm thuế suất 0 / 5 / 8 / 10 %, hoặc "Giá in chưa
 * gồm VAT". Đã gồm VAT mà chưa chọn thuế suất: băng nhắc, kèm gợi ý từ báo giá Hộp tệp AI trước của NCC
 * (`vatSuggestion`) — nút một chạm khi nguồn tin được, chỉ chữ khi cần kiểm lại. Không điền sẵn gì; chọn xong thuế suất
 * thì băng biến mất.
 */

import { Button } from "@/components/ui/button";
import { QUOTE_VAT_RATES, type PriceQuoteDraft } from "@/lib/hop-tep-ai/price-quote-draft";
import type { VatSuggestion } from "@/lib/hop-tep-ai/price-quote-vat-suggestion";

export type VatMode = "" | "included" | "excluded";

const VAT_READ_LABELS = { yes: "giá đã gồm VAT", no: "giá chưa gồm VAT", unknown: "không ghi rõ VAT" } as const;

interface Props {
  draft: PriceQuoteDraft;
  vatMode: VatMode;
  vatRate: string;
  onModeChange: (mode: VatMode) => void;
  onRateChange: (rate: string) => void;
  suggestion: VatSuggestion | null;
}

export function PriceQuoteVatChoice({ draft, vatMode, vatRate, onModeChange, onRateChange, suggestion }: Props) {
  const needsRate = vatMode === "included" && vatRate === "";
  return (
    <fieldset className="space-y-1 sm:col-span-2">
      <legend className="font-medium">Giá in trên báo giá</legend>
      <p className="text-xs text-muted-foreground">
        AI đọc: {VAT_READ_LABELS[draft.vatIncluded]}{draft.printedVatRate && <> · thuế suất in {draft.printedVatRate}</>}.
        Báo giá ghi giá <span className="font-medium">trước VAT, sau chiết khấu</span>: giá in × (1 − %CK) ÷ (1 + VAT%) — phiếu ngày
        lưu giá trước VAT nên giá đã gồm VAT sẽ bị tính thuế hai lần.
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="flex items-center gap-2">
          <input type="radio" name="quote-vat" checked={vatMode === "included"} onChange={() => onModeChange("included")} />
          Giá in đã gồm VAT
        </label>
        {vatMode === "included" && (
          <select
            aria-label="Thuế suất VAT" className="rounded-md border bg-background px-2 py-1"
            value={vatRate} onChange={(e) => onRateChange(e.target.value)}
          >
            <option value="">— chọn thuế suất —</option>
            {QUOTE_VAT_RATES.map((r) => <option key={r} value={String(r)}>{r}%</option>)}
          </select>
        )}
        <label className="flex items-center gap-2">
          <input type="radio" name="quote-vat" checked={vatMode === "excluded"} onChange={() => onModeChange("excluded")} />
          Giá in chưa gồm VAT
        </label>
      </div>
      {needsRate && (
        <div role="status" className="mt-2 space-y-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <p>{draft.printedVatRate ? "Chọn thuế suất để ra giá ghi." : "Báo giá không in thuế suất — chọn thuế suất để ra giá ghi."}</p>
          {suggestion?.kind === "offer" && (
            <Button type="button" size="sm" variant="outline" onClick={() => onRateChange(String(suggestion.rate))}>
              {suggestion.label}
            </Button>
          )}
          {suggestion?.kind === "info" && <p className="text-xs">{suggestion.text}</p>}
        </div>
      )}
    </fieldset>
  );
}
