/**
 * Lựa chọn của chủ trên thẻ một nhóm phiếu trùng: giữ bản nào, bản nào là phiếu khác; đổi thành lệnh gửi server, và thành các
 * câu nói trước phần mềm sẽ làm gì với từng bản. Chỗ hai bản khác nhau (số, ngày, dòng) cũng tính ở đây để tô nổi.
 *
 * Module thuần, dùng được ở client và server.
 */

import { isIsoDate } from "./delivery-draft";
import { printedTextKey } from "./delivery-slip-set";
import { identicalNumberParts, slipNumberParts } from "./delivery-slip-number";
import { pairKey, type SlipRef } from "./delivery-duplicate-groups";
import type { GroupView, SlipView } from "./duplicate-review-data";
import type { VerdictOutcome } from "./duplicate-review-apply";
import type { DecideVerdict } from "./duplicate-review-schema";

export interface GroupChoice {
  /** `key` của bản được giữ. */
  keep: string;
  /** `key` các bản là phiếu khác. */
  different: readonly string[];
}

/** Giữ bản `keep`; bản nào từng được xác nhận là phiếu khác với nó thì đánh dấu sẵn, để một lần bấm không lật quyết định cũ. */
export function choiceKeeping(group: GroupView, keep: string, different: readonly string[] = []): GroupChoice {
  const slipOf = (key: string) => group.open.find((s) => s.key === key)!;
  const known = group.open.filter((s) => s.key !== keep && group.apart.includes(pairKey(slipOf(keep), s))).map((s) => s.key);
  return { keep, different: [...new Set([...different.filter((key) => key !== keep), ...known])] };
}

/** Gợi ý sẵn: giữ bản đứng đầu, mọi bản khác là bản chụp lại của nó. */
export const suggestedChoice = (group: GroupView): GroupChoice => choiceKeeping(group, group.keepable[0]);

/** Chưa bản nào được duyệt: không phải chọn bản để giữ, tệp nào được ghi trước thì phiếu vào sổ từ tệp đó. */
export const firstRecordedKeeps = (group: GroupView): boolean => group.kind === "paper" && group.open.every((s) => s.state === "waiting");

/** Nhóm bảng kê mà câu hỏi là "có phải bản chụp lại của phiếu lẻ đã tính vào bảng kê không". */
export const asksAboutCopy = (group: Pick<GroupView, "listedCopy">): boolean => group.listedCopy !== null;

/** Tách bản được giữ ra: mọi bản kia là phiếu khác với nó, còn chúng có là cùng một tờ hay không thì xét tiếp. */
export const splitsKept = (group: GroupView, { keep, same, different }: DecideVerdict): boolean =>
  group.kind === "paper" && keep !== null && same.length === 0 && different.length > 1;

const refOf = ({ fileId, no }: SlipRef): SlipRef => ({ fileId, no });
const baseOf = (group: GroupView) => ({ kind: "decide" as const, groupKey: group.key, fingerprint: group.fingerprint });

export function samePaperVerdict(group: GroupView, choice: GroupChoice, acks: readonly string[]): DecideVerdict {
  const rest = group.open.filter((s) => s.key !== choice.keep);
  return {
    ...baseOf(group), keep: refOf(group.open.find((s) => s.key === choice.keep)!), acks: [...acks],
    same: rest.filter((s) => !choice.different.includes(s.key)).map(refOf), different: rest.filter((s) => choice.different.includes(s.key)).map(refOf),
  };
}

export const allDifferentVerdict = (group: GroupView, acks: readonly string[]): DecideVerdict =>
  ({ ...baseOf(group), keep: null, same: [], different: group.open.map(refOf), acks: [...acks] });

type ViewLine = SlipView["lines"][number];

/**
 * Với mỗi dòng của `slip`: bản kia có dòng cùng ngày cùng số lượng không (mỗi dòng khớp một lần). Dòng mà một bên không đọc
 * được ngày thì so theo số lượng: thiếu ngày là chỗ chưa đọc được, không phải một dòng chỉ bản này có.
 */
export function matchedLines(slip: SlipView, other: SlipView): boolean[] {
  const left = [...other.lines];
  const take = (l: ViewLine, sameDay: (o: ViewLine) => boolean): boolean => {
    const at = left.findIndex((o) => Object.is(o.qty, l.qty) && sameDay(o));
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  };
  const exact = slip.lines.map((l) => take(l, (o) => o.date === l.date));
  return slip.lines.map((l, i) => exact[i] || take(l, (o) => !isIsoDate(o.date) || !isIsoDate(l.date)));
}

