/**
 * Báo sớm: một tờ phiếu giao hàng nằm ở nhiều tệp (chụp lại, hoặc xếp chung với các phiếu khác rồi chụp). So **kết quả
 * đọc với kết quả đọc**, nên báo được cả khi phiếu kia còn chờ duyệt, đã bị bỏ qua, hay đã được sửa ngày lúc ghi — những
 * trường hợp phép so với sổ (`delivery-duplicate-match.ts`) không thấy.
 *
 * Chỉ để báo: không phải tick, không chặn ghi, không tự bỏ phiếu nào. Lúc ghi server vẫn kiểm trùng như cũ.
 *
 * Phiếu chờ duyệt chưa có vật tư và NCC của từng phiếu, chỉ có chữ in: so tên NCC in, số phiếu, ngày, số lượng, tên hàng.
 *
 * Module thuần, dùng được ở client và server.
 */

import { normalizeRecordName } from "@/lib/master-data/name-match";
import { compareNumberParts, slipNumberParts, type NumberParts, type SlipNumberMatch } from "./delivery-slip-number";
import { printedTextKey } from "./delivery-slip-set";
import { isStatement, type ListedLine } from "./delivery-statement";

export interface NamedLine extends ListedLine {
  /** Tên hàng như in, hoặc tên vật tư trong danh mục với dòng sổ. */
  name: string;
}

/** Một phiếu như AI đọc. */
export interface ReadSlip {
  no: number;
  slipNumber: string | null;
  /** AI nghi ngờ số phiếu. */
  numberDoubted: boolean;
  /** Ngày ISO, kể cả ngày AI còn nghi ngờ. */
  date: string | null;
  printedSupplierName: string | null;
  /** NCC đã ghi, hoặc NCC mặc định của tệp khi chưa ghi. */
  supplierId: number | null;
  lines: readonly NamedLine[];
}

/** Phiếu kia đã vào sổ, được giữ lại chờ rà soát trùng, đã bị bỏ qua lúc ghi tệp của nó, hay còn chờ duyệt. */
export type OtherSlipState = "recorded" | "held" | "skipped" | "waiting";

/** Một phiếu ở tệp khác. */
export interface OtherSlip extends ReadSlip {
  fileId: number;
  filename: string;
  /** Số phiếu của tệp đó. */
  slipCount: number;
  /** Tệp đã bỏ thì không mở được nữa. */
  openable: boolean;
  state: OtherSlipState;
  /**
   * Phiếu như người duyệt để lại (có thể đã sửa số, ngày, số lượng): các dòng còn trong sổ của phiếu đã ghi, hoặc các dòng
   * đã duyệt của phiếu giữ lại. null khi chưa duyệt.
   */
  recorded: {
    slipNumber: string | null;
    numberDoubted: boolean;
    date: string;
    /** Lúc ghi đã nhận ra là bảng kê, kể cả bảng kê của một ngày. */
    statement: boolean;
    totalLines: number;
    liveLines: readonly NamedLine[];
  } | null;
}

export interface CrossFileHint {
  /** Phiếu đang chờ duyệt được nhắc tới. */
  no: number;
  state: OtherSlipState;
  /** Cùng số phiếu, hay chỉ trùng nội dung. */
  by: "number" | "content";
  fileId: number;
  filename: string;
  openable: boolean;
  /** Số thứ tự của phiếu kia trong tệp của nó; null khi tệp đó chỉ có một phiếu. */
  otherNo: number | null;
  slipNumber: string | null;
  date: string | null;
  /** Ngày AI đọc ở phiếu kia, khi người duyệt đã ghi nó vào một ngày khác. */
  readDate: string | null;
  /** Với phiếu đã ghi: số dòng đã ghi và số dòng còn trong sổ. */
  ledger: { totalLines: number; liveLines: number } | null;
}

/** Phiếu đã vào sổ là chuyện đã xong, nên được nêu trước. */
const STATE_ORDER: readonly OtherSlipState[] = ["recorded", "held", "skipped", "waiting"];

interface NumberReading {
  parts: NumberParts;
  doubted: boolean;
}

/** Phần của một phiếu dùng để so, tính một lần: một phiếu chờ duyệt được so với phiếu của mọi tệp khác. */
export interface Comparable {
  number: NumberReading;
  /** Tên NCC in; "" khi không in. */
  supplierKey: string;
  supplierId: number | null;
  /** Bảng kê liệt kê nhiều ngày. */
  statement: boolean;
  lines: readonly NamedLine[];
}

