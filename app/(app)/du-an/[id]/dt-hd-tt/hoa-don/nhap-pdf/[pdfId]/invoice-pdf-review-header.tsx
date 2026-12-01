"use client";

/**
 * Phần đầu trang duyệt: NCC (khóa khi khớp duy nhất theo MST — chỉ admin đổi), các trường định danh, loại hóa
 * đơn đặt cạnh NGUYÊN VĂN dòng tiêu đề, hóa đơn được tham chiếu, các tổng in trên hóa đơn, ô gõ lại "Tổng
 * thanh toán" nhìn trên PDF, tick đã đối chiếu, và ô "Lưu MST này vào NCC" (chỉ admin thấy).
 */

import type { ReactNode } from "react";
import { DateInput } from "@/components/ui/date-input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { cn } from "@/lib/utils";
import { CONFIRMED_KINDS, CONFIRMED_KIND_LABEL, type ConfirmedKind, type InvoiceDraft } from "@/lib/du-an/dt-hd-tt/invoice-pdf/draft-types";
import type { InvoiceExtraction } from "@/lib/du-an/dt-hd-tt/invoice-pdf/extraction-schema";
import type { ReviewFacts } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-checks";
import { sumAmounts, formatVnd } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-arithmetic-checks";
import type { SupplierMatch } from "@/lib/du-an/dt-hd-tt/invoice-pdf/supplier-match";
import { CHANGED, NumberInput, TextInput } from "./review-inputs";
import type { InvoiceReviewState } from "./use-invoice-review";

interface Props {
  state: InvoiceReviewState;
  ai: InvoiceDraft;
  extraction: InvoiceExtraction;
  facts: ReviewFacts;
  disabled: boolean;
}

function Field({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <label className={cn("flex flex-col gap-1 text-xs text-muted-foreground", className)}>
      {label}
      {children}
    </label>
  );
}

const MATCH_HINT: Record<SupplierMatch["kind"], string> = {
  exact: "Khớp theo MST",
  multiple: "Nhiều NCC cùng MST — chọn một",
  branch: "MST chi nhánh — kiểm lại NCC",
  none: "Chưa NCC nào có MST này — chọn NCC",
};

