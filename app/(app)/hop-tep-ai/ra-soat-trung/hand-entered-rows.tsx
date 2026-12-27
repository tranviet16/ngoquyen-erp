/**
 * Các dòng nhập tay hoặc import đúng bằng một phiếu, hoặc bằng tổng vài phiếu, còn chưa quyết định. Chỉ để báo, không có nút:
 * bỏ qua hay ghi phiếu nào thì chọn ở trang duyệt của tệp đó.
 */

import Link from "next/link";
import { formatPlain, isoToDmy } from "@/lib/hop-tep-ai/delivery-draft";
import { waysText } from "@/lib/hop-tep-ai/delivery-summed-rows";
import type { HandRowView } from "@/lib/hop-tep-ai/duplicate-hand-rows";

export function HandEnteredRows({ rows }: { rows: readonly HandRowView[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Có thể đã nhập tay vào sổ ({rows.length})</h2>
        <p className="text-sm text-muted-foreground">
          Mỗi mục là một dòng nhập tay hoặc import có số lượng đúng bằng một phiếu, hoặc bằng tổng vài phiếu, chưa duyệt xong. So với ảnh: nếu là
          cùng lần giao thì bỏ qua phiếu đó khi duyệt tệp; nếu là lần giao khác thì duyệt như thường, lúc ghi phải tick xác nhận. Phần mềm không tự
          bỏ phiếu nào.
        </p>
      </div>
      <ul className="divide-y rounded-lg border">
        {rows.map((r) => (
          <li key={r.id} className="space-y-1 p-3 text-sm break-words">
            <p>
              <span className="font-medium">{isoToDmy(r.date)} · {r.item} · {formatPlain(r.qty)} {r.unit}</span>
              <span className="text-muted-foreground"> · {r.supplier} · {r.project} · </span>
              <Link href={`/vat-tu-ncc/${r.supplierId}/ngay?projectId=${r.projectId}`} className="hover:underline">dòng #{r.id} ({r.source})</Link>
            </p>
            <p>Đúng bằng {waysText(r.ways, true)}.</p>
            {r.files.length > 0 && (
              <p className="flex flex-wrap gap-x-4">
                {r.files.map((id) => <Link key={id} href={`/hop-tep-ai/${id}`} className="hover:underline">Mở tệp #{id}</Link>)}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
