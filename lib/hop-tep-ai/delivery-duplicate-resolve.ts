/**
 * Hiệu lực của các quyết định ở «Rà soát trùng» với các phiếu đang có. Ba loại:
 *   - `same`: hai phiếu là cùng một tờ. Quyết định không ấn định bản nào vào sổ: bản đang có trong sổ là bản được giữ; chưa bản
 *     nào vào sổ thì bản nào được ghi trước sẽ là bản đó. Nhờ vậy bỏ, đọc lại hay bỏ qua một bản không kéo theo mất lần giao;
 *   - `listed`: phiếu lẻ đã nằm trong bảng kê. Chỉ đúng khi bảng kê còn các dòng của phiếu lẻ, và **mỗi dòng chỉ tính cho một
 *     phiếu lẻ**: hai chuyến cùng khối lượng trong một ngày cần hai dòng. Người duyệt bỏ dòng đó lúc ghi bảng kê, hay dòng bị
 *     xóa khỏi sổ, thì lần giao chỉ còn ở phiếu lẻ;
 *   - `different`: hai tờ khác nhau. Áp cho mọi bản của hai tờ đó.
 *
 * Quyết định gắn với đúng lần đọc của phiếu. Phiếu ở giữa một chuỗi `same` bị bỏ hay đọc lại thì các phiếu hai đầu vẫn là một tờ.
 *
 * Module thuần, dùng được ở client và server.
 */

import { comparableOf, otherComparableOf, placesIn, readingOf, type Comparable, type NamedLine, type OtherComparable, type OtherSlip } from "./delivery-cross-file-match";

export interface SlipRef {
  fileId: number;
  no: number;
}

/** Một phiếu của đúng một lần đọc. */
export interface SlipId extends SlipRef {
  readToken: string;
}

export interface PoolSlip extends OtherSlip {
  readToken: string;
  /** Chỗ của phiếu trong ảnh; "" khi AI không nêu. */
  position: string;
  printedProjectText: string | null;
  /** Công trình đã ghi, đã duyệt, hoặc mặc định của tệp. */
  projectId: number | null;
  /** Số chỗ AI đọc chưa chắc. */
  doubtCount: number;
  /** Phiếu giữ lại: bản đã ghi mà nó trùng lúc bấm ghi. */
  copyOf: SlipRef | null;
  /** Ảnh đã được đánh dấu kiểm tra. */
  checked: boolean;
  /** Tệp là ảnh, xem được ngay trên trang (PDF thì chỉ mở ở tab mới). */
  image: boolean;
  /** Với phiếu đã duyệt (trong sổ hoặc giữ lại): số dòng có đơn giá, và có kèm thuế GTGT. Bỏ nhầm bản này là mất giá. */
  pricedLines: number;
  withVat: boolean;
}

export interface DuplicateDecision {
  id: number;
  verdict: "same" | "listed" | "different";
  /** Với `listed`: phiếu lẻ, và bảng kê. */
  slip: SlipId;
  other: SlipId;
}

export const slipKey = (s: SlipRef): string => `${s.fileId}:${s.no}`;
/** Khóa của một phiếu trong đúng một lần đọc. */
export const readKey = (s: SlipId): string => `${slipKey(s)}@${s.readToken}`;
const pairOf = (a: string, b: string): string => [a, b].sort().join("|");
export const pairKey = (a: SlipRef, b: SlipRef): string => pairOf(slipKey(a), slipKey(b));

/** Bản đã vào sổ được giữ trước, rồi tới bản đã duyệt đủ dữ liệu, rồi tới bản còn chờ. */
export const KEEP_RANK: Record<OtherSlip["state"], number> = { recorded: 3, held: 2, waiting: 1, skipped: 0 };

/** Một phiếu với phần dùng để so: như AI đọc, và như người duyệt để lại (`final`). */
export interface Prepared {
  slip: PoolSlip;
  key: string;
  read: OtherComparable;
  final: Comparable;
}

export function prepare(slip: PoolSlip): Prepared {
  const read = otherComparableOf(slip);
  const { recorded } = slip;
  const final = recorded
    ? { ...comparableOf({ ...slip, lines: recorded.liveLines }), number: readingOf(recorded), statement: recorded.statement || read.statement }
    : read;
  return { slip, key: slipKey(slip), read, final };
}

