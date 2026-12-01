"use client";

/**
 * Danh sách PDF hóa đơn của công trình. Mặc định lọc "Còn chờ" (chưa ghi, chưa bỏ). Hành động: Đọc / Đọc lại
 * (chỉ chủ, ẩn khi hết lượt), Duyệt (tab mới — PDF và trang duyệt đặt cạnh nhau), Bỏ (kể cả dòng đang chờ máy
 * đọc — việc bị rút khỏi hàng đợi — và dòng đọc kẹt: không còn việc và quá 10 phút).
 */

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { discardInvoicePdf, extractInvoicePdf } from "@/lib/du-an/dt-hd-tt/invoice-pdf-service";
import type { InvoicePdfListRow } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-queries";
import { invoicePdfFileHref, invoicePdfReviewHref } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-links";
import { screenHref } from "@/lib/du-an/dt-hd-tt/screen-links";

const MAX_ATTEMPTS = 3;
const OPEN = new Set(["pending", "extracting", "extracted"]);

function statusOf(r: InvoicePdfListRow): [string, StatusTone] {
  if (r.status === "pending") return r.extractError ? ["Lỗi đọc", "danger"] : ["Chờ đọc", "neutral"];
  if (r.status === "extracting") {
    if (r.waitingWorker) return ["Đang chờ máy đọc", "info"];
    return r.stale ? ["Đang đọc (kẹt)", "warning"] : ["Đang đọc", "info"];
  }
  if (r.status === "extracted") return ["Chờ duyệt", "warning"];
  if (r.status === "committed") return ["Đã ghi", "success"];
  return ["Đã bỏ", "neutral"];
}

const dmy = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { timeZone: "Asia/Bangkok" });

interface Props {
  projectId: number;
  rows: InvoicePdfListRow[];
  canCreate: boolean;
  /** Người đang xem là chủ và AI đang bật. */
  canRead: boolean;
}

export function InvoicePdfList({ projectId, rows, canCreate, canRead }: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const shown = onlyOpen ? rows.filter((r) => OPEN.has(r.status)) : rows;

  async function act(id: number, run: () => Promise<{ ok: boolean; message?: string; extracted?: boolean; queued?: boolean }>, done: string) {
    setBusy(id);
    try {
      const res = await run();
      if (!res.ok) toast.error(res.message);
      else if (res.queued) toast.success("Đã xếp cho máy đọc — kết quả tự hiện khi đọc xong");
      else if (res.extracted === false) toast.error(res.message ?? "AI chưa đọc được");
      else toast.success(done);
    } finally {
      setBusy(null);
      startTransition(() => router.refresh());
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
          Chỉ hiện PDF còn chờ
        </label>
        <span className="text-muted-foreground">{shown.length} / {rows.length} PDF</span>
        <Link href={screenHref(projectId, "hoa-don")} className="ml-auto hover:underline">← Về Sổ hóa đơn</Link>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Tệp</TableHead>
            <TableHead>Trạng thái</TableHead>
            <TableHead>Hóa đơn (AI đọc)</TableHead>
            <TableHead>Ngày tải</TableHead>
            <TableHead>Lượt đọc</TableHead>
            <TableHead className="text-right">Hành động</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.length === 0 && (
            <TableRow>
              <TableCell colSpan={7} className="text-center text-muted-foreground">Không có PDF nào.</TableCell>
            </TableRow>
          )}
          {shown.map((r) => {
            const [label, tone] = statusOf(r);
            const canReadRow = canRead && (r.status === "pending" || (r.status === "extracting" && r.stale)) && r.extractAttempts < MAX_ATTEMPTS;
            const canDiscard = canCreate && (r.status === "pending" || r.status === "extracted" || (r.status === "extracting" && (r.stale || r.waitingWorker)));
            return (
              <TableRow key={r.id}>
                <TableCell>{r.id}</TableCell>
                <TableCell>
                  <a href={invoicePdfFileHref(projectId, r.id)} target="_blank" rel="noopener" className="hover:underline">{r.filename}</a>
                </TableCell>
                <TableCell>
                  <StatusBadge label={label} tone={tone} />
                  {r.status === "pending" && r.extractError && <div className="mt-1 text-xs text-muted-foreground">{r.extractError}</div>}
                </TableCell>
                <TableCell className="text-sm">
                  {r.invoiceNo ? `Số ${r.invoiceNo}` : "—"}
                  {r.sellerName && <div className="text-xs text-muted-foreground">{r.sellerName}</div>}
                </TableCell>
                <TableCell>{dmy(r.createdAt)}</TableCell>
                <TableCell>{r.extractAttempts} / {MAX_ATTEMPTS}</TableCell>
                <TableCell className="space-x-1 text-right whitespace-nowrap">
                  {canReadRow && (
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => act(r.id, () => extractInvoicePdf(r.id, projectId), "AI đã đọc xong")}>
                      {busy === r.id ? "Đang đọc…" : r.extractAttempts > 0 ? "Đọc lại" : "Đọc"}
                    </Button>
                  )}
                  {(r.status === "extracted" || r.status === "committed") && (
                    <a href={invoicePdfReviewHref(projectId, r.id)} target="_blank" rel="noopener" className="inline-flex h-7 items-center rounded-md border px-2.5 text-[0.8rem] hover:bg-muted">
                      {r.status === "committed" ? "Xem" : "Duyệt"}
                    </a>
                  )}
                  {canDiscard && (
                    <Button
                      size="sm" variant="ghost" disabled={busy !== null}
                      onClick={() => {
                        const note = r.waitingWorker ? " Việc đang chờ máy đọc sẽ bị rút." : "";
                        if (window.confirm(`Bỏ PDF #${r.id}?${note} Tệp vẫn được giữ, không ghi gì vào sổ.`)) void act(r.id, () => discardInvoicePdf(r.id, projectId), "Đã bỏ PDF");
                      }}
                    >
                      Bỏ
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