export const readingOf = (s: { slipNumber: string | null; numberDoubted: boolean }): NumberReading => ({ parts: slipNumberParts(s.slipNumber), doubted: s.numberDoubted });

export const comparableOf = (slip: ReadSlip): Comparable => ({
  number: readingOf(slip), supplierKey: printedTextKey(slip.printedSupplierName ?? ""), supplierId: slip.supplierId,
  statement: isStatement({ lines: slip.lines, printed: slip.lines }, []), lines: slip.lines,
});

/** So số phiếu; số còn bị nghi ngờ thì không đủ để kết luận là hai phiếu khác nhau. */
function compareReadings(a: NumberReading, b: NumberReading): SlipNumberMatch {
  const match = compareNumberParts(a.parts, b.parts);
  return match === "different" && (a.doubted || b.doubted) ? "unknown" : match;
}

/**
 * Số người duyệt để lại lúc ghi (`recorded`) là số đúng. Phiếu này chỉ khớp với cách AI đọc cũ mà người duyệt đã sửa thì
 * chưa kết luận được: để nội dung quyết định.
 */
function matchNumbers(slip: NumberReading, read: NumberReading, recorded: NumberReading | null): SlipNumberMatch {
  if (recorded === null) return compareReadings(slip, read);
  const match = compareReadings(slip, recorded);
  return match === "different" && compareReadings(slip, read) === "same" ? "unknown" : match;
}

/**
 * Cả hai phiếu in tên thì so tên in: một ảnh có thể gồm phiếu của nhiều NCC, nên NCC đã xác nhận cho tệp chưa chắc là NCC
 * của phiếu. Thiếu tên in ở một bên mới dùng tới NCC đã chọn.
 */
export function sameSupplier(a: Comparable, b: Comparable): boolean {
  if (a.supplierKey === "" || b.supplierKey === "") return a.supplierId !== null && a.supplierId === b.supplierId;
  return a.supplierKey.includes(b.supplierKey) || b.supplierKey.includes(a.supplierKey);
}

/** Các từ của tên hàng; chữ một ký tự ("b", "m") thì hai mặt hàng nào cũng có thể chung. */
const wordsOf = (name: string): Set<string> => new Set(normalizeRecordName(name).match(/[a-z0-9]{2,}/g) ?? []);

/** Cùng tên hàng, tính cả chữ viết tay bị đọc hơi khác ("Gạch ống B2 (TN)" và "Gạch ống B7 (1N)"): chung ít nhất nửa số từ. */
export function similarNames(a: string, b: string): boolean {
  if (normalizeRecordName(a) === normalizeRecordName(b)) return true;
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared > 0 && shared * 2 >= Math.min(x.size, y.size);
}

/**
 * Chỗ của từng dòng `inner` trong `outer`, mỗi dòng một chỗ: ba chuyến cùng khối lượng không nằm trong một chuyến. Không dùng
 * các chỗ `taken`. null khi có dòng không có chỗ.
 */
export function placesIn(inner: readonly NamedLine[], outer: readonly NamedLine[], taken: ReadonlySet<number> = new Set()): number[] | null {
  const used = new Set(taken);
  const places: number[] = [];
  for (const line of inner) {
    const at = outer.findIndex((l, i) => !used.has(i) && line.date !== "" && l.date === line.date && l.qty === line.qty && similarNames(l.name, line.name));
    if (at < 0) return null;
    used.add(at);
    places.push(at);
  }
  return places.length > 0 ? places : null;
}

/** Mọi dòng của `inner` nằm trong `outer`. */
export const listedIn = (inner: readonly NamedLine[], outer: readonly NamedLine[]): boolean => placesIn(inner, outer) !== null;

/**
 * Hai bản chụp của một tờ có đủ từng ấy dòng. Một phiếu chỉ giống một phần phiếu kia thì chưa đủ để báo: NCC có thể giao
 * nhiều chuyến cùng khối lượng trong một ngày, mỗi phiếu ghi một số chuyến khác nhau. Riêng bảng kê gồm nhiều phiếu lẻ
 * (`partial`), nên phiếu nằm trọn trong nó là trùng.
 */
