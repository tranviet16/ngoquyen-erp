/** Quy tắc trùng của phiếu giao hàng: mỗi loại khóa có ca khớp và ca không khớp (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import {
  matchDeliveryDuplicates, needsTick, statementNos, type LedgerRowForMatch, type RecordedSlipRef, type ReviewedSlip,
} from "../delivery-duplicate-match";
import type { OtherShare } from "../delivery-summed-rows";

const SAND = 1, STONE = 2;
const line = (qty = 4, itemId = SAND, date = "2026-12-03") => ({ itemId, qty, date });
/** `printed` mặc định như các dòng đang duyệt: người duyệt chưa sửa gì. */
const slip = (over: Partial<ReviewedSlip> = {}): ReviewedSlip => {
  const lines = over.lines ?? [line()];
  return { no: 1, supplierId: 10, projectId: 20, slipNumber: "0071", numberDoubted: false, printed: lines, ...over, lines };
};
const recorded = (over: Partial<RecordedSlipRef> = {}): RecordedSlipRef => ({
  fileId: 7, filename: "anh-cu.jpg", no: 2, slipNumber: "0071", numberDoubted: false, date: "2026-12-03", projectId: 20,
  totalLines: 1, liveLines: 1, statement: false, ...over,
});
const row = (over: Partial<LedgerRowForMatch> = {}): LedgerRowForMatch => ({
  id: 100, supplierId: 10, projectId: 20, date: "2026-12-03", itemId: SAND, qty: "4", source: "nhập tay", recorded: null, ...over,
});
const keys = (slips: ReviewedSlip[], rows: LedgerRowForMatch[] = []) => matchDeliveryDuplicates(slips, rows).map((d) => d.key);

