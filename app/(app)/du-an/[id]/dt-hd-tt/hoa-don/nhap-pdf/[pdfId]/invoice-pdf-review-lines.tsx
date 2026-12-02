"use client";

/**
 * Lưới dòng hàng của trang duyệt: sửa ngay tại ô, thêm / xóa dòng. SL và đơn giá luôn đứng cạnh thành tiền
 * (AI đọc sai SL và đơn giá mà tích vẫn đúng thì chỉ người duyệt bắt được). Ô khác giá trị AI được tô vàng.
 * Kèm bảng tổng hợp theo thuế suất nếu hóa đơn có in.
 */

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DRAFT_LINE_KINDS, type DraftLine, type DraftLineKind, type InvoiceDraft } from "@/lib/du-an/dt-hd-tt/invoice-pdf/draft-types";
import { CHANGED, NumberInput, TextInput, VatRateInput, fmtRate } from "./review-inputs";
import type { InvoiceReviewState } from "./use-invoice-review";

const KIND_LABEL: Record<DraftLineKind, string> = { hang_hoa: "Hàng hóa", chiet_khau: "Chiết khấu", khuyen_mai: "Khuyến mại" };

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

interface Props {
  state: InvoiceReviewState;
  /** Bản dựng từ kết quả AI — để tô ô đã sửa. */
  ai: InvoiceDraft;
  disabled: boolean;
}

export function InvoicePdfReviewLines({ state, ai, disabled }: Props) {
  const { draft } = state;
  const aiLine = (l: DraftLine) => (l.srcIndex === null ? undefined : ai.lines.find((a) => a.srcIndex === l.srcIndex));
  const changed = (l: DraftLine, f: keyof DraftLine) => {
    const base = aiLine(l);
    return base === undefined || !same(l[f], base[f]);
  };

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[960px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="w-8 p-2">#</th>
              <th className="w-28 p-2">Loại</th>
              <th className="p-2">Tên hàng</th>
              <th className="w-20 p-2">ĐVT</th>
              <th className="w-24 p-2 text-right">SL</th>
              <th className="w-32 p-2 text-right">Đơn giá</th>
              <th className="w-36 p-2 text-right">Thành tiền</th>
              <th className="w-20 p-2 text-right">Thuế suất</th>
              <th className="w-28 p-2 text-right">VAT in trên dòng</th>
              <th className="w-10 p-2" />
            </tr>
          </thead>
          <tbody>
            {draft.lines.map((l, i) => (
              <tr key={`${l.srcIndex ?? "new"}-${i}`} className={cn("border-t", l.srcIndex === null && "bg-sky-50/50 dark:bg-sky-500/5")}>
                <td className="p-2 text-muted-foreground">{i + 1}</td>
                <td className="p-1">
                  <select
                    aria-label={`Loại dòng ${i + 1}`}
                    disabled={disabled}
                    className={cn("h-8 w-full rounded-md border bg-background px-1 text-sm", changed(l, "lineKind") && CHANGED)}
                    value={l.lineKind}
                    onChange={(e) => state.updateLine(i, { lineKind: e.target.value as DraftLineKind })}
                  >
                    {DRAFT_LINE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                  </select>
                </td>
                <td className="p-1"><TextInput label={`Tên hàng dòng ${i + 1}`} value={l.itemName} changed={changed(l, "itemName")} disabled={disabled} onChange={(v) => state.updateLine(i, { itemName: v })} /></td>
                <td className="p-1"><TextInput label={`ĐVT dòng ${i + 1}`} value={l.unit} changed={changed(l, "unit")} disabled={disabled} onChange={(v) => state.updateLine(i, { unit: v })} /></td>
                <td className="p-1"><NumberInput label={`SL dòng ${i + 1}`} value={l.qty} changed={changed(l, "qty")} disabled={disabled} onChange={(v) => state.updateLine(i, { qty: v })} /></td>
                <td className="p-1"><NumberInput money label={`Đơn giá dòng ${i + 1}`} value={l.unitPrice} changed={changed(l, "unitPrice")} disabled={disabled} onChange={(v) => state.updateLine(i, { unitPrice: v })} /></td>
                <td className="p-1"><NumberInput money label={`Thành tiền dòng ${i + 1}`} value={l.amount} changed={changed(l, "amount")} disabled={disabled} onChange={(v) => state.updateLine(i, { amount: v })} /></td>
                <td className="p-1"><VatRateInput label={`Thuế suất dòng ${i + 1}`} value={l.vatRate} changed={changed(l, "vatRate")} disabled={disabled} onChange={(v) => state.updateLine(i, { vatRate: v })} /></td>
                <td className="p-1"><NumberInput money label={`VAT dòng ${i + 1}`} value={l.vatAmount} changed={changed(l, "vatAmount")} disabled={disabled} onChange={(v) => state.updateLine(i, { vatAmount: v })} /></td>
                <td className="p-1 text-center">
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Xóa dòng ${i + 1}`} disabled={disabled} onClick={() => state.removeLine(i)}>
                    <Trash2 aria-hidden />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <Button type="button" size="sm" variant="outline" onClick={state.addLine}>
          <Plus aria-hidden /> Thêm dòng
        </Button>
      )}

      {draft.vatBreakdown.length > 0 && (
        <div className="max-w-xl space-y-1">
          <div className="text-sm font-medium">Bảng tổng hợp theo thuế suất (in trên hóa đơn)</div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="p-1">Thuế suất</th><th className="p-1 text-right">Tiền chịu thuế</th><th className="p-1 text-right">Tiền thuế</th><th /></tr>
            </thead>
            <tbody>
              {draft.vatBreakdown.map((r, i) => {
                const base = ai.vatBreakdown.find((a) => a.srcIndex === r.srcIndex);
                return (
                  <tr key={`${r.srcIndex}-${i}`}>
                    <td className="p-1"><VatRateInput label={`Thuế suất bảng tổng hợp ${i + 1}`} value={r.rate} changed={!base || fmtRate(base.rate) !== fmtRate(r.rate)} disabled={disabled} onChange={(v) => state.updateVatRow(i, { rate: v })} /></td>
                    <td className="p-1"><NumberInput money label={`Tiền chịu thuế ${i + 1}`} value={r.taxable} changed={!base || base.taxable !== r.taxable} disabled={disabled} onChange={(v) => state.updateVatRow(i, { taxable: v })} /></td>
                    <td className="p-1"><NumberInput money label={`Tiền thuế ${i + 1}`} value={r.vat} changed={!base || base.vat !== r.vat} disabled={disabled} onChange={(v) => state.updateVatRow(i, { vat: v })} /></td>
                    <td className="p-1">
                      <Button type="button" size="icon-sm" variant="ghost" aria-label={`Xóa dòng bảng thuế ${i + 1}`} disabled={disabled} onClick={() => state.removeVatRow(i)}>
                        <Trash2 aria-hidden />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
