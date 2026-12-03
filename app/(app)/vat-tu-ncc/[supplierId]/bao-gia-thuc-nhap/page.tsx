import { notFound } from "next/navigation";
import { requireModuleAccess } from "@/lib/acl/guards";
import { canAccessEntitlement } from "@/lib/acl/effective";
import { getQuoteVsDelivery } from "@/lib/vat-tu-ncc/quote-vs-delivery-service";
import {
  PairProjectRequired,
  parseProjectIdParam,
  requireActivePairProject,
} from "@/components/vat-tu-ncc/pair-project-required";
import { BaoGiaThucNhapClient } from "./bao-gia-thuc-nhap-client";

interface Props {
  params: Promise<{ supplierId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export const dynamic = "force-dynamic";

/** So báo giá (đơn đặt hàng) với thực nhập của cặp NCC × công trình — chỉ xem; người có quyền sửa đổi được ngày báo giá. */
export default async function BaoGiaThucNhapPage({ params, searchParams }: Props) {
  const { supplierId } = await params;
  const id = Number(supplierId);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const { userId } = await requireModuleAccess("vat-tu-ncc", { minLevel: "read", scope: "module" });
  const projectId = parseProjectIdParam((await searchParams).projectId);
  if (projectId == null) return <PairProjectRequired supplierId={id} tab="bao-gia-thuc-nhap" />;
  const project = await requireActivePairProject(projectId);
  const [view, canEdit] = await Promise.all([
    getQuoteVsDelivery(id, projectId),
    canAccessEntitlement(userId, "vat-tu-ncc", { minLevel: "edit", scope: "module" }),
  ]);

  return (
    <BaoGiaThucNhapClient
      supplierId={id}
      project={{ id: project.id, code: project.code, name: project.name }}
      view={view}
      canEdit={canEdit}
    />
  );
}
