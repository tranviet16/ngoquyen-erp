/**
 * Phép kiểm cần dữ liệu DB (K10–K13, K15, K19, gắn MST). Hàm thuần: server đọc dữ liệu (dưới khóa khi ghi
 * sổ) rồi đưa vào `ReviewFacts`; client dùng bản facts lúc mở trang để hiện trước, server kiểm lại lúc ghi.
 */

import type { CheckIssue } from "./invoice-arithmetic-checks";
import type { ConfirmedKind } from "./draft-types";
import { canonicalTaxCode } from "./invoice-key";
import { isChoiceAllowed, matchSupplierByMst, supplierMst, type SupplierLite } from "./supplier-match";

export interface ReviewFacts {
  /** Ngày hôm nay ISO theo giờ Việt Nam. */
  today: string;
  /** NCC đang hoạt động (id, tên, MST). */
  suppliers: SupplierLite[];
  isAdmin: boolean;
  /**
   * K11: hóa đơn cùng khóa chuẩn đã ghi (bất kỳ công trình nào). Người xem không đọc được công trình kia thì
   * không nhận id nào — không lộ hóa đơn nằm ở công trình nào.
   */
  committedDuplicate: { canRead: true; pdfId: number; projectId: number } | { canRead: false } | null;
  /** K12: số dòng sổ còn hiệu lực cùng NCC và cùng số (dạng chuẩn), từ mọi nguồn. */
  sameNumberLineCount: number;
  /** K12: số hóa đơn đã ghi cùng MST, cùng số nhưng khác ký hiệu. */
  sameNumberOtherSymbolCount: number;
  /** K15: hóa đơn gốc của hóa đơn thay thế còn trong sổ; `null` = không xét / chưa biết. */
  replacedOriginalInBook: boolean | null;
  /** K19: công trình đã có dòng sổ còn hiệu lực. */
  projectHasBookLines: boolean;
}

export interface SupplierChoice {
  supplierId: number | null;
  confirmedKind: ConfirmedKind | null;
  attachTaxCode: boolean;
}

function supplierIssues(invoiceTaxCode: string, choice: SupplierChoice, facts: ReviewFacts): CheckIssue[] {
  const block = (message: string): CheckIssue => ({ code: "K10", level: "block", message });
  const chosen = facts.suppliers.find((s) => s.id === choice.supplierId) ?? null;
  if (choice.supplierId === null) return [block("Chọn nhà cung cấp")];
  if (!chosen) return [block("Nhà cung cấp không tồn tại hoặc đã ngừng dùng — chọn NCC trong danh sách")];
  const match = matchSupplierByMst(invoiceTaxCode, facts.suppliers);
  if (!isChoiceAllowed(match, choice.supplierId, facts.isAdmin)) {
    return [block(match.kind === "exact" ? "NCC đã khớp theo MST — chỉ admin đổi được" : "Chọn một trong các NCC có cùng MST")];
  }
  const out: CheckIssue[] = [];
  const mst = canonicalTaxCode(invoiceTaxCode);
  const own = supplierMst(chosen);
  if (mst && own && own !== mst) {
    const branch = match.kind === "branch" && match.candidateIds.includes(chosen.id);
    out.push({
      code: "K13", level: "confirm",
      message: `${branch ? "MST chi nhánh: " : ""}NCC "${chosen.name}" có MST ${own}, hóa đơn ghi MST ${mst}`,
      ackCode: `K13:${chosen.id}:${own}:${mst}`,
    });
  } else if (match.kind === "exact" && match.supplierId !== chosen.id) {
    // Admin đổi NCC đã khớp theo MST sang NCC chưa có MST: vẫn phải xác nhận.
    const matched = facts.suppliers.find((s) => s.id === match.supplierId);
    out.push({
      code: "K13", level: "confirm",
      message: `MST ${mst} thuộc NCC "${matched?.name ?? match.supplierId}" nhưng đã chọn NCC "${chosen.name}"`,
      ackCode: `K13:${chosen.id}:override:${match.supplierId}`,
    });
  }
  if (choice.attachTaxCode) {
    const holder = facts.suppliers.find((s) => s.id !== chosen.id && supplierMst(s) === mst);
    if (!facts.isAdmin) out.push(block("Chỉ admin được lưu MST vào NCC"));
    else if (!mst) out.push(block("MST trên hóa đơn không hợp lệ — không lưu được vào NCC"));
    else if (own) out.push(block(`NCC "${chosen.name}" đã có MST — không ghi đè`));
    else if (holder) out.push(block(`MST ${mst} đang thuộc NCC "${holder.name}" — không lưu cho NCC khác`));
  }
  return out;
}

/** K10–K13, K15, K19 và điều kiện gắn MST. */
export function dbIssues(invoiceTaxCode: string, invoiceNoKey: string | null, choice: SupplierChoice, facts: ReviewFacts): CheckIssue[] {
  const out = supplierIssues(invoiceTaxCode, choice, facts);
  const dup = facts.committedDuplicate;
  if (dup) {
    const where = dup.canRead ? `ở PDF #${dup.pdfId}` : "ở một công trình khác";
    out.push({
      code: "K11", level: "block",
      message: `Hóa đơn này (cùng MST, ký hiệu, số) đã được ghi ${where}. Nếu là hai mẫu số khác nhau của cùng bên bán, nhập tay.`,
    });
  }
  if (facts.sameNumberLineCount > 0 || facts.sameNumberOtherSymbolCount > 0) {
    const parts = [
      facts.sameNumberLineCount > 0 ? `${facts.sameNumberLineCount} dòng sổ cùng NCC và cùng số HĐ` : "",
      facts.sameNumberOtherSymbolCount > 0 ? `${facts.sameNumberOtherSymbolCount} hóa đơn đã ghi cùng MST, cùng số nhưng khác ký hiệu` : "",
    ].filter(Boolean);
    out.push({
      code: "K12", level: "confirm",
      message: `Có thể trùng: đã có ${parts.join("; ")}. Mở sổ đã lọc để so trước khi xác nhận.`,
      ackCode: `K12:${choice.supplierId}:${invoiceNoKey}:${facts.sameNumberLineCount}:${facts.sameNumberOtherSymbolCount}`,
    });
  }
  if (choice.confirmedKind === "thay_the") {
    if (facts.replacedOriginalInBook === true) {
      out.push({ code: "K15", level: "block", message: "Hóa đơn gốc bị thay thế vẫn còn trong sổ — xóa các dòng của hóa đơn gốc trước để không tính tiền hai lần" });
    } else {
      out.push({
        code: "K15", level: "confirm",
        message: "Hóa đơn thay thế: không tìm thấy hóa đơn gốc trong sổ — xác nhận hóa đơn gốc chưa được nhập",
        ackCode: `K15:${choice.supplierId}:${invoiceNoKey}`,
      });
    }
  }
  if (!facts.projectHasBookLines) {
    out.push({
      code: "K19", level: "confirm",
      message: "Đây là lần ghi đầu tiên vào Sổ hóa đơn của công trình: sau khi ghi, công trình này không import workbook được nữa",
      ackCode: "K19:first-book-line",
    });
  }
  return out;
}
