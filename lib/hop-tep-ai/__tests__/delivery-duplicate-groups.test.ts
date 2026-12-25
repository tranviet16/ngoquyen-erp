/** Gom phiếu ở nhiều ảnh thành nhóm cùng một tờ, và hiệu lực của các quyết định (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import {
  filesOfGroupKey, pairKey, recordedCopyOf, resolveDecisions, reviewDuplicates, slipKey, type DuplicateDecision, type PoolSlip, type SlipRef,
} from "../delivery-duplicate-groups";

const DAY = "2026-12-03";
type Line = PoolSlip["lines"][number];
const line = (qty = 4, date = DAY, name = "Cát vàng"): Line => ({ qty, date, name });

const waiting = (fileId: number, over: Partial<PoolSlip> = {}): PoolSlip => ({
  no: 1, slipNumber: "0071", numberDoubted: false, date: DAY, printedSupplierName: "Bãi cát Sông Lam", supplierId: 10, lines: [line()],
  fileId, filename: `anh-${fileId}.jpg`, slipCount: 2, openable: true, state: "waiting", recorded: null, readToken: "t1", position: "", printedProjectText: null,
  projectId: 20, doubtCount: 0, copyOf: null, checked: false, image: true, pricedLines: 0, withVat: false, ...over,
});
type Final = Partial<NonNullable<PoolSlip["recorded"]>>;
/** Phiếu đã duyệt: trong sổ, hoặc giữ lại. `final` là phần người duyệt để lại. */
const reviewed = (state: "recorded" | "held", fileId: number, over: Partial<PoolSlip>, final: Final): PoolSlip => {
  const slip = waiting(fileId, { ...over, state });
  return {
    ...slip, recorded: { slipNumber: slip.slipNumber, numberDoubted: slip.numberDoubted, date: DAY, statement: false, totalLines: slip.lines.length, liveLines: slip.lines, ...final },
  };
};
const recorded = (fileId: number, over: Partial<PoolSlip> = {}, final: Final = {}) => reviewed("recorded", fileId, over, final);
const held = (fileId: number, over: Partial<PoolSlip> = {}, final: Final = {}) => reviewed("held", fileId, over, final);

let nextId = 1;
const at = (fileId: number, no = 1): SlipRef => ({ fileId, no });
/** `token`: lần đọc của phiếu thứ nhất lúc quyết định. */
const decide = (verdict: DuplicateDecision["verdict"], slip: SlipRef, other: SlipRef, token = "t1"): DuplicateDecision =>
  ({ id: nextId++, verdict, slip: { ...slip, readToken: token }, other: { ...other, readToken: "t1" } });
const groupsOf = (pool: PoolSlip[], decisions: DuplicateDecision[] = []) => reviewDuplicates(pool, decisions).groups;
const keys = (slips: readonly SlipRef[]) => slips.map(slipKey);
/** Phiếu không cần xét nữa → bản được giữ. */
const keptIn = (pool: PoolSlip[], decisions: DuplicateDecision[]) =>
  Object.fromEntries([...resolveDecisions(pool, decisions).keptFor].map(([key, kept]) => [key, slipKey(kept)]));

