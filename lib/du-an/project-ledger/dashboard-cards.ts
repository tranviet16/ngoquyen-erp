/**
 * Mô hình hàng thẻ "Theo sổ Công nợ vật tư" trên Dashboard công trình. Mọi con số là ô có sẵn của
 * `loadProjectLedger` (đúng hàng tổng của tab Công Nợ NCC), không có phép cộng mới. Module thuần, không I/O.
 */

import { formatVND } from "@/lib/utils/format";
import type { SupplierBalancesResult } from "./supplier-balances";

export type LedgerCardTone = "default" | "warning";

export interface LedgerCard {
  id: "phat-sinh-tt" | "con-no-tt" | "con-no-hd" | "phieu-chua-chot";
  label: string;
  value: string;
  sub: string;
  tone: LedgerCardTone;
}

const OVERPAID_NOTE = "Số âm: đã trả vượt số phải trả";

function debtCard(id: "con-no-tt" | "con-no-hd", label: string, debt: string, paid: string): LedgerCard {
  const n = Number(debt);
  return {
    id,
    label,
    value: formatVND(debt),
    sub: n < 0 ? OVERPAID_NOTE : `Đã trả: ${formatVND(paid)}`,
    tone: n > 0 ? "warning" : "default",
  };
}

/** `null` khi công trình chưa có NCC nào trong sổ (kể cả NCC chỉ có phiếu chưa chốt): không vẽ hàng thẻ. */
export function buildLedgerCards(
  ledger: Pick<SupplierBalancesResult, "suppliers" | "totals" | "pending">,
): LedgerCard[] | null {
  const { suppliers, totals, pending } = ledger;
  if (suppliers.length === 0) return null;
  return [
    {
      id: "phat-sinh-tt",
      label: "Phát sinh vật tư (TT)",
      value: formatVND(totals.phatSinhTt),
      sub: `${suppliers.length} NCC · Phát sinh HĐ: ${formatVND(totals.phatSinhHd)}`,
      tone: "default",
    },
    debtCard("con-no-tt", "Còn nợ NCC (TT)", totals.cuoiKyTt, totals.daTraTt),
    debtCard("con-no-hd", "Còn nợ NCC (HĐ)", totals.cuoiKyHd, totals.daTraHd),
    {
      id: "phieu-chua-chot",
      label: "Phiếu chưa chốt",
      value: String(pending.count),
      sub:
        pending.count === 0
          ? "Không có phiếu ngày nào chờ chốt"
          : `Chưa nằm trong số nợ${pending.unpricedCount > 0 ? ` · ${pending.unpricedCount} phiếu chưa có giá` : ""}`,
      tone: pending.count > 0 ? "warning" : "default",
    },
  ];
}