describe("phiếu đã ghi ở tệp khác (slip:)", () => {
  it("cùng số: báo một lần cho cả tờ dù khác ngày, khác công trình; các dòng của nó không thành cảnh báo riêng", () => {
    const old = recorded({ date: "2026-12-01", projectId: 99, totalLines: 2, liveLines: 2 });
    const rows = [row({ id: 100, projectId: 99, date: "2026-12-01", recorded: old }), row({ id: 101, projectId: 99, itemId: STONE, date: "2026-12-01", recorded: old })];
    const [d, ...rest] = matchDeliveryDuplicates([slip()], rows);
    expect(rest).toEqual([]);
    expect(d).toMatchObject({
      key: "slip:1:7:2", kind: "slip", at: [{ no: 1, lineIndexes: [] }], targetId: 7, date: "2026-12-01", projectId: 99, source: "anh-cu.jpg",
      recorded: { no: 2, slipNumber: "0071", liveLines: 2, totalLines: 2 },
    });
  });

  it("cùng số và trùng nội dung: nêu các dòng trùng; còn 1/2 dòng thì nói rõ", () => {
    const old = recorded({ totalLines: 2, liveLines: 1 });
    const [d] = matchDeliveryDuplicates([slip({ lines: [line(9), line()] })], [row({ recorded: old })]);
    expect(d).toMatchObject({ at: [{ no: 1, lineIndexes: [1] }], recorded: { liveLines: 1, totalLines: 2 } });
  });

  it("khác số, cùng ngày, vật tư, số lượng: hai lần giao, không báo gì kể cả dòng để so sánh", () => {
    expect(keys([slip({ slipNumber: "0076" })], [row({ recorded: recorded() })])).toEqual([]);
  });

  it("số bị nghi ngờ ở bên nào cũng hạ «khác» thành «không rõ»: trùng nội dung thì báo", () => {
    expect(keys([slip({ slipNumber: "0076", numberDoubted: true })], [row({ recorded: recorded() })])).toEqual(["slip:1:7:2"]);
    expect(keys([slip({ slipNumber: "0076" })], [row({ recorded: recorded({ numberDoubted: true }) })])).toEqual(["slip:1:7:2"]);
  });

  it("phiếu không số: trùng nội dung thì báo cả khi khác công trình; khác số lượng thì chỉ hiện dòng để so sánh", () => {
    const old = recorded({ slipNumber: null });
    expect(keys([slip({ slipNumber: null })], [row({ recorded: old })])).toEqual(["slip:1:7:2"]);
    expect(keys([slip({ slipNumber: null })], [row({ projectId: 99, recorded: old })])).toEqual(["slip:1:7:2"]);
    expect(keys([slip({ slipNumber: null })], [row({ qty: "5", recorded: old })])).toEqual(["near:1:100"]);
  });

  it("bảng kê có số riêng liệt kê phiếu đã ghi: báo theo nội dung ở cùng công trình, cả hai chiều", () => {
    const statement = slip({ slipNumber: "BK-12", lines: [line(4), line(6, SAND, "2026-12-05")] });
    expect(keys([statement], [row({ recorded: recorded() })])).toEqual(["slip:1:7:2"]);
    expect(keys([statement], [row({ projectId: 99, recorded: recorded() })])).toEqual(["near:1:100"]);
    const old = recorded({ slipNumber: "BK-12", statement: true, totalLines: 2, liveLines: 2 });
    expect(keys([slip()], [row({ recorded: old }), row({ id: 101, qty: "6", date: "2026-12-05", recorded: old })])).toEqual(["slip:1:7:2"]);
  });

  it("bỏ bớt dòng thì bảng kê vẫn là bảng kê: dòng còn lại trùng vẫn phải báo", () => {
    const printed = [line(4), line(6, SAND, "2026-12-05")];
    const rest = slip({ slipNumber: "BK-12", printed, lines: [printed[1]] });
    const old = recorded({ slipNumber: "0072", date: "2026-12-05" });
    expect(keys([rest], [row({ qty: "6", date: "2026-12-05", recorded: old })])).toEqual(["slip:1:7:2"]);
    expect(keys([{ ...rest, printed: rest.lines }], [row({ qty: "6", date: "2026-12-05", recorded: old })])).toEqual([]);
  });

  describe("bảng kê của một ngày", () => {
    const day = [
      row({ id: 100, qty: "4", recorded: recorded({ no: 1, slipNumber: "0071" }) }), row({ id: 101, qty: "6", recorded: recorded({ no: 2, slipNumber: "0072" }) }),
    ];
    const list = (lines: ReturnType<typeof line>[], over: Partial<ReviewedSlip> = {}) => slip({ slipNumber: "BK-12", lines, ...over });

    it("chứa trọn hai phiếu đã ghi: báo cả hai, kể cả sau khi bỏ dòng của một phiếu", () => {
      expect(keys([list([line(4), line(6), line(8)])], day)).toEqual(["slip:1:7:1", "slip:1:7:2"]);
      // Dòng đã bỏ khỏi bảng kê vẫn hiện để so sánh, không phải tick.
      expect(keys([list([line(6), line(8)], { printed: [line(4), line(6), line(8)] })], day)).toEqual(["slip:1:7:2", "near:1:100"]);
    });

    it("chỉ chứa một phiếu, hoặc phiếu ở công trình khác: hai lần giao, không báo", () => {
      expect(keys([list([line(4), line(8)])], day)).toEqual([]);
      expect(keys([list([line(4), line(6)], { projectId: 99 })], day)).toEqual([]);
    });

    it("nhiều chuyến cùng khối lượng trong ngày: mỗi phiếu một dòng thì không phải bảng kê", () => {
      const trips = day.map((r) => ({ ...r, qty: "4" }));
      expect(keys([slip({ slipNumber: "0073" })], trips)).toEqual([]);
      expect(keys([list([line(4), line(4)])], trips)).toEqual(["slip:1:7:1", "slip:1:7:2"]);
    });

    it("nằm chung ảnh với các phiếu của nó cũng nhận ra", () => {
      const slips = [list([line(4), line(6)]), slip({ no: 2 }), slip({ no: 3, slipNumber: "0072", lines: [line(6)] })];
      expect([...statementNos(slips, [])]).toEqual([1]);
      expect(keys(slips)).toEqual(["pair:1:2", "pair:1:3"]);
    });
  });

  it("phiếu của NCC khác không tính", () => {
    expect(keys([slip()], [row({ supplierId: 11, recorded: recorded() })])).toEqual([]);
  });
});