describe("gom nhóm", () => {
  it("một tờ chụp ở ba ảnh là một nhóm ba bản, bản trong sổ đứng đầu và là bản duy nhất được giữ", () => {
    const [group, ...rest] = groupsOf([
      waiting(5), recorded(7, { no: 2 }), waiting(9, { slipNumber: "Số 71" }), waiting(9, { no: 2, slipNumber: "0099", lines: [line(30)] }),
    ]);
    expect(rest).toEqual([]);
    expect(group).toMatchObject({ key: "5:1|7:2|9:1", kind: "paper", certain: true, by: "number", mergeable: true, keepable: ["7:2"], settled: [] });
    expect(keys(group.open)).toEqual(["7:2", "5:1", "9:1"]);
  });

  it("hai phiếu trong cùng một ảnh không tự thành một nhóm", () => {
    expect(groupsOf([waiting(5), waiting(5, { no: 2 })])).toEqual([]);
  });

  it("chưa có bản nào trong sổ: gợi ý bản đọc ít chỗ nghi ngờ nhất, chọn bản khác được", () => {
    const [group] = groupsOf([waiting(5, { doubtCount: 2 }), waiting(9)]);
    expect(keys(group.open)).toEqual(["9:1", "5:1"]);
    expect(group.keepable).toEqual(["9:1", "5:1"]);
  });

  it("hai bản cùng trong sổ: gợi ý bản đã kiểm tra, rồi bản có đơn giá, rồi bản có thuế; không chọn sẵn hàng loạt", () => {
    const first = (a: Partial<PoolSlip>, b: Partial<PoolSlip>) => groupsOf([recorded(5, a), recorded(9, b)])[0];
    expect(first({}, {}).open[0].fileId).toBe(5);
    expect(first({}, { pricedLines: 1 }).open[0].fileId).toBe(9);
    expect(first({ pricedLines: 1 }, { pricedLines: 1, withVat: true }).open[0].fileId).toBe(9);
    expect(first({ checked: true }, { pricedLines: 1 }).open[0].fileId).toBe(5);
    expect(first({}, {}).certain).toBe(false);
  });

  it.each<[string, PoolSlip]>([
    ["số AI còn nghi ngờ", waiting(9, { numberDoubted: true })], ["khác số lượng", waiting(9, { lines: [line(5)] })],
    ["tên NCC in khác hẳn", waiting(9, { printedSupplierName: "Gạch Đồng Tâm Việt" })],
  ])("%s: vẫn vào nhóm nhưng phải xem từng thẻ", (_name, other) => {
    expect(groupsOf([recorded(5), other])).toMatchObject([{ certain: false, kind: "paper" }]);
  });

  it("người duyệt đã sửa số phiếu lúc ghi: ảnh khác đọc đúng số đó vẫn được nhận ra", () => {
    const fixed = recorded(5, { slipNumber: "0011" }, { slipNumber: "0071" });
    expect(groupsOf([fixed, waiting(9, { lines: [line(9, "2026-12-08")] })])).toMatchObject([{ by: "number", certain: false }]);
  });

  it("phiếu đã bỏ qua lúc ghi không cần xét lại, chỉ được nêu cạnh nhóm có bản giống nó", () => {
    const skipped = waiting(3, { state: "skipped" });
    expect(groupsOf([skipped, recorded(5)])).toEqual([]);
    const [group] = groupsOf([skipped, recorded(5), waiting(9)]);
    expect(keys(group.open)).toEqual(["5:1", "9:1"]);
    expect(keys(group.settled)).toEqual(["3:1"]);
  });
});

describe("phiếu giữ lại", () => {
  it("ở cùng nhóm với bản đã ghi mà nó trùng, kể cả khi dòng sổ đã được sửa khác đi", () => {
    expect(groupsOf([recorded(5), held(9, { copyOf: at(5) })])).toMatchObject([{ certain: true, keepable: ["5:1"] }]);
    const edited = recorded(5, { slipNumber: "0099", lines: [line(77, "2026-12-20")] });
    expect(groupsOf([edited, held(9, { copyOf: at(5) })])).toMatchObject([{ certain: false, open: [{ fileId: 5 }, { fileId: 9 }] }]);
  });

  it("bản đã ghi không còn trong sổ: phiếu giữ lại tự hiện một mình để ghi, không bị mất", () => {
    expect(groupsOf([held(9, { copyOf: at(5) })])).toMatchObject([{ certain: false, open: [{ fileId: 9 }], keepable: ["9:1"] }]);
  });

  it("còn lại phiếu giữ lại và phiếu chờ: phải ghi phiếu giữ lại nên không xác nhận hàng loạt", () => {
    expect(groupsOf([held(9, { copyOf: at(5) }), waiting(12)])).toMatchObject([{ certain: false, keepable: ["9:1"] }]);
  });
});

