"use client";

/**
 * Hai danh sách của trang duyệt phiếu giao hàng khi sổ (hoặc chính ảnh này) có thể đã có phiếu:
 *   - "Có thể trùng": từng trường hợp phải tick trước khi ghi (câu báo sớm trên thẻ phiếu, `RecordedElsewhere` và
 *     `SummedRowNotes`, thì không);
 *   - "Sổ đã có — để so sánh": sổ có dòng cùng NCC, ngày, vật tư nhưng khác số lượng hay công trình; chỉ để nhìn.
 */

import type { DeliveryDuplicate } from "@/lib/hop-tep-ai/delivery-duplicate-match";
import { formatPlain, isoToDmy } from "@/lib/hop-tep-ai/delivery-draft";
import type { LedgerComparison } from "@/lib/hop-tep-ai/delivery-review-submit";
import type { ReviewCatalog } from "@/lib/hop-tep-ai/delivery-slip-state";
import { waysText } from "@/lib/hop-tep-ai/delivery-summed-rows";

const itemName = (id: number | null, catalog: ReviewCatalog) => (id !== null ? catalog.items.get(id)?.name ?? `vật tư #${id}` : "—");
/** Công trình đã đóng không có trong danh sách chọn, nên có thể chỉ còn số. */
const projectName = (id: number | null, catalog: ReviewCatalog) => (id !== null ? catalog.projects.get(id)?.code ?? `công trình #${id}` : "chưa có công trình");

export function DeliveryDuplicateList({ duplicates, acks, manySlips, catalog, onToggle }: {
  /** Các trường hợp phải tick. */
  duplicates: readonly DeliveryDuplicate[]; acks: ReadonlySet<string>; manySlips: boolean; catalog: ReviewCatalog; onToggle: (key: string) => void;
}) {
  if (duplicates.length === 0) return null;
  return (
    <fieldset className="space-y-2 rounded-md border border-amber-300 p-3 text-sm">
      <legend className="px-1 font-medium">Có thể trùng — tick xác nhận từng trường hợp</legend>
      {duplicates.map((d) => (
        <div key={d.key} className="flex items-start gap-3">
          <label className="flex min-w-0 items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={acks.has(d.key)} onChange={() => onToggle(d.key)} />
            <span className="min-w-0 break-words">{duplicateText(d, manySlips, catalog)}</span>
          </label>
          {d.kind === "slip" && <OtherFileLink fileId={d.targetId} />}
        </div>
      ))}
    </fieldset>
  );
}

export const OtherFileLink = ({ fileId }: { fileId: number | null }) => (
  <a href={`/api/hop-tep-ai/${fileId}/file`} target="_blank" rel="noopener noreferrer" className="shrink-0 hover:underline">Mở tệp kia ↗</a>
);

/** Báo ngay khi mở trang: phiếu này có thể đã được ghi ở tệp khác. */
export function RecordedElsewhere({ duplicates, manySlips, catalog }: {
  duplicates: readonly DeliveryDuplicate[]; manySlips: boolean; catalog: ReviewCatalog;
}) {
  if (duplicates.length === 0) return null;
  return (
    <div role="note" className="space-y-1 rounded-md border border-amber-300 p-3 text-sm">
      <p className="font-medium">Phiếu này có thể đã ghi ở tệp khác</p>
      {duplicates.map((d) => (
        <p key={d.key} className="flex flex-wrap items-baseline gap-x-3"><span className="min-w-0 break-words">{recordedText(d, catalog)}</span><OtherFileLink fileId={d.targetId} /></p>
      ))}
      <p className="text-xs text-muted-foreground">
        Mở tệp kia để so. Nếu là cùng tờ phiếu, {manySlips ? "bấm «Bỏ qua phiếu này»" : "không ghi phiếu này"}; nếu là phiếu khác thì cứ duyệt tiếp, lúc ghi sẽ phải tick xác nhận.
      </p>
    </div>
  );
}

