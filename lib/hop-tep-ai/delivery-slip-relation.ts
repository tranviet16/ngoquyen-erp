/**
 * Quan hệ giữa hai phiếu ở hai ảnh: hai bản chụp của cùng một tờ, hay phiếu lẻ nằm trong bảng kê. Quy tắc nhận ra một cặp là
 * quy tắc báo sớm (`delivery-cross-file-match.ts`), xét từ cả hai phía: số người duyệt đã sửa ở bên này có thể chỉ khớp khi
 * nhìn từ bên kia.
 *
 * Có bảng kê thì các dòng **còn lại sau khi duyệt** quyết định trước số phiếu: người duyệt thường bỏ khỏi bảng kê các dòng đã
 * có trong sổ, nên hai chứng từ giống nhau trên giấy có thể đã chia nhau các dòng, và gỡ một bên là mất lần giao.
 *
 * Module thuần, dùng được ở client và server.
 */

import { listedIn, relationOf, type NamedLine } from "./delivery-cross-file-match";
import { slipKey, type Prepared, type SettledDecisions } from "./delivery-duplicate-resolve";

/** `by` như ở câu báo sớm. */
export type SlipRelation =
  | { covers: false; by: "number" | "content" }
  | { covers: true; statement: Prepared; single: Prepared };

/** Hai bên có đúng các dòng như nhau. */
export const sameLines = (a: readonly NamedLine[], b: readonly NamedLine[]): boolean => a.length === b.length && listedIn(a, b);

/** Hai bản cùng trong sổ mà không có dòng nào chung, vì lúc ghi bên này đã bỏ dòng bên kia có: sổ đang đúng. */
function dividesLines(a: Prepared, b: Prepared): boolean {
  if (a.slip.state !== "recorded" || b.slip.state !== "recorded") return false;
  const has = (lines: readonly NamedLine[], line: NamedLine) => listedIn([line], lines);
  if (a.final.lines.some((l) => has(b.final.lines, l))) return false;
  const gaveUp = (x: Prepared, y: Prepared) => x.final.lines.length < x.read.lines.length && y.final.lines.some((l) => has(x.read.lines, l));
  return gaveUp(a, b) || gaveUp(b, a);
}

/** Hai bản chụp của cùng một chứng từ có bảng kê: AI đọc được cùng số dòng, và các dòng để lại hoặc các dòng đọc được như nhau. */
function sameDocument(a: Prepared, b: Prepared): boolean {
  if (a.read.lines.length !== b.read.lines.length) return false;
  const unreviewed = a.slip.recorded === null || b.slip.recorded === null;
  return sameLines(a.final.lines, b.final.lines) || (unreviewed && sameLines(a.read.lines, b.read.lines));
}

export function relationBetween(a: Prepared, b: Prepared, linesLeft: SettledDecisions["linesLeft"]): SlipRelation | null {
  const found = [relationOf(a.final, b.read), relationOf(b.final, a.read)];
  const held = [[a, b], [b, a]].some(([x, y]) => x.slip.copyOf !== null && slipKey(x.slip.copyOf) === y.key);
  const sameNumber = found.includes("number");
  if ((!held && !sameNumber && !found.includes("content")) || dividesLines(a, b)) return null;
  if (!a.final.statement && !b.final.statement) return { covers: false, by: held || sameNumber ? "number" : "content" };
  if (sameDocument(a, b)) return { covers: false, by: sameNumber ? "number" : "content" };
  const longer = a.final.statement === b.final.statement ? a.final.lines.length > b.final.lines.length : a.final.statement;
  const [statement, single] = longer ? [a, b] : [b, a];
  if (listedIn(single.final.lines, linesLeft(statement, single))) return { covers: true, statement, single };
  return sameNumber ? { covers: false, by: "number" } : null;
}

/**
 * Các cặp đáng so, không phải mọi cặp: hai phiếu chỉ có thể là một khi chung một cụm số của số phiếu, hoặc chung một dòng
 * cùng ngày cùng số lượng.
 */
export function candidatePairs(slips: readonly Prepared[]): [Prepared, Prepared][] {
  const buckets = new Map<string, Prepared[]>();
  const index = new Map(slips.map((s, i) => [s.key, i]));
  for (const s of slips) {
    const keys = new Set([
      ...[...s.read.number.parts.digits, ...s.final.number.parts.digits].map((d) => `n${d}`),
      ...[...s.read.lines, ...s.final.lines].map((l) => `l${l.date}|${l.qty}`),
      ...(s.slip.copyOf ? [`s${slipKey(s.slip.copyOf)}`] : []), `s${s.key}`,
    ]);
    for (const key of keys) buckets.set(key, [...(buckets.get(key) ?? []), s]);
  }
  const pairs = new Map<string, [Prepared, Prepared]>();
  for (const bucket of buckets.values()) {
    bucket.forEach((a, i) => bucket.slice(i + 1).forEach((b) => {
      if (a.slip.fileId === b.slip.fileId) return;
      const [x, y] = index.get(a.key)! < index.get(b.key)! ? [a, b] : [b, a];
      pairs.set(`${x.key}|${y.key}`, [x, y]);
    }));
  }
  return [...pairs.values()];
}
