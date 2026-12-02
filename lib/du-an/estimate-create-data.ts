/**
 * Dữ liệu tạo một dòng `ProjectEstimate` từ input đã qua `estimateSchema`, dùng chung cho nhập tay
 * (`createEstimate`) và Hộp tệp AI (ghi cả dự toán trong một transaction). Thành tiền do server tính
 * (`qty × unitPrice` bằng Decimal), không nhận từ client.
 *
 * Không "use server": hàm thuần, không được lộ ra làm server action.
 */

import { Prisma } from "@prisma/client";
import type { EstimateInput } from "./schemas";

export function estimateCreateData(data: EstimateInput) {
  return {
    projectId: data.projectId,
    categoryId: data.categoryId,
    itemCode: data.itemCode,
    itemName: data.itemName,
    unit: data.unit,
    qty: data.qty,
    unitPrice: data.unitPrice,
    totalVnd: new Prisma.Decimal(data.qty).mul(new Prisma.Decimal(data.unitPrice)),
    note: data.note,
  };
}
