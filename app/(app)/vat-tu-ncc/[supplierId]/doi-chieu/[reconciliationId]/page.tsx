import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import {
  getReconciliationMonthView,
  getReconciliationView,
  type ReconView,
} from "@/lib/vat-tu-ncc/reconciliation-derive-service";
import { PairProjectRequired, parseProjectIdParam } from "@/components/vat-tu-ncc/pair-project-required";
import { requireModuleAccess } from "@/lib/acl/guards";
import { canAccessEntitlement } from "@/lib/acl/effective";
import { formatDate, formatVND, formatNumber } from "@/lib/utils/format";
import { PrintButton } from "@/components/export-buttons";
import { ServerSortableTableHead } from "@/components/server-sortable-table-head";
import { stableSemanticSort, type SemanticKind } from "@/lib/table/semantic-compare";
import { nextSortState, toSortSelection, type SortSelection } from "@/lib/table/sort-state";
import { SignReconButton } from "./sign-button";

interface Props {
  params: Promise<{ supplierId: string; reconciliationId: string }>;
  searchParams: Promise<{ sort?: string; projectId?: string | string[]; from?: string; to?: string }>;
}

export const dynamic = "force-dynamic";

function AmountSortHead({ basePath, params, sort }: { basePath: string; params: URLSearchParams; sort: SortSelection }) {
  const active = sort.mode !== "default" && sort.col === "amount";
  const mode = active ? sort.mode : "default";
  const next = nextSortState("amount", sort);
  const nextParams = new URLSearchParams(params);
  if (next.mode === "default") nextParams.delete("sort");
  else nextParams.set("sort", `amount:${next.mode}`);
  const href = nextParams.size ? `${basePath}?${nextParams}` : basePath;
  const currentLabel = mode === "asc" ? "tăng dần" : mode === "desc" ? "giảm dần" : "mặc định";
  const nextLabel = next.mode === "asc" ? "tăng dần" : next.mode === "desc" ? "giảm dần" : "mặc định";

  return (
    <th colSpan={2} scope="col" aria-sort={mode === "asc" ? "ascending" : mode === "desc" ? "descending" : "none"} className="p-0">
      <Link
        href={href}
        aria-label={`Thành tiền: đang sắp xếp ${currentLabel}; chọn để sắp xếp ${nextLabel}`}
        className="flex min-h-11 items-center justify-end gap-1 px-2 py-2 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={mode === "default" ? "Thứ tự mặc định" : mode === "asc" ? "Tăng dần" : "Giảm dần"}
      >
        Thành tiền <span aria-hidden>{mode === "asc" ? "↑" : mode === "desc" ? "↓" : "↕"}</span>
      </Link>
    </th>
  );
}

