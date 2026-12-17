"use client";

/**
 * Phần dùng chung của hai bảng gán (nội dung → công trình, mã đối tượng → NCC): ô lọc, nút mở diễn giải, danh sách từng
 * UNC, ô tick có trạng thái "một phần", và hàng nút lưu nổi ở góc dưới màn hình.
 */

import type { ReactNode } from "react";
import { descTeaserOf } from "@/lib/hop-tep-ai/bank-reconcile/content-groups";
import type { PairItem } from "@/lib/hop-tep-ai/bank-reconcile/payee-normalize";
import { viDate } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view";
import { normalizeRecordName } from "@/lib/master-data/name-match";
import { formatNumber } from "@/lib/utils/format";
import { FloatingBar } from "./bank-floating-dock";

export const TH = "px-2 py-1 text-left font-medium";
export const TD = "px-2 py-1 align-top";
export const NUM = "px-2 py-1 text-right align-top tabular-nums";
export const HINT = "text-amber-800 dark:text-amber-300";
export const DASH = <span className="text-muted-foreground">—</span>;

/** Có chuỗi nào chứa chữ đang tìm không (không phân biệt hoa thường, dấu). `needle` đã qua `normalizeRecordName`. */
export const anyMatches = (needle: string, texts: readonly (string | null)[]) =>
  needle === "" || texts.some((t) => t !== null && normalizeRecordName(t).includes(needle));

export function MappingFilter({ text, pendingOnly, onText, onPendingOnly, placeholder }: {
  text: string; pendingOnly: boolean; onText: (v: string) => void; onPendingOnly: (v: boolean) => void; placeholder: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <input type="search" value={text} onChange={(e) => onText(e.target.value)} placeholder={placeholder} aria-label={placeholder}
        className="h-8 w-full max-w-sm rounded-md border bg-background px-2 text-sm" />
      <label className="inline-flex items-center gap-1">
        <input type="checkbox" checked={pendingOnly} onChange={(e) => onPendingOnly(e.target.checked)} /> Chỉ dòng còn phải gán
      </label>
    </div>
  );
}

/**
 * Hàng nút lưu của một bảng gán. Khi đã có ô tick (hoặc thông báo), hàng nút thành thanh nổi ở góc dưới màn hình, ghi
 * tên bảng: các dòng nằm trong khung cuộn riêng nên hàng nút ở dưới khung dễ khuất. Chưa tick gì thì nằm dưới bảng.
 */
export function MappingActionBar({ active, label, children }: { active: boolean; label: string; children: ReactNode }) {
  if (active) return <FloatingBar label={label}>{children}</FloatingBar>;
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

/** Nhắc bên nút lưu: ô đang tick mà bộ lọc che thì vẫn được lưu. */
export const hiddenTicksText = (hidden: number) => (hidden > 0 ? `${hidden} ô đang tick bị bộ lọc ẩn, vẫn được lưu cùng.` : null);

/** Ô tick; tick "một phần" luôn bấm được, để bỏ tick cả khi các cách viết đang chọn đích khác nhau. */
export function TickBox({ checked, partial, disabled, label, onChange }: {
  checked: boolean; partial?: boolean; disabled: boolean; label: string; onChange: (checked: boolean) => void;
}) {
  return (
    <input type="checkbox" checked={checked} disabled={disabled && !partial} aria-label={label} onChange={(e) => onChange(e.target.checked)}
      ref={(el) => { if (el) el.indeterminate = partial === true && !checked; }} />
  );
}

/** Diễn giải tiêu biểu của các UNC, bấm để mở / thu danh sách. Mở hay thu không đổi lựa chọn nào. */
export function DescToggle({ items, expanded, onToggle }: { items: readonly PairItem[]; expanded: boolean; onToggle: () => void }) {
  const { teaser, others } = descTeaserOf(items);
  return (
    <button type="button" onClick={onToggle} aria-expanded={expanded} className="text-left text-muted-foreground hover:underline" title="Bấm để xem từng UNC">
      <span aria-hidden className="mr-1">{expanded ? "▾" : "▸"}</span>
      {teaser === "" ? "(không có diễn giải)" : teaser}
      {others > 0 && ` · +${others} cách viết khác`}
    </button>
  );
}

/** Từng UNC, tô dòng có chữ đang tìm. `extra`: ô thêm (vd. người nhận và mã) đặt trước diễn giải. */
export function UncList<T extends PairItem>({ items, needle, extraHead, extra }: {
  items: readonly T[]; needle: string; extraHead?: string; extra?: (item: T) => ReactNode;
}) {
  const head = "px-2 text-left font-medium";
  const cell = "px-2 align-top";
  return (
    <table className="w-full">
      <thead>
        <tr className="text-muted-foreground">
          <th className={head}>Ngày</th><th className={head}>Chứng từ</th><th className={`${head} text-right`}>Số tiền</th>
          {extraHead && <th className={head}>{extraHead}</th>}<th className={head}>Diễn giải</th>
        </tr>
      </thead>
      <tbody>
        {items.map((it) => (
          <tr key={it.row} className={needle !== "" && anyMatches(needle, [it.desc]) ? "bg-amber-500/25" : undefined}>
            <td className={`${cell} whitespace-nowrap`}>{viDate(it.date)}</td>
            <td className={`${cell} whitespace-nowrap`}>{it.voucher || DASH}</td>
            <td className={`${cell} text-right tabular-nums`}>{formatNumber(it.amount)}</td>
            {extra && <td className={cell}>{extra(it)}</td>}
            <td className={cell}>{it.desc || DASH}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
