"use client";

/**
 * Thẻ của chủ cho tệp đã nhận diện là sổ ngân hàng (chưa mở): loại sổ, tiêu đề, nút "Mở bảng đối chiếu". Mở = đọc cả
 * tệp, kiểm tổng phát sinh và số dư rồi lưu bản đọc; không gửi gì cho AI, không ghi sổ công nợ. Tệp này không xác
 * nhận thành loại khác được; muốn bỏ thì bỏ ở danh sách.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { openBankReconciliation } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import { bookLabelOf, type BankBookKind, type LedgerEncoding } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-types";

const ENCODING_LABELS: Record<LedgerEncoding, string> = { tcvn3: "TCVN3 (phần mềm kế toán cũ)", unicode: "Unicode" };

export function BankLedgerConfirm({ itemId, bankLedger }: {
  itemId: number;
  bankLedger: { bookKind: BankBookKind; wholeBook?: boolean; encoding: LedgerEncoding; title: string };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const open = () => start(async () => {
    const res = await openBankReconciliation(itemId);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setError(null);
    router.refresh();
  });

  return (
    <div className="space-y-3 rounded-lg border p-4 text-sm">
      <div className="space-y-1">
        <p><span className="font-medium">Loại tệp:</span> {bookLabelOf({ bookKind: bankLedger.bookKind, wholeBook: bankLedger.wholeBook ?? false })}</p>
        <p><span className="font-medium">Tiêu đề trên tệp:</span> {bankLedger.title || "—"}</p>
        <p className="text-muted-foreground">Mã chữ: {ENCODING_LABELS[bankLedger.encoding]} · kỳ và số dòng hiện sau khi mở.</p>
      </div>
      <p className="text-muted-foreground">
        Mở bảng đối chiếu đọc cả tệp, kiểm tổng phát sinh và số dư, rồi so các khoản chi TK 331 với sổ công nợ NCC và trang
        Chi tiền Dự án. Không gửi gì cho AI, không ghi vào sổ nào.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={open} disabled={pending}>{pending ? "Đang đọc tệp…" : "Mở bảng đối chiếu"}</Button>
        {error && <span role="alert" className="text-destructive">{error}</span>}
      </div>
      <p className="text-xs text-muted-foreground">Muốn bỏ tệp: bỏ ở danh sách Hộp tệp AI.</p>
    </div>
  );
}
