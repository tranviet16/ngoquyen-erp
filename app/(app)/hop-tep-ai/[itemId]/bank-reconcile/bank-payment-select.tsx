"use client";

/**
 * Chọn UNC để ghi vào sổ công nợ vật tư: ô tick ở mục "Chưa ghi nhận" và "Sau ngày dữ liệu ERP" (chỉ UNC ghi được),
 * kèm ô phía TT/HĐ và ô công trình khi chưa rõ / mâu thuẫn; thanh dưới đáy đếm dòng, tổng tiền và nút "Xem trước".
 * Bản xem trước hiện ngay dưới các mục (`bank-payment-preview.tsx`).
 */

import { createContext, useContext, useMemo, useState, useTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SearchableSelect, type SearchableOption } from "@/components/ui/searchable-select";
import { previewBankPaymentWrite } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-actions";
import { MAX_BATCH_ROWS, PAYMENT_SIDES, SIDE_LABELS, type WriteSelection } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-labels";
import type { WritePlan } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-plan";
import type { PickCandidate } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-view";
import type { PaymentSide } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-types";
import { formatNumber } from "@/lib/utils/format";
import { FloatingBar, FloatingDockProvider } from "./bank-floating-dock";
import { BANK_PAYMENT_PREVIEW_ID, BankPaymentPreview, type PreviewNames } from "./bank-payment-preview";

type Pick = { projectId: number | null; side: PaymentSide };

interface PickContext {
  candidates: ReadonlyMap<string, PickCandidate>;
  picks: ReadonlyMap<string, Pick>;
  set: (bankKey: string, pick: Pick | null) => void;
  projects: readonly SearchableOption[];
}

const Ctx = createContext<PickContext | null>(null);

export function BankPaymentProvider({
  itemId, candidates, projects, names, children,
}: { itemId: number; candidates: PickCandidate[]; projects: readonly SearchableOption[]; names: PreviewNames; children: ReactNode }) {
  const [picks, setPicks] = useState<Map<string, Pick>>(new Map());
  const value = useMemo<PickContext>(() => {
    const byKey = new Map(candidates.map((c) => [c.bankKey, c]));
    return {
      candidates: byKey,
      // Sau khi trang làm mới, dòng đã tick mà không còn ghi được thì không tính (không còn ô để bỏ tick).
      picks: new Map([...picks].filter(([bankKey]) => byKey.has(bankKey))),
      projects,
    set: (bankKey, pick) => setPicks((prev) => {
      const next = new Map(prev);
      if (pick === null) next.delete(bankKey);
      else next.set(bankKey, pick);
      return next;
    }),
    };
  }, [candidates, picks, projects]);
  return (
    <Ctx.Provider value={value}>
      <FloatingDockProvider>
        {children}
        <PaymentBar itemId={itemId} names={names} clear={() => setPicks(new Map())} />
      </FloatingDockProvider>
    </Ctx.Provider>
  );
}

/** Ô "Ghi" của một dòng: tick, rồi phía và (khi cần) công trình. Dòng không ghi được để trống. */
export function PickCell({ bankKey }: { bankKey: string | null }) {
  const ctx = useContext(Ctx);
  const candidate = ctx && bankKey !== null ? ctx.candidates.get(bankKey) : undefined;
  if (!ctx || !candidate) return <td className="px-2 py-1 align-top" />;
  const pick = ctx.picks.get(candidate.bankKey);
  return (
    <td className="px-2 py-1 align-top">
      <input
        type="checkbox" checked={pick !== undefined} aria-label="Chọn ghi vào sổ công nợ"
        onChange={(e) => ctx.set(candidate.bankKey, e.target.checked ? { projectId: null, side: "both" } : null)}
      />
      {pick && (
        <div className="mt-1 space-y-1">
          <select
            value={pick.side} aria-label="Phía ghi" className="rounded border bg-background px-1 py-0.5"
            onChange={(e) => ctx.set(candidate.bankKey, { ...pick, side: e.target.value as PaymentSide })}
          >
            {PAYMENT_SIDES.map((s) => <option key={s} value={s}>{SIDE_LABELS[s]}</option>)}
          </select>
          {candidate.needsProject && (
            <SearchableSelect
              name={`bank-pay-project-${candidate.bankKey}`} options={ctx.projects} value={pick.projectId === null ? "" : String(pick.projectId)}
              onChange={(v) => ctx.set(candidate.bankKey, { ...pick, projectId: v ? Number(v) : null })}
              placeholder="Chọn công trình" className="min-w-56" aria-label="Công trình ghi"
            />
          )}
        </div>
      )}
    </td>
  );
}

function PaymentBar({ itemId, names, clear }: { itemId: number; names: PreviewNames; clear: () => void }) {
  const ctx = useContext(Ctx)!;
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState<{ key: string; plan: WritePlan; selections: WriteSelection[] } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const selections: WriteSelection[] = [...ctx.picks].map(([bankKey, p]) => ({ bankKey, projectId: p.projectId, side: p.side }));
  const key = JSON.stringify(selections);
  const total = selections.reduce((s, x) => s + (ctx.candidates.get(x.bankKey)?.amount ?? 0), 0);
  const needProject = selections.some((x) => ctx.candidates.get(x.bankKey)?.needsProject && x.projectId === null);
  const tooMany = selections.length > MAX_BATCH_ROWS;

  const runPreview = () => start(async () => {
    const res = await previewBankPaymentWrite(itemId, selections);
    if (!res.ok) {
      setPreview(null);
      setMessage({ ok: false, text: res.message });
      return;
    }
    setPreview({ key, plan: res.plan, selections });
    setMessage(null);
  });

  return (
    <>
      {/* Thanh nổi ở góc dưới màn hình: bản xem trước (và nút Ghi) hiện ở cuối trang, trang tự cuộn tới đó. */}
      {(selections.length > 0 || message) && (
        <FloatingBar label={`Ghi vào sổ công nợ: ${selections.length} dòng · ${formatNumber(total)}`}>
          {tooMany && <span className="text-destructive">Tối đa {MAX_BATCH_ROWS} dòng một lô</span>}
          {needProject && <span className="text-amber-800">Chọn công trình cho dòng chưa rõ công trình</span>}
          <Button type="button" size="sm" variant={preview?.key === key ? "outline" : "default"} onClick={runPreview} disabled={pending || selections.length === 0 || tooMany || needProject}>
            {pending ? "Đang tính…" : "Xem trước"}
          </Button>
          {preview?.key === key && (
            <Button type="button" size="sm" onClick={() => document.getElementById(BANK_PAYMENT_PREVIEW_ID)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
              Tới nút Ghi ↓
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={() => { clear(); setPreview(null); setMessage(null); }} disabled={pending}>Bỏ chọn</Button>
          {message && <span role="status" className={message.ok ? "text-emerald-700" : "text-destructive"}>{message.text}</span>}
        </FloatingBar>
      )}
      {preview && (
        <BankPaymentPreview
          key={preview.plan.token} itemId={itemId} plan={preview.plan} selections={preview.selections} fresh={preview.key === key} names={names}
          onWritten={(batchId, rowCount) => {
            clear();
            setPreview(null);
            setMessage({ ok: true, text: `Đã ghi lô #${batchId} (${rowCount} dòng) — báo đội các khoản này để khỏi nhập lại.` });
          }}
        />
      )}
    </>
  );
}