/**
 * Báo ngay khi mở trang: sổ có dòng nhập tay đúng bằng phiếu `no`, hoặc bằng tổng của nó và các phiếu khác. Chỉ nêu các cách
 * cộng có phiếu đó. `unfilled`: phiếu còn ô vật tư hoặc ngày để trống, nên phép so còn dựa vào chữ AI đọc.
 */
export function SummedRowNotes({ no, duplicates, manySlips, catalog, unfilled }: {
  no: number; duplicates: readonly DeliveryDuplicate[]; manySlips: boolean; catalog: ReviewCatalog; unfilled: boolean;
}) {
  if (duplicates.length === 0) return null;
  const withThis = (d: DeliveryDuplicate) => ({ ...d, ways: d.ways!.filter((way) => way.some((p) => p.state === null && p.no === no)) });
  return (
    <div role="note" className="space-y-1 rounded-md border border-amber-300 p-3 text-sm">
      <p className="font-medium">Phiếu này có thể đã nhập tay vào sổ</p>
      {duplicates.map((d) => <p key={d.key}>{summedText(withThis(d), manySlips, catalog)}</p>)}
      {unfilled && <p className="text-xs text-muted-foreground">Phiếu còn ô vật tư hoặc ngày để trống nên tạm so theo tên in và ngày AI đọc; điền xong sẽ so lại theo ô đã điền.</p>}
      <p className="text-xs text-muted-foreground">
        Nếu dòng đó đã gồm phiếu này, {manySlips ? "bấm «Bỏ qua phiếu này»" : "không ghi phiếu này"}; nếu là lần giao khác thì cứ duyệt tiếp, lúc ghi sẽ phải tick xác nhận.
      </p>
    </div>
  );
}

/** Dòng sổ nào, và những phiếu nào cộng lại đúng bằng nó. */
const summedText = (d: DeliveryDuplicate, manySlips: boolean, catalog: ReviewCatalog): string =>
  `Phiếu ngày #${d.targetId} (${d.source})${d.date ? ` ngày ${isoToDmy(d.date)}` : ""}: ${itemName(d.itemId, catalog)}, ${projectName(d.projectId, catalog)}, `
    + `SL ${formatPlain(Number(d.qty))}, đúng bằng ${waysText(d.ways!, manySlips)}.`;

const lineNumbers = (indexes: readonly number[]) => indexes.map((i) => i + 1).join(", ");

/** Tệp nào đã ghi phiếu nào, còn bao nhiêu dòng trong sổ, và dòng nào của ảnh này trùng. */
function recordedText(d: DeliveryDuplicate, catalog: ReviewCatalog): string {
  const recorded = d.recorded!;
  const { lineIndexes } = d.at[0];
  const on = d.date ? ` ngày ${isoToDmy(d.date)}` : "";
  const lines = lineIndexes.length > 0 ? ` Dòng ${lineNumbers(lineIndexes)} trùng ngày, vật tư và số lượng.` : "";
  return `Mục hộp tệp #${d.targetId} («${d.source}») đã ghi phiếu ${recorded.slipNumber ? `số ${recorded.slipNumber}` : "không số"}${on}, `
    + `${projectName(d.projectId, catalog)}, còn ${recorded.liveLines}/${recorded.totalLines} dòng trong sổ.${lines}`;
}

