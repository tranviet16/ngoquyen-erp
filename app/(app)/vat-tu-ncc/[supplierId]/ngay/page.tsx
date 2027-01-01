import { notFound } from "next/navigation";
import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { listDeliveries } from "@/lib/vat-tu-ncc/delivery-service";
import { listPriceQuotes } from "@/lib/vat-tu-ncc/price-quote-service";
import { serializeDecimals } from "@/lib/serialize";
import { DeliveryGrid } from "@/components/vat-tu-ncc/delivery-grid";
import { QuotePriceFill } from "@/components/vat-tu-ncc/quote-price-fill";
import { loadAddedVatNotices } from "@/lib/cong-no-vt/supplier-invoice-taxes";
import { isModuleReleased } from "@/lib/acl/module-availability";
import { requireModuleAccess } from "@/lib/acl/guards";
import { canAccessEntitlement } from "@/lib/acl/effective";
import { parseProjectIdParam } from "@/components/vat-tu-ncc/pair-project-required";

interface Props {
  params: Promise<{ supplierId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export const dynamic = "force-dynamic";

export default async function NgayPage({ params, searchParams }: Props) {
  const { supplierId } = await params;
  const id = Number(supplierId);
  if (isNaN(id)) notFound();
  const { userId, role } = await requireModuleAccess("vat-tu-ncc", { minLevel: "read", scope: "module" });
  // Có `?projectId=` thì chỉ xem phiếu của cặp; không có thì mọi công trình của NCC.
  const projectId = parseProjectIdParam((await searchParams).projectId) ?? undefined;

  const [deliveries, items, projects, quotes, canCreate, canEdit, user, canReadLedger] = await Promise.all([
    listDeliveries(id, { projectId }),
    prisma.item.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" } }),
    prisma.project.findMany({ where: { deletedAt: null }, orderBy: { code: "asc" } }),
    listPriceQuotes(id),
    canAccessEntitlement(userId, "vat-tu-ncc", { minLevel: "create", scope: "module" }),
    canAccessEntitlement(userId, "vat-tu-ncc", { minLevel: "edit", scope: "module" }),
    prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } }),
    // Hóa đơn thuộc sổ công nợ: cùng điều kiện với tab Hóa đơn ở layout.
    canAccessEntitlement(userId, "cong-no-vt", { minLevel: "read", scope: "module" })
      .then((ok) => ok && (role === "admin" || isModuleReleased("cong-no-vt"))),
  ]);
  // Admin được xác nhận sửa phiếu trong kỳ đã ký / kỳ chuyển đổi; server kiểm lại khi lưu.
  const canOverrideLocked = canEdit && user?.role === "admin" && user.isActive === true;
  // `?projectId=` trỏ tới công trình không tồn tại / đã xoá → 404 thay vì khoá form vào công trình lỗi.
  if (projectId !== undefined && !projects.some((p) => p.id === projectId)) notFound();
  const addedVat = projectId !== undefined && canReadLedger ? await loadAddedVatNotices(prisma, id, projectId) : [];

  return (
    <Suspense>
      {/* Điền giá theo báo giá cho phiếu chưa có giá — theo cặp, quyền như sửa phiếu bằng tay. */}
      {projectId !== undefined && canEdit && (
        <div className="mb-3">
          <QuotePriceFill supplierId={id} projectId={projectId} />
        </div>
      )}
      <DeliveryGrid
        supplierId={id}
        initialData={serializeDecimals(deliveries)}
        items={serializeDecimals(items)}
        projects={serializeDecimals(projects)}
        quotes={serializeDecimals(quotes).map((q) => ({
          id: q.id,
          itemId: q.itemId,
          unitPrice: q.unitPrice as unknown as number,
          effectiveFrom: q.effectiveFrom,
        }))}
        canCreate={canCreate}
        canEdit={canEdit}
        canDelete={canEdit}
        canOverrideLocked={canOverrideLocked}
        lockedProjectId={projectId}
        addedVat={addedVat}
      />
    </Suspense>
  );
}