export default async function ReconDetailPage({ params, searchParams }: Props) {
  const { supplierId, reconciliationId } = await params;
  const sid = Number(supplierId);
  const rid = Number(reconciliationId);
  if (!Number.isInteger(sid) || sid <= 0 || !Number.isInteger(rid) || rid <= 0) notFound();
  const { userId } = await requireModuleAccess("vat-tu-ncc", { minLevel: "read", scope: "module" });
  const sp = await searchParams;
  // Kỳ đối chiếu thuộc đúng một cặp NCC × công trình: thiếu công trình thì chọn trước (về danh sách
  // kỳ của công trình đã chọn — kỳ này chỉ mở được dưới đúng công trình của nó).
  const projectId = parseProjectIdParam(sp.projectId);
  if (projectId == null) return <PairProjectRequired supplierId={sid} tab="doi-chieu" />;

  // Kỳ phải thuộc đúng NCC (route) VÀ đúng công trình (query) — sai cặp thì 404, không lộ kỳ của cặp khác.
  const owned = await prisma.supplierReconciliation.findFirst({
    where: { id: rid, supplierId: sid, projectId, deletedAt: null },
    select: { id: true },
  });
  if (!owned) notFound();

  // `?from=&to=`: xem một tháng (27→26) của kỳ dài hơn một tháng — chỉ xem / in, không ký.
  const monthRange = typeof sp.from === "string" && typeof sp.to === "string" ? { from: sp.from, to: sp.to } : null;
  const [canEdit, view] = await Promise.all([
    canAccessEntitlement(userId, "vat-tu-ncc", { minLevel: "edit", scope: "module" }),
    monthRange
      ? getReconciliationMonthView(rid, monthRange.from, monthRange.to).catch(() => null)
      : getReconciliationView(rid),
  ]);
  if (!view || view.supplierId !== sid || view.projectId !== projectId) notFound();
  const isMonthView = view.parentPeriodLabel != null;

  const totalDebt = view.closing;
  // Hóa đơn không cộng VAT vào nợ thực tế thì không phải số của bảng này.
  const taxRows = view.taxRows.filter((r) => r.amount !== 0);
  const [sortCol, sortDir] = sp.sort?.split(":") ?? [];
  const layHangColumns: Record<string, {
    accessor: (row: ReconView["layHangRows"][number]) => unknown;
    kind: SemanticKind;
  }> = {
    date: { accessor: (row) => row.date, kind: "date" },
    itemLabel: { accessor: (row) => row.itemLabel, kind: "text" },
    qty: { accessor: (row) => row.qty, kind: "number" },
    projectLabel: { accessor: (row) => row.projectLabel, kind: "text" },
    unitPrice: { accessor: (row) => row.unitPrice, kind: "number" },
    amount: { accessor: (row) => row.amount, kind: "currency" },
  };
  // Own-key check: `?sort=constructor:asc` must not match an inherited Object member.
  const sort = (!view.signedBySupplier || isMonthView) && sortCol && Object.hasOwn(layHangColumns, sortCol) && (sortDir === "asc" || sortDir === "desc")
    ? toSortSelection(sortCol, sortDir)
    : { mode: "default" } as const;
  const activeColumn = sort.mode === "default" ? undefined : layHangColumns[sort.col];
  const layHangRows = activeColumn
    ? stableSemanticSort(view.layHangRows, activeColumn.accessor, sort.mode, activeColumn.kind)
    : [...view.layHangRows];
  // Link sắp xếp giữ `?projectId=` (mất thì trang hiện bộ chọn công trình) và tháng đang xem.
  const sortParams = new URLSearchParams({
    projectId: String(projectId),
    ...(isMonthView ? { from: view.periodFrom, to: view.periodTo } : {}),
  });
  // Bản đông cứng của kỳ đã ký không sắp xếp được; tháng tách từ kỳ dài tính từ sổ nên sắp được.
  const frozen = view.signedBySupplier && !isMonthView;

  return (
    <div className="space-y-4 print:text-black">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <Link href={`/vat-tu-ncc/${sid}/doi-chieu?projectId=${view.projectId}`} className="text-sm text-muted-foreground hover:underline">
          ← Danh sách kỳ
        </Link>
        <div className="flex items-center gap-2">
          {view.cutoverMarker && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              Kỳ chuyển đổi (khóa)
            </span>
          )}
          <PrintButton label="In bảng đối chiếu" />
          {canEdit && !view.signedBySupplier && !view.cutoverMarker && !isMonthView && <SignReconButton reconciliationId={rid} />}
        </div>
      </div>

      {isMonthView && (
        <p className="rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-800 print:hidden dark:border-sky-700 dark:bg-sky-900/30 dark:text-sky-300">
          Tháng {view.periodLabel} thuộc kỳ {view.parentPeriodLabel}
          {view.signedBySupplier ? " (đã ký)" : ""} — số liệu tính từ sổ công nợ cho riêng tháng này, chỉ để xem / in.
        </p>
      )}

      {view.cutoverMarker && (
        <p className="rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-700 print:hidden dark:border-slate-700 dark:bg-slate-900/30 dark:text-slate-300">
          Kỳ chuyển đổi từ Excel (ký khi import) — không gỡ ký, sửa hay xoá được. Chênh lệch ghi bút toán điều chỉnh ở kỳ sau.
        </p>
      )}

      {!view.signedBySupplier && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 print:hidden dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
          Kỳ chưa ký — số liệu bên dưới tính trực tiếp từ sổ công nợ vật tư và sẽ thay đổi nếu có ghi mới trong kỳ.
        </p>
      )}
      {view.signedBySupplier && !isMonthView && (
        <p className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800 print:hidden dark:border-green-700 dark:bg-green-900/30 dark:text-green-300">
          Đã ký ngày {view.signedDate ? formatDate(view.signedDate) : ""} — bản đông cứng, kỳ đã khóa ghi.
        </p>
      )}

      <div className="mx-auto max-w-4xl space-y-4">
        <div className="text-center space-y-1">
          <h1 className="text-xl font-bold uppercase">Bảng đối chiếu công nợ</h1>
          <p className="text-sm">
            Kỳ từ ngày {formatDate(view.periodFrom)} đến ngày {formatDate(view.periodTo)}
          </p>
        </div>

        <div className="text-sm space-y-1">
          <p><strong>Bên mua:</strong> {view.entityNames.length ? view.entityNames.join(", ") : "—"}</p>
          <p>
            <strong>Bên bán:</strong> {view.supplierName}
            {view.supplierTaxCode ? ` — MST: ${view.supplierTaxCode}` : ""}
            {view.supplierAddress ? ` — ${view.supplierAddress}` : ""}
          </p>
          {view.projectNames.length > 0 && (
            <p><strong>Công trình:</strong> {view.projectNames.join(" + ")}</p>
          )}
          {view.note && <p><strong>Ghi chú:</strong> {view.note}</p>}
        </div>

        <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-sm border-collapse [&_td]:border [&_th]:border [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:py-1">
          <tbody>
            <tr className="bg-muted/50 font-semibold">
              <td colSpan={7}>A. Dư nợ mang sang</td>
              <td className="text-right whitespace-nowrap">{formatVND(view.opening)}</td>
            </tr>
            <tr className="bg-muted/30 text-left">
              <th className="w-10">STT</th>
              {frozen ? <th>Ngày</th> : (
                <ServerSortableTableHead basePath={`/vat-tu-ncc/${sid}/doi-chieu/${rid}`} params={sortParams} column="date" label="Ngày" sort={sort} />
              )}
              {frozen ? <th>Tên vật tư</th> : (
                <ServerSortableTableHead basePath={`/vat-tu-ncc/${sid}/doi-chieu/${rid}`} params={sortParams} column="itemLabel" label="Tên vật tư" sort={sort} />
              )}
              {frozen ? <th className="text-right">KL</th> : (
                <ServerSortableTableHead basePath={`/vat-tu-ncc/${sid}/doi-chieu/${rid}`} params={sortParams} column="qty" label="KL" sort={sort} align="right" />
              )}
              {frozen ? <th>Công trình</th> : (
                <ServerSortableTableHead basePath={`/vat-tu-ncc/${sid}/doi-chieu/${rid}`} params={sortParams} column="projectLabel" label="Công trình" sort={sort} />
              )}
              {frozen ? <th className="text-right">Đơn giá</th> : (
                <ServerSortableTableHead basePath={`/vat-tu-ncc/${sid}/doi-chieu/${rid}`} params={sortParams} column="unitPrice" label="Đơn giá" sort={sort} align="right" />
              )}
              {frozen ? <th colSpan={2} className="text-right">Thành tiền</th> : (
                <AmountSortHead basePath={`/vat-tu-ncc/${sid}/doi-chieu/${rid}`} params={sortParams} sort={sort} />
              )}
            </tr>
            {layHangRows.map((r, i) => (
              <tr key={r.id}>
                <td className="text-center">{i + 1}</td>
                <td className="whitespace-nowrap">{formatDate(r.date)}</td>
                <td>{r.itemLabel}</td>
                <td className="text-right">{r.qty == null ? "—" : formatNumber(r.qty)}</td>
                <td>{r.projectLabel}</td>
                <td className="text-right whitespace-nowrap">{r.unitPrice == null ? "—" : formatNumber(r.unitPrice)}</td>
                <td colSpan={2} className="text-right whitespace-nowrap">{formatVND(r.amount)}</td>
              </tr>
            ))}
            {view.byProject.length > 1 &&
              view.byProject.map((s) => (
                <tr key={`p-${s.key}`} className="italic">
                  <td colSpan={6} className="text-right">Cộng {s.label}</td>
                  <td colSpan={2} className="text-right whitespace-nowrap">{formatVND(s.amount)}</td>
                </tr>
              ))}
            {view.byItem.length > 1 &&
              view.byItem.map((s) => (
                <tr key={`i-${s.key}`} className="italic text-muted-foreground print:text-black">
                  <td colSpan={3} className="text-right">Tổng {s.label}</td>
                  <td className="text-right">{s.qty == null ? "—" : formatNumber(s.qty)}</td>
                  <td colSpan={2}></td>
                  <td colSpan={2} className="text-right whitespace-nowrap">{formatVND(s.amount)}</td>
                </tr>
              ))}
            <tr className="bg-muted/50 font-semibold">
              <td colSpan={7}>B. Cộng phát sinh trong kỳ</td>
              <td className="text-right whitespace-nowrap">{formatVND(view.totalIn)}</td>
            </tr>
            {view.thanhToanRows.map((r) => (
              <tr key={r.id}>
                <td></td>
                <td className="whitespace-nowrap">{formatDate(r.date)}</td>
                <td colSpan={4}>{r.content ?? "Chuyển khoản"}</td>
                <td colSpan={2} className="text-right whitespace-nowrap">{formatVND(r.amount)}</td>
              </tr>
            ))}
            <tr className="bg-muted/50 font-semibold">
              <td colSpan={7}>C. Chuyển khoản trong kỳ</td>
              <td className="text-right whitespace-nowrap">{formatVND(view.totalPaid)}</td>
            </tr>
            {taxRows.length > 0 && (
              <>
                {taxRows.map((r) => (
                  <tr key={r.id}>
                    <td></td>
                    <td className="whitespace-nowrap">{formatDate(r.date)}</td>
                    <td colSpan={4}>
                      {r.content ?? "Thuế hoá đơn"}
                      {r.invoiceNo ? ` — HĐ ${r.invoiceNo}` : ""}
                      {r.invoiceDate ? ` ngày ${formatDate(r.invoiceDate)}` : ""}
                      {r.projectLabel ? ` (${r.projectLabel})` : ""}
                    </td>
                    <td colSpan={2} className="text-right whitespace-nowrap">{formatVND(r.amount)}</td>
                  </tr>
                ))}
                <tr className="bg-muted/50 font-semibold">
                  <td colSpan={7}>D. Thuế hoá đơn trong kỳ</td>
                  <td className="text-right whitespace-nowrap">{formatVND(view.totalTax)}</td>
                </tr>
              </>
            )}
            {view.adjustRows.length > 0 && (
              <>
                {view.adjustRows.map((r) => (
                  <tr key={r.id}>
                    <td></td>
                    <td className="whitespace-nowrap">{formatDate(r.date)}</td>
                    <td colSpan={4}>{r.content ?? "Điều chỉnh"}</td>
                    <td colSpan={2} className="text-right whitespace-nowrap">{formatVND(r.amount)}</td>
                  </tr>
                ))}
                <tr className="bg-muted/50 font-semibold">
                  <td colSpan={7}>Điều chỉnh trong kỳ</td>
                  <td className="text-right whitespace-nowrap">{formatVND(view.totalAdjust)}</td>
                </tr>
              </>
            )}
            <tr className="bg-muted font-bold">
              <td colSpan={7}>Tổng nợ (A + B − C{taxRows.length > 0 ? " + D" : ""}{view.adjustRows.length > 0 ? " ± Điều chỉnh" : ""})</td>
              <td className="text-right whitespace-nowrap">{formatVND(totalDebt)}</td>
            </tr>
          </tbody>
        </table>
        </div>

        <p className="text-sm">
          Đề nghị quý Nhà cung cấp kiểm tra, đối chiếu và ký xác nhận số liệu trên. Mọi chênh lệch
          vui lòng phản hồi trong vòng 05 ngày kể từ ngày nhận bảng đối chiếu.
        </p>

        <div className="grid grid-cols-3 gap-4 pt-6 text-center text-sm">
          <div>
            <p className="font-semibold">Cán bộ vật tư</p>
            <p className="text-muted-foreground print:text-black">(Ký, ghi rõ họ tên)</p>
            <div className="h-20" />
          </div>
          <div>
            <p className="font-semibold">Kế toán phụ trách</p>
            <p className="text-muted-foreground print:text-black">(Ký, ghi rõ họ tên)</p>
            <div className="h-20" />
          </div>
          <div>
            <p className="font-semibold">Đại diện Nhà cung cấp</p>
            <p className="text-muted-foreground print:text-black">(Ký, ghi rõ họ tên)</p>
            <div className="h-20" />
          </div>
        </div>
      </div>
    </div>
  );
}