export interface SettledDecisions {
  /**
   * Phiếu không cần xét nữa → bản được giữ của tờ đó, hoặc bảng kê chứa nó. Bản được giữ có thể chưa vào sổ: khi đó phiếu này
   * chưa được bỏ qua ở đâu cả (`recordedCopyOf`).
   */
  keptFor: ReadonlyMap<string, PoolSlip>;
  /** Phần của `keptFor` vì đã có trong bảng kê: phiếu lẻ (`slipKey`) → bảng kê. */
  listedBy: ReadonlyMap<string, PoolSlip>;
  /** Các dòng của bảng kê chưa tính cho phiếu lẻ nào khác `single`. */
  linesLeft: (statement: Prepared, single: Prepared) => readonly NamedLine[];
  /** Mọi bản đang có của cùng tờ theo các quyết định, kể cả chính phiếu đó. */
  paperOf: (slip: SlipId) => readonly PoolSlip[];
  /** Phiếu cuối chuỗi quyết định `same`, đứng tên cho cả tờ. Có thể là phiếu của tệp đã bỏ, hay của lần đọc cũ. */
  rootOf: (slip: SlipId) => SlipId;
  /** Đã xác nhận là hai tờ khác nhau, trực tiếp hoặc qua một bản khác của chúng. */
  apart: (a: SlipId, b: SlipId) => boolean;
}

/** Bản đang có trong sổ của một phiếu đã xác nhận trùng; null khi chưa có, tức phiếu vẫn phải được ghi. */
export const recordedCopyOf = ({ keptFor }: Pick<SettledDecisions, "keptFor">, slip: SlipRef): PoolSlip | null => {
  const kept = keptFor.get(slipKey(slip));
  return kept?.state === "recorded" ? kept : null;
};

/** Các tờ phiếu theo quyết định `same`. */
function papersOf(pool: readonly PoolSlip[], same: readonly DuplicateDecision[]) {
  const next = new Map(same.map((d) => [readKey(d.slip), d.other]));
  /** Phiếu cuối chuỗi. Các quyết định vòng vào nhau thì lấy một phiếu trong vòng: chúng vẫn là một tờ. */
  const rootOf = (slip: SlipId): SlipId => {
    const seen = [slip];
    for (let to = next.get(readKey(slip)); to !== undefined; to = next.get(readKey(to))) {
      const key = readKey(to);
      const again = seen.findIndex((s) => readKey(s) === key);
      if (again >= 0) return seen.slice(again).reduce((first, s) => (readKey(s) < readKey(first) ? s : first));
      seen.push(to);
    }
    return seen[seen.length - 1];
  };
  const papers = new Map<string, PoolSlip[]>();
  for (const s of pool) {
    const root = readKey(rootOf(s));
    const copies = papers.get(root);
    if (copies) copies.push(s);
    else papers.set(root, [s]);
  }
  for (const copies of papers.values()) copies.sort((a, b) => a.fileId - b.fileId || a.no - b.no);

  /** Quyết định gần nhất nêu phiếu này là bản được giữ: hai bản ngang nhau thì theo lựa chọn sau cùng của chủ. */
  const chosenAt = new Map<string, number>();
  for (const d of same) chosenAt.set(readKey(d.other), Math.max(d.id, chosenAt.get(readKey(d.other)) ?? 0));
  const chosen = (s: PoolSlip) => chosenAt.get(readKey(s)) ?? 0;
  /** Bản đứng tên cho tờ phiếu; null khi mọi bản đều đã bị bỏ qua. */
  const keptOf = (copies: readonly PoolSlip[]): PoolSlip | null =>
    copies.filter((s) => s.state !== "skipped").sort((a, b) => KEEP_RANK[b.state] - KEEP_RANK[a.state] || chosen(b) - chosen(a))[0] ?? null;
  return { papers, rootOf, keptOf, paperOf: (slip: SlipId): readonly PoolSlip[] => papers.get(readKey(rootOf(slip))) ?? [] };
}

