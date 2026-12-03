"use client";

/**
 * Phần "Thuế GTGT" của trang duyệt phiếu giao hàng: hiện khi tài liệu in thuế, hoặc khi chủ bấm "Thêm thuế GTGT".
 * Tick "Ghi thuế GTGT vào công nợ NCC" thì lúc ghi phiếu có thêm một dòng Thuế HĐ ở ngày của chứng từ; số hóa đơn
 * bắt buộc và không bao giờ được điền ngầm — nút gợi ý chỉ điền khi chủ bấm.
 */

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPlain, isoToDmy, parseMoney, vatInvoiceSuggestion } from "@/lib/hop-tep-ai/delivery-draft";

export interface DeliveryVatState {
  /** Ghi một dòng Thuế HĐ vào công nợ NCC. */
  record: boolean;
  /** Số thuế gõ kiểu Việt Nam. */
  amountText: string;
  invoiceNo: string;
}

interface DeliveryVatSectionProps {
  /** Thuế suất như in; null khi tài liệu không in. */
  printedRate: string | null;
  /** Ngày của chứng từ (ISO); "" khi chưa chọn. */
  docDate: string;
  value: DeliveryVatState;
  onChange: (patch: Partial<DeliveryVatState>) => void;
  /** Lý do chặn ghi của dòng thuế (chỉ khi đang chọn ghi). */
  problems: readonly string[];
}

export function DeliveryVatSection({ printedRate, docDate, value, onChange, problems }: DeliveryVatSectionProps) {
  const amount = parseMoney(value.amountText);
  const suggestion = docDate ? vatInvoiceSuggestion(docDate) : null;
  return (
    <fieldset className="space-y-2 rounded-md border p-3 text-sm">
      <legend className="px-1 font-medium">Thuế GTGT</legend>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={value.record} onChange={(e) => onChange({ record: e.target.checked })} />
        <span>Ghi thuế GTGT vào công nợ NCC</span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <span className="font-medium">Số thuế</span>
          <Input inputMode="decimal" aria-label="Số thuế GTGT" value={value.amountText} onChange={(e) => onChange({ amountText: e.target.value })} />
          <span className="block text-xs text-muted-foreground">
            {amount !== null && `= ${formatPlain(amount)} đ`}
            {amount !== null && printedRate && " · "}
            {printedRate && `Thuế suất in: ${printedRate}`}
          </span>
        </div>
        <div className="space-y-1">
          <span className="font-medium">Số hóa đơn{value.record && " (bắt buộc)"}</span>
          <Input aria-label="Số hóa đơn của dòng thuế" value={value.invoiceNo} maxLength={60} onChange={(e) => onChange({ invoiceNo: e.target.value })} />
          {suggestion && value.invoiceNo.trim() !== suggestion && (
            <Button type="button" variant="outline" size="sm" onClick={() => onChange({ invoiceNo: suggestion })}>
              Dùng «{suggestion}»
            </Button>
          )}
        </div>
      </div>
      {docDate && (
        <p className="text-xs text-muted-foreground">
          Ghi một bút toán Thuế HĐ vào ngày {isoToDmy(docDate)} (ngày của chứng từ); khi có hóa đơn GTGT thật, kế toán sửa
          số hóa đơn ở tab Thanh toán của NCC (Vật tư – Nhà cung cấp).
        </p>
      )}
      {value.record && problems.length > 0 && <p className="text-xs text-destructive">{problems.join(", ")}</p>}
    </fieldset>
  );
}
