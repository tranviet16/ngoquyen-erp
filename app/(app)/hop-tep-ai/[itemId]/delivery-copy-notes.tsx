"use client";

/**
 * Hai câu trên thẻ phiếu khi phiếu không vào sổ vì là bản chụp lại của một phiếu khác: chắc chắn trùng nên sẽ được giữ lại,
 * và đã được chủ xác nhận là bản thừa. Cả hai xem lại được ở «Rà soát trùng».
 */

import Link from "next/link";
import { isoToDmy } from "@/lib/hop-tep-ai/delivery-draft";
import type { RecordedSlipRef } from "@/lib/hop-tep-ai/delivery-duplicate-match";
import { slipNumberText } from "@/lib/hop-tep-ai/delivery-slip-number";
import type { ConfirmedCopy } from "@/lib/hop-tep-ai/delivery-slip-state";
import { DUPLICATE_REVIEW_PATH } from "@/lib/hop-tep-ai/inbox-types";
import { OtherFileLink } from "./delivery-duplicate-list";

const ReviewLink = () => <Link href={DUPLICATE_REVIEW_PATH} className="underline">Rà soát trùng</Link>;

export function HeldNote({ recorded }: { recorded: RecordedSlipRef }) {
  return (
    <div role="note" className="space-y-1 rounded-md border border-amber-300 p-3 text-sm">
      <p className="font-medium">Phiếu này trùng phiếu đã ghi nên sẽ được giữ lại, không vào sổ</p>
      <p className="flex flex-wrap items-baseline gap-x-3">
        <span className="min-w-0 break-words">
          Tệp #{recorded.fileId} («{recorded.filename}») đã ghi phiếu {slipNumberText(recorded.slipNumber)} ngày {isoToDmy(recorded.date)}: cùng
          số phiếu, cùng ngày và số lượng từng dòng.
        </span>
        <OtherFileLink fileId={recorded.fileId} />
      </p>
      <p className="text-xs text-muted-foreground">
        Không phải tick hay điền nốt gì cho phiếu này. Nếu thật ra là phiếu khác thì ghi được bằng một lần bấm ở <ReviewLink />.
      </p>
    </div>
  );
}

export function ConfirmedCopyNote({ copy }: { copy: ConfirmedCopy }) {
  return (
    <p role="note" className="flex flex-wrap items-baseline gap-x-3 text-sm text-muted-foreground">
      <span className="min-w-0 break-words">
        Đã xác nhận là bản chụp lại của phiếu{copy.otherNo !== null && ` ${copy.otherNo}`} ở tệp #{copy.fileId} («{copy.filename}») nên không ghi
        từ tệp này. Muốn xét lại thì mở <ReviewLink />.
      </span>
      <OtherFileLink fileId={copy.fileId} />
    </p>
  );
}