describe("hai phiếu trong cùng ảnh (pair:)", () => {
  const two = (a: Partial<ReviewedSlip>, b: Partial<ReviewedSlip>) => keys([slip({ no: 3, ...b }), slip({ no: 1, ...a })]);

  it("cùng số thì báo dù nội dung khác; khóa xếp số thứ tự nhỏ trước", () => {
    expect(two({}, { slipNumber: "Số 0071", lines: [line(9)], projectId: 99 })).toEqual(["pair:1:3"]);
  });

  it("hai số khác nhau, nội dung giống hệt: không báo", () => {
    expect(two({}, { slipNumber: "0076" })).toEqual([]);
  });

  it("không số: báo khi phiếu nhỏ nằm trọn trong phiếu lớn ở cùng công trình", () => {
    expect(two({ slipNumber: null }, { slipNumber: null })).toEqual(["pair:1:3"]);
    expect(two({ slipNumber: null }, { slipNumber: null, projectId: 99 })).toEqual([]);
    expect(two({ slipNumber: null }, { slipNumber: null, lines: [line(4), line(5, STONE)] })).toEqual(["pair:1:3"]);
    expect(two({ slipNumber: null, lines: [line(4), line(7)] }, { slipNumber: null, lines: [line(4), line(5)] })).toEqual([]);
  });

  it("bảng kê cùng hai phiếu lẻ của nó cho hai cảnh báo, hai phiếu lẻ với nhau thì không", () => {
    const statement = slip({ no: 1, slipNumber: "BK-12", lines: [line(4), line(6, SAND, "2026-12-05")] });
    expect(keys([statement, slip({ no: 2 }), slip({ no: 3, slipNumber: "0072", lines: [line(6, SAND, "2026-12-05")] })])).toEqual(["pair:1:2", "pair:1:3"]);
  });

  it("bảng kê chỉ còn chung một dòng với phiếu lẻ vẫn báo; ở công trình khác thì không", () => {
    const statement = slip({ no: 1, slipNumber: "BK-12", lines: [line(100, STONE), line(6, SAND, "2026-12-05")] });
    const single = slip({ no: 2, lines: [line(4), line(100, STONE)] });
    expect(matchDeliveryDuplicates([statement, single], [])).toMatchObject([{ key: "pair:1:2", at: [{ no: 1, lineIndexes: [0] }, { no: 2, lineIndexes: [1] }] }]);
    expect(keys([statement, { ...single, projectId: 99 }])).toEqual([]);
  });

  it("khác NCC thì không so", () => {
    expect(two({}, { supplierId: 11 })).toEqual([]);
  });
});

describe("dòng nhập tay hoặc import (row:, near:)", () => {
  it("trùng công trình, ngày, vật tư, số lượng: phải tick; khóa mang số thứ tự phiếu", () => {
    const slips = [slip({ no: 1 }), slip({ no: 2, slipNumber: "0072" })];
    const found = matchDeliveryDuplicates(slips, [row({ qty: "4.0000" })]);
    expect(found.map((d) => [d.key, needsTick(d)])).toEqual([["row:1:100", true], ["row:2:100", true]]);
    expect(found[0]).toMatchObject({ kind: "row", at: [{ no: 1, lineIndexes: [0] }], targetId: 100, itemId: SAND, source: "nhập tay", projectId: 20 });
  });

  it("khác số lượng hoặc khác công trình: chỉ hiện để so sánh", () => {
    const found = matchDeliveryDuplicates([slip()], [row({ qty: "12" }), row({ id: 101, projectId: 99 })]);
    expect(found.map((d) => [d.key, needsTick(d)])).toEqual([["near:1:100", false], ["near:1:101", false]]);
  });

  it("khác ngày hoặc khác vật tư: không báo gì", () => {
    expect(keys([slip()], [row({ date: "2026-12-04" }), row({ id: 101, itemId: STONE })])).toEqual([]);
  });

  it("hai dòng giống nhau của một phiếu gộp vào một khóa", () => {
    expect(matchDeliveryDuplicates([slip({ lines: [line(), line()] })], [row()])).toMatchObject([{ key: "row:1:100", at: [{ no: 1, lineIndexes: [0, 1] }] }]);
  });
});

