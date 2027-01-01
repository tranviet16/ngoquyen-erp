import { notFound } from "next/navigation";
import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { requireModuleAccess } from "@/lib/acl/guards";
import { canAccessEntitlement } from "@/lib/acl/effective";
import { listMaterialTransactions } from "@/lib/cong-no-vt/material-ledger-service";
import { pairBalanceAsOf, pairInvoiceBalanceAsOf } from "@/lib/vat-tu-ncc/supplier-balance";
import { toBusinessDateUtc } from "@/lib/ledger/business-date";
import { getMaterialCutoverDate } from "@/lib/vat-tu-ncc/pair-scope";
import { PairProjectRequired, parseProjectIdParam, requireActivePairProject } from "@/components/vat-tu-ncc/pair-project-required";
import { HoaDonClient, type InvoiceRow } from "./hoa-don-client";

interface Props {
  params: Promise<{ supplierId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export const dynamic = "force-dynamic";

const isoDay = (d: Date) => toBusinessDateUtc(d).toISOString().slice(0, 10);

/** Hóa đơn của một cặp NCC × công trình: mỗi hóa đơn làm tăng nợ hóa đơn, và nợ thực tế nếu cộng VAT. */
export default async function HoaDonPage({ params, searchParams }: Props) {
  const { supplierId } = await params;
  const id = Number(supplierId);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const { userId } = await requireModuleAccess("cong-no-vt", { minLevel: "read", scope: "module" });
  const projectId = parseProjectIdParam((await searchParams).projectId);
  if (projectId == null) return <PairProjectRequired supplierId={id} tab="hoa-don" />;
  const project = await requireActivePairProject(projectId);

  const today = toBusinessDateUtc(new Date());
  const [txResult, signedPeriods, cutoverDate, debtTt, debtHd, canCreate, canEdit, user] = await Promise.all([
    listMaterialTransactions({ partyId: id, projectId, transactionTypes: ["thue_hd"], pageSize: 500 }),
    prisma.supplierReconciliation.findMany({
      where: { supplierId: id, projectId, signedBySupplier: true, deletedAt: null },
      select: { periodFrom: true, periodTo: true },
    }),
    getMaterialCutoverDate(prisma),
    pairBalanceAsOf(id, projectId, today),
    pairInvoiceBalanceAsOf(id, projectId, today),
    canAccessEntitlement(userId, "cong-no-vt", { minLevel: "create", scope: "module" }),
    canAccessEntitlement(userId, "cong-no-vt", { minLevel: "edit", scope: "module" }),
    prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } }),
  ]);

  const rows: InvoiceRow[] = txResult.items.map((t) => {
    // Cùng điều kiện với server: ngày ghi sổ tới hết mốc chuyển đổi, hoặc trong kỳ đã ký của cặp.
    const day = toBusinessDateUtc(t.date).getTime();
    const cutoverLocked = cutoverDate != null && day <= cutoverDate.getTime();
    const signed = signedPeriods.some((p) => p.periodFrom.getTime() <= day && day <= p.periodTo.getTime());
    return {
      id: t.id,
      postingDate: isoDay(t.date),
      invoiceNo: t.invoiceNo,
      invoiceDate: t.invoiceDate ? isoDay(t.invoiceDate) : null,
      net: Number(t.amountHd),
      rate: Number(t.vatPctHd),
      vat: Number(t.vatHd),
      totalHd: Number(t.totalHd),
      amountTt: Number(t.totalTt),
      content: t.content,
      lockReason: cutoverLocked ? "cutover" : signed ? "signed" : null,
    };
  });

  return (
    <Suspense>
      <HoaDonClient
        supplierId={id}
        project={{ id: project.id, code: project.code, name: project.name }}
        today={isoDay(today)}
        rows={rows}
        debtTt={debtTt}
        debtHd={debtHd}
        canCreate={canCreate}
        canEdit={canEdit}
        canOverrideLocked={user?.role === "admin" && user.isActive === true}
      />
    </Suspense>
  );
}