describe("quyết định", () => {
  it("đã xác nhận cùng tờ thì nhóm biến mất; ảnh thứ ba của tờ đó tới sau thì hỏi tiếp và nêu bản đã xử lý", () => {
    const pool = [recorded(5), waiting(9)];
    const same = decide("same", at(9), at(5));
    expect(groupsOf(pool, [same])).toEqual([]);
    const [group] = groupsOf([...pool, waiting(12)], [same]);
    expect(keys(group.open)).toEqual(["5:1", "12:1"]);
    expect(keys(group.settled)).toEqual(["9:1"]);
  });

  it("đã xác nhận khác tờ thì cặp đó không hiện lại, ảnh thứ ba giống cả hai vẫn hiện", () => {
    const pool = [recorded(5), waiting(9)];
    const apart = decide("different", at(5), at(9));
    expect(groupsOf(pool, [apart])).toEqual([]);
    expect(reviewDuplicates(pool, [apart]).relatives.size).toBe(0);
    expect(groupsOf([...pool, waiting(12)], [apart])).toMatchObject([{ certain: false, open: [{ fileId: 5 }, { fileId: 9 }, { fileId: 12 }] }]);
  });

  it("chuỗi bản thừa đi theo bản được giữ cuối cùng", () => {
    const pool = [recorded(5), waiting(9), waiting(12)];
    expect(keptIn(pool, [decide("same", at(12), at(9)), decide("same", at(9), at(5))])).toEqual({ "9:1": "5:1", "12:1": "5:1" });
  });

  it("bản được giữ mất đi thì phiếu kia phải được xét lại, không lặng lẽ mất lần giao", () => {
    const same = decide("same", at(9), at(5));
    expect(keptIn([waiting(9)], [same])).toEqual({});
    // Bản kia đã bị bỏ qua lúc ghi: phiếu này thành bản đứng tên, vẫn phải duyệt.
    expect(keptIn([waiting(5, { state: "skipped" }), waiting(9)], [same])).toEqual({ "5:1": "9:1" });
    // Bản cuối chuỗi mất thì theo bản còn lại gần nhất.
    const chain = [decide("same", at(12), at(9)), same];
    expect(keptIn([waiting(9), waiting(12)], chain)).toEqual({ "12:1": "9:1" });
  });

  it("chưa bản nào vào sổ thì chưa phiếu nào bị coi là đã có; bản vào sổ trước là bản được giữ, dù quyết định nêu bản kia", () => {
    const same = [decide("same", at(9), at(5))];
    const before = [waiting(5), waiting(9)];
    expect(groupsOf(before, same)).toEqual([]);
    expect(before.map((s) => recordedCopyOf(resolveDecisions(before, same), s))).toEqual([null, null]);
    const after = [waiting(5), recorded(9)];
    expect(groupsOf(after, same)).toEqual([]);
    expect(recordedCopyOf(resolveDecisions(after, same), at(5))).toMatchObject({ fileId: 9 });
  });

  it("hai tờ khác nhau: áp cho cả bản khác của chúng, không hỏi lại vì một bản đọc sai trông giống", () => {
    // Bản 9 đọc sai nên giống ảnh 12 mà không giống bản gốc 5.
    const misread = { slipNumber: null, lines: [line(30)] };
    const pool = [recorded(5), waiting(9, misread), waiting(12, misread)];
    const same = decide("same", at(9), at(5));
    expect(groupsOf(pool, [same]).map((g) => keys(g.open))).toEqual([["5:1", "12:1"]]);
    expect(groupsOf(pool, [same, decide("different", at(5), at(12))])).toEqual([]);
  });

  it("nhóm nêu cặp đã được xác nhận là khác nhau, để lựa chọn sẵn không lật quyết định đó", () => {
    const apart = decide("different", at(5), at(9));
    expect(groupsOf([recorded(5), recorded(9), waiting(12)], [apart])).toMatchObject([{ certain: false, apart: ["5:1|9:1"] }]);
  });

  it("tệp được đọc lại thì quyết định cho lần đọc cũ hết hiệu lực", () => {
    const pool = [recorded(5), waiting(9, { readToken: "t2" })];
    expect(resolveDecisions(pool, [decide("same", at(9), at(5))]).keptFor.size).toBe(0);
    expect(resolveDecisions(pool, [decide("different", at(9), at(5))]).apart(pool[1], pool[0])).toBe(false);
    expect(resolveDecisions(pool, [decide("same", at(9), at(5), "t2")]).keptFor.size).toBe(1);
  });

  it("phiếu đang có dòng trong sổ không bao giờ được coi là bản thừa đã xử lý", () => {
    expect(resolveDecisions([recorded(5), recorded(9)], [decide("same", at(9), at(5))]).keptFor.size).toBe(0);
  });

  it("các quyết định chỉ vòng vào nhau: không treo, và luôn còn một bản phải duyệt chứ không cùng bị bỏ", () => {
    const pool = [waiting(5), waiting(9), waiting(12)];
    const loop = [decide("same", at(5), at(9)), decide("same", at(9), at(5)), decide("same", at(12), at(9))];
    expect(keptIn(pool, loop)).toEqual({ "5:1": "9:1", "12:1": "9:1" });
  });
});

