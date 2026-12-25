/**
 * Gom các phiếu giao hàng ở nhiều ảnh thành từng nhóm "có thể là cùng một tờ" để chủ rà soát. Quy tắc nhận ra một cặp:
 * `delivery-slip-relation.ts`. Mức chắc chắn: `delivery-certain-copy.ts`. Hiệu lực các quyết định của chủ:
 * `delivery-duplicate-resolve.ts`.
 *
 * Bảng kê liệt kê nhiều phiếu lẻ nên không gộp vào nhóm: mỗi cặp (bảng kê, phiếu lẻ) là một nhóm riêng, chỉ bỏ được phiếu lẻ
 * vì bảng kê còn các dòng khác. Phiếu giống một phiếu lẻ **đã tính vào bảng kê** cũng là một nhóm với bảng kê đó, nhưng câu hỏi
 * là nó có phải bản chụp lại của phiếu lẻ kia không (`listedCopy`): dòng của bảng kê đã tính cho phiếu kia rồi.
 *
 * Module thuần, dùng được ở client và server.
 */

import { certainlySamePaper } from "./delivery-certain-copy";
import { sameSupplier } from "./delivery-cross-file-match";
import {
  KEEP_RANK, pairKey, prepare, readKey, resolveDecisions, slipKey, type DuplicateDecision, type PoolSlip, type Prepared, type SettledDecisions,
} from "./delivery-duplicate-resolve";
import { candidatePairs, relationBetween, sameLines, type SlipRelation } from "./delivery-slip-relation";

export { pairKey, readKey, recordedCopyOf, resolveDecisions, slipKey } from "./delivery-duplicate-resolve";
export type { DuplicateDecision, PoolSlip, SettledDecisions, SlipId, SlipRef } from "./delivery-duplicate-resolve";

export interface DuplicateGroup {
  /** Các phiếu còn phải xét, viết liền; đổi khi nhóm đổi. */
  key: string;
  kind: "paper" | "statement";
  /** Mọi cặp đều chắc chắn: chọn sẵn, xác nhận hàng loạt được. */
  certain: boolean;
  /** Các bản còn phải xét; bản nên giữ đứng đầu. */
  open: PoolSlip[];
  /** Các bản đã xử lý từ trước của cùng tờ: đã xác nhận là bản thừa, hoặc đã bỏ qua lúc ghi. */
  settled: PoolSlip[];
  /** Các bản được phép chọn để giữ (`slipKey`): bản đã ghi, không có thì bản giữ lại, không có nữa thì bản đang chờ. */
  keepable: string[];
  /** Có cặp nào cùng số phiếu không, hay chỉ trùng nội dung. */
  by: "number" | "content";
  /** Các cặp (`pairKey`) trong nhóm đã được xác nhận là hai phiếu khác nhau; chúng ở chung nhóm vì cùng giống một phiếu thứ ba. */
  apart: string[];
  /**
   * Nhóm bảng kê: phiếu lẻ đã tính vào bảng kê mà phiếu đang xét có thể là bản chụp lại. Có thì câu hỏi là "có phải bản chụp
   * lại của phiếu đó không", không phải "có trong bảng kê không". Giống nhiều phiếu lẻ thì hỏi từng phiếu, giống nhất trước.
   */
  listedCopy: PoolSlip | null;
  /** Trả lời "không phải" thì vẫn còn câu hỏi khác giữa hai phiếu này: phiếu đang xét chưa được ghi vội. */
  asksNext: boolean;
  /** Gộp được. Bảng kê chưa vào sổ mà phiếu lẻ đã vào thì không: bỏ phiếu lẻ là mất nó, bỏ bảng kê là mất dòng khác. */
  mergeable: boolean;
}

export interface DuplicateReview {
  groups: DuplicateGroup[];
  settled: SettledDecisions;
  /**
   * Các phiếu có thể là cùng tờ với một phiếu (`slipKey`), kể cả phiếu đã xử lý; trừ cặp đã xác nhận khác nhau. Phiếu lẻ có
   * bảng kê chứa nó ở đây, bảng kê thì không có phiếu lẻ: một dòng có trong sổ không thay được cả bảng kê.
   */
  relatives: ReadonlyMap<string, PoolSlip[]>;
}

const byPreference = (a: PoolSlip, b: PoolSlip): number =>
  KEEP_RANK[b.state] - KEEP_RANK[a.state] || Number(b.checked) - Number(a.checked) || Number(b.openable) - Number(a.openable)
  || b.pricedLines - a.pricedLines || Number(b.withVat) - Number(a.withVat) || a.doubtCount - b.doubtCount || a.fileId - b.fileId || a.no - b.no;