export function InvoicePdfReviewHeader({ state, ai, extraction, facts, disabled }: Props) {
  // Khớp theo MST đang sửa (không theo MST AI đọc): sửa MST đọc sai thì NCC khớp được chọn theo.
  const { draft, match } = state;
  const locked = match.kind === "exact" && !facts.isAdmin;
  const candidates = !facts.isAdmin && match.kind === "multiple" ? facts.suppliers.filter((s) => match.candidateIds.includes(s.id)) : facts.suppliers;
  const chosen = facts.suppliers.find((s) => s.id === state.supplierId) ?? null;
  const ref = extraction.referencedInvoice;
  const changed = (f: keyof InvoiceDraft) => JSON.stringify(draft[f]) !== JSON.stringify(ai[f]);

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap gap-3">
        <Field label={`NCC * — ${MATCH_HINT[match.kind]}`} className="min-w-72 flex-1">
          {locked ? (
            <div className="flex h-8 items-center rounded-md border bg-muted/40 px-2 text-sm text-foreground">{chosen?.name ?? "—"} (đã khóa)</div>
          ) : (
            <SearchableSelect
              name="hoa-don-pdf-ncc"
              options={candidates.map((s) => ({ value: String(s.id), label: s.taxCode ? `${s.name} — MST ${s.taxCode}` : s.name }))}
              value={state.supplierId === null ? "" : String(state.supplierId)}
              onChange={(v) => state.setSupplierId(v ? Number(v) : null)}
              placeholder="— Chọn NCC —"
              required
            />
          )}
        </Field>
        <Field label="MST bên bán" className="w-44"><TextInput label="MST bên bán" value={draft.sellerTaxCode} changed={changed("sellerTaxCode")} disabled={disabled} onChange={(v) => state.updateHeader({ sellerTaxCode: v })} /></Field>
        <Field label="Mẫu số" className="w-16"><TextInput label="Mẫu số" value={draft.formNo ?? ""} changed={changed("formNo")} disabled={disabled} onChange={(v) => state.updateHeader({ formNo: v || null })} /></Field>
        <Field label="Ký hiệu" className="w-28"><TextInput label="Ký hiệu" value={draft.symbol} changed={changed("symbol")} disabled={disabled} onChange={(v) => state.updateHeader({ symbol: v })} /></Field>
        <Field label="Số HĐ" className="w-28"><TextInput label="Số HĐ" value={draft.invoiceNo} changed={changed("invoiceNo")} disabled={disabled} onChange={(v) => state.updateHeader({ invoiceNo: v })} /></Field>
        <Field label="Ngày HĐ" className="w-40">
          <DateInput value={draft.invoiceDate ?? ""} disabled={disabled} className={cn("h-8", changed("invoiceDate") && CHANGED)} onChange={(iso) => state.updateHeader({ invoiceDate: iso || null })} />
        </Field>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Loại hóa đơn * (đối chiếu dòng tiêu đề)" className="w-52">
          <select
            className="h-8 rounded-md border bg-background px-2 text-sm text-foreground"
            disabled={disabled}
            value={state.confirmedKind ?? ""}
            onChange={(e) => state.setConfirmedKind((e.target.value || null) as ConfirmedKind | null)}
          >
            <option value="">— Chọn —</option>
            {CONFIRMED_KINDS.map((k) => <option key={k} value={k}>{CONFIRMED_KIND_LABEL[k]}</option>)}
          </select>
        </Field>
        <div className="min-w-64 flex-1 text-sm">
          <div className="text-xs text-muted-foreground">Tiêu đề in trên hóa đơn (nguyên văn)</div>
          <div className="font-medium">{extraction.titleText ?? "(AI không đọc được tiêu đề)"}</div>
          {ref && (
            <div className="text-xs text-muted-foreground">
              Hóa đơn được tham chiếu: ký hiệu {[ref.formNo, ref.symbol].filter(Boolean).join("") || "?"} · số {ref.number ?? "?"} · ngày {ref.dateText ?? "?"}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Cộng tiền hàng" className="w-40"><NumberInput money label="Cộng tiền hàng" value={draft.subtotal} changed={changed("subtotal")} disabled={disabled} onChange={(v) => state.updateHeader({ subtotal: v })} /></Field>
        <Field label="Tiền thuế" className="w-36"><NumberInput money label="Tiền thuế" value={draft.vatTotal} changed={changed("vatTotal")} disabled={disabled} onChange={(v) => state.updateHeader({ vatTotal: v })} /></Field>
        <Field label="Tổng thanh toán" className="w-40"><NumberInput money label="Tổng thanh toán" value={draft.grandTotal} changed={changed("grandTotal")} disabled={disabled} onChange={(v) => state.updateHeader({ grandTotal: v })} /></Field>
        <span className="pb-2 text-xs text-muted-foreground">Σ thành tiền các dòng: {formatVnd(sumAmounts(draft.lines))}</span>
        <Field label="Gõ lại Tổng thanh toán nhìn trên PDF *" className="w-56">
          <NumberInput money label="Gõ lại Tổng thanh toán" value={state.retypedGrandTotal} disabled={disabled} onChange={state.setRetypedGrandTotal} className="border-primary" />
        </Field>
      </div>

      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" disabled={disabled} checked={state.reviewedConfirmed} onChange={(e) => state.setReviewedConfirmed(e.target.checked)} />
          Đã so số HĐ, ký hiệu, MST, ngày, loại hóa đơn với PDF
        </label>
        {facts.isAdmin && chosen && !chosen.taxCode && (
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" disabled={disabled} checked={state.attachTaxCode} onChange={(e) => state.setAttachTaxCode(e.target.checked)} />
            Lưu MST {draft.sellerTaxCode || "?"} vào NCC &quot;{chosen.name}&quot; (chỉ admin)
          </label>
        )}
      </div>
    </div>
  );
}
