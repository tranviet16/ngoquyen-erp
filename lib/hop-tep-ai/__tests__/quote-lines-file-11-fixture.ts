/**
 * 18 dòng của một báo giá Excel thật (Hộp tệp AI tệp #11, đọc chỉ-đọc 2026-12-21; bỏ tên NCC): số kiểu Anh, in Đơn
 * giá, %CK, Thành tiền, T.Tiền SCK và "đã bao gồm VAT" nhưng không in thuế suất. Dòng 15 và 16 trùng nhau như in.
 * `FILE_11_PRE_VAT_8` là giá ghi ở VAT 8 % tính tay bằng số nguyên (ĐG × (100 − CK) ÷ 108, làm tròn nửa lên).
 */
import type { PriceQuoteExtractLine, PriceQuoteExtraction } from "../extract/price-quote-extract-schema";

const row = (
  name: string, unit: string, quantity: string, unitPrice: string, amount: string, discountPercent: string | null, amountAfterDiscount: string,
): PriceQuoteExtractLine => ({ name, unit, quantity, unitPrice, amount, discountPercent, amountAfterDiscount, note: null });

export const FILE_11_LINES: PriceQuoteExtractLine[] = [
  row("Nối góc 45 độ fun ĐK 60 PN8", "Cái", "50", "12,204", "610,200", "18", "500,364"),
  row("Nối góc 90 độ fun ĐK 60 PN8", "Cái", "50", "14,364", "718,200", "18", "588,924"),
  row("Ba chạc 45 độ CB fun ĐK 110-60 T10", "Cái", "70", "59,292", "4,150,440", "18", "3,403,361"),
  row("Đầu nối CB ĐK 125-110 PN6", "Cái", "14", "45,468", "636,552", "18", "521,973"),
  row("Đầu nối CB ĐK 48-42 PN10", "Cái", "14", "4,752", "66,528", "18", "54,553"),
  row("Ba chạc 45 độ fun ĐK 75 (T10)", "Cái", "120", "45,576", "5,469,120", "18", "4,484,678"),
  row("Đầu nối CB ĐK 75-60 PN8", "Cái", "90", "11,772", "1,059,480", "18", "868,774"),
  row("Ba chạc 45 độ fun ĐK 60 (T10)", "Cái", "120", "23,760", "2,851,200", "18", "2,337,984"),
  row("Đai ốc 60 (đai treo)", "Bộ", "295", "9,500", "2,802,500", null, "2,802,500"),
  row("Đầu nối thẳng fun ĐK 60 PN8", "Cái", "20", "8,316", "166,320", "18", "136,382"),
  row("Ba chạc 90 độ CB fun ĐK 110-60 PN6", "Cái", "10", "51,408", "514,080", "18", "421,546"),
  row("Nối thẳng PPR ĐK 50 (10c/1T)", "Cái", "30", "17,280", "518,400", "28", "373,248"),
  row("Đầu nối CB PPR ĐK 63-25", "Cái", "5", "27,540", "137,700", "28", "99,144"),
  row("Đầu nối CB PPR ĐK 50-25", "Cái", "10", "14,256", "142,560", "28", "102,643"),
  row("Đai ốc 48 (đai treo)", "Bộ", "50", "8,500", "425,000", null, "425,000"),
  row("Đai ốc 48 (đai treo)", "Bộ", "50", "8,500", "425,000", null, "425,000"),
  row("Ba chạc 45 độ CB fun ĐK 125-110 T10", "Cái", "70", "135,216", "9,465,120", "18", "7,761,398"),
  row("Bạc CB fun ĐK 110-60 PN10", "Cái", "70", "34,344", "2,404,080", "18", "1,971,346"),
];

/** TỔNG CỘNG in trên báo giá. */
export const FILE_11_TOTAL = "27,278,818";

export const FILE_11_PRE_VAT_8 = [
  9_266, 10_906, 45_018, 34_522, 3_608, 34_604, 8_938, 18_040, 8_796,
  6_314, 39_032, 11_520, 18_360, 9_504, 7_870, 7_870, 102_664, 26_076,
];

export function file11Extraction(): PriceQuoteExtraction {
  return {
    quoteDate: "15/12/2026", quoteNumber: null, supplierName: null, supplierTaxCode: null, vatIncluded: "yes", vatRate: null,
    total: FILE_11_TOTAL, lines: FILE_11_LINES, warnings: [],
  };
}
