/**
 * Kết quả AI tổng hợp cho test (số liệu bịa, không phải hóa đơn thật): 2 dòng hàng, thuế suất 10 %,
 * 1.000.000 + 2 × 250.000 = 1.500.000; VAT 150.000; tổng 1.650.000.
 */

import type { ExtractionLine, InvoiceExtraction } from "../extraction-schema";
import type { ReviewFacts } from "../invoice-db-checks";

export function line(over: Partial<ExtractionLine> = {}): ExtractionLine {
  return {
    itemName: "Xi măng PCB40", unit: "tấn", qtyText: "2", unitPriceText: "500.000", amountText: "1.000.000",
    vatRateText: "10%", vatAmountText: null, lineKind: "hang_hoa", ...over,
  };
}

export function extraction(over: Partial<InvoiceExtraction> = {}): InvoiceExtraction {
  return {
    isInvoice: true, invoiceCount: 1, currency: "VND", titleText: "HÓA ĐƠN GIÁ TRỊ GIA TĂNG",
    invoiceNature: "goc", adjustDirection: null, referencedInvoice: null,
    sellerName: "Công ty Mẫu A", sellerTaxCode: "0100000001", buyerName: "Công ty Mẫu B", buyerTaxCode: "0200000002",
    formNo: "1", symbol: "C26TAA", number: "00000123", dateText: "15/03/2026",
    lines: [line(), line({ itemName: "Cát vàng", unit: "m3", qtyText: "2", unitPriceText: "250.000", amountText: "500.000" })],
    subtotalText: "1.500.000", vatTotalText: "150.000", grandTotalText: "1.650.000", otherChargesText: null,
    amountInWords: "Một triệu sáu trăm năm mươi nghìn đồng", vatBreakdown: [], uncertain: [], ...over,
  };
}

export function facts(over: Partial<ReviewFacts> = {}): ReviewFacts {
  return {
    today: "2026-04-01",
    suppliers: [{ id: 1, name: "NCC 1", taxCode: "0100000001" }, { id: 2, name: "NCC 2", taxCode: null }],
    isAdmin: false, committedDuplicate: null, sameNumberLineCount: 0, sameNumberOtherSymbolCount: 0,
    replacedOriginalInBook: null, projectHasBookLines: true, ...over,
  };
}