const sameContent = (a: readonly NamedLine[], b: readonly NamedLine[], partial: boolean): boolean =>
  (partial || a.length === b.length) && (listedIn(a, b) || listedIn(b, a));

/** Phiếu ở tệp khác cùng phần đã tính sẵn; `recorded` là số và các dòng như trong sổ. */
export interface OtherComparable extends Comparable {
  slip: OtherSlip;
  recorded: { number: NumberReading; lines: readonly NamedLine[] } | null;
}

export const otherComparableOf = (slip: OtherSlip): OtherComparable => ({
  ...comparableOf(slip), slip, recorded: slip.recorded && { number: readingOf(slip.recorded), lines: slip.recorded.liveLines },
});

export function relationOf(slip: Comparable, other: OtherComparable): CrossFileHint["by"] | null {
  const number = matchNumbers(slip.number, other.number, other.recorded?.number ?? null);
  const statement = slip.statement || other.statement || (other.slip.recorded?.statement ?? false);
  // Hai số khác hẳn nhau là hai lần giao, trừ bảng kê: nó mang số riêng.
  if (number === "different" && !statement) return null;
  const supplier = sameSupplier(slip, other);
  if (number === "same" && supplier) return "number";
  if (![other.lines, other.recorded?.lines ?? []].some((lines) => sameContent(slip.lines, lines, statement))) return null;
  // Cùng số và cùng nội dung thì tên NCC in khác nhau là do đọc chữ.
  if (number === "same") return "number";
  return supplier ? "content" : null;
}

function hintOf(no: number, by: CrossFileHint["by"], other: OtherSlip): CrossFileHint {
  const { recorded } = other;
  return {
    no, state: other.state, by, fileId: other.fileId, filename: other.filename, openable: other.openable,
    otherNo: other.slipCount > 1 ? other.no : null,
    slipNumber: recorded ? recorded.slipNumber : other.slipNumber, date: recorded ? recorded.date : other.date,
    readDate: recorded && other.date !== recorded.date ? other.date : null,
    ledger: other.state === "recorded" && recorded ? { totalLines: recorded.totalLines, liveLines: recorded.liveLines.length } : null,
  };
}

/**
 * Nhận phiếu của mọi tệp, trả về hàm tìm cho từng tệp: các phiếu ở tệp khác có thể là chính những phiếu này, theo thứ tự
 * phiếu; phiếu đã ghi đứng trước.
 */
export function crossFileMatcher(all: readonly OtherSlip[]): (fileId: number, slips: readonly ReadSlip[]) => CrossFileHint[] {
  const others = all.map(otherComparableOf);
  return (fileId, slips) => slips.flatMap((slip) => {
    const own = comparableOf(slip);
    return others
      .flatMap((other) => {
        const by = other.slip.fileId === fileId ? null : relationOf(own, other);
        return by === null ? [] : [hintOf(slip.no, by, other.slip)];
      })
      .sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || a.fileId - b.fileId);
  });
}

const STATE_IN_LIST: Record<OtherSlipState, string> = { recorded: "đã ghi ở", held: "đang giữ lại ở", skipped: "đã bỏ qua ở", waiting: "đang chờ ở" };

/**
 * Một câu cho danh sách tệp: "Có thể trùng: phiếu 3, 4 đã ghi ở #12; phiếu 1 đang chờ ở #15". Mỗi phiếu chỉ được nêu ở
 * tình trạng đã xong nhất của nó. null khi không có gì để báo.
 */
export function crossFileSummary(hints: readonly CrossFileHint[], slipCount: number): string | null {
  const settled = new Map<number, OtherSlipState>();
  for (const h of hints) if (!settled.has(h.no)) settled.set(h.no, h.state);
  const groups = new Map<string, Set<number>>();
  for (const state of STATE_ORDER) {
    for (const h of hints) {
      if (h.state !== state || settled.get(h.no) !== state) continue;
      const place = `${STATE_IN_LIST[state]} #${h.fileId}`;
      groups.set(place, (groups.get(place) ?? new Set()).add(h.no));
    }
  }
  if (groups.size === 0) return null;
  return `Có thể trùng: ${[...groups].map(([place, nos]) => (slipCount > 1 ? `phiếu ${[...nos].join(", ")} ${place}` : place)).join("; ")}`;
}