describe("quyết định nối qua một phiếu không còn", () => {
  it("ảnh ở giữa chuỗi bị bỏ, hay đọc lại: hai đầu vẫn là một tờ, bản trong sổ vẫn thay được bản đã bỏ qua", () => {
    const chain = [decide("same", at(9), at(5)), decide("same", at(12), at(9))];
    const [original, last] = [recorded(5), waiting(12, { state: "skipped" })];
    expect(keptIn([original, last], chain)).toEqual({ "12:1": "5:1" });
    expect(keptIn([original, waiting(9, { readToken: "t2" }), last], chain)).toEqual({ "12:1": "5:1" });
    const { apart } = resolveDecisions([original, last, waiting(20)], [...chain, decide("different", at(9), at(20))]);
    expect(apart(last, waiting(20))).toBe(true);
  });

  it("hai bản giữ lại ngang nhau: bản chủ chọn sau cùng đứng tên, dù bản kia ở cuối chuỗi", () => {
    const pool = [held(5), held(9), waiting(12)];
    expect(keptIn(pool, [decide("same", at(9), at(12)), decide("same", at(5), at(9))])).toEqual({ "5:1": "9:1", "12:1": "9:1" });
  });
});

describe("chắc chắn cùng tờ nhưng vẫn phải xem", () => {
  it.each<[string, PoolSlip]>([
    ["đã duyệt cho công trình khác", held(9, { copyOf: at(5), projectId: 21 })], ["có đơn giá mà bản trong sổ không có", held(9, { copyOf: at(5), pricedLines: 1 })],
    ["có thuế mà bản trong sổ không có", held(9, { copyOf: at(5), withVat: true })],
  ])("bản giữ lại %s", (_name, copy) => {
    expect(groupsOf([recorded(5), copy])).toMatchObject([{ certain: false, open: [{ fileId: 5 }, { fileId: 9 }] }]);
  });

  it("phiếu còn chờ chỉ mang công trình mặc định của tệp nên khác công trình không nói lên gì", () => {
    expect(groupsOf([recorded(5), waiting(9, { projectId: 21 })])).toMatchObject([{ certain: true }]);
  });
});

