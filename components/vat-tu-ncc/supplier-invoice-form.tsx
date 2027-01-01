"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAskBeforeSaveDialog } from "@/components/ledger-grid/use-ask-before-save-dialog";
import {
  createSupplierInvoiceAction, getInvoiceEntryDefaultsAction, updateSupplierInvoiceAction, type InvoiceEntryDefaults,
} from "@/lib/cong-no-vt/supplier-invoice-actions";
import {
  checkInvoiceForm, emptyInvoiceForm, invoiceCreateFields, invoiceFormOf, invoicePatch, RATE_OPTIONS, rateChoiceOf, readMoney, taxHint, tidyMoney, withAmounts,
  type EditableInvoice, type InvoiceFormErrors, type InvoiceFormMode, type InvoiceFormState, type RateChoice,
} from "@/lib/cong-no-vt/supplier-invoice-form-state";
import type { InvoiceWriteResult } from "@/lib/cong-no-vt/supplier-invoice-writer";
import type { ActionResult } from "@/lib/vat-tu-ncc/action-result";
import { formatDate, formatNumber } from "@/lib/utils/format";
import { saveWithLockConfirm } from "./save-with-lock-confirm";

interface Props {
  supplierId: number;
  project: { id: number; code: string; name: string };
  mode: InvoiceFormMode;
  /** Ngày nghiệp vụ hôm nay (ISO), tính ở máy chủ. */
  today: string;
  /** Dòng đang sửa (`mode` = "edit"). */
  row?: EditableInvoice & { id: number };
  canOverrideLocked: boolean;
  onSaved: () => void;
}

