"use client";

/**
 * Chọn hồ sơ hợp đồng cho bản scan hợp đồng: tối đa 3 hồ sơ xếp hạng cao nhất của dự án đã chọn (theo đối tác, số,
 * ngày), "Khác…" (mọi hồ sơ của dự án), hoặc "Tạo hồ sơ mới" với tên / ngày ký / tên đối tác điền sẵn từ tài liệu.
 * Giá trị tiền không điền từ AI — chủ nhập sau ở trang hợp đồng.
 */

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type { ContractLite } from "@/lib/hop-tep-ai/contract-rank";
import type { ContractChoice } from "@/lib/hop-tep-ai/handoff-contract";
import { listContractChoices } from "@/lib/hop-tep-ai/inbox-service";

interface Props {
  itemId: number;
  projectId: number;
  counterpartyRole: string;
  counterpartyId: number | null;
  defaults: { docName: string; signedDate: string | null; partyName: string | null };
  value: ContractChoice | undefined;
  onChange: (next: ContractChoice | undefined) => void;
}

const labelOf = (c: ContractLite) => [c.docName, c.partyName, c.signedDate].filter(Boolean).join(" · ");

export function ContractPicker({ itemId, projectId, counterpartyRole, counterpartyId, defaults, value, onChange }: Props) {
  // Kết quả gắn với đúng yêu cầu đã gửi: đổi dự án / đối tác thì kết quả cũ không còn tính (hiện "Đang tải…").
  const requestKey = `${projectId}:${counterpartyRole}:${counterpartyId ?? ""}`;
  const [loaded, setLoaded] = useState<{ key: string; data?: { ranked: ContractLite[]; all: ContractLite[] }; error?: string } | null>(null);
  const [mode, setMode] = useState<"option" | "other" | "new" | null>(null);

  useEffect(() => {
    let alive = true;
    void listContractChoices(itemId, projectId, counterpartyRole, counterpartyId).then((res) => {
      if (!alive) return;
      setLoaded(res.ok ? { key: requestKey, data: { ranked: res.ranked, all: res.all } } : { key: requestKey, error: res.message });
    });
    return () => { alive = false; };
  }, [itemId, projectId, counterpartyRole, counterpartyId, requestKey]);

  const current = loaded?.key === requestKey ? loaded : null;
  const data = current?.data ?? null;
  const error = current?.error ?? null;

  const draft = value?.mode === "new" ? value : { mode: "new" as const, ...defaults };
  const chosenId = value?.mode === "existing" ? value.contractId : null;

  return (
    <fieldset className="space-y-1 text-sm">
      <legend className="font-medium">Hồ sơ hợp đồng <span className="text-amber-800">— cần chọn</span></legend>
      {error && <p className="text-destructive">{error}</p>}
      {!data && !error && <p className="text-muted-foreground">Đang tải hồ sơ của dự án…</p>}
      {data?.ranked.map((c) => (
        <label key={c.id} className="flex items-center gap-2">
          <input type="radio" name="contract-choice" checked={mode === "option" && chosenId === c.id}
            onChange={() => { setMode("option"); onChange({ mode: "existing", contractId: c.id }); }} />
          {labelOf(c)}
        </label>
      ))}
      {data && data.ranked.length === 0 && <p className="text-muted-foreground">Không hồ sơ nào của dự án khớp đối tác / số / ngày trên tài liệu.</p>}
      <label className="flex items-center gap-2">
        <input type="radio" name="contract-choice" checked={mode === "other"} onChange={() => { setMode("other"); onChange(undefined); }} disabled={!data} />
        Khác…
      </label>
      {mode === "other" && data && (
        <SearchableSelect
          name="contract-other" aria-label="Chọn hồ sơ hợp đồng khác"
          options={data.all.map((c) => ({ value: String(c.id), label: labelOf(c) }))}
          value={chosenId ? String(chosenId) : ""}
          onChange={(v) => onChange(v ? { mode: "existing", contractId: Number(v) } : undefined)}
          placeholder="Tìm hồ sơ…"
        />
      )}
      <label className="flex items-center gap-2">
        <input type="radio" name="contract-choice" checked={mode === "new"} onChange={() => { setMode("new"); onChange(draft); }} />
        Tạo hồ sơ mới
      </label>
      {mode === "new" && (
        <div className="grid gap-2 pl-6 md:grid-cols-3">
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Tên hồ sơ</span>
            <Input value={draft.docName} maxLength={200} onChange={(e) => onChange({ ...draft, docName: e.target.value })} />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Ngày ký</span>
            <Input type="date" value={draft.signedDate ?? ""} onChange={(e) => onChange({ ...draft, signedDate: e.target.value || null })} />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Tên đối tác (khi chưa chọn NCC / đội)</span>
            <Input value={draft.partyName ?? ""} maxLength={200} onChange={(e) => onChange({ ...draft, partyName: e.target.value || null })} />
          </label>
          <p className="text-xs text-muted-foreground md:col-span-3">Giá trị hợp đồng không lấy từ AI — nhập ở trang hợp đồng sau khi lưu.</p>
        </div>
      )}
    </fieldset>
  );
}
