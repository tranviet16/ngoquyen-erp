/**
 * Cột ghi được của một dòng hóa đơn từ dữ liệu nhập: kiểm bằng `invoiceLineSchema`, tính itemKey và tiền
 * phía server. Dùng chung cho nhập tay (`invoice-service.ts`) và ghi sổ từ PDF, để hai đường ghi ra cùng
 * một dạng dòng.
 *
 * Cố ý KHÔNG nằm trong file "use server": file đó chỉ được export hàm async. Chỉ chạy ở server (kéo theo
 * @prisma/client qua entry-schemas).
 */

import { dayFromIso, invoiceLineSchema, resolveInvoiceAmounts, type InvoiceLineInput } from "./entry-schemas";
import { itemKeyOf } from "./keys";

export function lineData(input: InvoiceLineInput) {
  const data = invoiceLineSchema.parse(input);
  const { amountVnd, vatVnd } = resolveInvoiceAmounts(data);
  return {
    projectId: data.projectId,
    supplierId: data.supplierId,
    fields: {
      invoiceNo: data.invoiceNo, invoiceDate: dayFromIso(data.invoiceDate),
      // Có ngày đọc được thì bỏ chữ ngày gốc của file (chỉ giữ khi ngày còn trống).
      ...(data.invoiceDate ? { invoiceDateText: null } : {}),
      itemName: data.itemName, unit: data.unit, itemKey: itemKeyOf(data.itemName, data.unit), qty: data.qty, unitPrice: data.unitPrice,
      amountVnd, vatPct: data.vatPct, vatVnd, note: data.note,
    },
  };
}