/** Phiếu đã bỏ qua khó lấy lại nhất nên được xếp dòng trước, rồi tới phiếu giữ lại; phiếu còn chờ mà thiếu dòng thì duyệt như thường. */
const urgencyOf = (copies: readonly PoolSlip[]): number =>
  copies.some((s) => s.state === "skipped") ? 0 : copies.some((s) => s.state === "held") ? 1 : 2;

export function resolveDecisions(pool: readonly PoolSlip[], decisions: readonly DuplicateDecision[]): SettledDecisions {
  const of = (verdict: DuplicateDecision["verdict"]) => decisions.filter((d) => d.verdict === verdict);
  const { papers, paperOf, rootOf, keptOf } = papersOf(pool, of("same"));

  const keptFor = new Map<string, PoolSlip>();
  for (const copies of papers.values()) {
    const kept = keptOf(copies);
    // Bản còn dòng trong sổ thì không phải bản thừa đã xử lý: hai bản cùng trong sổ thì phải xét.
    if (kept) for (const s of copies) if (s !== kept && s.state !== "recorded") keptFor.set(slipKey(s), kept);
  }

  /** Bảng kê → chỗ của dòng → tờ phiếu lẻ (`rootOf`) mà dòng đó đã tính cho. */
  const claims = new Map<string, Map<number, string>>();
  const takenFrom = (statement: string, root: string) => new Set([...(claims.get(statement) ?? [])].filter(([, owner]) => owner !== root).map(([at]) => at));
  const listedBy = new Map<string, PoolSlip>();
  const listings = of("listed").flatMap((d) => {
    const copies = paperOf(d.slip);
    if (copies.length === 0 || copies.some((s) => s.state === "recorded")) return [];
    const prepared = copies.map(prepare);
    // Có bản đã duyệt thì theo số liệu đã duyệt: số AI đọc mà người duyệt đã sửa có thể khớp với dòng của một chuyến khác.
    const reviewed = prepared.filter((s) => s.slip.recorded !== null);
    const readings = (reviewed.length > 0 ? reviewed : prepared).map((s) => s.final);
    return [{
      statement: d.other, root: readKey(rootOf(d.slip)), copies, readings, isStatement: readings.some((r) => r.statement),
      size: Math.max(...readings.map((r) => r.lines.length)), urgency: urgencyOf(copies), id: d.id,
    }];
  });
  // Bảng kê nằm trong bảng kê khác thì xét trước, từ lớn tới nhỏ: phiếu lẻ của nó theo bảng kê lớn.
  listings.sort((a, b) => Number(b.isStatement) - Number(a.isStatement) || b.size - a.size || a.urgency - b.urgency || a.id - b.id);
  for (const { statement, root, copies, readings, isStatement } of listings) {
    const own = paperOf(statement);
    const list = own.flatMap((s) => listedBy.get(slipKey(s)) ?? [])[0] ?? keptOf(own);
    if (!list || copies.includes(list)) continue;
    const key = slipKey(list);
    // Bảng kê khác liệt kê lại cùng các lần giao nên không giành dòng của phiếu lẻ.
    const taken = isStatement ? new Set<number>() : takenFrom(key, root);
    const { lines } = prepare(list).final;
    const places = readings.map((r) => placesIn(r.lines, lines, taken)).find((found) => found !== null);
    if (!places) continue;
    if (!isStatement) claims.set(key, new Map([...(claims.get(key) ?? []), ...places.map((at) => [at, root] as const)]));
    for (const s of copies) {
      keptFor.set(slipKey(s), list);
      listedBy.set(slipKey(s), list);
    }
  }

  const separate = new Set(of("different").map((d) => [readKey(rootOf(d.slip)), readKey(rootOf(d.other))]).filter(([a, b]) => a !== b).map(([a, b]) => pairOf(a, b)));
  return {
    keptFor, listedBy, paperOf, rootOf,
    linesLeft: (statement, single) => {
      if (single.final.statement || !claims.has(statement.key)) return statement.final.lines;
      const taken = takenFrom(statement.key, readKey(rootOf(single.slip)));
      return statement.final.lines.filter((_, at) => !taken.has(at));
    },
    apart: (a, b) => separate.size > 0 && separate.has(pairOf(readKey(rootOf(a)), readKey(rootOf(b)))),
  };
}