/** `open`: bản nên giữ đứng đầu. */
function certainGroup(open: readonly Prepared[], apart: SettledDecisions["apart"]): boolean {
  const recorded = open.filter((s) => s.slip.state === "recorded").length;
  // Hai bản cùng trong sổ thì phải gỡ dòng sổ; không còn bản nào trong sổ mà có bản giữ lại thì phải ghi: để chủ xem từng nhóm.
  if (open.length < 2 || recorded > 1 || (recorded === 0 && open.some((s) => s.slip.state === "held"))) return false;
  if (new Set(open.map((s) => s.slip.fileId)).size !== open.length) return false;
  // Đúng một tờ, nhưng các bản đã duyệt khác công trình, hay bản sắp bỏ có giá hoặc thuế mà bản được giữ không có: chủ phải xem.
  const [kept, ...extras] = open.map((s) => s.slip);
  if (extras.some((s) => s.recorded && kept.recorded && s.projectId !== kept.projectId)) return false;
  if (extras.some((s) => s.pricedLines > kept.pricedLines || (s.withVat && !kept.withVat))) return false;
  const reading = (s: Prepared) => ({ number: s.final.number.parts, doubted: s.final.number.doubted, statement: s.final.statement, lines: s.final.lines });
  return open.every((a, i) => open.slice(i + 1).every((b) =>
    !apart(a.slip, b.slip) && sameSupplier(a.final, b.final) && certainlySamePaper(reading(a), reading(b))));
}

const groupKeyOf = (open: readonly PoolSlip[]): string => open.map(slipKey).sort().join("|");

/** Id các tệp trong khóa của một nhóm; rỗng khi khóa không đúng dạng (khóa đến từ trang). */
export function filesOfGroupKey(key: string): number[] {
  const slips = key.split("|");
  if (!slips.every((s) => /^[1-9]\d{0,8}:[1-9]\d{0,3}$/.test(s))) return [];
  return [...new Set(slips.map((s) => Number(s.split(":")[0])))];
}

/** Phiếu lẻ đã tính vào bảng kê mà phiếu đang xét giống. */
interface ListedCopy {
  slip: PoolSlip;
  by: "number" | "content";
  /** Mức giống: cùng số trước, rồi tới đúng các dòng như nhau. */
  rank: number;
}

/** Câu hỏi giữa một bảng kê và một phiếu. */
interface ListedQuestion {
  statement: PoolSlip;
  slip: PoolSlip;
  /** Bảng kê còn dòng chưa tính cho phiếu nào khớp với phiếu này. */
  listed: boolean;
  /** Mỗi tờ một bản, bản giống nhất. */
  copies: Map<string, ListedCopy>;
}

/**
 * Cùng số với một phiếu đã tính vào bảng kê thì gần như là bản chụp lại của nó. Chỉ giống nội dung thì hỏi dòng còn trống của
 * bảng kê trước, vì hai chuyến cùng khối lượng trong một ngày trông giống hệt nhau.
 */