export function duplicateText(d: DeliveryDuplicate, manySlips: boolean, catalog: ReviewCatalog): string {
  const [first, second] = d.at;
  const on = d.date ? ` ngày ${isoToDmy(d.date)}` : "";
  const which = manySlips ? `Phiếu ${first.no}: ` : "";
  const orSkip = manySlips ? "bỏ qua phiếu này" : "không ghi phiếu này";
  if (d.kind === "pair") {
    const lines = first.lineIndexes.length > 0 ? ` (dòng ${lineNumbers(first.lineIndexes)} của phiếu ${first.no} trùng dòng ${lineNumbers(second.lineIndexes)} của phiếu ${second.no})` : " (cùng số phiếu)";
    return `Phiếu ${first.no} và phiếu ${second.no} trong ảnh này có thể là một lần giao${lines}. Nếu đúng vậy, bỏ qua một phiếu; chỉ tick khi chắc chắn là hai lần giao.`;
  }
  if (d.kind === "vatpair") {
    return `Phiếu ${first.no} và phiếu ${second.no} trong ảnh này đều ghi thuế GTGT, ${d.source ? `cùng số hóa đơn «${d.source}»` : "cùng công trình và cùng tháng"}. `
      + "Nếu là cùng khoản thuế, bỏ chọn ghi thuế GTGT ở một phiếu; chỉ tick khi chắc chắn là hai khoản thuế khác nhau.";
  }
  if (d.kind === "slip") {
    return `${which}${recordedText(d, catalog)} Nếu là cùng tờ phiếu, ${orSkip}; chỉ tick khi chắc chắn là phiếu khác.`;
  }
  if (d.kind === "sum") {
    const several = d.at.length > 1;
    return `${several ? `Phiếu ${d.at.map((a) => a.no).join(", ")}: ` : which}${summedText(d, manySlips, catalog)} `
      + `${several ? "Dòng đó đã gồm phiếu nào thì bỏ qua phiếu đó" : `Nếu dòng đó đã gồm phiếu này, ${orSkip}`}; chỉ tick khi chắc chắn là lần giao khác.`;
  }
  if (d.kind === "vat") {
    const amount = d.amount !== null ? `, ${formatPlain(Number(d.amount))} đ` : "";
    return `${which}Công nợ NCC đã có dòng Thuế HĐ #${d.targetId}${on} (số hóa đơn «${d.source || "—"}»${amount}) trong cùng tháng với chứng từ. `
      + "Chỉ tick khi chắc chắn đây là khoản thuế khác; nếu là cùng khoản thuế, bỏ chọn ghi thuế GTGT.";
  }
  return `${which}Dòng ${lineNumbers(first.lineIndexes)} trùng phiếu ngày #${d.targetId} (${d.source}): ${itemName(d.itemId, catalog)}, SL ${formatPlain(Number(d.qty))}${on}. `
    + "Nếu đây là cùng lần giao đã nhập, bấm Bỏ dòng này; chỉ tick khi chắc chắn là lần giao khác.";
}

export function LedgerComparisonList({ comparisons, catalog, showSupplier }: {
  comparisons: readonly LedgerComparison[]; catalog: ReviewCatalog; showSupplier: boolean;
}) {
  if (comparisons.length === 0) return null;
  return (
    <section className="space-y-1 rounded-md border p-3 text-sm" aria-label="Sổ đã có — để so sánh">
      <h3 className="font-medium">Sổ đã có — để so sánh</h3>
      <p className="text-xs text-muted-foreground">
        Cùng NCC, ngày và vật tư nhưng khác số lượng hoặc công trình; không tính các phiếu đã ghi mang số khác hẳn. Không
        phải tick; nếu là cùng lần giao thì bỏ dòng ở trên.
      </p>
      <ul className="list-disc space-y-0.5 pl-5">
        {comparisons.map((c) => {
          const total = c.ledger.reduce((sum, r) => sum + r.qty, 0);
          const photoTotal = c.photo.reduce((sum, q) => sum + q, 0);
          return (
            <li key={c.key}>
              {isoToDmy(c.date)} · {itemName(c.itemId, catalog)}{showSupplier && ` · ${catalog.suppliers.get(c.supplierId)?.name ?? `NCC #${c.supplierId}`}`}
              {" — "}sổ: {c.ledger.length} dòng, tổng {formatPlain(total)} · ảnh này:{" "}
              {c.photo.length === 0 ? "—" : c.photo.map(formatPlain).join(" + ")}{c.photo.length > 1 && ` = ${formatPlain(photoTotal)}`}
              <span className="block text-xs text-muted-foreground">
                {c.ledger.map((r) => `#${r.id}: ${formatPlain(r.qty)}, ${projectName(r.projectId, catalog)}, ${r.source}`).join("; ")}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
