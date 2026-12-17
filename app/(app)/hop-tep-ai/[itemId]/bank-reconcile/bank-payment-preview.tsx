"use client";

/**
 * Bản xem trước ghi vào sổ công nợ vật tư: dòng sẽ ghi (ngày, NCC, công trình, Chủ thể, TT, HĐ), dòng bị chặn kèm lý
 * do, cảnh báo gom theo nhóm (mỗi nhóm một ô xác nhận), kỳ đã ký phải ghi đè (mỗi kỳ một ô), người tải tệp. Nút
 * "Ghi N dòng" chỉ bật khi lựa chọn chưa đổi từ lần xem trước và mọi ô đã tick; máy chủ kiểm lại mã và từng danh sách.
 */

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { commitBankPaymentWrite } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-actions";
import {
  SIDE_LABELS, WARNING_CODES, WARNING_LABELS, type OverridePeriod, type WarningCode, type WriteSelection,
} from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-labels";
import type { WritePlan } from "@/lib/hop-tep-ai/bank-reconcile/bank-payment-plan";
import { formatNumber } from "@/lib/utils/format";

/** Tên để hiện, theo id (báo cáo đã nạp sẵn). */
export interface PreviewNames {
  suppliers: Record<number, string>;
  projects: Record<number, string>;
  entities: Record<number, string>;
}

const TH = "px-2 py-1 text-left font-medium";
const TD = "px-2 py-1 align-top";
const NUM = "px-2 py-1 text-right align-top tabular-nums";
export const viDay = (iso: string) => iso.split("-").reverse().join("/");
/** Neo của bản xem trước, để thanh nổi cuộn tới nút Ghi. */
export const BANK_PAYMENT_PREVIEW_ID = "bank-payment-preview";
const nameOr = (map: Record<number, string>, id: number, label: string) => map[id] ?? `${label} #${id}`;

/** Danh sách kỳ đã ký phải ghi đè, mỗi kỳ một ô tick. Dùng chung cho ghi lô và hoàn tác lô. */
export function OverrideChecklist({
  overrides, checked, onChange, names,
}: { overrides: readonly OverridePeriod[]; checked: ReadonlySet<number>; onChange: (next: Set<number>) => void; names: Pick<PreviewNames, "suppliers" | "projects"> }) {
  if (overrides.length === 0) return null;
  return (
    <div className="space-y-1 rounded border border-amber-300 p-2">
      <p className="font-medium">Kỳ đã ký sẽ ghi đè và đông cứng lại ({overrides.length})</p>
      <p className="text-xs text-muted-foreground">Số đã ký với NCC của các kỳ này sẽ được tính lại (giữ ngày ký). Kỳ sau lấy số đầu kỳ từ kỳ trước nên mọi kỳ đã ký từ ngày ghi trở đi đều được liệt kê.</p>
      {overrides.map((o) => (
        <label key={o.periodId} className="flex items-center gap-2">
          <input
            type="checkbox" checked={checked.has(o.periodId)}
            onChange={(e) => {
              const next = new Set(checked);
              if (e.target.checked) next.add(o.periodId);
              else next.delete(o.periodId);
              onChange(next);
            }}
          />
          Kỳ {viDay(o.periodFrom)} – {viDay(o.periodTo)} · {nameOr(names.suppliers, o.supplierId, "NCC")} × {nameOr(names.projects, o.projectId, "Công trình")}
        </label>
      ))}
    </div>
  );
}

