"use client";

/**
 * Lối vào "Nhập từ PDF" của Sổ hóa đơn: nút tới danh sách PDF (kèm số đang chờ), và link tới trang duyệt của
 * từng PDF đã ghi có dòng trong sổ (lưới không hiện được link trong ô, nên cột "Nguồn" chỉ ghi `PDF #id`).
 */

import Link from "next/link";
import { FileText } from "lucide-react";
import { invoicePdfListHref, invoicePdfReviewHref } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-links";

interface Props {
  projectId: number;
  canCreate: boolean;
  pending: number;
  /** Câu báo khi AI đọc đang tắt / chưa cấu hình (tải lên và nhập tay vẫn chạy). */
  aiNote: string | null;
  /** Id các PDF có dòng đang hiện trong sổ. */
  sourcePdfIds: number[];
}

const MAX_LINKS = 12;

export function HoaDonPdfLinks({ projectId, canCreate, pending, aiNote, sourcePdfIds }: Props) {
  const ids = [...new Set(sourcePdfIds)].sort((a, b) => b - a);
  if (!canCreate && ids.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {canCreate && (
        <Link
          href={invoicePdfListHref(projectId)}
          className="inline-flex items-center gap-1 rounded-md border px-3 py-1 font-medium hover:bg-muted"
          title={aiNote ?? undefined}
        >
          <FileText className="size-4" aria-hidden />
          Nhập từ PDF{pending > 0 ? ` (${pending} chờ duyệt)` : ""}
        </Link>
      )}
      {ids.length > 0 && (
        <span className="text-muted-foreground">
          Dòng ghi từ PDF:{" "}
          {ids.slice(0, MAX_LINKS).map((id, i) => (
            <span key={id}>
              {i > 0 && " · "}
              <a href={invoicePdfReviewHref(projectId, id)} target="_blank" rel="noopener" className="text-foreground underline-offset-2 hover:underline">
                PDF #{id}
              </a>
            </span>
          ))}
          {ids.length > MAX_LINKS && <> · <Link href={invoicePdfListHref(projectId)} className="hover:underline">xem tất cả</Link></>}
        </span>
      )}
    </div>
  );
}
