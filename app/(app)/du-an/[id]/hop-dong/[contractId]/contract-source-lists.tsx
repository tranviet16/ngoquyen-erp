/**
 * Phần 3 "Ba danh sách": lấy hàng / lấy hóa đơn / chuyển tiền (NCC, đội) hoặc nghiệm thu / hóa đơn đã
 * xuất / đã nhận (CĐT), mỗi danh sách có dòng tổng, ghi nguồn và link "Sửa ở sổ gốc". Người không có
 * quyền xem sổ công nợ chỉ thấy các tổng.
 *
 * Mỗi danh sách khai báo cột (tiêu đề + kiểu) và truyền giá trị gốc của từng ô (chuỗi thập phân, ngày
 * `YYYY-MM-DD`) sang bảng client `SourceListTable`: sort chạy trên giá trị gốc, format chỉ lúc hiển thị.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { formatNumber } from "@/lib/utils/format";
import { MISSING_INVOICE_NO_LABEL } from "@/lib/du-an/contract-detail/invoice-grouping";
import type { ContractFigures } from "@/lib/du-an/contract-detail/types";
import { SourceListTable, type SourceColumn, type SourceRow } from "./contract-source-list-table";

interface ListProps {
  title: string;
  source: string;
  editHref: string;
  columns: SourceColumn[];
  rows: SourceRow[];
  total: ReactNode[];
  note?: ReactNode;
  emptyText: string;
}

function SourceList({ title, source, editHref, columns, rows, total, note, emptyText }: ListProps) {
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-medium">{title}</h4>
        <span className="text-xs text-muted-foreground">
          Nguồn: {source} · <Link className="underline" href={editHref}>Sửa ở sổ gốc →</Link>
        </span>
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      <SourceListTable columns={columns} rows={rows} total={total} emptyText={emptyText} />
    </div>
  );
}

const n = (v: string | null | undefined) => formatNumber(v ?? null);

const dateCol = (head: string): SourceColumn => ({ head, kind: "date" });
const textCol = (head: string): SourceColumn => ({ head, kind: "text" });
const numberCol = (head: string): SourceColumn => ({ head, kind: "number" });
const moneyCol = (head: string): SourceColumn => ({ head, kind: "currency" });

interface Props {
  projectId: number;
  figures: ContractFigures;
  ledgerDetailHidden: boolean;
}

export function ContractSourceLists({ projectId, figures, ledgerDetailHidden }: Props) {
  if (figures.partyKind === "cdt") {
    const c = figures.cdt;
    const base = `/du-an/${projectId}`;
    return (
      <section className="space-y-4">
        <h3 className="font-semibold">Nghiệm thu, hóa đơn, tiền nhận</h3>
        <SourceList
          title="Lũy kế nghiệm thu (gồm VAT)" source="tab Nghiệm thu" editHref={`${base}/nghiem-thu`} emptyText="Chưa có nghiệm thu có giá trị CĐT."
          columns={[dateCol("Ngày"), textCol("Đợt"), textCol("Hạng mục"), moneyCol("Giá trị CĐT")]}
          rows={c.lists.nghiemThu.map((r) => ({ key: r.id, cells: [r.acceptedAt, r.acceptanceBatch, r.checkItem, r.amount] }))}
          total={["Tổng", "", "", n(c.nghiemThu)]}
        />
        <SourceList
          title="Hóa đơn đã xuất" source="sổ hóa đơn xuất CĐT" editHref={`${base}/hop-dong/hoa-don-cdt`} emptyText="Chưa có hóa đơn xuất CĐT."
          columns={[dateCol("Ngày"), textCol("Ký hiệu"), textCol("Số HĐ"), moneyCol("Chưa VAT"), moneyCol("VAT"), moneyCol("Tổng")]}
          rows={c.lists.hoaDonXuat.map((r) => ({ key: r.id, cells: [r.invoiceDate, r.invoiceSymbol, r.invoiceNo, r.amountVnd, r.vatVnd, r.total] }))}
          total={["Tổng", "", "", "", "", n(c.hoaDonXuat)]}
        />
        <SourceList
          title="Đã nhận từ CĐT" source="tab Dòng tiền 3 bên (CĐT → công ty trừ công ty → CĐT)" editHref={`${base}/dong-tien-3-ben`} emptyText="Chưa có dòng tiền CĐT."
          columns={[dateCol("Ngày"), textCol("Bên trả"), textCol("Bên nhận"), moneyCol("Số tiền")]}
          rows={c.lists.daNhan.map((r) => ({ key: r.id, cells: [r.date, r.payerName, r.payeeName, r.signedAmount] }))}
          total={["Tổng", "", "", n(c.daNhan)]}
        />
      </section>
    );
  }

  const l = figures.ledger;
  const isNcc = figures.partyKind === "ncc";
  const editHref = isNcc ? "/cong-no-vt/nhap-lieu" : "/cong-no-nc/nhap-lieu";
  const source = isNcc ? "sổ công nợ vật tư" : "sổ công nợ nhân công";
  const t = l.totals;

  if (ledgerDetailHidden || !l.lists) {
    return (
      <section className="space-y-2">
        <h3 className="font-semibold">Lấy hàng, hóa đơn, chuyển tiền</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            ["Lũy kế lấy hàng (TT)", n(t.layHang)],
            ["Hóa đơn đã lấy", n(t.hoaDon)],
            ["Đã chuyển tiền (TT / HĐ)", `${n(t.chuyenTienTt)} / ${n(t.chuyenTienHd)}`],
          ].map(([label, shown]) => (
            <div key={label} className="rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="mt-1 font-semibold tabular-nums">{shown}</div>
            </div>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">Cần quyền xem Công nợ {isNcc ? "vật tư" : "nhân công"} để xem từng dòng.</p>
      </section>
    );
  }

  const lists = l.lists;
  return (
    <section className="space-y-4">
      <h3 className="font-semibold">Lấy hàng, hóa đơn, chuyển tiền</h3>
      <SourceList
        title="Lấy hàng" source={source} editHref={editHref} emptyText="Chưa có dòng lấy hàng."
        columns={[dateCol("Ngày"), textCol("Loại"), textCol("Nội dung"), numberCol("Số lượng"), moneyCol("Thành tiền (TT)")]}
        rows={lists.layHang.map((r) => ({ key: r.id, cells: [r.date, r.typeLabel, r.itemName ?? r.content, r.qty, r.amount] }))}
        total={["Tổng", `trong đó thuế HĐ: ${n(t.thueHd)}`, "", "", n(t.layHang)]}
      />
      <SourceList
        title="Lấy hóa đơn" source={source} editHref={editHref} emptyText="Chưa có hóa đơn."
        note={lists.hoaDonMissingNoCount > 0 ? `${lists.hoaDonMissingNoCount} dòng chưa ghi số HĐ.` : undefined}
        // Nhóm chưa ghi số HĐ hiện nhãn "Chưa ghi số HĐ" nhưng sort như ô trống (luôn cuối), không xen giữa các số HĐ.
        columns={[{ head: "Số HĐ", kind: "text", empty: MISSING_INVOICE_NO_LABEL }, dateCol("Ngày HĐ"), numberCol("Số dòng"), moneyCol("Giá trị HĐ")]}
        rows={lists.hoaDon.map((g) => ({ key: g.key, cells: [g.invoiceNo, g.invoiceDate, g.rows.length, g.total] }))}
        total={["Tổng", "", "", n(t.hoaDon)]}
      />
      <SourceList
        title="Chuyển tiền" source={source} editHref={editHref} emptyText="Chưa có lần chuyển tiền."
        columns={[dateCol("Ngày"), textCol("Loại"), textCol("Nội dung"), moneyCol("Theo TT"), moneyCol("Theo HĐ")]}
        rows={lists.chuyenTien.map((r) => ({ key: r.id, cells: [r.date, r.typeLabel, r.content, r.amountTt, r.amountHd] }))}
        total={["Tổng", "", "", n(t.chuyenTienTt), n(t.chuyenTienHd)]}
      />
    </section>
  );
}