describe("bảng kê và phiếu lẻ", () => {
  const listed = [line(4), line(6, "2026-12-04"), line(8, "2026-12-05")];
  const statement = (final: Final = {}) => recorded(5, { slipNumber: null, lines: listed }, { statement: true, liveLines: listed, ...final });
  const loose = { slipNumber: null };

  it("mỗi phiếu lẻ là một nhóm riêng với bảng kê; chỉ giữ được bảng kê", () => {
    const groups = groupsOf([statement(), waiting(9, loose), waiting(12, { ...loose, lines: [line(6, "2026-12-04")] })]);
    expect(groups.map((g) => [keys(g.open), g.kind, g.certain, g.keepable, g.mergeable])).toEqual([
      [["5:1", "12:1"], "statement", false, ["5:1"], true], [["5:1", "9:1"], "statement", false, ["5:1"], true],
    ]);
  });

  it("phiếu lẻ đã vào sổ mà bảng kê thì chưa: không gộp được, vì bỏ bên nào cũng mất dòng", () => {
    expect(groupsOf([waiting(5, { ...loose, lines: listed }), recorded(9, loose)])).toMatchObject([{ kind: "statement", mergeable: false }]);
  });

  it("người duyệt đã bỏ dòng đó khi ghi bảng kê: lần giao chỉ còn ở phiếu lẻ nên không báo trùng", () => {
    expect(groupsOf([statement(), recorded(9, loose)])).toHaveLength(1);
    expect(groupsOf([statement({ liveLines: listed.slice(1), totalLines: 2 }), recorded(9, loose)])).toEqual([]);
  });

  it("đã xác nhận có trong bảng kê: chỉ còn đúng khi bảng kê vẫn có các dòng đó", () => {
    const inStatement = [decide("listed", at(9), at(5))];
    expect(groupsOf([statement(), waiting(9, loose)], inStatement)).toEqual([]);
    expect(keptIn([statement(), waiting(9, loose)], inStatement)).toEqual({ "9:1": "5:1" });
    expect(keptIn([statement({ liveLines: listed.slice(1), totalLines: 2 }), waiting(9, loose)], inStatement)).toEqual({});
    // Phiếu lẻ lại vào sổ: hai lần cùng một lần giao, phải xét.
    expect(groupsOf([statement(), recorded(9, loose)], inStatement)).toHaveLength(1);
  });

  describe("mỗi dòng của bảng kê chỉ tính cho một phiếu lẻ", () => {
    /** Hai chuyến 4 m3 trong một ngày và một chuyến ngày khác. */
    const twoTrucks = [line(4), line(4), line(6, "2026-12-04")];
    const list = (liveLines: Line[]) => recorded(5, { slipNumber: null, lines: twoTrucks }, { statement: true, liveLines });
    const [first, second] = [waiting(9), waiting(12, { slipNumber: "0072" })];
    const both = [decide("listed", at(9), at(5)), decide("listed", at(12), at(5))];

    it("đủ hai dòng thì cả hai phiếu đã có trong sổ; chỉ còn một dòng thì một phiếu vẫn phải được ghi", () => {
      expect(keptIn([list(twoTrucks), first, second], both)).toEqual({ "9:1": "5:1", "12:1": "5:1" });
      expect(keptIn([list(twoTrucks.slice(1)), first, second], both)).toEqual({ "9:1": "5:1" });
      // Phiếu đã bỏ qua khó lấy lại nhất nên được tính trước.
      expect(keptIn([list(twoTrucks.slice(1)), first, { ...second, state: "skipped" }], both)).toEqual({ "12:1": "5:1" });
    });

    it("dòng đã tính cho phiếu khác thì không dùng để báo trùng một phiếu khác số", () => {
      const inLedger = recorded(12, { slipNumber: "0072" });
      expect(groupsOf([list(twoTrucks.slice(1)), first, inLedger], [both[0]])).toEqual([]);
      expect(groupsOf([list(twoTrucks), first, inLedger], [both[0]])).toMatchObject([{ kind: "statement", key: "12:1|5:1", listedCopy: null, mergeable: true }]);
    });

    it("bảng kê khác liệt kê lại cùng các lần giao không giành dòng của phiếu lẻ; phiếu lẻ của nó theo bảng kê lớn", () => {
      const week = held(20, { slipNumber: null, lines: [line(4), line(6, "2026-12-04")] }, { statement: true });
      const pool = [list(twoTrucks), week, first, second];
      expect(keptIn(pool, [decide("listed", at(20), at(5)), decide("listed", at(9), at(20)), both[1]])).toEqual({ "20:1": "5:1", "9:1": "5:1", "12:1": "5:1" });
    });
  });

  describe("phiếu giống một phiếu lẻ đã tính vào bảng kê", () => {
    const inStatement = decide("listed", at(9), at(5));

    it.each<[string, PoolSlip]>([["còn chờ", waiting(9, loose)], ["đã bỏ qua", waiting(9, { ...loose, state: "skipped" })], ["giữ lại", held(9, loose)]])(
      "phiếu lẻ %s: hỏi có phải bản chụp lại của phiếu đó không, vì dòng của bảng kê đã tính cho nó", (_name, listedSlip) => {
        const [group, ...rest] = groupsOf([statement(), listedSlip, waiting(12, loose)], [inStatement]);
        expect(rest).toEqual([]);
        expect(group).toMatchObject({ kind: "statement", key: "12:1|5:1", by: "content", mergeable: true });
        expect(group).toMatchObject({ listedCopy: { fileId: 9 }, asksNext: false });
      });

    it("cùng số thì hỏi cả khi AI đọc lệch số lượng, và hỏi trước khi xét tới dòng còn trống", () => {
      const numbered = waiting(9);
      expect(groupsOf([statement(), numbered, waiting(12, { lines: [line(9)] })], [inStatement])).toMatchObject([{ key: "12:1|5:1", by: "number", listedCopy: { fileId: 9 } }]);
      const twice = statement({ liveLines: [line(4), ...listed] });
      expect(groupsOf([twice, numbered, waiting(12)], [inStatement])).toMatchObject([{ key: "12:1|5:1", by: "number", listedCopy: { fileId: 9 } }]);
      // Không có số để phân biệt: dòng còn trống có thể là của phiếu này.
      expect(groupsOf([twice, waiting(9, loose), waiting(12, loose)], [inStatement])).toMatchObject([{ key: "12:1|5:1", listedCopy: null }]);
    });

    it("giống hai phiếu lẻ cùng số trong bảng kê: hỏi từng phiếu, phiếu có đúng các dòng như nó trước", () => {
      const twoSlips = [line(4), line(9, "2026-12-04")];
      const list = recorded(5, { slipNumber: null, lines: twoSlips }, { statement: true });
      const other = waiting(7, { date: "2026-12-04", lines: twoSlips.slice(1) });
      const both = [decide("listed", at(7), at(5)), inStatement];
      const pool = [list, other, waiting(9), waiting(12)];
      expect(groupsOf(pool, both)).toMatchObject([{ key: "12:1|5:1", listedCopy: { fileId: 9 }, asksNext: true }]);
      expect(groupsOf(pool, [...both, decide("different", at(9), at(12))])).toMatchObject([{ key: "12:1|5:1", listedCopy: { fileId: 7 }, asksNext: false }]);
      expect(groupsOf(pool, [...both, decide("different", at(9), at(12)), decide("different", at(7), at(12))])).toEqual([]);
    });

    it("đã nói là hai phiếu khác nhau thì thôi hỏi", () => {
      const pool = [statement(), waiting(9, loose), waiting(12, loose)];
      expect(groupsOf(pool, [inStatement, decide("different", at(9), at(12))])).toEqual([]);
      expect(groupsOf(pool, [inStatement, decide("different", at(5), at(12))])).toEqual([]);
      expect(keptIn(pool, [inStatement, decide("same", at(12), at(9))])).toEqual({ "9:1": "5:1", "12:1": "5:1" });
    });

    it("hai phiếu đã xác nhận khác nhau không bị nối lại qua một phiếu đã tính vào bảng kê", () => {
      const pool = [statement(), waiting(9, loose), recorded(12), recorded(14, { slipNumber: "0072" })];
      const decisions = [inStatement, decide("different", at(9), at(12)), decide("different", at(9), at(14))];
      expect(groupsOf(pool, decisions)).toEqual([]);
    });
  });

  describe("người duyệt đã bỏ khỏi bảng kê dòng của phiếu lẻ", () => {
    const twoDays = [line(4), line(6, "2026-12-04")];
    const rest = recorded(5, { slipNumber: null, lines: twoDays }, { statement: true, liveLines: twoDays.slice(1), totalLines: 1 });

    it("bảng kê còn đúng một dòng, bằng số dòng của phiếu lẻ: vẫn không phải hai bản của một tờ", () => {
      expect(groupsOf([rest, recorded(9)])).toEqual([]);
      expect(groupsOf([rest, waiting(9)])).toEqual([]);
    });

    it("phiếu lẻ giữ lại vì có trong bảng kê, rồi dòng đó bị xóa: hiện một mình để ghi, không gộp với bảng kê", () => {
      expect(groupsOf([rest, held(9, { copyOf: at(5) })])).toMatchObject([{ kind: "paper", key: "9:1" }]);
      const whole = recorded(5, { slipNumber: null, lines: twoDays }, { statement: true });
      expect(groupsOf([whole, held(9, { copyOf: at(5) })])).toMatchObject([{ kind: "statement", key: "5:1|9:1" }]);
    });

    it("bảng kê chụp thiếu và bảng kê chụp đủ chia nhau các dòng trong sổ: sổ đang đúng, không báo", () => {
      const cut = recorded(5, { slipNumber: "BK7", lines: twoDays });
      const full = [...twoDays, line(8, "2026-12-05")];
      expect(groupsOf([cut, recorded(9, { slipNumber: "BK7", lines: full }, { liveLines: full.slice(2), totalLines: 1 })])).toEqual([]);
      // Cả hai vào sổ đủ dòng thì vẫn báo.
      expect(groupsOf([cut, recorded(9, { slipNumber: "BK7", lines: full })])).toMatchObject([{ kind: "statement", key: "5:1|9:1" }]);
    });

    it("bảng kê chụp lần hai mà lần đầu đã bỏ bớt dòng: vẫn là cùng một tờ", () => {
      expect(groupsOf([rest, waiting(9, { slipNumber: null, lines: twoDays })])).toMatchObject([{ kind: "paper", key: "5:1|9:1", keepable: ["5:1"] }]);
    });
  });

  it("phiếu lẻ mà người duyệt đã sửa số lượng: so theo số đã duyệt, không theo số AI đọc sai", () => {
    const fixed = (state: "recorded" | "held") => reviewed(state, 9, loose, { liveLines: [line(14)] });
    expect(groupsOf([statement(), fixed("recorded")])).toEqual([]);
    expect(keptIn([statement(), fixed("held")], [decide("listed", at(9), at(5))])).toEqual({});
  });

  it("phiếu lẻ trong sổ không thay được cả bảng kê; bảng kê trong sổ thì thay được phiếu lẻ", () => {
    const { relatives } = reviewDuplicates([waiting(5, { ...loose, lines: listed, state: "skipped" }), recorded(9, loose)], []);
    expect(relatives.get("5:1")).toBeUndefined();
    expect(keys(relatives.get("9:1")!)).toEqual(["5:1"]);
  });
});

it("khóa nhóm gửi từ trang: chỉ nhận đúng dạng", () => {
  expect(filesOfGroupKey("5:1|7:2|5:3")).toEqual([5, 7]);
  for (const bad of ["", "5", "5:0", "0:1", "5:1|", "5:1|x", "5:1 or 1=1"]) expect(filesOfGroupKey(bad)).toEqual([]);
  expect(pairKey(at(9), at(5))).toBe(pairKey(at(5), at(9)));
});