describe("dòng nhập tay gộp nhiều phiếu (sum:)", () => {
  const other = (over: Partial<OtherShare> = {}): OtherShare => ({ fileId: 9, no: 3, slipNumber: "0099", state: "waiting", qty: 4, ownNos: [], ...over });
  const summed = (slips: ReviewedSlip[], rows: LedgerRowForMatch[]) => matchDeliveryDuplicates(slips, rows).filter((d) => d.kind === "sum");
  const two = [slip(), slip({ no: 2, slipNumber: "0072" })];

  it("hai phiếu của ảnh cộng lại đúng bằng dòng sổ: một cảnh báo phải tick, nêu cả hai phiếu; dòng vẫn ở mục để so sánh", () => {
    const [d, ...rest] = summed(two, [row({ qty: "8" })]);
    expect(rest).toEqual([]);
    expect(d).toMatchObject({
      key: "sum:100:1.2", kind: "sum", at: [{ no: 1, lineIndexes: [0] }, { no: 2, lineIndexes: [0] }], targetId: 100, qty: "8", source: "nhập tay",
      ways: [[{ fileId: null, no: 1, state: null, qty: 4 }, { fileId: null, no: 2, state: null, qty: 4 }]],
    });
    expect(needsTick(d)).toBe(true);
    expect(keys(two, [row({ qty: "8" })])).toEqual(["sum:100:1.2", "near:1:100", "near:2:100"]);
  });

  it("một phiếu nhiều dòng được nhập thành một dòng tổng", () => {
    const [d] = summed([slip({ lines: [line(4), line(9, STONE), line(4)] })], [row({ qty: "8" })]);
    expect(d).toMatchObject({ key: "sum:100:1", at: [{ no: 1, lineIndexes: [0, 2] }], ways: [[{ no: 1, qty: 8 }]] });
  });

  it("một dòng bằng đúng dòng sổ thì chỉ có cảnh báo của dòng đó", () => {
    expect(keys([slip()], [row()])).toEqual(["row:1:100"]);
  });

  it("tổng không khớp, khác công trình, khác ngày, khác vật tư, hoặc dòng của phiếu đã ghi: không báo", () => {
    for (const over of [{ qty: "9" }, { projectId: 99 }, { date: "2026-12-04" }, { itemId: STONE }, { recorded: recorded({ slipNumber: "0088" }) }]) {
      expect(summed(two, [row({ qty: "8", ...over })])).toEqual([]);
    }
  });

  it("cộng với phiếu ở ảnh khác, kể cả phiếu đã bỏ qua; phiếu đó chính là phiếu đang ghi thì không cộng hai lần", () => {
    const [d] = summed([slip()], [row({ qty: "8", others: [other({ state: "skipped" })] })]);
    expect(d).toMatchObject({ key: "sum:100:1", at: [{ no: 1 }], ways: [[{ fileId: null, no: 1 }, { fileId: 9, no: 3, state: "skipped" }]] });
    expect(summed([slip()], [row({ qty: "8", others: [other({ ownNos: [1] })] })])).toEqual([]);
  });

  it("phiếu cùng ảnh vừa được bỏ qua vẫn được tính: phiếu còn lại không lọt qua", () => {
    const rows = [row({ qty: "8", others: [other({ fileId: null, no: 1, ownNos: [1] }), other({ fileId: null, no: 2, ownNos: [2] })] })];
    expect(summed(two, rows).map((d) => d.key)).toEqual(["sum:100:1.2"]);
    expect(summed([two[1]], rows)).toMatchObject([{ key: "sum:100:2", ways: [[{ no: 2, state: null }, { no: 1, state: "waiting" }]] }]);
  });

  it("chỉ các phiếu ở ảnh khác cộng lại đúng bằng dòng sổ thì không liên quan phiếu này", () => {
    expect(summed([slip()], [row({ qty: "10", others: [other({ qty: 5 }), other({ no: 4, qty: 5 })] })])).toEqual([]);
  });

  it("khóa của ảnh nhiều phiếu nhất vẫn gửi lên được", () => {
    const slips = Array.from({ length: 20 }, (_, i) => slip({ no: i + 1, slipNumber: `00${i + 1}`, lines: [line(1)] }));
    const [d] = summed(slips, [row({ id: 2_000_000_000, qty: "2" })]);
    expect(d.key.length).toBeLessThanOrEqual(60);
  });
});