export interface SlipDifferences {
  number: boolean;
  date: boolean;
  supplier: boolean;
  project: boolean;
  /** Theo thứ tự dòng của phiếu: true khi bản được giữ không có dòng này. */
  lines: boolean[];
}

const isReviewed = (s: SlipView): boolean => s.state === "recorded" || s.state === "held";

/**
 * Hai bản đã duyệt thì so NCC đã chọn. Còn lại so tên in trên hai phiếu (viết dài ngắn khác nhau không tính là khác): tên trong
 * sổ là tên danh mục, thường khác hẳn tên thương hiệu in trên phiếu. Có bản không in tên thì so NCC của tệp.
 */
function supplierDiffers(kept: SlipView, slip: SlipView): boolean {
  const [a, b] = [printedTextKey(kept.printedSupplier ?? ""), printedTextKey(slip.printedSupplier ?? "")];
  if (a !== "" && b !== "" && !(isReviewed(kept) && isReviewed(slip))) return !a.includes(b) && !b.includes(a);
  return kept.supplierId !== null && slip.supplierId !== null && kept.supplierId !== slip.supplierId;
}

/** Tên NCC in trên phiếu đã duyệt, khi nó khác tên trong danh mục; null khi không có gì để nói thêm. */
export const printedNameBeside = (s: SlipView): string | null =>
  (s.printedSupplier !== null && printedTextKey(s.printedSupplier) !== printedTextKey(s.supplier ?? "") ? s.printedSupplier : null);

/** Chỗ `slip` khác bản được giữ. */
export function differencesFrom(kept: SlipView, slip: SlipView): SlipDifferences {
  if (kept.key === slip.key) return { number: false, date: false, supplier: false, project: false, lines: slip.lines.map(() => false) };
  return {
    number: (kept.slipNumber !== null || slip.slipNumber !== null) && !identicalNumberParts(slipNumberParts(kept.slipNumber), slipNumberParts(slip.slipNumber)),
    date: kept.date !== slip.date,
    supplier: supplierDiffers(kept, slip),
    project: kept.projectId !== null && slip.projectId !== null && kept.projectId !== slip.projectId,
    lines: matchedLines(slip, kept).map((m) => !m),
  };
}

export interface VerdictEffects {
  /** Phần mềm sẽ làm gì, mỗi câu một bản. */
  steps: string[];
  /** Thứ chỉ có ở bản sắp gỡ: phải xem lại trước khi bấm. */
  losses: string[];
  /** Có dòng sổ bị gỡ. */
  removes: boolean;
}

const nameOf = (s: SlipRef) => `phiếu ${s.no} của tệp #${s.fileId}`;
const listOf = (slips: readonly SlipRef[]) => slips.map(nameOf).join(", ");
const sentence = (text: string) => `${text[0].toUpperCase()}${text.slice(1)}`;

/** Bảng kê có nhiều dòng hơn phiếu lẻ nên không so được số dòng có giá: chỉ nêu khi nó còn dòng chưa có giá. */
function priceLoss(kind: GroupView["kind"], kept: SlipView, extra: SlipView): string[] {
  const [name, other] = [sentence(nameOf(extra)), nameOf(kept)];
  if (kind === "paper") return extra.pricedLines > kept.pricedLines ? [`${name} có đơn giá ở ${extra.pricedLines} dòng, ${other} chỉ có ở ${kept.pricedLines} dòng.`] : [];
  const unpriced = kept.lines.length - kept.pricedLines;
  return extra.pricedLines > 0 && unpriced > 0 && kept.state !== "waiting"
    ? [`${name} có đơn giá ở ${extra.pricedLines} dòng; bảng kê (${other}) còn ${unpriced}/${kept.lines.length} dòng chưa có đơn giá.`] : [];
}

function lossesOf(kind: GroupView["kind"], kept: SlipView, extra: SlipView): string[] {
  const missing = matchedLines(extra, kept).filter((m) => !m).length;
  const [name, other] = [sentence(nameOf(extra)), nameOf(kept)];
  return [
    ...(missing > 0 ? [`${name} có ${missing} dòng mà ${other} không có.`] : []), ...priceLoss(kind, kept, extra),
    ...(extra.withVat && !kept.withVat && kept.state !== "waiting" ? [`${name} có thuế GTGT, ${other} thì không.`] : []),
  ];
}

