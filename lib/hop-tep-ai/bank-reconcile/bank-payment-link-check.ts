/**
 * Kiểm một liên kết ghi từ sổ ngân hàng còn dùng được không, và dựng `BankLinkInput` cho bộ khớp. Liên kết chỉ cho UNC
 * là "Đã ghi sổ (lô #N)" khi dòng sổ vẫn đúng như lúc ghi:
 *
 *   - còn là `thanh_toan` của sổ vật tư, cùng NCC, cùng công trình, còn trong lát ERP của tệp;
 *   - số tiền ở phía đã ghi (TT, HĐ, hay cả hai) bằng số tiền UNC;
 *   - người nhận / mã của UNC trong tệp đang xem bằng ảnh chụp lúc ghi.
 *
 * Sai một điều kiện thì không dùng liên kết: UNC đi qua các lượt khớp thường, kèm `linkIssue`. Dòng sổ đã xóa mềm không
 * có ở đây (liên kết đó không còn sống, được nhả khi ghi lô sau). Module thuần.
 */

import type { BankPayable } from "./bank-reconcile-types";
import { objectCodeOf, payeeKeyOf } from "./payee-normalize";
import type { BankLinkInput, BankLinkRef, LinkIssue, PaymentSide } from "./reconcile-types";

/** Một liên kết còn sống (chưa nhả, dòng sổ chưa xóa mềm) kèm dòng sổ lúc này. Tiền là VND nguyên. */
export interface LiveLink {
  id: number;
  batchId: number;
  bankKey: string;
  payeeKey: string;
  objectCode: string | null;
  payeeMappingId: number;
  supplierId: number;
  projectId: number;
  side: PaymentSide;
  amount: number;
  ledgerTransactionId: number;
  ledger: { ledgerType: string; transactionType: string; partyId: number; projectId: number | null; tt: number; hd: number };
}

/** Số tiền ở phía đã ghi bằng số tiền UNC (phía không ghi không xét). */
function sideAmountsHold(side: PaymentSide, amount: number, tt: number, hd: number): boolean {
  if (side === "tt") return tt === amount;
  if (side === "hd") return hd === amount;
  return tt === amount && hd === amount;
}

/** null: liên kết dùng được; ngược lại: vì sao không. `inSlice`: dòng sổ có trong lát ERP của tệp. */
export function linkIssueOf(link: LiveLink, payable: Pick<BankPayable, "payee" | "objectCode">, inSlice: boolean): LinkIssue | null {
  const x = link.ledger;
  const ledgerHolds = inSlice && x.ledgerType === "material" && x.transactionType === "thanh_toan"
    && x.partyId === link.supplierId && x.projectId === link.projectId && sideAmountsHold(link.side, link.amount, x.tt, x.hd);
  if (!ledgerHolds) return "edited";
  const payeeKey = payable.payee === null ? null : payeeKeyOf(payable.payee);
  const code = payable.objectCode === null ? null : objectCodeOf(payable.objectCode);
  if (payeeKey !== link.payeeKey || code !== link.objectCode) return "mismatch";
  return null;
}

/**
 * Đầu vào liên kết của bộ khớp. `links` gồm các liên kết sống có khóa trong tệp hoặc có dòng sổ trong lát ERP;
 * `sliceIds` là id các dòng sổ của lát.
 */
export function bankLinkInputOf(
  payables: readonly BankPayable[], keys: ReadonlyMap<number, string>, links: readonly LiveLink[], sliceIds: ReadonlySet<number>,
): BankLinkInput {
  const payableByKey = new Map<string, BankPayable>();
  for (const p of payables) {
    const key = keys.get(p.row);
    if (key !== undefined) payableByKey.set(key, p);
  }
  const valid = new Map<string, BankLinkRef>();
  const issues = new Map<string, LinkIssue>();
  const ledger = new Map<number, { batchId: number; bankKey: string }>();
  for (const link of links) {
    if (sliceIds.has(link.ledgerTransactionId)) ledger.set(link.ledgerTransactionId, { batchId: link.batchId, bankKey: link.bankKey });
    const payable = payableByKey.get(link.bankKey);
    if (!payable) continue;
    const issue = linkIssueOf(link, payable, sliceIds.has(link.ledgerTransactionId));
    if (issue === null) valid.set(link.bankKey, { batchId: link.batchId, ledgerId: link.ledgerTransactionId, side: link.side });
    else issues.set(link.bankKey, issue);
  }
  return { keys, valid, issues, ledger };
}
