"use client";

/**
 * Các phần của trang rà soát: các tờ chắc chắn trùng (chọn sẵn, xác nhận một lần), các tờ cần xem từng thẻ, các dòng nhập tay có
 * thể đã gồm phiếu chưa duyệt, các ảnh đã ghi để đánh dấu «Đã kiểm tra và duyệt», và các quyết định đã lưu để xét lại. Câu báo kết quả nằm ở đầu trang vì thẻ vừa xử lý
 * biến mất khỏi danh sách.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { outcomeText } from "@/lib/hop-tep-ai/duplicate-review-choice";
import type { DuplicateReviewModel, GroupView } from "@/lib/hop-tep-ai/duplicate-review-data";
import { MAX_CERTAIN_GROUPS, type DuplicateVerdict } from "@/lib/hop-tep-ai/duplicate-review-schema";
import { confirmCertainGroups, decideDuplicateGroup } from "@/lib/hop-tep-ai/duplicate-review-service";
import type { RecordWarning } from "@/lib/hop-tep-ai/duplicate-slip-ledger";
import { DecisionHistory } from "./decision-history";
import { DuplicateGroupCard, groupReason, groupTitle } from "./duplicate-group-card";
import { HandEnteredRows } from "./hand-entered-rows";
import { PhotoChecklist } from "./photo-checklist";
import { useReviewAction } from "./use-review-action";

const NO_WARNINGS: readonly RecordWarning[] = [];

export function DuplicateReview({ model }: { model: DuplicateReviewModel }) {
  const { pending, message, run } = useReviewAction();
  /** Điều phải tick của phiếu giữ lại chưa ghi được, theo `key` của phiếu. */
  const [warnings, setWarnings] = useState<ReadonlyMap<string, readonly RecordWarning[]>>(new Map());

  const decide = (verdict: DuplicateVerdict) => run(() => decideDuplicateGroup(verdict), (result) => {
    setWarnings((all) => new Map([...all, ...result.unrecorded.map((u) => [`${u.slip.fileId}:${u.slip.no}`, u.warnings] as const)]));
    const { ok, lines } = outcomeText(result);
    return { ok, text: lines.join("\n") };
  });
  const confirmAll = (groups: readonly GroupView[]) => run(
    () => confirmCertainGroups(groups.map((g) => ({ groupKey: g.key, fingerprint: g.fingerprint }))),
    ({ confirmed, failed, closed }) => ({
      ok: failed.length === 0,
      text: [
        `Đã xác nhận ${confirmed} tờ phiếu.`, ...(closed.length > 0 ? [`Đã đóng ${closed.map((id) => `tệp #${id}`).join(", ")}: mọi phiếu của tệp đã có trong sổ từ ảnh khác.`] : []),
        ...(failed.length > 0 ? [`${failed.length} tờ chưa xác nhận được: ${[...new Set(failed)].join("; ")}`] : []),
      ].join("\n"),
    }),
  );

  const certain = model.groups.filter((g) => g.certain);
  const unsure = model.groups.filter((g) => !g.certain);
  const card = (group: GroupView) => (
    <DuplicateGroupCard key={`${group.key}|${group.fingerprint}`} group={group} pending={pending} onDecide={decide}
      warnings={group.open.length === 1 ? warnings.get(group.open[0].key) ?? NO_WARNINGS : NO_WARNINGS} />
  );

  return (
    <div className="space-y-8">
      {message && (
        <p role="status" className={`whitespace-pre-line rounded-md border p-3 text-sm ${message.ok ? "border-emerald-300" : "border-amber-300"}`}>{message.text}</p>
      )}
      {model.groups.length === 0 && <EmptyState title="Không còn phiếu nào nghi trùng" description="Phiếu trùng mới sẽ hiện ở đây khi có thêm ảnh." />}
      {certain.length > 0 && <CertainGroups key={certain.map((g) => g.key).join()} groups={certain} pending={pending} onConfirm={confirmAll} card={card} />}
      {unsure.length > 0 && (
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Cần xem ({unsure.length})</h2>
            <p className="text-sm text-muted-foreground">Phần mềm không đủ chắc hoặc phải thay đổi sổ, nên xét từng thẻ. Chỗ tô vàng là chỗ khác bản được giữ; các bản đều đang chờ duyệt thì so với bản đầu tiên.</p>
          </div>
          {unsure.map(card)}
        </section>
      )}
      <HandEnteredRows rows={model.handRows} />
      <PhotoChecklist photos={model.photos} />
      <DecisionHistory decisions={model.decisions} />
    </div>
  );
}

function CertainGroups({ groups, pending, onConfirm, card }: {
  groups: readonly GroupView[]; pending: boolean; onConfirm: (groups: readonly GroupView[]) => void; card: (group: GroupView) => React.ReactNode;
}) {
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const flip = (set: typeof setLeft, key: string) => set((s) => {
    const next = new Set(s);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const selected = groups.filter((g) => !left.has(g.key));
  const chosen = selected.slice(0, MAX_CERTAIN_GROUPS);
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Chắc chắn trùng ({groups.length})</h2>
        <p className="text-sm text-muted-foreground">{groupReason(groups[0])} Sổ không bị đổi khi xác nhận: các bản thừa chưa từng được ghi.</p>
      </div>
      <Button type="button" disabled={pending || chosen.length === 0} onClick={() => onConfirm(chosen)}>
        {selected.length > chosen.length ? `Xác nhận ${chosen.length} tờ đầu trong ${selected.length} tờ đã chọn` : `Xác nhận ${chosen.length} tờ đã chọn`}
      </Button>
      <ul className="space-y-2">
        {groups.map((g) => (
          <li key={g.key} className="space-y-2">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={!left.has(g.key)} onChange={() => flip(setLeft, g.key)} />
                <span>{groupTitle(g)} — {g.open[0].supplier ?? "không rõ NCC"}, số {g.open[0].slipNumber}</span>
              </label>
              <Button type="button" variant="ghost" size="sm" aria-expanded={opened.has(g.key)} onClick={() => flip(setOpened, g.key)}>{opened.has(g.key) ? "Thu gọn" : "Xem"}</Button>
            </div>
            {opened.has(g.key) && card(g)}
          </li>
        ))}
      </ul>
    </section>
  );
}
