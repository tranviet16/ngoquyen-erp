"use client";

/**
 * Kết quả xem trước quy tắc diễn giải trên từng tệp sổ ngân hàng đang mở: số dòng bị bắt, dòng nào đổi nhóm. Dòng đang
 * "đã ghi sổ" mà quy tắc mới đẩy ra thì tô màu: thường là chọn nhầm công trình. Dùng chung cho form thêm quy tắc và
 * bảng "Nội dung → Công trình".
 */

import { STATUS_LABELS } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-explain";
import type { PayableStatus } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-types";
import type { RulePreviewFile } from "@/lib/hop-tep-ai/bank-reconcile/rule-service";
import { formatNumber } from "@/lib/utils/format";
import { HINT } from "./bank-mapping-parts";

const TH = "px-2 py-1";
const NUM = "px-2 py-1 text-right tabular-nums";

const inErp = (s: PayableStatus) => s.startsWith("recorded") || s === "cash_page_only";
const leavesErp = (t: { from: PayableStatus; to: PayableStatus }) => inErp(t.from) && !inErp(t.to);

export function RulePreviewTable({ files, itemId }: { files: RulePreviewFile[]; itemId: number }) {
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="border-b text-left">
          <th className={TH}>Tệp sổ ngân hàng</th><th className={`${TH} text-right`}>Dòng bắt</th><th className={`${TH} text-right`}>Tổng tiền</th>
          <th className={TH}>Chuyển nhóm</th><th className={`${TH} text-right`}>Dòng khác đổi</th>
        </tr>
      </thead>
      <tbody>
        {files.map((f) => (
          <tr key={f.itemId} className="border-b align-top">
            <td className="px-2 py-1">{f.filename}{f.itemId === itemId && " (tệp này)"}</td>
            {f.stale ? (
              <td colSpan={4} className={`px-2 py-1 ${HINT}`}>Bản đọc cũ — mở tệp đó và bấm «Đọc lại tệp» để tính.</td>
            ) : (
              <>
                <td className={NUM}>{f.caught}</td>
                <td className={NUM}>{formatNumber(f.amount)}</td>
                <td className="px-2 py-1">
                  {f.transitions.length === 0 ? "—" : f.transitions.map((t) => (
                    <div key={`${t.from}>${t.to}`} className={leavesErp(t) ? `font-medium ${HINT}` : undefined}>
                      {STATUS_LABELS[t.from] === STATUS_LABELS[t.to] ? `Vẫn ${STATUS_LABELS[t.to]}` : `${STATUS_LABELS[t.from]} → ${STATUS_LABELS[t.to]}`}: {t.count} dòng, {formatNumber(t.amount)}
                      {leavesErp(t) && " — không còn khớp sổ, kiểm lại công trình"}
                    </div>
                  ))}
                </td>
                <td className={NUM}>{f.otherChanged}</td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
