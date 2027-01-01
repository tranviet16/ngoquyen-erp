"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CrudDialog } from "@/components/master-data/crud-dialog";
import { SortableTableHead } from "@/components/sortable-table/sortable-table-head";
import { useSortableRows } from "@/components/sortable-table/use-sortable-rows";
import { LOCK_CONFIRM_TAIL } from "@/components/vat-tu-ncc/save-with-lock-confirm";
import { SupplierInvoiceForm } from "@/components/vat-tu-ncc/supplier-invoice-form";
import { softDeleteMaterialTransactionAction } from "@/lib/cong-no-vt/material-ledger-actions";
import { taxOnlyLabel, type EditableInvoice } from "@/lib/cong-no-vt/supplier-invoice-form-state";
import { isTaxOnlyRow } from "@/lib/cong-no-vt/supplier-invoice-rules";
import { formatDate, formatNumber } from "@/lib/utils/format";

export type InvoiceRow = EditableInvoice & {
  id: number;
  totalHd: number;
  content: string | null;
  /** Ngày ghi sổ thuộc giai đoạn chuyển đổi hoặc kỳ đã ký: chỉ admin sửa, xóa được. */
  lockReason: "cutover" | "signed" | null;
};

interface Props {
  supplierId: number;
  project: { id: number; code: string; name: string };
  today: string;
  rows: InvoiceRow[];
  debtTt: number;
  debtHd: number;
  canCreate: boolean;
  canEdit: boolean;
  canOverrideLocked: boolean;
}

const COLUMNS = {
  invoiceDate: { accessor: (r: InvoiceRow) => r.invoiceDate, kind: "date" as const },
  invoiceNo: { accessor: (r: InvoiceRow) => r.invoiceNo, kind: "text" as const },
  net: { accessor: (r: InvoiceRow) => r.net, kind: "currency" as const },
  vat: { accessor: (r: InvoiceRow) => r.vat, kind: "currency" as const },
  totalHd: { accessor: (r: InvoiceRow) => r.totalHd, kind: "currency" as const },
  amountTt: { accessor: (r: InvoiceRow) => r.amountTt, kind: "currency" as const },
  postingDate: { accessor: (r: InvoiceRow) => r.postingDate, kind: "date" as const },
  content: { accessor: (r: InvoiceRow) => r.content, kind: "text" as const },
  lock: { accessor: (r: InvoiceRow) => (r.lockReason ? 1 : 0), kind: "number" as const },
};

const LOCK_LABEL = { cutover: "Đã chuyển đổi", signed: "Kỳ đã ký" } as const;

function DebtFigure({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border px-4 py-2 text-right">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{formatNumber(value)} đ</div>
    </div>
  );
}

type OpenForm = { mode: "create" | "tax" } | { mode: "edit"; row: InvoiceRow };

const FORM_TITLE = { create: "Thêm hóa đơn", tax: "Thêm thuế tạm (chưa có hóa đơn)", edit: "Sửa hóa đơn" } as const;

