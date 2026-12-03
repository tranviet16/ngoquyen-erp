"use client";

/**
 * Tab "Báo giá ↔ Thực nhập" của cặp NCC × công trình (chỉ xem). Bảng 1 — mỗi báo giá (mới nhất trước): từng dòng với
 * SL báo giá, đã nhập, còn thiếu, nhập vượt, phiếu khác ĐVT / ở công trình khác (không cộng) và trạng thái. Bảng 2 —
 * phiếu của cặp có vật tư không thuộc báo giá nào (thường là phiếu gán nhầm vật tư). Số viết kiểu Việt Nam.
 */

import Link from "next/link";
import { isoToDmy } from "@/components/ui/date-input";
import { cn } from "@/lib/utils";
import type { QuoteLineStatus, UnitQty } from "@/lib/vat-tu-ncc/quote-vs-delivery";
import type { QuoteDocumentView, QuoteVsDeliveryView } from "@/lib/vat-tu-ncc/quote-vs-delivery-service";
import { QuoteDateChange } from "./quote-date-change";

interface Props {
  supplierId: number;
  project: { id: number; code: string; name: string };
  view: QuoteVsDeliveryView;
  canEdit: boolean;
}

const QTY = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 4 });
const qty = (s: string | null) => (s === null ? "—" : QTY.format(Number(s)));
const unitQtys = (list: UnitQty[]) => (list.length === 0 ? "—" : list.map((u) => `${qty(u.qty)} ${u.unit}`).join("; "));

