/**
 * Bộ trường ghi xuống DB của một hợp đồng dự án (đủ mọi trường), dùng chung cho tab "Hợp đồng" và Hộp tệp AI
 * ("Lưu vào hồ sơ dự án"). Nhận client để chạy được trong transaction (`tx`).
 *
 * Khóa đối tác suy từ `partyKind`; loại khác hợp đồng kinh tế thì bộ ba đối tác về null. Gắn mới / đổi đối tác
 * cần đối tác còn hiệu lực; giữ nguyên đối tác đã bị xóa khỏi danh mục thì được. `partyName` trống → tên đối
 * tác (CĐT: `Project.ownerInvestor`).
 *
 * Cố ý KHÔNG nằm trong file "use server": hàm nội bộ, không được lộ thành server action.
 */

import type { prisma } from "@/lib/prisma";
import type { contractSchema } from "./schemas";

export type ParsedContract = ReturnType<typeof contractSchema.parse>;
export type CurrentParty = { supplierId: number | null; contractorId: number | null } | null;
export type ContractFieldsClient = Pick<typeof prisma, "supplier" | "contractor" | "project">;

function toDate(value: string | null | undefined): Date | null {
  return value ? new Date(value) : null;
}

function trimOrNull(value: string | null | undefined): string | null {
  const t = value?.trim();
  return t ? t : null;
}

export async function contractFields(client: ContractFieldsClient, data: ParsedContract, current: CurrentParty) {
  const partyKind = data.docType === "contract" ? (data.partyKind ?? null) : null;
  const supplierId = partyKind === "ncc" ? (data.supplierId ?? null) : null;
  const contractorId = partyKind === "doi_thi_cong" ? (data.contractorId ?? null) : null;
  let autoName: string | null = null;

  if (supplierId != null) {
    const s = await client.supplier.findUnique({ where: { id: supplierId }, select: { name: true, deletedAt: true } });
    if (!s) throw new Error("NCC không còn trong danh mục — tải lại trang.");
    if (s.deletedAt && supplierId !== current?.supplierId) {
      throw new Error(`NCC «${s.name}» đã bị xóa khỏi danh mục — chọn NCC khác.`);
    }
    autoName = s.name;
  }
  if (contractorId != null) {
    const c = await client.contractor.findUnique({ where: { id: contractorId }, select: { name: true, deletedAt: true } });
    if (!c) throw new Error("Đội thi công không còn trong danh mục — tải lại trang.");
    if (c.deletedAt && contractorId !== current?.contractorId) {
      throw new Error(`Đội «${c.name}» đã bị xóa khỏi danh mục — chọn đội khác.`);
    }
    autoName = c.name;
  }
  if (partyKind === "cdt") {
    const p = await client.project.findUnique({ where: { id: data.projectId }, select: { ownerInvestor: true } });
    autoName = trimOrNull(p?.ownerInvestor);
  }

  return {
    docName: data.docName,
    docType: data.docType,
    status: data.status,
    partyKind,
    supplierId,
    contractorId,
    partyName: partyKind !== null ? (autoName ?? trimOrNull(data.partyName)) : trimOrNull(data.partyName),
    valueVnd: data.valueVnd ?? null,
    valueTtVnd: data.docType === "contract" ? (data.valueTtVnd ?? null) : null,
    signedDate: toDate(data.signedDate),
    expiryDate: toDate(data.expiryDate),
    storage: trimOrNull(data.storage),
    note: trimOrNull(data.note),
  };
}
