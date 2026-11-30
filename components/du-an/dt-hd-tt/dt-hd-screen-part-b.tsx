"use client";

/**
 * Phần B của màn DT-HĐ: hóa đơn chưa nằm trong dự toán, tách hai danh sách theo `outsideReason`
 *   - "Chưa gán": mỗi dòng có link "Gán ở Ánh xạ" mở ĐÚNG khóa tên|ĐVT mà engine đã xếp xuống Phần B
 *     (`anh-xa?tab=hd&key=…`, builder của screen-links). Khóa đọc ở trang theo id dòng HĐ;
 *   - "Ngoài DT": đã quyết định nằm ngoài dự toán, chỉ xem.
 * Số tiền duy nhất ở mức Phần B là `partBTotal` của báo cáo; từng dòng hiện số tiền của chính nó.
 * Hai danh sách thu gọn mặc định để trang mở ra ngắn. Mỗi danh sách sort phẳng ba trạng thái theo từng cột
 * (giá trị gốc: SL và tiền là số, số HĐ trống xếp cuối); cột link "Gán ở Ánh xạ" không sort.
 */

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { SortableTableHead } from "@/components/sortable-table/sortable-table-head";
import { useSortableRows, type SortableColumn } from "@/components/sortable-table/use-sortable-rows";
import type { DtHdInvoiceRow, DtHdReport } from "@/lib/du-an/dt-hd-tt/dt-hd-report";
import { splitPartB } from "@/lib/du-an/dt-hd-tt/dt-hd-screen-model";
import { anhXaQuery, screenHref } from "@/lib/du-an/dt-hd-tt/screen-links";
import { CollapsibleSection, money, moneyOrZero, qty, TD, TD_NUM, TH, TH_SORT } from "./report-bits";

/** Cột của hai danh sách Phần B, theo thứ tự hiện; khóa là khóa sort. */
const COLUMNS: readonly { id: string; label: string; sort: SortableColumn<DtHdInvoiceRow> }[] = [
  { id: "supplierName", label: "NCC", sort: { accessor: (i) => i.supplierName, kind: "text" } },
  { id: "invoiceNo", label: "Số HĐ", sort: { accessor: (i) => i.invoiceNo, kind: "text" } },
  { id: "itemName", label: "Tên hàng", sort: { accessor: (i) => i.itemName, kind: "text" } },
  { id: "unit", label: "ĐVT", sort: { accessor: (i) => i.unit, kind: "text" } },
  { id: "qty", label: "SL", sort: { accessor: (i) => i.qty, kind: "number" } },
  { id: "amount", label: "Số tiền chưa VAT", sort: { accessor: (i) => i.amount, kind: "currency" } },
];

export const PART_B_SORT_COLUMNS: Readonly<Record<string, SortableColumn<DtHdInvoiceRow>>> = Object.fromEntries(COLUMNS.map((c) => [c.id, c.sort]));

function LinesTable({ lines, link }: { lines: DtHdInvoiceRow[]; link?: (i: DtHdInvoiceRow) => string | null }) {
  const { sort, sortedRows, toggleSort } = useSortableRows(lines, PART_B_SORT_COLUMNS);
  return (
    <table className="w-full border-collapse text-xs">
      <thead>
        <tr>
          {COLUMNS.map((c) => (
            <SortableTableHead key={c.id} column={c.id} label={c.label} sort={sort} onToggle={toggleSort} className={TH_SORT} />
          ))}
          {link && <th className={TH} />}
        </tr>
      </thead>
      <tbody>
        {sortedRows.map((i) => {
          const href = link?.(i) ?? null;
          return (
            <tr key={i.invoiceLineId} data-part-b-line={i.outsideReason ?? ""}>
              <td className={TD}>{i.supplierName}</td>
              <td className={TD}>{i.invoiceNo || "—"}</td>
              <td className={TD}>{i.itemName}</td>
              <td className={TD}>{i.unit}</td>
              <td className={TD_NUM}>{qty(i.qty)}</td>
              <td className={TD_NUM}>{money(i.amount)}</td>
              {link && (
                <td className={TD}>
                  {href && (
                    <Link href={href} data-part-b-link="" className="inline-flex items-center gap-0.5 whitespace-nowrap text-primary hover:underline">
                      Gán ở Ánh xạ
                      <ChevronRight className="size-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function DtHdScreenPartB({
  projectId,
  report,
  partBKeys,
}: {
  projectId: number;
  report: Pick<DtHdReport, "partB" | "partBTotal">;
  /** Khóa tên|ĐVT đang lưu của từng dòng HĐ "Chưa gán", theo id dòng. */
  partBKeys: Readonly<Record<number, string>>;
}) {
  const { chuaGan, ngoaiDt } = splitPartB(report);
  const anhXaHref = (i: DtHdInvoiceRow): string | null => {
    const key = partBKeys[i.invoiceLineId];
    return key ? screenHref(projectId, "anh-xa", { query: anhXaQuery({ tab: "hd", key }) }) : null;
  };
  return (
    <section className="space-y-2" data-dt-hd-part-b={`${chuaGan.length}/${ngoaiDt.length}`}>
      <h3 className="text-sm font-semibold">
        B. Hóa đơn ngoài dự toán / chưa gán dòng dự toán
        <span className="font-normal text-muted-foreground"> · Cộng Phần B (chưa VAT) </span>
        <span className="tabular-nums">{moneyOrZero(report.partBTotal)}</span>
      </h3>
      {chuaGan.length + ngoaiDt.length === 0 ? (
        <p className="text-xs text-muted-foreground">Không có.</p>
      ) : (
        <>
          {chuaGan.length > 0 && (
            <CollapsibleSection title="Chưa gán" summary={`${chuaGan.length} dòng · bấm "Gán ở Ánh xạ" để mở đúng khóa của dòng`}>
              <LinesTable lines={chuaGan} link={anhXaHref} />
            </CollapsibleSection>
          )}
          {ngoaiDt.length > 0 && (
            <CollapsibleSection title="Ngoài DT" summary={`${ngoaiDt.length} dòng · đã quyết định nằm ngoài dự toán`}>
              <LinesTable lines={ngoaiDt} />
            </CollapsibleSection>
          )}
        </>
      )}
    </section>
  );
}
