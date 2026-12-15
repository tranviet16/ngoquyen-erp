"use client";

/**
 * Một dòng của bảng gán theo cặp, kèm nội dung chuyển khoản: dòng "Diễn giải" phủ hết bề ngang ngay dưới cặp (để đọc
 * được, không giành chỗ với các ô chọn) hiện diễn giải tiêu biểu, bấm để mở danh sách từng UNC (ngày, chứng từ, số
 * tiền, diễn giải đầy đủ). Một mã thường gán theo diễn giải chứ không theo tên
 * mã — diễn giải nêu nhiều công trình thì gán mã "Không mang công trình" rồi lập quy tắc diễn giải để tách.
 * Mở / thu dòng không đổi lựa chọn hay tick nào.
 */

import type { ReactNode } from "react";
import { BANK_RULES_ANCHOR, itemMatches, shownTeaserOf, type PairRow } from "@/lib/hop-tep-ai/bank-reconcile/mapping-pair-view";
import { viDate } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-view";
import { formatNumber } from "@/lib/utils/format";

const TD = "px-2 py-1 align-top";
const NUM = "px-2 py-1 text-right align-top tabular-nums";
const DASH = <span className="text-muted-foreground">—</span>;

export interface PairRowCells {
  classCell: ReactNode;
  projectCell: ReactNode;
  supplierCell: ReactNode;
}

/** Số cột của bảng cặp (để dòng diễn giải và dòng mở rộng phủ hết). */
export const PAIR_COLUMNS = 7;
/** Tô UNC khớp chữ đang tìm; đọc được ở cả nền sáng lẫn nền tối. */
const MATCH = "bg-amber-500/25";

export function PairTableRow({ row, cells, expanded, onToggle, needle, codePairs, onShowCode }: {
  row: PairRow;
  cells: PairRowCells;
  expanded: boolean;
  onToggle: () => void;
  /** Chữ đang tìm, đã chuẩn hóa. */
  needle: string;
  /** Số cặp (người nhận) cùng mã của dòng. */
  codePairs: number;
  onShowCode: (code: string) => void;
}) {
  const teaser = shownTeaserOf(row, needle);
  const tint = expanded ? "bg-muted/40" : "";
  return (
    <>
      <tr className={tint}>
        <td className={`${TD} whitespace-nowrap`}>{row.code ?? DASH}</td>
        <td className={TD}>{cells.classCell}</td>
        <td className={TD}>{cells.projectCell}</td>
        <td className={`${TD} min-w-32`}>{row.payeeLabel ?? DASH}</td>
        <td className={TD}>{cells.supplierCell}</td>
        <td className={NUM}>{row.count}</td>
        <td className={NUM}>{formatNumber(row.amount)}</td>
      </tr>
      <tr className={expanded ? tint : "border-b"}>
        <td colSpan={PAIR_COLUMNS} className="px-2 pb-1.5 pt-0">
          <button type="button" onClick={onToggle} aria-expanded={expanded} className="text-left hover:underline" title="Bấm để xem từng UNC">
            <span aria-hidden className="mr-1 text-muted-foreground">{expanded ? "▾" : "▸"}</span>
            <span className="text-muted-foreground">Diễn giải: </span>
            {teaser === "" ? <span className="text-muted-foreground">(không có)</span> : teaser}
            {row.descOthers > 0 && <span className="text-muted-foreground"> · +{row.descOthers} cách viết khác</span>}
          </button>
        </td>
      </tr>
      {expanded && (
        <tr className="border-b bg-muted/40">
          <td colSpan={PAIR_COLUMNS} className="px-2 pb-2">
            <PairItems row={row} needle={needle} codePairs={codePairs} onShowCode={onShowCode} />
          </td>
        </tr>
      )}
    </>
  );
}

function PairItems({ row, needle, codePairs, onShowCode }: {
  row: PairRow; needle: string; codePairs: number; onShowCode: (code: string) => void;
}) {
  const { code } = row;
  return (
    <div className="space-y-1">
      {code !== null && (
        <p className="text-muted-foreground">
          Diễn giải nêu nhiều công trình? Gán mã «Không mang công trình» rồi lập{" "}
          <a href={`#${BANK_RULES_ANCHOR}`} className="underline">quy tắc diễn giải</a> để tách theo công trình — chưa có quy tắc thì
          các UNC đó còn «chưa rõ công trình».
          {codePairs > 1 && (
            <>
              {" "}
              <button type="button" className="text-foreground underline" onClick={() => onShowCode(code)}>
                Xem cả {codePairs} người nhận của mã {code}
              </button>
            </>
          )}
        </p>
      )}
      <table className="w-full">
        <thead>
          <tr className="text-muted-foreground">
            <th className="px-2 text-left font-medium">Ngày</th>
            <th className="px-2 text-left font-medium">Chứng từ</th>
            <th className="px-2 text-right font-medium">Số tiền</th>
            <th className="px-2 text-left font-medium">Diễn giải</th>
          </tr>
        </thead>
        <tbody>
          {row.items.map((it) => (
            <tr key={it.row} className={itemMatches(it, needle) ? MATCH : undefined}>
              <td className="whitespace-nowrap px-2 align-top">{viDate(it.date)}</td>
              <td className="whitespace-nowrap px-2 align-top">{it.voucher || DASH}</td>
              <td className="px-2 text-right align-top tabular-nums">{formatNumber(it.amount)}</td>
              <td className="px-2 align-top">{it.desc || DASH}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
