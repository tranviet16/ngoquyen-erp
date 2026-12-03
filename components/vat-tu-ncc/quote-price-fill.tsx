"use client";

/**
 * Nút "Điền giá theo báo giá" ở tab Vật tư ngày của một cặp NCC × công trình: điền đơn giá cho phiếu CHƯA CÓ giá theo
 * báo giá hiệu lực tại ngày phiếu (tùy chọn khoảng ngày). Hai bước: xem trước (phiếu sẽ điền, tổng tiền, phiếu bỏ qua
 * kèm lý do) rồi điền đúng các dòng đã xem — server tính lại dưới khóa NCC, danh sách / giá khác bản xem trước thì
 * không ghi gì và trả bản mới. Không bao giờ ghi đè giá đã có. Sau khi điền hiện các phiếu đã điền.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DateInput, isoToDmy } from "@/components/ui/date-input";
import { formatVND } from "@/lib/utils/format";
import { applyQuoteFillAction, previewQuoteFillAction } from "@/lib/vat-tu-ncc/delivery-actions";
import type { QuoteFillPlan, QuoteFillRange } from "@/lib/vat-tu-ncc/delivery-quote-fill";

const QTY = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 4 });
/** Số dòng liệt kê tối đa (cặp production có vài chục phiếu chờ giá). */
const MAX_LISTED = 500;

interface Props {
  supplierId: number;
  projectId: number;
}

function RowList({ plan }: { plan: QuoteFillPlan }) {
  return (
    <ul className="max-h-96 list-disc space-y-0.5 overflow-y-auto pl-5">
      {plan.rows.slice(0, MAX_LISTED).map((r) => (
        <li key={r.deliveryId}>
          Phiếu #{r.deliveryId} ngày {isoToDmy(r.date)} — {r.itemCode} {r.itemName}: {QTY.format(Number(r.qty))} {r.unit} ×{" "}
          {formatVND(Number(r.unitPrice))} (báo giá từ {isoToDmy(r.quoteEffectiveFrom)}) = {formatVND(Number(r.totalAmount))}
        </li>
      ))}
      {plan.rows.length > MAX_LISTED && <li>… và {plan.rows.length - MAX_LISTED} phiếu khác</li>}
    </ul>
  );
}

function SkippedList({ plan }: { plan: QuoteFillPlan }) {
  if (plan.skipped.length === 0) return null;
  return (
    <div className="space-y-1">
      <p className="font-medium">{plan.skipped.length} phiếu bỏ qua (giữ nguyên, không có giá):</p>
      <ul className="max-h-96 list-disc space-y-0.5 overflow-y-auto pl-5">
        {plan.skipped.slice(0, MAX_LISTED).map((s) => (
          <li key={s.deliveryId}>
            Phiếu #{s.deliveryId} ngày {isoToDmy(s.date)} — {s.itemCode} {s.itemName}, {QTY.format(Number(s.qty))} {s.unit}: {s.detail}
          </li>
        ))}
        {plan.skipped.length > MAX_LISTED && <li>… và {plan.skipped.length - MAX_LISTED} phiếu khác</li>}
      </ul>
    </div>
  );
}

export function QuotePriceFill({ supplierId, projectId }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // Bản xem trước cùng khoảng ngày đã dùng để tính — nút điền gửi lại đúng khoảng ngày và các dòng này.
  const [preview, setPreview] = useState<{ plan: QuoteFillPlan; range: QuoteFillRange } | null>(null);
  const [done, setDone] = useState<QuoteFillPlan | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        Điền giá theo báo giá
      </Button>
    );
  }

  const changeRange = (set: (v: string) => void) => (v: string) => {
    set(v);
    setPreview(null);
  };
  const close = () => {
    setOpen(false);
    setPreview(null);
    setDone(null);
  };

  function loadPreview() {
    const range: QuoteFillRange = { ...(from ? { from } : {}), ...(to ? { to } : {}) };
    start(async () => {
      const res = await previewQuoteFillAction(supplierId, projectId, range);
      if (!res.ok) {
        toast.error(`Không xem trước được: ${res.message}`);
        return;
      }
      setDone(null);
      setPreview({ plan: res.plan, range });
    });
  }

  function apply() {
    if (!preview) return;
    const expected = preview.plan.rows.map((r) => ({ deliveryId: r.deliveryId, unitPrice: r.unitPrice }));
    start(async () => {
      const res = await applyQuoteFillAction(supplierId, projectId, preview.range, expected);
      if (!res.ok) {
        toast.error(`Không điền được giá: ${res.message}`);
        return;
      }
      const r = res.result;
      if (!r.applied) {
        toast.error(r.message);
        setPreview({ plan: r.plan, range: preview.range });
        return;
      }
      toast.success(`Đã điền giá cho ${r.filled} phiếu, tổng ${formatVND(Number(r.totalAmount))}${r.skipped.length > 0 ? `; ${r.skipped.length} phiếu bỏ qua` : ""}.`);
      setPreview(null);
      setDone(r);
      router.refresh();
    });
  }

  const plan = preview?.plan ?? null;
  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3 text-sm">
      <div>
        <p className="font-medium">Điền giá theo báo giá</p>
        <p className="text-muted-foreground">
          Điền đơn giá cho phiếu <strong>chưa có giá</strong> của công trình này theo báo giá hiệu lực tại ngày phiếu
          (tab Báo giá), rồi đưa phiếu vào công nợ như khi nhập giá bằng tay. Chỉ điền đúng các phiếu và giá đã xem trước;
          phiếu đã có giá không bao giờ bị đổi. Phiếu trong kỳ đã ký, khác ĐVT danh mục, hoặc chưa có báo giá ở ngày đó
          được bỏ qua.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1">
          <span className="block text-muted-foreground">Từ ngày (không bắt buộc)</span>
          <DateInput value={from} onChange={changeRange(setFrom)} aria-label="Từ ngày" />
        </label>
        <label className="space-y-1">
          <span className="block text-muted-foreground">Đến ngày (không bắt buộc)</span>
          <DateInput value={to} onChange={changeRange(setTo)} aria-label="Đến ngày" />
        </label>
        <Button type="button" variant="outline" size="sm" onClick={loadPreview} disabled={pending}>
          Xem trước
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={close} disabled={pending}>
          Đóng
        </Button>
      </div>
      {done && (
        <div className="space-y-2">
          <p role="status" className="text-emerald-700">
            Đã điền giá cho <strong>{done.rows.length}</strong> phiếu, tổng <strong>{formatVND(Number(done.totalAmount))}</strong>:
          </p>
          {done.rows.length > 0 && <RowList plan={done} />}
          <SkippedList plan={done} />
        </div>
      )}
      {plan && (
        <div className="space-y-2">
          {plan.rows.length === 0 ? (
            <p>Không có phiếu nào điền được giá.</p>
          ) : (
            <>
              <p>
                <strong>{plan.rows.length}</strong> phiếu sẽ được điền giá, tổng <strong>{formatVND(Number(plan.totalAmount))}</strong>:
              </p>
              <RowList plan={plan} />
              <Button type="button" size="sm" onClick={apply} disabled={pending}>
                Điền giá cho {plan.rows.length} phiếu
              </Button>
            </>
          )}
          <SkippedList plan={plan} />
        </div>
      )}
    </div>
  );
}