export function HoaDonClient({ supplierId, project, today, rows, debtTt, debtHd, canCreate, canEdit, canOverrideLocked }: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [form, setForm] = useState<OpenForm | null>(null);
  const { sort, sortedRows, toggleSort } = useSortableRows(rows, COLUMNS);
  const refresh = () => startTransition(() => router.refresh());

  async function remove(r: InvoiceRow) {
    const name = r.invoiceNo ? `hóa đơn «${r.invoiceNo}»` : "dòng này";
    const question = r.lockReason
      ? `Dòng này thuộc ${r.lockReason === "cutover" ? "giai đoạn đã chuyển đổi từ Excel" : "kỳ NCC đã ký"}.\n\nBạn là admin: vẫn xóa ${name}? ${LOCK_CONFIRM_TAIL}`
      : `Xóa ${name} khỏi công nợ?`;
    if (!window.confirm(question)) return;
    try {
      const result = await softDeleteMaterialTransactionAction(r.id, { overrideLocked: r.lockReason !== null && canOverrideLocked });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success("Đã xóa hóa đơn");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  const head = (column: keyof typeof COLUMNS, label: string, align?: "right") => (
    <SortableTableHead column={column} label={label} sort={sort} onToggle={toggleSort} align={align} className="font-medium" />
  );
  const amount = (n: number) => <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{formatNumber(n)}</td>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-lg font-semibold tracking-tight">Hóa đơn</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Mỗi hóa đơn làm tăng nợ hóa đơn. Tiền thuế trong nợ thực tế nhập bằng mặt hàng Thuế GTGT ở Vật tư ngày, hoặc tick cộng VAT khi ghi hóa đơn.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <DebtFigure label="Nợ hóa đơn" value={debtHd} />
          <DebtFigure label="Nợ thực tế" value={debtTt} />
        </div>
      </div>

      {canCreate && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setForm({ mode: "create" })}><Plus className="size-4" aria-hidden="true" />Thêm hóa đơn</Button>
          <Button variant="outline" onClick={() => setForm({ mode: "tax" })}>Thêm thuế tạm</Button>
        </div>
      )}

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="bg-muted/50">
            <tr className="text-left">
              {head("invoiceDate", "Ngày HĐ")}
              {head("invoiceNo", "Số HĐ")}
              {head("net", "Tiền hàng", "right")}
              {head("vat", "VAT", "right")}
              {head("totalHd", "Tổng (HĐ)", "right")}
              {head("amountTt", "VAT vào nợ thực tế (TT)", "right")}
              {head("postingDate", "Ngày ghi sổ")}
              {head("content", "Nội dung")}
              {head("lock", "Khóa")}
              <th className="px-3 py-2 text-right font-medium">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={10} className="px-3 py-6 text-center text-muted-foreground">Chưa có hóa đơn nào của NCC ở công trình này.</td></tr>
            )}
            {sortedRows.map((r) => {
              const taxOnly = isTaxOnlyRow({ totalTt: r.amountTt, totalHd: r.totalHd });
              const writable = canEdit && (r.lockReason === null || canOverrideLocked);
              return (
                <tr key={r.id} className="border-t align-top">
                  <td className="px-3 py-2 whitespace-nowrap">{r.invoiceDate ? formatDate(r.invoiceDate) : "—"}</td>
                  <td className="px-3 py-2">
                    {r.invoiceNo ?? "—"}
                    {taxOnly && <p className="text-xs text-amber-800 dark:text-amber-300">{taxOnlyLabel(r.invoiceNo)}</p>}
                    {taxOnly && canCreate && !writable && r.lockReason && (
                      <p className="text-xs text-muted-foreground">Hóa đơn về thì thêm hóa đơn mới, không tick cộng VAT.</p>
                    )}
                  </td>
                  {amount(r.net)}
                  {amount(r.vat)}
                  {amount(r.totalHd)}
                  {amount(r.amountTt)}
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.postingDate)}</td>
                  <td className="max-w-64 truncate px-3 py-2" title={r.content ?? undefined}>{r.content ?? ""}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.lockReason ? LOCK_LABEL[r.lockReason] : ""}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {writable && (
                      <>
                        <Button variant="ghost" size="sm" onClick={() => setForm({ mode: "edit", row: r })}>Sửa</Button>
                        <Button variant="ghost" size="sm" onClick={() => remove(r)}>Xóa</Button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <CrudDialog title={form ? FORM_TITLE[form.mode] : ""} open={form !== null} onOpenChange={(open) => { if (!open) setForm(null); }}>
        {form && (
          <SupplierInvoiceForm
            supplierId={supplierId}
            project={project}
            mode={form.mode}
            today={today}
            row={form.mode === "edit" ? form.row : undefined}
            canOverrideLocked={canOverrideLocked}
            onSaved={() => { setForm(null); refresh(); }}
          />
        )}
      </CrudDialog>
    </div>
  );
}
