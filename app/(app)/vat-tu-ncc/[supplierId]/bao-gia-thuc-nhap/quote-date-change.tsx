"use client";

/**
 * "Đổi ngày báo giá" của một chứng từ báo giá: chọn ngày → xem trước (bao nhiêu dòng giá đổi ngày hiệu lực, bao nhiêu
 * phiếu ngày của cặp sẽ tra ra giá báo khác — giá đã ghi trên phiếu không đổi) → xác nhận. Server kiểm quyền sửa.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DateInput, isoToDmy } from "@/components/ui/date-input";
import {
  changeQuoteDateAction, previewQuoteDateChangeAction, type QuoteDateChangePreview,
} from "@/lib/vat-tu-ncc/quote-document-date-actions";

interface Props {
  supplierId: number;
  documentId: number;
  /** Ngày báo giá hiện tại (ISO). */
  currentDate: string;
}

export function QuoteDateChange({ supplierId, documentId, currentDate }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(currentDate);
  const [preview, setPreview] = useState<QuoteDateChangePreview | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        Đổi ngày báo giá
      </Button>
    );
  }

  const changeDate = (next: string) => {
    setDate(next);
    setPreview(null);
  };

  function loadPreview() {
    start(async () => {
      const res = await previewQuoteDateChangeAction(supplierId, documentId, date);
      if (!res.ok) {
        toast.error(`Không xem trước được: ${res.message}`);
        return;
      }
      setPreview(res.preview);
    });
  }

  function confirm() {
    if (!preview) return;
    start(async () => {
      const res = await changeQuoteDateAction(supplierId, documentId, preview.newDate);
      if (!res.ok) {
        toast.error(`Không đổi được ngày: ${res.message}`);
        return;
      }
      toast.success(`Đã đổi ngày báo giá sang ${isoToDmy(preview.newDate)} (${res.changedQuotes} dòng giá).`);
      setOpen(false);
      setPreview(null);
      router.refresh();
    });
  }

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
        <Button type="button" variant="ghost" size="sm" onClick={() => { setOpen(false); setPreview(null); }} disabled={pending}>
          Hủy
        </Button>
      </div>
      {preview && (
        <div className="space-y-2">
          <p>
            Đổi từ <strong>{isoToDmy(preview.currentDate)}</strong> sang <strong>{isoToDmy(preview.newDate)}</strong>:{" "}
            <strong>{preview.quoteRows}</strong> dòng giá ở trang Báo giá đổi ngày hiệu lực (không thêm dòng giá mới).{" "}
            <strong>{preview.affectedSlips}</strong> phiếu Vật tư ngày của công trình này sẽ tra ra giá báo khác sau khi đổi —
            giá đã ghi trên phiếu không đổi (phiếu chưa có giá: dùng nút «Điền giá theo báo giá» ở tab Vật tư ngày).
          </p>
          <Button type="button" size="sm" onClick={confirm} disabled={pending}>
            Xác nhận đổi ngày
          </Button>
        </div>
      )}
    </div>
  );
}
