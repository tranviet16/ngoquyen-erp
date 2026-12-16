"use client";

/**
 * "Xem các gán đã lưu" của bảng mã đối tượng → NCC: mọi gán người nhận → NCC còn sống (dùng chung mọi tệp), sửa tại chỗ (server ghi `update`, audit giữ cũ → mới) và xóa hai bước ngay trên dòng (không dùng hộp thoại trình duyệt).
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import { deleteBankPayeeMapping, saveBankPayeeMappings } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";

export const NOT_SUPPLIER = "not_supplier";

/** Gán người nhận theo giá trị ô chọn: id NCC hoặc `NOT_SUPPLIER`. */
export const payeeEntryOf = (payee: string, value: string) =>
  value === NOT_SUPPLIER ? { payee, outcome: "not_supplier" as const } : { payee, outcome: "supplier" as const, supplierId: Number(value) };

export interface SavedPayeeView {
  id: number;
  label: string;
  outcome: "supplier" | "not_supplier";
  supplierId: number | null;
  targetLabel: string;
}

const payeeValueOf = (m: SavedPayeeView) => (m.outcome === "supplier" && m.supplierId !== null ? String(m.supplierId) : NOT_SUPPLIER);

type Result = { ok: true } | { ok: false; message: string };

const TD = "px-2 py-1 align-top";

function SavedRow({ name, label, value, targetLabel, options, pending, onSave, onDelete }: {
  name: string; label: string; value: string; targetLabel: string; options: readonly SearchableOption[]; pending: boolean;
  onSave: (value: string) => void; onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [draft, setDraft] = useState(value);
  return (
    <tr className="border-b">
      <td className={TD}>{label}</td>
      <td className={TD}>
        {editing ? (
          <SearchableSelect name={name} options={options} value={draft} onChange={setDraft} className="min-w-64" aria-label={`Gán mới của ${label}`} />
        ) : targetLabel}
      </td>
      <td className={`${TD} whitespace-nowrap`}>
        {editing ? (
          <>
            <Button type="button" size="sm" disabled={pending || draft === "" || draft === value} onClick={() => { onSave(draft); setEditing(false); }}>Lưu</Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => { setDraft(value); setEditing(false); }}>Thôi</Button>
          </>
        ) : confirming ? (
          <>
            <span className="mr-2 text-amber-800">Xóa gán này?</span>
            <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={() => { onDelete(); setConfirming(false); }}>Xóa</Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>Thôi</Button>
          </>
        ) : (
          <>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setEditing(true)}>Sửa</Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setConfirming(true)}>Xóa</Button>
          </>
        )}
      </td>
    </tr>
  );
}

export function BankMappingSaved({ itemId, payees, payeeOptions }: {
  itemId: number; payees: SavedPayeeView[]; payeeOptions: readonly SearchableOption[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const act = (fn: () => Promise<Result>) => start(async () => {
    const res = await fn();
    setError(res.ok ? null : res.message);
    if (res.ok) router.refresh();
  });

  return (
    <details className="rounded border">
      <summary className="cursor-pointer select-none px-3 py-1.5 font-medium">
        Xem các gán NCC đã lưu <span className="text-xs font-normal text-muted-foreground">({payees.length} người nhận)</span>
      </summary>
      <div className="space-y-3 px-3 pb-3 pt-1">
        <p className="text-muted-foreground">Sửa hay xóa gán chỉ đổi cách đối chiếu; không đụng dòng sổ công nợ nào.</p>
        {payees.length > 0 && (
          <div className="max-h-[24rem] overflow-auto rounded border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-background"><tr className="border-b text-left"><th className="px-2 py-1">Người nhận</th><th className="px-2 py-1">Gán vào</th><th className="px-2 py-1" /></tr></thead>
              <tbody>
                {payees.map((m) => (
                  <SavedRow key={`${m.id}:${payeeValueOf(m)}`} name={`bank-saved-payee-${m.id}`} label={m.label} value={payeeValueOf(m)} targetLabel={m.targetLabel} options={payeeOptions} pending={pending}
                    onSave={(v) => act(() => saveBankPayeeMappings(itemId, [payeeEntryOf(m.label, v)]))}
                    onDelete={() => act(() => deleteBankPayeeMapping(itemId, m.id))} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {payees.length === 0 && <p className="text-muted-foreground">Chưa có gán nào.</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </div>
    </details>
  );
}
