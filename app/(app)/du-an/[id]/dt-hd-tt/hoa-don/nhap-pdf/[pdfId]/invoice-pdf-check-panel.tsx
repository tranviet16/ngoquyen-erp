"use client";

/**
 * Bảng kết quả kiểm: nhóm Chặn / Cần xác nhận / Cảnh báo. Mục cần xác nhận có ô tick gắn với mã xác nhận (giá
 * trị đổi thì mã đổi, phải tick lại). Trùng (K12) có link tới Sổ hóa đơn đã lọc theo NCC và số HĐ; hóa đơn đã
 * ghi ở nơi khác (K11) có link khi người xem đọc được công trình kia.
 */

import { cn } from "@/lib/utils";
import type { CheckIssue, ReviewFacts } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-checks";
import { invoicePdfReviewHref } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-links";
import { hoaDonQuery, screenHref } from "@/lib/du-an/dt-hd-tt/screen-links";

interface Props {
  projectId: number;
  issues: CheckIssue[];
  acks: string[];
  onAck: (code: string, on: boolean) => void;
  facts: ReviewFacts;
  supplierId: number | null;
  invoiceNo: string;
  disabled: boolean;
}

const GROUPS = [
  { level: "block", title: "Chặn — phải sửa trước khi ghi", tone: "border-red-300 bg-red-50 dark:bg-red-500/10" },
  { level: "confirm", title: "Cần xác nhận", tone: "border-amber-300 bg-amber-50 dark:bg-amber-500/10" },
  { level: "warn", title: "Cảnh báo", tone: "border-sky-300 bg-sky-50 dark:bg-sky-500/10" },
] as const;

export function InvoicePdfCheckPanel({ projectId, issues, acks, onAck, facts, supplierId, invoiceNo, disabled }: Props) {
  if (issues.length === 0) {
    return <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm dark:bg-emerald-500/10">Qua hết các phép kiểm.</div>;
  }
  const extra = (i: CheckIssue) => {
    if (i.code === "K12" && supplierId !== null) {
      const href = screenHref(projectId, "hoa-don", { query: hoaDonQuery({ supplierId, invoiceNo }) });
      return <a href={href} target="_blank" rel="noopener" className="ml-1 underline-offset-2 hover:underline">Mở sổ đã lọc</a>;
    }
    const dup = facts.committedDuplicate;
    if (i.code === "K11" && dup?.canRead) {
      return <a href={invoicePdfReviewHref(dup.projectId, dup.pdfId)} target="_blank" rel="noopener" className="ml-1 underline-offset-2 hover:underline">Mở PDF đã ghi</a>;
    }
    return null;
  };

  return (
    <div className="space-y-2">
      {GROUPS.map((g) => {
        const items = issues.filter((i) => i.level === g.level);
        if (items.length === 0) return null;
        return (
          <div key={g.level} className={cn("rounded-lg border p-3 text-sm", g.tone)}>
            <div className="mb-1 font-medium">{g.title} ({items.length})</div>
            <ul className="space-y-1">
              {items.map((i, n) => (
                <li key={`${i.code}-${n}`} className="flex items-start gap-2">
                  {i.level === "confirm" && i.ackCode ? (
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      aria-label={`Xác nhận: ${i.message}`}
                      disabled={disabled}
                      checked={acks.includes(i.ackCode)}
                      onChange={(e) => onAck(i.ackCode!, e.target.checked)}
                    />
                  ) : (
                    <span className="mt-0.5 font-mono text-xs text-muted-foreground">{i.code}</span>
                  )}
                  <span>
                    {i.message}
                    {extra(i)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
