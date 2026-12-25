"use client";

/**
 * Thẻ của một nhóm phiếu có thể là cùng một tờ. Chủ chọn bản được giữ, bỏ ra bản nào là phiếu khác, rồi bấm một trong hai nút;
 * thẻ nói trước phần mềm sẽ làm gì với từng bản. Nhóm chỉ còn một phiếu giữ lại thì hỏi ghi hay không ghi. Phiếu giống một
 * phiếu lẻ đã tính vào bảng kê thì đặt cạnh phiếu lẻ đó, vì hai phiếu ấy mới là hai bản cần so.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  allDifferentVerdict, asksAboutCopy, choiceKeeping, differencesFrom, effectsOf, firstRecordedKeeps, samePaperVerdict, splitsKept, suggestedChoice, type GroupChoice,
} from "@/lib/hop-tep-ai/duplicate-review-choice";
import type { GroupView } from "@/lib/hop-tep-ai/duplicate-review-data";
import type { DuplicateVerdict } from "@/lib/hop-tep-ai/duplicate-review-schema";
import type { RecordWarning } from "@/lib/hop-tep-ai/duplicate-slip-ledger";
import { SlipCopy, SlipPhotos, STATE_LABEL } from "./slip-copy";

export interface GroupCardProps {
  group: GroupView;
  pending: boolean;
  /** Các điều phải tick trước khi ghi phiếu giữ lại. */
  warnings: readonly RecordWarning[];
  onDecide: (verdict: DuplicateVerdict) => void;
}

/** Tên phiếu từ khóa "tệp:số thứ tự". */
const slipName = (key: string): string => {
  const [fileId, no] = key.split(":");
  return `phiếu ${no} của tệp #${fileId}`;
};

export function groupTitle({ kind, open, settled, listedCopy }: GroupView): string {
  if (open.length === 1) return `Phiếu ${open[0].no} của tệp #${open[0].fileId} đang giữ lại, chưa có trong sổ`;
  if (listedCopy) {
    return `Phiếu ${open[1].no} của tệp #${open[1].fileId} có thể là bản chụp lại của ${slipName(listedCopy.key)}, đã có trong bảng kê ở tệp #${open[0].fileId}`;
  }
  if (kind === "statement") return `Phiếu ${open[1].no} của tệp #${open[1].fileId} có thể đã nằm trong bảng kê ở tệp #${open[0].fileId}`;
  const files = [...new Set([...open, ...settled].map((s) => `#${s.fileId}`))];
  return `Một tờ phiếu có thể đã chụp ${open.length + settled.length} lần: tệp ${files.join(", ")}`;
}

export function groupReason({ kind, certain, by, open, listedCopy }: GroupView): string {
  if (open.length === 1) return "Không còn bản nào khác của phiếu này trong sổ.";
  if (kind === "statement" && !listedCopy) return "Cùng NCC; các dòng của phiếu lẻ đều có trong bảng kê.";
  if (listedCopy && by === "number") return "Cùng NCC và cùng số phiếu với phiếu lẻ đó.";
  if (certain) return "Cùng NCC, cùng số phiếu, cùng ngày và số lượng từng dòng.";
  return by === "number" ? "Cùng NCC và cùng số phiếu, nhưng còn chỗ đọc khác nhau hoặc chưa chắc." : "Không so được số phiếu; cùng NCC, ngày, số lượng và tên hàng gần giống.";
}

export function DuplicateGroupCard(props: GroupCardProps) {
  const { group } = props;
  const [choice, setChoice] = useState<GroupChoice>(() => suggestedChoice(group));
  const [photos, setPhotos] = useState(false);
  const kept = group.open.find((s) => s.key === choice.keep)!;
  const single = group.open.length === 1;
  const canExclude = group.kind === "paper" && group.open.length > 2;
  const choosesKept = group.mergeable && !firstRecordedKeeps(group);
  const asksCopy = asksAboutCopy(group);
  const compared = group.listedCopy ?? kept;
  const setKeep = (key: string) => setChoice((c) => choiceKeeping(group, key, c.different));
  const toggleDifferent = (key: string) =>
    setChoice((c) => ({ ...c, different: c.different.includes(key) ? c.different.filter((k) => k !== key) : [...c.different, key] }));

  return (
    <section className="space-y-3 rounded-lg border p-4" aria-label={groupTitle(group)}>
      <div>
        <h3 className="font-medium">{groupTitle(group)}</h3>
        <p className="text-sm text-muted-foreground">{groupReason(group)}</p>
        {group.apart.length > 0 && (
          <p className="text-sm">
            Đã xác nhận trước đây là hai phiếu khác nhau: {group.apart.map((pair) => pair.split("|").map(slipName).join(" và ")).join("; ")}. Bỏ dấu «Là phiếu
            khác» rồi bấm «Cùng một phiếu» thì quyết định đó bị thay.
          </p>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {group.listedCopy && (
          <SlipCopy slip={group.listedCopy} differences={differencesFrom(compared, group.listedCopy)}>
            <p className="border-t pt-2 text-muted-foreground">Đã xác nhận có trong bảng kê</p>
          </SlipCopy>
        )}
        {(asksCopy ? [...group.open].reverse() : group.open).map((slip) => (
          <SlipCopy key={slip.key} slip={slip} differences={differencesFrom(asksCopy && slip === kept ? slip : compared, slip)}>
            {asksCopy && slip === kept && <p className="border-t pt-2 text-muted-foreground">Bảng kê</p>}
            {!single && !asksCopy && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-2">
                {choosesKept && group.keepable.length > 1 && group.keepable.includes(slip.key) && (
                  <label className="flex items-center gap-2">
                    <input type="radio" name={`keep-${group.key}`} checked={slip.key === choice.keep} onChange={() => setKeep(slip.key)} /> Giữ bản này
                  </label>
                )}
                {choosesKept && group.keepable.length === 1 && slip.key === choice.keep && <span className="text-muted-foreground">Bản được giữ</span>}
                {canExclude && slip.key !== choice.keep && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={choice.different.includes(slip.key)} onChange={() => toggleDifferent(slip.key)} /> Là phiếu khác
                  </label>
                )}
              </div>
            )}
          </SlipCopy>
        ))}
      </div>
      {group.settled.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Đã xử lý trước đó: {group.settled.map((s) => `phiếu ${s.no} của tệp #${s.fileId} (${s.state === "skipped" ? "đã bỏ qua" : STATE_LABEL[s.state].toLowerCase()})`).join(", ")}.
        </p>
      )}
      <Button type="button" variant="outline" size="sm" aria-expanded={photos} onClick={() => setPhotos((v) => !v)}>{photos ? "Ẩn ảnh" : "So ảnh"}</Button>
      {photos && <SlipPhotos slips={[...(group.listedCopy ? [group.listedCopy] : []), ...group.open, ...group.settled]} />}
      {single ? <HeldChoice {...props} /> : <PaperChoice {...props} choice={choice} />}
    </section>
  );
}

