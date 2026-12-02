/**
 * Dữ liệu tạo một dòng `ProjectAcceptance` từ input đã qua `acceptanceSchema`, dùng chung cho nhập tay
 * (`createAcceptance`) và Hộp tệp AI (ghi cả biên bản trong một transaction). Ngày dạng chuỗi thành `Date`,
 * ngày trống thành null; các trường tùy chọn khác giữ nguyên (undefined → Prisma ghi null).
 *
 * Không "use server": hàm thuần, không được lộ ra làm server action.
 */

import type { AcceptanceInput } from "./schemas";

export function acceptanceCreateData(data: AcceptanceInput) {
  return {
    projectId: data.projectId,
    categoryId: data.categoryId,
    checkItem: data.checkItem,
    planEnd: data.planEnd ? new Date(data.planEnd) : null,
    actualEnd: data.actualEnd ? new Date(data.actualEnd) : null,
    inspector: data.inspector,
    result: data.result,
    defectCount: data.defectCount,
    fixRequest: data.fixRequest,
    acceptedAt: data.acceptedAt ? new Date(data.acceptedAt) : null,
    amountCdtVnd: data.amountCdtVnd,
    amountInternalVnd: data.amountInternalVnd,
    acceptanceBatch: data.acceptanceBatch,
    note: data.note,
  };
}