export function effectsOf(group: GroupView, verdict: DecideVerdict): VerdictEffects {
  const find = (ref: SlipRef) => group.open.find((s) => s.fileId === ref.fileId && s.no === ref.no)!;
  const kept = verdict.keep && find(verdict.keep);
  const extras = verdict.same.map(find);
  const recordStep = (s: SlipView) => `Ghi ${nameOf(s)} vào sổ với số liệu trên thẻ.`;
  const keepStep = (s: SlipView): string[] => {
    if (s.state === "held") return [recordStep(s)];
    return s.state === "recorded" ? [`Giữ ${nameOf(s)} trong sổ.`] : [];
  };
  const extraStep = (s: SlipView): string => {
    if (s.state === "recorded") return `Gỡ ${nameOf(s)} khỏi sổ: ${s.lines.length} dòng${s.withVat ? " và dòng thuế GTGT" : ""}, kèm công nợ của chúng.`;
    if (group.kind === "statement" && kept?.state !== "recorded") return `Khi bảng kê vào sổ cùng các dòng này thì không ghi ${nameOf(s)} nữa.`;
    return s.state === "waiting" ? `Không ghi ${nameOf(s)} khi duyệt tệp đó.` : `Không ghi ${nameOf(s)}.`;
  };
  const different = verdict.different.map(find);
  const asked = !kept && group.asksNext ? group.open[1] : null;
  const heldApart = different.filter((s) => s.state === "held" && s !== asked);
  const differentSteps = kept && different.length > 1
    ? [`${sentence(listOf(different))}: còn giống nhau thì xét tiếp ở thẻ riêng${heldApart.length > 0 ? "; phiếu giữ lại không giống phiếu nào nữa thì được ghi vào sổ" : ""}.`]
    : [...(asked ? [`${sentence(nameOf(asked))} còn giống bảng kê ở chỗ khác nên được hỏi tiếp.`] : []), ...heldApart.map(recordStep)];
  const mergeSteps = kept && firstRecordedKeeps(group)
    ? ["Tệp nào được ghi trước thì phiếu vào sổ từ tệp đó; các bản còn lại tự bỏ qua."]
    : [...(kept ? keepStep(kept) : []), ...extras.map(extraStep)];
  return {
    steps: [...(kept && splitsKept(group, verdict) ? [`${sentence(nameOf(kept))} là một tờ riêng.`, ...(kept.state === "held" ? [recordStep(kept)] : [])] : mergeSteps), ...differentSteps],
    losses: kept ? extras.flatMap((s) => lossesOf(group.kind, kept, s)) : [],
    removes: extras.some((s) => s.state === "recorded"),
  };
}

/** Kết quả sau khi bấm, mỗi câu một việc. `ok` false khi còn phiếu chưa ghi được. */
export function outcomeText(result: Omit<VerdictOutcome, "supplierIds"> & { closed: readonly number[] }): { ok: boolean; lines: string[] } {
  const lines = [
    ...(result.removed.length > 0 ? [`Đã gỡ ${listOf(result.removed)} khỏi sổ.`] : []),
    ...(result.recorded.length > 0 ? [`Đã ghi ${listOf(result.recorded)} vào sổ.`] : []),
    ...(result.closed.length > 0 ? [`Đã đóng ${result.closed.map((id) => `tệp #${id}`).join(", ")}: mọi phiếu của tệp đã có trong sổ từ ảnh khác.`] : []),
    ...(result.undecided.length > 0 ? [`${sentence(listOf(result.undecided))} còn giống ${result.undecided.length > 1 ? "nhau" : "phiếu khác"}: xét tiếp ở thẻ riêng.`] : []),
    ...result.unrecorded.map((u) =>
      `Chưa ghi được ${nameOf(u.slip)}: ${(u.message ?? "còn điều phải xác nhận, xem ở thẻ của phiếu này").replace(/\.$/, "")}. Phiếu vẫn được giữ lại.`),
    ...result.notes,
  ];
  return { ok: result.unrecorded.length === 0, lines: lines.length > 0 ? lines : ["Đã lưu."] };
}
