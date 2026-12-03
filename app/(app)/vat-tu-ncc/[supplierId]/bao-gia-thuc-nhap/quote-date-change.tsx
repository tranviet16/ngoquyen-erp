"use client";

/**
 * "Đổi ngày báo giá" của một chứng từ báo giá: chọn ngày → xem trước (dòng giá đổi ngày hiệu lực; phiếu ở mọi công
 * trình của NCC sẽ lấy giá báo giá này / chuyển sang giá báo khác — giá đã ghi trên phiếu không đổi; báo giá xen giữa
 * phải tick từng dòng) → xác nhận. Server kiểm quyền sửa và kiểm lại báo giá xen giữa dưới khóa NCC.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DateInput, isoToDmy } from "@/components/ui/date-input";
import { formatVND } from "@/lib/utils/format";
import { changeQuoteDateAction, previewQuoteDateChangeAction } from "@/lib/vat-tu-ncc/quote-document-date-actions";
import type { QuoteDateChangePreview, QuoteDateConflict } from "@/lib/vat-tu-ncc/quote-document-date-preview";

interface Props {
  supplierId: number;
  documentId: number;
  /** Ngày báo giá hiện tại (ISO). */
  currentDate: string;
}

function conflictText(c: QuoteDateConflict): string {
  const source = c.sourceDeliveryId !== null ? `báo giá tự tạo từ phiếu ngày #${c.sourceDeliveryId}` : `báo giá #${c.quoteId}`;
  return `${c.itemCode} ${c.itemName}: ${source}, từ ${isoToDmy(c.effectiveFrom)}, giá ${formatVND(Number(c.unitPrice))}.`;
}

export function QuoteDateChange({ supplierId, documentId, currentDate }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(currentDate);
  const [preview, setPreview] = useState<QuoteDateChangePreview | null>(null);
  const [acks, setAcks] = useState<ReadonlySet<string>>(new Set());
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        Đổi ngày báo giá
      </Button>
    );
  }

  const showPreview = (next: QuoteDateChangePreview | null) => {
    setPreview(next);
    // Dấu tick chỉ còn hiệu lực với báo giá xen giữa vẫn còn trong danh sách mới.
    setAcks((prev) => new Set(next ? next.conflicts.map((c) => c.key).filter((k) => prev.has(k)) : []));
  };
  const changeDate = (next: string) => {
    setDate(next);
    showPreview(null);
  };
  const toggle = (key: string, on: boolean) => setAcks((prev) => {
    const next = new Set(prev);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  });

  function loadPreview() {
    start(async () => {
      const res = await previewQuoteDateChangeAction(supplierId, documentId, date);
      if (!res.ok) {
        toast.error(`Không xem trước được: ${res.message}`);
        return;
      }
      showPreview(res.preview);
    });
  }

  function confirm() {
    if (!preview) return;
    start(async () => {
      const res = await changeQuoteDateAction(supplierId, documentId, preview.newDate, [...acks]);
      if (!res.ok) {
        toast.error(`Không đổi được ngày: ${res.message}`);
        return;
      }
      if (!res.applied) {
        toast.error("Báo giá xen giữa vừa thay đổi — chưa đổi gì; kiểm tra danh sách mới và tick xác nhận.");
        showPreview(res.preview);
        return;
      }
      toast.success(`Đã đổi ngày báo giá sang ${isoToDmy(preview.newDate)} (${res.changedQuotes} dòng giá).`);
      setOpen(false);
      showPreview(null);
      router.refresh();
    });
  }

  const unacked = preview ? preview.conflicts.filter((c) => !acks.has(c.key)).length : 0;
  return (
    <div className="space-y-2 rounded-md border bg-muted/30 p-3 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1">
          <span className="block text-muted-foreground">Ngày báo giá mới (ngày giá có hiệu lực)</span>
          <DateInput value={date} onChange={changeDate} aria-label="Ngày báo giá mới" />
        </label>
        <Button type="button" variant="outline" size="sm" onClick={loadPreview} disabled={pending || !date}>
          Xem trước
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => { setOpen(false); showPreview(null); }} disabled={pending}>
          Hủy
        </Button>
      </div>
      {preview && (
        <div className="space-y-2">
          <p>
            Đổi từ <strong>{isoToDmy(preview.currentDate)}</strong> sang <strong>{isoToDmy(preview.newDate)}</strong>:{" "}
            <strong>{preview.quoteRows}</strong> dòng giá ở trang Báo giá đổi ngày hiệu lực (không thêm dòng giá mới).
          </p>
          <ul className="list-disc space-y-0.5 pl-5">
            <li><strong>{preview.slipsToDocument}</strong> phiếu Vật tư ngày (mọi công trình của NCC) sẽ tra ra giá của báo giá này.</li>
            <li><strong>{preview.slipsToOther}</strong> phiếu sẽ tra ra giá của một báo giá khác, hoặc không còn giá báo.</li>
            {preview.slipsOtherProjects > 0 && <li>Trong đó <strong>{preview.slipsOtherProjects}</strong> phiếu ở công trình khác công trình của báo giá.</li>}
          </ul>
          <p className="text-muted-foreground">
            Giá đã ghi trên phiếu không đổi (phiếu chưa có giá: dùng nút «Điền giá theo báo giá» ở tab Vật tư ngày).
          </p>
          {preview.conflicts.length > 0 && (
            <fieldset className="space-y-1 rounded-md border border-amber-300 p-2">
              <legend className="px-1 font-medium text-amber-900 dark:text-amber-200">
                Báo giá xen giữa ngày cũ và ngày mới — sau khi đổi, chúng có thể thắng báo giá này (hoặc bị đè) ở các phiếu về sau
              </legend>
              {preview.conflicts.map((c) => (
                <label key={c.key} className="flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5" checked={acks.has(c.key)} onChange={(e) => toggle(c.key, e.target.checked)} />
                  <span>{conflictText(c)} Tôi đã kiểm, vẫn đổi ngày.</span>
                </label>
              ))}
            </fieldset>
          )}
          <Button type="button" size="sm" onClick={confirm} disabled={pending || unacked > 0}>
            Xác nhận đổi ngày
          </Button>
          {unacked > 0 && <span className="ml-2 text-muted-foreground">Cần tick {unacked} báo giá xen giữa.</span>}
        </div>
      )}
    </div>
  );
}