function askedCopy({ listed, copies }: ListedQuestion): ListedCopy | null {
  const closest = [...copies.values()].sort((a, b) => b.rank - a.rank || a.slip.fileId - b.slip.fileId || a.slip.no - b.slip.no)[0];
  return closest && (closest.by === "number" || !listed) ? closest : null;
}
/** Mọi nhóm còn phải xét, mức chắc chắn trước. */
export function reviewDuplicates(pool: readonly PoolSlip[], decisions: readonly DuplicateDecision[]): DuplicateReview {
  const settled = resolveDecisions(pool, decisions);
  const prepared = new Map(pool.map((s) => [slipKey(s), prepare(s)]));
  const isOpen = (s: PoolSlip) => !settled.keptFor.has(slipKey(s));
  const relatives = new Map<string, PoolSlip[]>();
  const relate = (slip: PoolSlip, to: PoolSlip) => { relatives.set(slipKey(slip), [...(relatives.get(slipKey(slip)) ?? []), to]); };
  const questions = new Map<string, ListedQuestion>();
  const questionOf = (statement: PoolSlip, slip: PoolSlip): ListedQuestion => {
    const key = `${slipKey(statement)}|${slipKey(slip)}`;
    const question = questions.get(key) ?? { statement, slip, listed: false, copies: new Map() };
    questions.set(key, question);
    return question;
  };

  const papers: { a: PoolSlip; b: PoolSlip; relation: Extract<SlipRelation, { covers: false }> }[] = [];
  for (const [x, y] of candidatePairs([...prepared.values()])) {
    const [a, b] = [x.slip, y.slip];
    const relation = settled.apart(a, b) ? null : relationBetween(x, y, settled.linesLeft);
    if (relation === null) continue;
    if (relation.covers) {
      relate(relation.single.slip, relation.statement.slip);
      if (isOpen(relation.statement.slip) && isOpen(relation.single.slip)) questionOf(relation.statement.slip, relation.single.slip).listed = true;
      continue;
    }
    relate(a, b);
    relate(b, a);
    const [listA, listB] = [settled.listedBy.get(slipKey(a)), settled.listedBy.get(slipKey(b))];
    if (!listA && !listB) papers.push({ a, b, relation });
    for (const [copy, list, slip] of [[a, listA, b], [b, listB, a]] as const) {
      if (!list || !isOpen(slip) || slip === list || settled.apart(list, slip)) continue;
      const { copies } = questionOf(list, slip);
      const paper = readKey(settled.rootOf(copy));
      const rank = Number(relation.by === "number") * 2 + Number(sameLines(x.final.lines, y.final.lines));
      if (rank > (copies.get(paper)?.rank ?? -1)) copies.set(paper, { slip: copy, by: relation.by, rank });
      relate(slip, list);
    }
  }

  // Phiếu đã bỏ qua không nối nhóm: hai tờ khác nhau cùng giống một phiếu bỏ qua thì vẫn là hai tờ. Phiếu đã tính vào bảng kê
  // cũng vậy: phiếu giống nó được hỏi ở nhóm của bảng kê.
  const joins = (s: PoolSlip) => s.state !== "skipped" && !settled.listedBy.has(slipKey(s));
  const parent = new Map<string, string>();
  const root = (key: string): string => {
    let at = key;
    while ((parent.get(at) ?? at) !== at) at = parent.get(at)!;
    return at;
  };
  const join = (a: PoolSlip, b: PoolSlip) => { parent.set(root(slipKey(a)), root(slipKey(b))); };
  const members = pool.filter(joins);
  for (const { a, b } of papers) if (joins(a) && joins(b)) join(a, b);
  for (const s of members) for (const copy of settled.paperOf(s)) if (joins(copy)) join(s, copy);
  const byNumber = new Set(papers.filter(({ a, b, relation }) => relation.by === "number" && joins(a) && joins(b)).map(({ a }) => root(slipKey(a))));

  const byRoot = new Map<string, PoolSlip[]>();
  for (const s of members) byRoot.set(root(slipKey(s)), [...(byRoot.get(root(slipKey(s))) ?? []), s]);
  const groups: DuplicateGroup[] = [];
  for (const question of questions.values()) {
    const { statement, slip, listed, copies } = question;
    const copy = askedCopy(question);
    if (slip.state === "skipped" || statement.state === "skipped" || (!listed && !copy)) continue;
    // Hai bên đã ở chung một nhóm "cùng tờ" thì nhóm đó đã nêu.
    if (root(slipKey(statement)) === root(slipKey(slip))) continue;
    groups.push({
      key: groupKeyOf([statement, slip]), kind: "statement", certain: false, open: [statement, slip], settled: [], keepable: [slipKey(statement)],
      by: copy?.by ?? "content", apart: [], listedCopy: copy?.slip ?? null, asksNext: copy !== null && (listed || copies.size > 1), mergeable: statement.state === "recorded" || slip.state !== "recorded",
    });
  }
  const asked = new Set(groups.flatMap((g) => g.open.map(slipKey)));
  for (const [id, all] of byRoot) {
    const open = all.filter(isOpen).sort(byPreference);
    // Một mình thì không có gì để xét, trừ phiếu giữ lại mà bản đã ghi không còn: phải ghi nó, không thì mất lần giao. Đang được
    // hỏi cùng một bảng kê thì trả lời ở đó là đủ.
    if (open.length < 2 && !open.some((s) => s.state === "held" && !asked.has(slipKey(s)))) continue;
    const inGroup = new Set(all.map(slipKey));
    const skipped = new Map(all.flatMap((s) => relatives.get(slipKey(s)) ?? []).filter((s) => s.state === "skipped").map((s) => [slipKey(s), s]));
    groups.push({
      key: groupKeyOf(open), kind: "paper", certain: certainGroup(open.map((s) => prepared.get(slipKey(s))!), settled.apart), open,
      settled: [...all.filter((s) => !isOpen(s)), ...[...skipped.values()].filter((s) => !inGroup.has(slipKey(s)))],
      keepable: open.filter((s) => s.state === open[0].state).map(slipKey), by: byNumber.has(id) ? "number" : "content", mergeable: true, listedCopy: null, asksNext: false,
      apart: open.flatMap((a, i) => open.slice(i + 1).filter((b) => settled.apart(a, b)).map((b) => pairKey(a, b))),
    });
  }
  const firstFile = (g: DuplicateGroup) => Math.min(...g.open.map((s) => s.fileId));
  groups.sort((a, b) => Number(b.certain) - Number(a.certain) || firstFile(a) - firstFile(b) || a.key.localeCompare(b.key));
  return { groups, settled, relatives };
}
