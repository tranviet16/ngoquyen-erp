/**
 * Từ lựa chọn của chủ cho một nhóm phiếu: các quyết định phải lưu, và các quyết định cũ phải thu hồi vì trái với chúng.
 *
 * Một phiếu chỉ là đầu của một quyết định "cùng tờ" (partial unique index), nên gộp hai tờ thì nối phiếu cuối chuỗi của tờ này
 * vào bản được giữ của tờ kia: các bản đã xác nhận từ trước đi theo, không phải hỏi lại.
 *
 * Nhóm bảng kê mà câu hỏi là "có phải bản chụp lại của phiếu lẻ đã tính vào bảng kê không" (`listedCopy`) thì quyết định nối
 * hai phiếu lẻ với nhau, không nối với bảng kê: dòng của bảng kê đã tính cho phiếu kia.
 *
 * Module thuần.
 */

import { pairKey, readKey, slipKey, type DuplicateDecision, type DuplicateGroup, type DuplicateReview, type PoolSlip, type SlipId, type SlipRef } from "./delivery-duplicate-groups";
import type { DecideVerdict } from "./duplicate-review-schema";

export type DecisionRow = Omit<DuplicateDecision, "id">;

export interface DecisionChanges {
  added: DecisionRow[];
  /** Id các quyết định bị thu hồi. */
  revoked: number[];
  /**
   * Phiếu còn phải xét tiếp nên chưa được ghi: các phiếu khác tờ với bản được giữ mà còn giống nhau (trừ khi chủ nói mọi phiếu
   * đều khác nhau), hay phiếu còn giống một phiếu lẻ khác của bảng kê.
   */
  undecided: PoolSlip[];
}

const idOf = ({ fileId, no, readToken }: SlipId): SlipId => ({ fileId, no, readToken });

export function decisionChanges(
  verdict: DecideVerdict, group: DuplicateGroup, { settled, relatives }: Pick<DuplicateReview, "settled" | "relatives">, decisions: readonly DuplicateDecision[],
): DecisionChanges {
  const byKey = new Map(group.open.map((s) => [slipKey(s), s]));
  const slipOf = (ref: SlipRef) => byKey.get(slipKey(ref))!;
  const keep = verdict.keep && slipOf(verdict.keep);
  const [same, different] = [verdict.same.map(slipOf), verdict.different.map(slipOf)];

  const [statement, single] = group.kind === "statement" ? group.open : [];
  const pairs = keep ? [keep, ...same].flatMap((a) => different.map((b) => [a, b] as const))
    : single && group.listedCopy ? [[group.listedCopy, single] as const]
      : different.flatMap((a, i) => different.slice(i + 1).map((b) => [a, b] as const));
  const rootOf = (s: SlipId) => readKey(settled.rootOf(s));
  // Hai bản từng được xác nhận là một tờ mà nay là hai tờ: không biết các bản khác theo bên nào, nên tờ đó tách rời hết.
  const split = new Set(pairs.filter(([a, b]) => rootOf(a) === rootOf(b)).map(([a]) => rootOf(a)));
  const paperOf = (s: PoolSlip): readonly PoolSlip[] => (split.has(rootOf(s)) ? [s] : settled.paperOf(s));

  const stored = new Set(decisions.filter((d) => d.verdict === "different").map((d) => `${pairKey(d.slip, d.other)}|${d.slip.readToken}|${d.other.readToken}`));
  const added: DecisionRow[] = pairs.filter(([a, b]) => !settled.apart(a, b))
    // Luôn đặt phiếu có id tệp và số thứ tự nhỏ hơn ở trước, để một cặp chỉ có một cách lưu.
    .map(([a, b]) => ((a.fileId - b.fileId || a.no - b.no) < 0 ? [a, b] : [b, a]))
    .filter(([a, b]) => !stored.has(`${pairKey(a, b)}|${a.readToken}|${b.readToken}`))
    .map(([a, b]) => ({ verdict: "different", slip: idOf(a), other: idOf(b) }));

  const sources = new Set<string>();
  const onePaper = new Set<string>();
  /** Phiếu mà các bản thừa được nối vào; null khi lựa chọn là "đã có trong bảng kê". */
  const original = group.kind === "paper" ? keep : group.listedCopy;
  if (keep && !original) added.push(...same.map((s): DecisionRow => ({ verdict: "listed", slip: idOf(s), other: idOf(keep) })));
  if (keep && original) {
    for (const s of paperOf(original)) onePaper.add(slipKey(s));
    for (const copy of same) {
      if (onePaper.has(slipKey(copy))) continue;
      const copies = paperOf(copy);
      const root = copies.find((s) => readKey(s) === rootOf(s));
      // Phiếu cuối chuỗi đã bỏ hay đã đọc lại thì nối thẳng từng bản đang có, để quyết định nói về các phiếu chủ còn thấy.
      for (const from of root ? [root] : copies) {
        added.push({ verdict: "same", slip: idOf(from), other: idOf(original) });
        sources.add(slipKey(from));
      }
      for (const s of copies) onePaper.add(slipKey(s));
    }
  }

  const contradicts = (d: DuplicateDecision): boolean => {
    if (d.verdict === "different") return onePaper.has(slipKey(d.slip)) && onePaper.has(slipKey(d.other));
    if (d.verdict === "listed") return single !== undefined && rootOf(d.slip) === rootOf(single) && (keep !== null || rootOf(d.other) === rootOf(statement!));
    return sources.has(slipKey(d.slip)) || split.has(rootOf(d.slip));
  };

  const related = (a: PoolSlip, b: PoolSlip) => (relatives.get(slipKey(a)) ?? []).some((s) => slipKey(s) === slipKey(b));
  const alike = () => different.filter((a) => different.some((b) => a !== b && !settled.apart(a, b) && (related(a, b) || related(b, a))));
  return { added, revoked: decisions.filter(contradicts).map((d) => d.id), undecided: keep ? alike() : single && group.asksNext ? [single] : [] };
}
