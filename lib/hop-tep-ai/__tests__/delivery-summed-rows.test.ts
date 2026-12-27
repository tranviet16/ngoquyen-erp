/** Dòng sổ nhập tay gộp nhiều phiếu: cách cộng nào ra đúng số, tờ phiếu nào được tính, và câu nêu ra (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import { reviewDuplicates, type DuplicateDecision, type PoolSlip } from "../delivery-duplicate-groups";
import { otherSharesAt, paperSharesAt, partName, partOf, waysText, waysToSum, type SharePool, type SummedPart } from "../delivery-summed-rows";

const DAY = "2026-12-03";
const PLACE = { supplierId: 10, projectId: 20, date: DAY, itemName: "Cát vàng" };
const line = (qty = 4, date = DAY, name = "Cát vàng") => ({ qty, date, name });

const waiting = (fileId: number, slipNumber: string | null, over: Partial<PoolSlip> = {}): PoolSlip => ({
  no: 1, slipNumber, numberDoubted: false, date: DAY, printedSupplierName: null, supplierId: 10, lines: [line()],
  fileId, filename: `anh-${fileId}.jpg`, slipCount: 2, openable: true, state: "waiting", recorded: null, readToken: "t1", position: "", printedProjectText: null,
  projectId: 20, doubtCount: 0, copyOf: null, checked: false, image: true, pricedLines: 0, withVat: false, ...over,
});
const recorded = (fileId: number, slipNumber: string | null, over: Partial<PoolSlip> = {}, statement = false): PoolSlip => {
  const slip = waiting(fileId, slipNumber, { ...over, state: "recorded" });
  return { ...slip, recorded: { slipNumber, numberDoubted: false, date: DAY, statement, totalLines: slip.lines.length, liveLines: slip.lines } };
};
const poolOf = (slips: PoolSlip[], decisions: DuplicateDecision[] = []): SharePool => ({ slips, review: reviewDuplicates(slips, decisions) });
const papers = (slips: PoolSlip[], place = PLACE) => paperSharesAt(place, poolOf(slips)).map((p) => [p.copies.map((s) => `${s.fileId}:${s.no}`).join("="), p.qty]);

describe("waysToSum", () => {
  const parts = (...qtys: number[]) => qtys.map((qty, i) => ({ id: i + 1, qty }));
  const ways = (list: { id: number; qty: number }[], total: number, must: (p: { id: number }) => boolean = () => true) =>
    waysToSum(list, total, must).map((way) => way.map((p) => p.id));

  it("mỗi phần bắt buộc: các cách ít phần nhất có phần đó, không kể cách ghép dài hơn của phần đã được nêu", () => {
    expect(ways(parts(8, 4, 4), 8)).toEqual([[1], [2, 3]]);
    expect(ways(parts(8, 4, 4), 8, (p) => p.id === 1)).toEqual([[1]]);
    expect(ways(parts(12, 8, 4, 4), 20)).toEqual([[1, 2], [1, 3, 4]]);
    expect(ways(parts(4, 4, 2, 2), 8)).toEqual([[1, 2], [1, 3, 4], [2, 3, 4]]);
    expect(ways(parts(4, 4, 12), 8)).toEqual([[1, 2]]);
    expect(ways(parts(4, 4, 4), 8)).toEqual([[1, 2], [1, 3], [2, 3]]);
    expect(ways(parts(4, 5), 8)).toEqual([]);
  });

  it("mỗi cách có ít nhất một phần bắt buộc, dù phần đó đứng ở đâu trong danh sách", () => {
    expect(ways(parts(4, 4, 8, 4), 8, (p) => p.id === 4)).toEqual([[4, 1], [4, 2]]);
    expect(ways(parts(4, 4), 8, () => false)).toEqual([]);
  });

  it("số lẻ cộng đúng; số không đọc được, số 0 và tổng 0 thì không tính", () => {
    expect(ways(parts(0.1, 0.2), 0.3)).toEqual([[1, 2]]);
    expect(ways(parts(NaN, 4, 0, 4), 8)).toEqual([[2, 4]]);
    expect(ways(parts(4), 0)).toEqual([]);
  });

  it("quá nhiều phần thì chỉ xét các phần đầu, phần bắt buộc trước, và trả lời ngay", () => {
    const many = parts(...Array.from({ length: 40 }, () => 1));
    const from = Date.now();
    expect(waysToSum(many, 39, () => true)).toEqual([]);
    expect(ways(many, 2, (p) => p.id === 40)).toHaveLength(11);
    expect(Date.now() - from).toBeLessThan(1_000);
  });
});

describe("tờ phiếu ở chỗ của dòng sổ", () => {
  it("cộng mọi dòng cùng ngày, cùng mặt hàng của phiếu; NCC, công trình, ngày hay mặt hàng khác thì không tính", () => {
    expect(papers([
      waiting(5, "0071", { lines: [line(4), line(4), line(100, DAY, "Gạch đặc")] }),
      waiting(6, "0072", { supplierId: 11 }), waiting(7, "0073", { projectId: 21 }), waiting(8, "0074", { lines: [line(4, "2026-12-04")] }),
    ])).toEqual([["5:1", 8]]);
  });

  it("một tờ chụp nhiều ảnh chỉ tính một lần, theo bản đã vào sổ", () => {
    expect(papers([waiting(5, "0071"), recorded(9, "0071"), waiting(6, "0072")])).toEqual([["9:1=5:1", 4], ["6:1", 4]]);
  });

  it("phiếu không số giống cả hai phiếu khác số: hai phiếu kia vẫn là hai tờ", () => {
    expect(papers([waiting(5, "0071"), waiting(6, "0072"), waiting(7, null)])).toEqual([["5:1=7:1", 4], ["6:1", 4]]);
  });

  it("đã xác nhận là hai phiếu khác nhau thì tính hai tờ", () => {
    const slips = [waiting(5, null), waiting(6, null)];
    const ref = (fileId: number) => ({ fileId, no: 1, readToken: "t1" });
    expect(paperSharesAt(PLACE, poolOf(slips))).toHaveLength(1);
    expect(paperSharesAt(PLACE, poolOf(slips, [{ id: 1, verdict: "different", slip: ref(5), other: ref(6) }]))).toHaveLength(2);
  });

  it("bảng kê không tính: nó liệt kê lại các phiếu lẻ, dù đã ghi hay còn chờ (có dòng ở nhiều ngày)", () => {
    expect(papers([waiting(5, "BK-1", { lines: [line(4), line(8, "2026-12-04")] })])).toEqual([]);
    expect(papers([recorded(5, "BK-1", { lines: [line(4), line(8)] }, true), waiting(6, "0072")])).toEqual([["6:1", 4]]);
  });

  it("nhìn từ một ảnh: phiếu của chính ảnh không mang số tệp; tờ chụp ở ảnh khác vẫn nhớ phiếu nào của ảnh là nó", () => {
    const pool = poolOf([waiting(5, "0071"), waiting(5, "0072", { no: 2 }), recorded(9, "0072", { no: 3 }), waiting(6, "0073", { state: "skipped" })]);
    expect(otherSharesAt(PLACE, pool, 5)).toEqual([
      { fileId: 9, no: 3, slipNumber: "0072", state: "recorded", qty: 4, ownNos: [2] },
      { fileId: null, no: 1, slipNumber: "0071", state: "waiting", qty: 4, ownNos: [1] },
      { fileId: 6, no: 1, slipNumber: "0073", state: "skipped", qty: 4, ownNos: [] },
    ]);
    expect(paperSharesAt(PLACE, pool).map(partOf)[0]).toEqual({ fileId: 9, no: 3, slipNumber: "0072", state: "recorded", qty: 4 });
  });
});

describe("câu nêu cách cộng", () => {
  const own = (no: number, qty = 4): SummedPart => ({ fileId: null, no, slipNumber: `007${no}`, state: null, qty });

  it("gọi phiếu theo chỗ của nó; ảnh một phiếu thì là «phiếu này»", () => {
    expect(partName(own(1), true)).toBe("phiếu 1 số 0071");
    expect(partName(own(1), false)).toBe("phiếu này");
    expect(partName({ ...own(2), state: "waiting" }, true)).toBe("phiếu 2 số 0072 cùng ảnh, đang bỏ qua");
    expect(partName({ ...own(2), state: "recorded" }, true)).toBe("phiếu 2 số 0072 cùng ảnh, đã ghi sổ");
    expect(partName({ ...own(3), fileId: 9, slipNumber: null, state: "skipped" }, false)).toBe("phiếu 3 của tệp #9, đã bỏ qua");
  });

  it("nhiều cách cộng thì nêu ba cách đầu và số cách còn lại", () => {
    expect(waysText([[own(1), own(2, 4.5)]], true)).toBe("phiếu 1 số 0071 (4) + phiếu 2 số 0072 (4,5)");
    expect(waysText([[own(1, 8)]], false)).toBe("phiếu này (8)");
    expect(waysText([[own(1)], [own(2)], [own(3)], [own(4)], [own(5)]], true))
      .toBe("phiếu 1 số 0071 (4); hoặc phiếu 2 số 0072 (4); hoặc phiếu 3 số 0073 (4); hoặc 2 cách cộng khác");
  });
});