const SELECT_CLASS = "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm";

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Thêm hóa đơn, thêm thuế tạm, sửa một dòng hóa đơn của cặp NCC × công trình. Nằm trong hộp thoại. */
export function SupplierInvoiceForm({ supplierId, project, mode, today, row, canOverrideLocked, onSaved }: Props) {
  const router = useRouter();
  const id = useId();
  const [initial] = useState<InvoiceFormState>(() => (row ? invoiceFormOf(row) : emptyInvoiceForm(today)));
  const [state, setState] = useState(initial);
  const [errors, setErrors] = useState<InvoiceFormErrors>({});
  const [defaults, setDefaults] = useState<InvoiceEntryDefaults | null>(null);
  const [pickPosting, setPickPosting] = useState(false);
  const [saving, setSaving] = useState(false);
  const { ask, dialog } = useAskBeforeSaveDialog({ title: "Kiểm tra trước khi lưu hóa đơn", confirmLabel: "Đã kiểm tra, vẫn lưu" });

  const set = (change: Partial<InvoiceFormState>) => setState((s) => ({ ...s, ...change }));
  const { invoiceDate, postingDate } = state;
  const rowId = row?.id;

  // Ngày ghi sổ đề xuất và thuế đã ghi phụ thuộc hai ngày; kết quả của lần đọc cũ thì bỏ.
  useEffect(() => {
    if (!invoiceDate) return;
    let current = true;
    getInvoiceEntryDefaultsAction({ supplierId, projectId: project.id, invoiceDate, postingDate, excludeLedgerId: rowId })
      .then((r) => {
        if (!current) return;
        setDefaults(r.ok ? r : null);
        // Thuế suất của hóa đơn gần nhất chỉ điền khi người nhập chưa chọn.
        if (r.ok && rowId === undefined) setState((s) => (s.rate === "" ? withAmounts(s, { rate: rateChoiceOf(r.lastRate) }) : s));
      })
      .catch(() => { if (current) setDefaults(null); });
    return () => { current = false; };
  }, [supplierId, project.id, invoiceDate, postingDate, rowId]);

  const [net, vat] = [readMoney(state.net), readMoney(state.vat)];
  const total = net + vat;
  const posting = postingDate ?? defaults?.suggestedPostingDate ?? null;
  const taxInTt = mode === "create" ? state.addVat : readMoney(state.amountTt) > 0;

  function announce(r: InvoiceWriteResult) {
    toast.success([
      mode === "edit" ? "Đã sửa hóa đơn." : mode === "tax" ? "Đã ghi thuế tạm." : "Đã ghi hóa đơn.",
      `Nợ hóa đơn ${formatNumber(r.debtHd)} đ, nợ thực tế ${formatNumber(r.debtTt)} đ.`,
      ...(r.movedFromInvoiceDate ? [`Ghi sổ ngày ${formatDate(r.postingDate)}.`] : []),
      ...(r.postedSlips > 0 ? [`${r.postedSlips} phiếu chờ đã vào công nợ theo kỳ mới mở.`] : []),
    ].join(" "));
    if (mode !== "tax" && vat > 0 && !taxInTt && defaults?.taxes.length === 0) {
      toast.info("VAT của hóa đơn này chưa có trong nợ thực tế: nhập mặt hàng Thuế GTGT ở Vật tư ngày.", {
        duration: 12_000,
        action: { label: "Mở Vật tư ngày", onClick: () => router.push(`/vat-tu-ncc/${supplierId}/ngay?projectId=${project.id}`) },
      });
    }
  }

  async function submit() {
    const found = checkInvoiceForm(state, mode, row ? initial : undefined);
    setErrors(found);
    if (Object.keys(found).length > 0 || saving) return;
    const pair = { supplierId, projectId: project.id };
    let confirmedKeys: string[] = [];
    const write = async (overrideLocked: boolean): Promise<ActionResult<InvoiceWriteResult> | { ok: false; message: string; cancelled: true }> => {
      for (;;) {
        const opts = { confirmedKeys, overrideLocked };
        const r = mode === "edit"
          ? await updateSupplierInvoiceAction({ id: rowId!, ...pair, patch: invoicePatch(initial, state) }, opts)
          : await createSupplierInvoiceAction({ ...pair, ...invoiceCreateFields(state, mode) }, opts);
        if (r.ok || r.code !== "invoice_confirm" || !r.confirmations?.length) return r;
        if (!(await ask(r.confirmations.map((c) => `• ${c.text}`).join("\n\n")))) return { ok: false, message: "Chưa lưu hóa đơn.", cancelled: true };
        confirmedKeys = [...confirmedKeys, ...r.confirmations.map((c) => c.key)];
      }
    };
    setSaving(true);
    try {
      const result = await saveWithLockConfirm(write, canOverrideLocked, mode === "edit" ? "sửa" : "thêm", "hóa đơn");
      if (!result.ok) {
        if ("cancelled" in result) toast.info(result.message);
        else toast.error(result.message);
        return;
      }
      announce(result);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const money = (key: "net" | "vat" | "amountTt", onText: (text: string) => void) => (
    <Input id={`${id}-${key}`} inputMode="numeric" autoComplete="off" className="text-right tabular-nums" value={state[key]} aria-invalid={!!errors[key]}
      onChange={(e) => onText(e.target.value)} onBlur={() => set({ [key]: tidyMoney(state[key]) })} />
  );

  return (
    <>
      <form className="max-h-[75vh] space-y-3 overflow-y-auto px-0.5" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="text-sm text-muted-foreground">Công trình: <span className="text-foreground">{project.code} - {project.name}</span></p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id={`${id}-no`} label={mode === "tax" ? "Số chứng từ" : "Số hóa đơn"} error={errors.invoiceNo}>
            <Input id={`${id}-no`} autoFocus autoComplete="off" value={state.invoiceNo} aria-invalid={!!errors.invoiceNo}
              placeholder={mode === "tax" ? "BBĐC 26/12/2026" : undefined} onChange={(e) => set({ invoiceNo: e.target.value })} />
          </Field>
          <Field id={`${id}-date`} label={mode === "tax" ? "Ngày chứng từ" : "Ngày hóa đơn"} error={errors.invoiceDate}>
            <DateInput id={`${id}-date`} value={invoiceDate} onChange={(v) => set({ invoiceDate: v })} />
          </Field>
        </div>

        {mode !== "tax" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id={`${id}-net`} label="Tiền hàng chưa VAT" error={errors.net}>{money("net", (text) => setState((s) => withAmounts(s, { net: text })))}</Field>
            <Field id={`${id}-rate`} label="Thuế suất" error={errors.rate}>
              <select id={`${id}-rate`} className={SELECT_CLASS} value={state.rate} aria-invalid={!!errors.rate}
                onChange={(e) => setState((s) => withAmounts(s, { rate: e.target.value as RateChoice }))}>
                <option value="" disabled>-- Chọn --</option>
                {RATE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </Field>
            <Field id={`${id}-vat`} label="Tiền VAT" error={errors.vat}>{money("vat", (text) => set({ vat: text }))}</Field>
            <div className="space-y-1">
              <p className="text-sm font-medium">Tổng thanh toán</p>
              <p className="text-right text-base font-semibold tabular-nums">{Number.isNaN(total) ? "—" : `${formatNumber(total)} đ`}</p>
            </div>
          </div>
        )}

        {mode === "create" ? (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={state.addVat} onChange={(e) => set({ addVat: e.target.checked })} />
            Cộng VAT vào nợ thực tế
          </label>
        ) : (
          <Field id={`${id}-amountTt`} label={mode === "tax" ? "Tiền thuế cộng vào nợ thực tế" : "VAT cộng vào nợ thực tế"} error={errors.amountTt}>
            {money("amountTt", (text) => set({ amountTt: text }))}
            {mode === "edit" && (
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => set({ amountTt: state.vat })}>Bằng VAT</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => set({ amountTt: "" })}>Không cộng</Button>
              </div>
            )}
          </Field>
        )}
        {defaults && mode === "create" && <p className="text-xs text-muted-foreground">{taxHint(defaults.taxes)}</p>}
        {defaults && mode !== "create" && defaults.taxes.length > 0 && (
          <p className="text-xs text-muted-foreground">Tháng này còn thuế khác trong nợ thực tế: {defaults.taxes.map((t) => t.text).join("; ")}.</p>
        )}
        {defaults?.reminders.map((text) => <p key={text} className="text-xs text-muted-foreground">{text}</p>)}

        {pickPosting ? (
          <Field id={`${id}-posting`} label="Ngày ghi sổ">
            <DateInput id={`${id}-posting`} value={posting ?? ""} onChange={(v) => { if (v !== posting) set({ postingDate: v || initial.postingDate }); }} />
          </Field>
        ) : posting && (
          <p className="text-sm">
            Ghi sổ ngày {formatDate(posting)}
            {mode !== "edit" && posting !== invoiceDate && " vì ngày hóa đơn thuộc giai đoạn đã khóa"}{" "}
            <button type="button" className="font-medium text-primary underline" onClick={() => setPickPosting(true)}>Đổi</button>
          </p>
        )}

        {mode === "edit" && invoiceDate !== initial.invoiceDate && defaults && posting && defaults.suggestedPostingDate !== posting && (
          <p className="text-sm">
            Ngày hóa đơn đã đổi, ngày ghi sổ vẫn là {formatDate(posting)}.{" "}
            <button type="button" className="font-medium text-primary underline" onClick={() => set({ postingDate: defaults.suggestedPostingDate })}>
              Ghi sổ ngày {formatDate(defaults.suggestedPostingDate)}
            </button>
          </p>
        )}

        <div className="flex justify-end pt-1">
          <Button type="submit" disabled={saving}>{saving ? "Đang lưu…" : "Lưu"}</Button>
        </div>
      </form>
      {dialog}
    </>
  );
}