const STATUS: Record<QuoteLineStatus, { label: string; className: string }> = {
  chua_nhap: { label: "Chưa nhập", className: "bg-muted text-muted-foreground" },
  con_thieu: { label: "Còn thiếu", className: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
  du: { label: "Đủ", className: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" },
  nhap_vuot: { label: "Nhập vượt", className: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200" },
  khong_doc_duoc: { label: "Không đọc được SL", className: "border border-dashed text-muted-foreground" },
};
const TOTAL_ORDER: QuoteLineStatus[] = ["chua_nhap", "con_thieu", "du", "nhap_vuot", "khong_doc_duoc"];

const th = "px-2 py-1.5 font-medium";
const td = "px-2 py-1.5 align-top";

function StatusChip({ status }: { status: QuoteLineStatus }) {
  const s = STATUS[status];
  return <span className={cn("inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium", s.className)}>{s.label}</span>;
}

function DocumentTable({ doc, supplierId, canEdit }: { doc: QuoteDocumentView; supplierId: number; canEdit: boolean }) {
  return (
    <section className="space-y-2" aria-label={`Báo giá ngày ${isoToDmy(doc.quoteDate)}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="font-semibold">
          Báo giá ngày {isoToDmy(doc.quoteDate)}{doc.quoteNumber && <> · số {doc.quoteNumber}</>}
        </h3>
        {doc.inboxFileId !== null && (
          <Link href={`/hop-tep-ai/${doc.inboxFileId}`} className="text-sm text-primary hover:underline">Hộp tệp AI #{doc.inboxFileId}</Link>
        )}
        <span className="flex flex-wrap gap-1.5 text-xs">
          {TOTAL_ORDER.filter((s) => s !== "khong_doc_duoc" || doc.totals[s] > 0).map((s) => (
            <span key={s} className="text-muted-foreground">{STATUS[s].label}: <strong className="text-foreground">{doc.totals[s]}</strong></span>
          ))}
        </span>
        {canEdit && <span className="ml-auto"><QuoteDateChange supplierId={supplierId} documentId={doc.id} currentDate={doc.quoteDate} /></span>}
      </div>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className={th}>#</th>
              <th className={th}>Vật tư</th>
              <th className={th}>ĐVT</th>
              <th className={`${th} text-right`}>SL báo giá</th>
              <th className={`${th} text-right`}>Đã nhập</th>
              <th className={`${th} text-right`}>Còn thiếu</th>
              <th className={`${th} text-right`}>Nhập vượt</th>
              <th className={th}>Khác ĐVT (không cộng)</th>
              <th className={th}>Ở công trình khác (không cộng)</th>
              <th className={th}>Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            {doc.lines.map((l) => (
              <tr key={l.lineId} className="border-t">
                <td className={td}>{l.lineIndex + 1}</td>
                <td className={td}>
                  <div><span className="font-medium">{l.itemCode}</span> — {l.itemName}</div>
                  {l.printedName && l.printedName !== l.itemName && <div className="text-xs text-muted-foreground">In: {l.printedName}</div>}
                  {l.inOtherQuote && <div className="text-xs text-amber-800">vật tư có ở báo giá khác (không chia — mỗi báo giá tính đủ số đã nhập)</div>}
                </td>
                <td className={td}>
                  {l.unit}
                  {l.catalogUnitDiffers !== null && (
                    <div className="text-xs text-amber-800">
                      ĐVT báo giá «{l.unit}» khác danh mục «{l.catalogUnitDiffers}» — phiếu theo «{l.catalogUnitDiffers}» nằm ở cột Khác ĐVT (không quy đổi)
                    </div>
                  )}
                </td>
                <td className={`${td} text-right tabular-nums`}>{qty(l.quoted)}</td>
                <td className={`${td} text-right tabular-nums`}>{qty(l.delivered)}</td>
                <td className={`${td} text-right tabular-nums`}>{l.remaining === null || Number(l.remaining) === 0 ? "—" : qty(l.remaining)}</td>
                <td className={`${td} text-right tabular-nums`}>{qty(l.over)}</td>
                <td className={td}>{unitQtys(l.otherUnits)}</td>
                <td className={td}>{unitQtys(l.otherProjects)}</td>
                <td className={td}><StatusChip status={l.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function BaoGiaThucNhapClient({ supplierId, project, view, canEdit }: Props) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Báo giá ↔ Thực nhập</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Mỗi báo giá đã ghi cho công trình {project.code} là một đơn đặt hàng. Đã nhập = tổng SL phiếu Vật tư ngày của công
          trình này, cùng vật tư, cùng ĐVT, từ ngày báo giá. Phiếu khác ĐVT và phiếu ở công trình khác chỉ hiện để đối
          chiếu, không cộng. Phiếu phải gán đúng vật tư của báo giá (mã VTBG-… khi báo giá tạo vật tư mới) thì mới được so —
          phiếu gán vật tư khác hiện ở bảng cuối trang.
        </p>
      </div>

      {view.documents.length === 0 ? (
        <p className="rounded-md border px-3 py-4 text-sm text-muted-foreground">
          Công trình {project.code} — {project.name} chưa có báo giá nào của NCC này. Ghi báo giá từ{" "}
          <Link href="/hop-tep-ai" className="text-primary hover:underline">Hộp tệp AI</Link> (chọn công trình này khi xác nhận
          báo giá).
        </p>
      ) : (
        <>
          {view.documents.map((doc) => <DocumentTable key={doc.id} doc={doc} supplierId={supplierId} canEdit={canEdit} />)}

          <section className="space-y-2" aria-label="Đã nhập nhưng không có trong báo giá">
            <h3 className="font-semibold">Đã nhập nhưng không có trong báo giá</h3>
            <p className="text-sm text-muted-foreground">
              Phiếu Vật tư ngày của công trình này từ {view.since ? isoToDmy(view.since) : "—"} (ngày báo giá sớm nhất) có vật
              tư không thuộc dòng nào của các báo giá trên — kiểm lại vật tư đã gán ở tab Vật tư ngày.
            </p>
            {view.unquoted.length === 0 ? (
              <p className="rounded-md border px-3 py-3 text-sm text-muted-foreground">Không có phiếu nào ngoài báo giá.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full min-w-[700px] text-sm">
                  <thead className="bg-muted/50 text-left">
                    <tr>
                      <th className={th}>Vật tư</th>
                      <th className={th}>ĐVT</th>
                      <th className={`${th} text-right`}>SL</th>
                      <th className={`${th} text-right`}>Số phiếu</th>
                      <th className={th}>Từ ngày</th>
                      <th className={th}>Đến ngày</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.unquoted.map((u) => (
                      <tr key={`${u.itemId}|${u.unit}`} className="border-t">
                        <td className={td}><span className="font-medium">{u.itemCode}</span>{u.itemName && <> — {u.itemName}</>}</td>
                        <td className={td}>{u.unit}</td>
                        <td className={`${td} text-right tabular-nums`}>{qty(u.qty)}</td>
                        <td className={`${td} text-right tabular-nums`}>{u.count}</td>
                        <td className={td}>{isoToDmy(u.firstDate)}</td>
                        <td className={td}>{isoToDmy(u.lastDate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
