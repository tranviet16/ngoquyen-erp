"use client";

/**
 * Khu "Gán người nhận" của trang đối chiếu (chỉ chủ, chỉ khi tệp có cột người nhận): người nhận chưa gán → NCC hoặc
 * "Không phải NCC", mã đối tượng chưa gán → công trình hoặc "Không mang công trình", lưu nhiều dòng một lần.
 *
 * Người nhận trùng tên một NCC chỉ được CHỌN SẴN và để chưa đánh dấu ("trùng tên — kiểm rồi lưu"): gán chỉ có hiệu
 * lực khi chủ đánh dấu rồi bấm lưu. Chọn đích ở một dòng thì tự đánh dấu dòng đó.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import { saveBankObjectCodeMappings, saveBankPayeeMappings } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import { formatNumber } from "@/lib/utils/format";
import {
  BankMappingSaved, codeEntryOf, NO_PROJECT, NOT_SUPPLIER, payeeEntryOf, type SavedCodeView, type SavedPayeeView,
} from "./bank-mapping-saved";

export interface UnmappedPayeeView {
  key: string;
  label: string;
  count: number;
  amount: number;
  exactSupplierId: number | null;
}

export interface UnmappedCodeView {
  code: string;
  count: number;
  amount: number;
}

interface Choice {
  value: string;
  checked: boolean;
}

const TH = "px-2 py-1 text-left font-medium";
const TD = "px-2 py-1 align-top";
const NUM = "px-2 py-1 text-right align-top tabular-nums";

function useChoices(initial: () => Record<string, Choice>) {
  const [choices, setChoices] = useState(initial);
  const set = (key: string, next: Partial<Choice>) => setChoices((c) => ({ ...c, [key]: { ...(c[key] ?? { value: "", checked: false }), ...next } }));
  return { choices, set };
}

function SaveBar({ count, pending, onSave, error }: { count: number; pending: boolean; onSave: () => void; error: string | null }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" size="sm" onClick={onSave} disabled={pending || count === 0}>
        {pending ? "Đang lưu…" : `Lưu các dòng đã chọn (${count})`}
      </Button>
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </div>
  );
}

function PayeeTable({ itemId, rows, options }: { itemId: number; rows: UnmappedPayeeView[]; options: readonly SearchableOption[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { choices, set } = useChoices(() => Object.fromEntries(rows.map((r) => [r.key, { value: r.exactSupplierId === null ? "" : String(r.exactSupplierId), checked: false }])));
  const picked = rows.filter((r) => choices[r.key]?.checked && choices[r.key].value !== "");

  const save = () => start(async () => {
    const res = await saveBankPayeeMappings(itemId, picked.map((r) => payeeEntryOf(r.label, choices[r.key].value)));
    setError(res.ok ? null : res.message);
    if (res.ok) router.refresh();
  });

  return (
    <div className="space-y-2">
      <div className="max-h-[28rem] overflow-auto rounded border">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-background">
            <tr className="border-b">
              <th className={TH}><span className="sr-only">Chọn</span></th><th className={TH}>Người nhận</th>
              <th className={`${TH} text-right`}>UNC</th><th className={`${TH} text-right`}>Tổng tiền</th><th className={TH}>Gán vào</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const c = choices[r.key] ?? { value: "", checked: false };
              const prefilled = r.exactSupplierId !== null && c.value === String(r.exactSupplierId);
              return (
                <tr key={r.key} className="border-b">
                  <td className={TD}>
                    <input type="checkbox" checked={c.checked} disabled={c.value === ""} onChange={(e) => set(r.key, { checked: e.target.checked })} aria-label={`Chọn ${r.label}`} />
                  </td>
                  <td className={TD}>{r.label}</td>
                  <td className={NUM}>{r.count}</td>
                  <td className={NUM}>{formatNumber(r.amount)}</td>
                  <td className={TD}>
                    <div className="flex flex-wrap items-center gap-2">
                      <SearchableSelect name={`bank-payee-${r.key}`} options={options} value={c.value} onChange={(v) => set(r.key, { value: v, checked: v !== "" })} placeholder="Chọn NCC" className="min-w-64" aria-label={`NCC của ${r.label}`} />
                      <Button type="button" size="sm" variant="outline" onClick={() => set(r.key, { value: NOT_SUPPLIER, checked: true })}>Không phải NCC</Button>
                      {prefilled && !c.checked && <span className="text-amber-800">trùng tên — kiểm rồi lưu</span>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <SaveBar count={picked.length} pending={pending} onSave={save} error={error} />
    </div>
  );
}

function CodeTable({ itemId, rows, options }: { itemId: number; rows: UnmappedCodeView[]; options: readonly SearchableOption[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { choices, set } = useChoices(() => ({}));
  const picked = rows.filter((r) => choices[r.code]?.checked && choices[r.code].value !== "");

  const save = () => start(async () => {
    const res = await saveBankObjectCodeMappings(itemId, picked.map((r) => codeEntryOf(r.code, choices[r.code].value)));
    setError(res.ok ? null : res.message);
    if (res.ok) router.refresh();
  });

  return (
    <div className="space-y-2">
      <div className="max-h-[28rem] overflow-auto rounded border">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-background">
            <tr className="border-b">
              <th className={TH}><span className="sr-only">Chọn</span></th><th className={TH}>Mã đối tượng</th>
              <th className={`${TH} text-right`}>UNC</th><th className={`${TH} text-right`}>Tổng tiền</th><th className={TH}>Gán vào</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const c = choices[r.code] ?? { value: "", checked: false };
              return (
                <tr key={r.code} className="border-b">
                  <td className={TD}>
                    <input type="checkbox" checked={c.checked} disabled={c.value === ""} onChange={(e) => set(r.code, { checked: e.target.checked })} aria-label={`Chọn mã ${r.code}`} />
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>{r.code}</td>
                  <td className={NUM}>{r.count}</td>
                  <td className={NUM}>{formatNumber(r.amount)}</td>
                  <td className={TD}>
                    <SearchableSelect name={`bank-code-${r.code}`} options={options} value={c.value} onChange={(v) => set(r.code, { value: v, checked: v !== "" })} placeholder="Chọn công trình (mọi trạng thái)" className="min-w-64" aria-label={`Công trình của mã ${r.code}`} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <SaveBar count={picked.length} pending={pending} onSave={save} error={error} />
    </div>
  );
}

export function BankMappingPanel({ itemId, unmappedPayees, unmappedCodes, savedPayees, savedCodes, suppliers, projects }: {
  itemId: number;
  unmappedPayees: UnmappedPayeeView[];
  unmappedCodes: UnmappedCodeView[];
  savedPayees: SavedPayeeView[];
  savedCodes: SavedCodeView[];
  /** NCC chưa xóa mềm: value = id. */
  suppliers: readonly SearchableOption[];
  /** Công trình chưa xóa mềm, mọi trạng thái: value = id. */
  projects: readonly SearchableOption[];
}) {
  const payeeOptions: SearchableOption[] = [{ value: NOT_SUPPLIER, label: "— Không phải NCC —" }, ...suppliers];
  const codeOptions: SearchableOption[] = [{ value: NO_PROJECT, label: "— Không mang công trình —" }, ...projects];
  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted-foreground">
        Chỉ gán đã lưu có hiệu lực, và dùng chung cho mọi tệp sổ ngân hàng. UNC đã gán NCC được khớp ưu tiên với dòng sổ
        của chính NCC đó; mã đối tượng đã gán công trình đứng trước quy tắc diễn giải.
      </p>
      <div className="space-y-1">
        <h4 className="font-medium">Người nhận chưa gán ({unmappedPayees.length})</h4>
        {unmappedPayees.length === 0
          ? <p className="text-muted-foreground">Mọi người nhận của tệp đã có gán.</p>
          : <PayeeTable key={unmappedPayees.map((r) => r.key).join("|")} itemId={itemId} rows={unmappedPayees} options={payeeOptions} />}
      </div>
      <div className="space-y-1">
        <h4 className="font-medium">Mã đối tượng chưa gán ({unmappedCodes.length})</h4>
        {unmappedCodes.length === 0
          ? <p className="text-muted-foreground">Mọi mã đối tượng của tệp đã có gán.</p>
          : <CodeTable key={unmappedCodes.map((r) => r.code).join("|")} itemId={itemId} rows={unmappedCodes} options={codeOptions} />}
      </div>
      <BankMappingSaved itemId={itemId} payees={savedPayees} codes={savedCodes} payeeOptions={payeeOptions} codeOptions={codeOptions} />
    </div>
  );
}