const REMOVE_CONFIRM = "Bản thừa đang có trong sổ sẽ bị gỡ, kèm công nợ của nó.";

function PaperChoice({ group, pending, choice, onDecide }: GroupCardProps & { choice: GroupChoice }) {
  const same = samePaperVerdict(group, choice, []);
  const different = allDifferentVerdict(group, []);
  const effects = effectsOf(group, same);
  const splits = splitsKept(group, same);
  const canMerge = group.mergeable && (same.same.length > 0 || splits);
  const mergeLabel = splits ? `Tách ${slipName(choice.keep)}` : group.kind === "statement" && !asksAboutCopy(group) ? "Đã có trong bảng kê" : "Cùng một phiếu";
  const decideSame = () => {
    if (effects.removes && !window.confirm([REMOVE_CONFIRM, ...effects.losses, ...effects.steps, "Làm tiếp?"].join("\n\n"))) return;
    onDecide(same);
  };
  const recordsWhenDifferent = effectsOf(group, different).steps;
  return (
    <div className="space-y-2 text-sm">
      {!group.mergeable && (
        <p>
          Phiếu lẻ đã có trong sổ, còn bảng kê thì chưa. Khi duyệt bảng kê, bỏ các dòng đã có trong sổ rồi mới ghi. Nếu hai chứng từ không liên
          quan thì bấm «Không phải trùng».
        </p>
      )}
      {canMerge && (
        <ul className="list-disc pl-5 text-muted-foreground" aria-label="Phần mềm sẽ làm">
          {effects.steps.map((s) => <li key={s}>{s}</li>)}
        </ul>
      )}
      {canMerge && effects.losses.length > 0 && (
        <div role="note" className="rounded-md border border-amber-300 p-2">
          <p className="font-medium">Xem lại ảnh trước khi bấm</p>
          {effects.losses.map((l) => <p key={l}>{l}</p>)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {group.mergeable && (
          <Button type="button" disabled={pending || !canMerge} onClick={decideSame}>{mergeLabel}</Button>
        )}
        <Button type="button" variant="outline" disabled={pending} onClick={() => onDecide(different)}>Không phải trùng</Button>
        {(recordsWhenDifferent.length > 0 || group.open.length > 2) && (
          <span className="text-muted-foreground">
            «Không phải trùng»: {[...(group.open.length > 2 ? ["Mọi phiếu trong thẻ là các tờ khác nhau."] : []), ...recordsWhenDifferent].join(" ")}
          </span>
        )}
      </div>
    </div>
  );
}

/** Phiếu giữ lại mà không còn bản nào khác để so: hoặc ghi, hoặc bỏ hẳn. */
function HeldChoice({ group, pending, warnings, onDecide }: GroupCardProps) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [slip] = group.open;
  const toggle = (key: string) => setTicked((t) => {
    const next = new Set(t);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const skip = () => {
    if (!window.confirm("Bỏ hẳn phiếu này? Số liệu đã duyệt của nó sẽ mất; muốn ghi sau này thì phải nhập tay.")) return;
    onDecide({ kind: "skip", groupKey: group.key, fingerprint: group.fingerprint, slip: { fileId: slip.fileId, no: slip.no } });
  };
  return (
    <div className="space-y-2 text-sm">
      {warnings.length > 0 && (
        <fieldset className="space-y-1 rounded-md border border-amber-300 p-3">
          <legend className="px-1 font-medium">Cần xác nhận — tick từng câu nếu vẫn ghi</legend>
          {warnings.map((w) => (
            <label key={w.key} className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={ticked.has(w.key)} onChange={() => toggle(w.key)} /> <span>{w.text}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={pending || warnings.some((w) => !ticked.has(w.key))} onClick={() => onDecide(allDifferentVerdict(group, [...ticked]))}>Ghi vào sổ</Button>
        <Button type="button" variant="outline" disabled={pending} onClick={skip}>Không ghi</Button>
      </div>
    </div>
  );
}