export function BankPaymentPreview({
  itemId, plan, selections, fresh, names, onWritten,
}: {
  itemId: number; plan: WritePlan; selections: WriteSelection[]; fresh: boolean; names: PreviewNames;
  onWritten: (batchId: number, rowCount: number) => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const ref = useRef<HTMLElement>(null);
  // Thân hàm trong ngoặc nhọn: Chrome mới trả Promise từ scrollIntoView; trả nó ra thì React coi là hàm dọn dẹp và gọi
  // khi gỡ bản xem trước (sau khi ghi, hoặc xem trước lại), làm sập trang.
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [plan.token]);
  const groups = WARNING_CODES.filter((code) => plan.lines.some((l) => l.warnings.some((w) => w.code === code)));
  const [acked, setAcked] = useState<Set<WarningCode>>(new Set());
  const [overrides, setOverrides] = useState<Set<number>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const ready = fresh && plan.lines.length > 0 && groups.every((g) => acked.has(g)) && plan.overrides.every((o) => overrides.has(o.periodId));

  const write = () => start(async () => {
    const res = await commitBankPaymentWrite(
      itemId, selections, plan.token,
      plan.acknowledgements.filter((a) => acked.has(a.warningCode)),
      plan.overrides.filter((o) => overrides.has(o.periodId)).map(({ supplierId, projectId, periodId }) => ({ supplierId, projectId, periodId })),
    );
    if (!res.ok) {
      setMessage(res.message);
      return;
    }
    onWritten(res.batchId, res.rowCount);
    router.refresh();
  });

  return (
    <section ref={ref} id={BANK_PAYMENT_PREVIEW_ID} className="scroll-mt-20 space-y-3 rounded-lg border p-4 text-sm" aria-label="Xem trước ghi vào sổ công nợ">
      <h3 className="font-semibold">Xem trước ghi vào sổ công nợ vật tư</h3>
      <p className="text-muted-foreground">
        Mỗi dòng ghi một khoản thanh toán (chưa duyệt) vào sổ công nợ vật tư, nội dung là diễn giải UNC. Dòng ghi xong vẫn sửa / xóa
        được ở sổ công nợ; hoàn tác cả lô ở danh sách lô. Tệp do {plan.uploader.name} tải lên lúc {plan.uploader.at}.
      </p>
      {plan.lines.length > 0 && (
        <div className="overflow-auto rounded border">
          <table className="w-full text-xs">
            <thead><tr className="border-b">
              <th className={TH}>Dòng</th><th className={TH}>Ngày</th><th className={TH}>NCC</th><th className={TH}>Công trình</th><th className={TH}>Chủ thể</th>
              <th className={TH}>Phía</th><th className={`${TH} text-right`}>TT</th><th className={`${TH} text-right`}>HĐ</th><th className={TH}>Diễn giải</th><th className={TH}>Cảnh báo</th>
            </tr></thead>
            <tbody>
              {plan.lines.map((l) => (
                <tr key={l.bankKey} className={`border-b ${l.signed ? "bg-amber-50 dark:bg-amber-500/10" : ""}`}>
                  <td className={TD}>{l.excelRow}</td>
                  <td className={`${TD} whitespace-nowrap`}>{viDay(l.date)}</td>
                  <td className={TD}>{nameOr(names.suppliers, l.supplierId, "NCC")}</td>
                  <td className={TD}>{nameOr(names.projects, l.projectId, "Công trình")}</td>
                  <td className={TD}>{nameOr(names.entities, l.entityId, "Chủ thể")}</td>
                  <td className={`${TD} whitespace-nowrap`}>{SIDE_LABELS[l.side]}</td>
                  <td className={NUM}>{l.side === "hd" ? "—" : formatNumber(l.amount)}</td>
                  <td className={NUM}>{l.side === "tt" ? "—" : formatNumber(l.amount)}</td>
                  <td className={TD}>{l.desc}</td>
                  <td className={TD}>{l.signed && <div className="text-amber-800">Kỳ đã ký — ghi đè</div>}{l.warnings.map((w) => <div key={w.code}>{w.detail}</div>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {plan.blocked.length > 0 && (
        <div className="space-y-1">
          <p className="font-medium">Không ghi ({plan.blocked.length})</p>
          <ul className="ml-4 list-disc space-y-0.5">
            {plan.blocked.map((b) => (
              <li key={b.bankKey}>
                {b.excelRow !== null && <>Dòng {b.excelRow} · </>}{b.date && <>{viDay(b.date)} · </>}{b.amount !== null && <>{formatNumber(b.amount)} · </>}
                {b.reasons.map((r) => r.detail).join("; ")}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Khoản thật sự khác mà bị chặn vì trùng thì nhập tay ở sổ công nợ. Đợt thanh toán đã duyệt thì đóng đợt, không ghi từ ngân hàng.</p>
        </div>
      )}
      {groups.map((code) => (
        <label key={code} className="flex items-start gap-2">
          <input
            type="checkbox" className="mt-0.5" checked={acked.has(code)}
            onChange={(e) => {
              const next = new Set(acked);
              if (e.target.checked) next.add(code);
              else next.delete(code);
              setAcked(next);
            }}
          />
          <span>Đã kiểm: {WARNING_LABELS[code]} ({plan.lines.filter((l) => l.warnings.some((w) => w.code === code)).length} dòng)</span>
        </label>
      ))}
      <OverrideChecklist overrides={plan.overrides} checked={overrides} onChange={setOverrides} names={names} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={write} disabled={!ready || pending}>Ghi {plan.lines.length} dòng</Button>
        {!fresh && <span className="text-xs text-amber-800">Lựa chọn đã đổi sau lần xem trước — xem trước lại.</span>}
        {plan.lines.length === 0 && <span className="text-xs text-muted-foreground">Không có dòng nào ghi được.</span>}
        {message && <span role="status" className="text-destructive">{message}</span>}
      </div>
    </section>
  );
}
