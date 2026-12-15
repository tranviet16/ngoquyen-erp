"use client";

/**
 * Danh sách chung các lô ghi từ sổ ngân hàng (mọi tệp, kể cả tệp đã bỏ), dùng ở báo cáo sổ ngân hàng và trang Hộp tệp
 * AI của chủ. "Hoàn tác lô" mở bản xem trước hoàn tác ngay dưới bảng: dòng sẽ xóa, dòng chỉ nhả liên kết, dòng đã sửa
 * tay (phải xác nhận), kỳ đã ký phải ghi đè, kỳ tháng lô đã tạo (được giữ lại).
 */

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { previewBankPaymentUndo, undoBankPaymentBatch } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-actions";
import type { BankPaymentBatchView } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-batch-list";
import { SIDE_LABELS } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-labels";
import type { UndoPlan } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-plan";
import { formatDateTime, formatNumber } from "@/lib/utils/format";
import { OverrideChecklist, viDay, type PreviewNames } from "./bank-payment-preview";

const TH = "px-2 py-1 text-left font-medium";
const TD = "px-2 py-1 align-top";
const NUM = "px-2 py-1 text-right align-top tabular-nums";

function UndoPreview({ plan, names, onDone }: { plan: UndoPlan; names: Pick<PreviewNames, "suppliers" | "projects">; onDone: (text: string) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editedOk, setEditedOk] = useState(false);
  const [overrides, setOverrides] = useState<Set<number>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const edited = plan.lines.filter((l) => l.edited);
  const ready = (edited.length === 0 || editedOk) && plan.overrides.every((o) => overrides.has(o.periodId));

  const run = () => start(async () => {
    const res = await undoBankPaymentBatch(
      plan.batchId, plan.token, editedOk ? plan.acknowledgements : [],
      plan.overrides.filter((o) => overrides.has(o.periodId)).map(({ supplierId, projectId, periodId }) => ({ supplierId, projectId, periodId })),
    );
    if (!res.ok) {
      setMessage(res.message);
      return;
    }
    onDone(`Đã hoàn tác lô #${res.batchId}: xóa ${res.deleted} dòng sổ${res.released > 0 ? `, nhả ${res.released} liên kết của dòng đã xóa trước đó` : ""}.`);
    router.refresh();
  });

  return (
    <section className="space-y-2 rounded-lg border p-3 text-sm" aria-label={`Xem trước hoàn tác lô #${plan.batchId}`}>
      <p className="font-medium">Hoàn tác lô #{plan.batchId} — tệp {plan.inboxFile.filename}{plan.inboxFile.discarded && " (đã bỏ)"}</p>
      <ul className="ml-4 list-disc space-y-0.5 text-xs">
        {plan.lines.map((l) => (
          <li key={l.linkId}>
            Dòng sổ #{l.ledgerTransactionId} · {viDay(l.date)} · {formatNumber(l.amount)} · {SIDE_LABELS[l.side]} ·{" "}
            {l.action === "release" ? "đã bị xóa ở sổ công nợ — chỉ nhả liên kết" : "xóa mềm"}
            {l.edited && <span className="text-amber-800"> · đã sửa tay sau khi ghi (hoàn tác xóa cả phần đã sửa)</span>}
            {l.signed && <span className="text-amber-800"> · nay thuộc kỳ đã ký — ghi đè</span>}
          </li>
        ))}
      </ul>
      {plan.keptPeriods.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Giữ lại {plan.keptPeriods.length} kỳ đối chiếu tháng lô đã tạo ({plan.keptPeriods.map((p) => `${viDay(p.periodFrom)} – ${viDay(p.periodTo)}`).join(", ")})
          {plan.keptSlipEvents > 0 && <> và {plan.keptSlipEvents} dòng lấy hàng của phiếu chờ đã đưa vào sổ</>} — hoàn tác không gỡ chúng.
        </p>
      )}
      {edited.length > 0 && (
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={editedOk} onChange={(e) => setEditedOk(e.target.checked)} />
          <span>Đã kiểm: {edited.length} dòng đã sửa tay sau khi ghi vẫn xóa khi hoàn tác</span>
        </label>
      )}
      <OverrideChecklist overrides={plan.overrides} checked={overrides} onChange={setOverrides} names={names} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="destructive" size="sm" onClick={run} disabled={!ready || pending}>Hoàn tác lô #{plan.batchId}</Button>
        {message && <span role="status" className="text-destructive">{message}</span>}
      </div>
    </section>
  );
}

export function BankPaymentBatches({ batches }: { batches: BankPaymentBatchView[] }) {
  const [pending, start] = useTransition();
  const [plan, setPlan] = useState<{ plan: UndoPlan; names: Pick<PreviewNames, "suppliers" | "projects"> } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const openUndo = (batchId: number) => start(async () => {
    const res = await previewBankPaymentUndo(batchId);
    if (!res.ok) {
      setPlan(null);
      setMessage({ ok: false, text: res.message });
      return;
    }
    setPlan({ plan: res.plan, names: res.names });
    setMessage(null);
  });

  return (
    <section className="space-y-2 text-sm">
      <h3 className="font-semibold">Các lô ghi từ sổ ngân hàng ({batches.length})</h3>
      {batches.length === 0 ? (
        <p className="text-muted-foreground">Chưa có lô nào.</p>
      ) : (
        <div className="max-h-[24rem] overflow-auto rounded border">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-background"><tr className="border-b">
              <th className={TH}>Lô</th><th className={TH}>Ghi lúc</th><th className={TH}>Người ghi</th><th className={TH}>Tệp nguồn</th>
              <th className={`${TH} text-right`}>Dòng</th><th className={`${TH} text-right`}>Tổng</th><th className={TH}>Trạng thái</th><th className={TH} />
            </tr></thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id} className="border-b">
                  <td className={TD}>#{b.id}</td>
                  <td className={`${TD} whitespace-nowrap`}>{formatDateTime(b.createdAt)}</td>
                  <td className={TD}>{b.createdBy}</td>
                  <td className={TD}>
                    {b.inboxFile.discarded ? <>{b.inboxFile.filename} (đã bỏ)</> : <Link href={`/hop-tep-ai/${b.inboxFile.id}`} className="hover:underline">{b.inboxFile.filename}</Link>}
                  </td>
                  <td className={NUM}>{b.rowCount}</td>
                  <td className={NUM}>{formatNumber(b.totalAmount)}</td>
                  <td className={TD}>
                    {b.undone ? <>Đã hoàn tác {formatDateTime(b.undone.at)} · {b.undone.by}</> : "Đã ghi"}
                    {b.adminOverride && <div className="text-amber-800">Có ghi đè kỳ đã ký</div>}
                  </td>
                  <td className={TD}>
                    {!b.undone && (
                      <button type="button" className="whitespace-nowrap text-primary hover:underline disabled:opacity-50" disabled={pending} onClick={() => openUndo(b.id)}>
                        Hoàn tác lô
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {message && <p role="status" className={message.ok ? "text-emerald-700" : "text-destructive"}>{message.text}</p>}
      {plan && <UndoPreview key={plan.plan.token}plan={plan.plan} names={plan.names} onDone={(text) => { setPlan(null); setMessage({ ok: true, text }); }} />}
    </section>
  );
}
