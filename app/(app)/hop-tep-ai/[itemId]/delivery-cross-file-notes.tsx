"use client";

/**
 * Báo sớm trên thẻ phiếu: tờ phiếu này có thể có cả ở tệp khác (đang chờ duyệt, đã bỏ qua, hay đã ghi mà phép so với sổ
 * không thấy). Chỉ để báo, không phải tick; so theo kết quả AI đọc.
 */

import { isoToDmy } from "@/lib/hop-tep-ai/delivery-draft";
import type { CrossFileHint, OtherSlipState } from "@/lib/hop-tep-ai/delivery-cross-file-match";
import { slipNumberText } from "@/lib/hop-tep-ai/delivery-slip-number";
import { OtherFileLink } from "./delivery-duplicate-list";

/**
 * Phiếu bỏ qua cần lời riêng: nếu hai tệp cùng có một tờ mà tệp nào cũng bỏ qua thì lần giao đó không bao giờ vào sổ.
 */
const ADVICE: Record<OtherSlipState, string> = {
  recorded: "Nếu là cùng tờ phiếu thì không ghi lại ở đây.",
  held: "Phiếu giữ lại chưa vào sổ: xem ở «Rà soát trùng».",
  skipped: "Phiếu bỏ qua chưa được ghi từ tệp đó: xem sổ đã có lần giao này chưa, chưa có thì ghi ở đây.",
  waiting: "Nếu là cùng tờ phiếu thì chỉ ghi ở một tệp, tệp kia bỏ qua.",
};

const STATE_TEXT: Record<OtherSlipState, string> = { recorded: "đã ghi", held: "đang giữ lại", skipped: "đã bỏ qua", waiting: "đang chờ duyệt" };

function hintText(h: CrossFileHint): string {
  const date = h.date ? `, ngày ${isoToDmy(h.date)}${h.readDate ? ` (AI đọc là ${isoToDmy(h.readDate)})` : ""}` : "";
  const slip = `phiếu ${h.otherNo !== null ? `${h.otherNo}, ` : ""}${slipNumberText(h.slipNumber)}${date}`;
  const ledger = h.ledger ? `, còn ${h.ledger.liveLines}/${h.ledger.totalLines} dòng trong sổ` : "";
  return `Tệp #${h.fileId} («${h.filename}») ${STATE_TEXT[h.state]} ${slip}${ledger} — ${h.by === "number" ? "cùng số phiếu" : "cùng NCC, ngày, số lượng và tên hàng gần giống"}.`;
}

export function CrossFileNotes({ hints }: { hints: readonly CrossFileHint[] }) {
  if (hints.length === 0) return null;
  const states = [...new Set(hints.map((h) => h.state))];
  return (
    <div role="note" className="space-y-1 rounded-md border border-amber-300 p-3 text-sm">
      <p className="font-medium">Phiếu này có thể có cả ở tệp khác</p>
      {hints.map((h) => (
        <p key={`${h.fileId}:${h.otherNo}`} className="flex flex-wrap items-baseline gap-x-3">
          <span className="min-w-0 break-words">{hintText(h)}</span>
          {h.openable && <OtherFileLink fileId={h.fileId} />}
        </p>
      ))}
      <p className="text-xs text-muted-foreground">{states.map((s) => ADVICE[s]).join(" ")} So theo kết quả AI đọc, chỉ để báo.</p>
    </div>
  );
}
