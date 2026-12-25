/** Mức «chắc chắn»: hai phiếu là hai bản chụp của một tờ, không cần người nhìn (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import { certainlySamePaper, certainRecordedCopies, type PaperReading } from "../delivery-certain-copy";
import { separateKey, type LedgerRowForMatch, type ReviewedSlip } from "../delivery-duplicate-match";
import { slipNumberParts } from "../delivery-slip-number";

const DAY = "2026-12-03";
const paper = (slipNumber: string | null, over: Partial<PaperReading> = {}): PaperReading =>
  ({ number: slipNumberParts(slipNumber), doubted: false, statement: false, lines: [{ date: DAY, qty: 4 }, { date: DAY, qty: 6 }], ...over });

describe("certainlySamePaper", () => {
  it("cùng số, cùng ngày và số lượng, không kể thứ tự dòng và cách viết số", () => {
    expect(certainlySamePaper(paper("0071"), paper("Số 71", { lines: [{ date: DAY, qty: 6 }, { date: DAY, qty: 4 }] }))).toBe(true);
  });

  it.each([
    ["khác số", paper("0072")], ["không có số", paper(null)], ["số còn nghi ngờ", paper("0071", { doubted: true })], ["bảng kê", paper("0071", { statement: true })],
    ["thiếu một dòng", paper("0071", { lines: [{ date: DAY, qty: 4 }] })], ["khác ngày", paper("0071", { lines: [{ date: DAY, qty: 4 }, { date: "2026-12-04", qty: 6 }] })],
    ["khác số lượng", paper("0071", { lines: [{ date: DAY, qty: 4 }, { date: DAY, qty: 7 }] })],
    ["có dòng thiếu ngày", paper("0071", { lines: [{ date: DAY, qty: 4 }, { date: "", qty: 6 }] })], ["không có dòng nào", paper("0071", { lines: [] })],
  ])("%s thì không chắc chắn, xét từ phía nào cũng vậy", (_name, other) => {
    expect(certainlySamePaper(paper("0071"), other)).toBe(false);
    expect(certainlySamePaper(other, paper("0071"))).toBe(false);
  });

  it("hai phiếu cùng không số, hay cùng không có dòng nào, thì không có gì để chắc chắn", () => {
    expect(certainlySamePaper(paper(null), paper(null))).toBe(false);
    expect(certainlySamePaper(paper("0071", { lines: [] }), paper("0071", { lines: [] }))).toBe(false);
  });
});

describe("certainRecordedCopies", () => {
  const slip = (over: Partial<ReviewedSlip> = {}): ReviewedSlip => {
    const lines = over.lines ?? [{ date: DAY, itemId: 1, qty: 4 }];
    return { no: 1, supplierId: 10, projectId: 20, slipNumber: "0071", numberDoubted: false, lines, printed: lines, ...over };
  };
  const row = (fileId: number, over: Partial<LedgerRowForMatch> = {}, recorded: Partial<NonNullable<LedgerRowForMatch["recorded"]>> = {}): LedgerRowForMatch => ({
    id: fileId * 10, supplierId: 10, projectId: 20, date: DAY, itemId: 2, qty: "4", source: "hộp tệp",
    recorded: { fileId, filename: "anh-cu.jpg", no: 2, slipNumber: "0071", numberDoubted: false, date: DAY, projectId: 20, totalLines: 1, liveLines: 1, statement: false, ...recorded },
    ...over,
  });
  const none = new Set<string>();
  const copyOf = (rows: LedgerRowForMatch[], over: Partial<ReviewedSlip> = {}, separate: ReadonlySet<string> = none) => {
    const found = certainRecordedCopies([slip(over)], rows, separate).get(1);
    return found ? [found.fileId, found.no] : null;
  };

  it("trùng phiếu đã ghi ở tệp khác, dù người duyệt chọn vật tư hay công trình khác; nhiều bản thì lấy tệp cũ nhất", () => {
    expect(copyOf([row(9), row(7, { projectId: 21 })])).toEqual([7, 2]);
  });

  it("dòng nhập tay không có ảnh để đối chiếu nên không bao giờ là chắc chắn", () => {
    expect(copyOf([row(7, { recorded: null })])).toBeNull();
  });

  it("khác NCC, chưa nạp đủ dòng của phiếu cũ, hay đã xác nhận là phiếu khác thì không giữ lại", () => {
    expect(copyOf([row(7)], { supplierId: 11 })).toBeNull();
    expect(copyOf([row(7, {}, { liveLines: 2 })])).toBeNull();
    const apart = new Set([separateKey(1, { fileId: 7, no: 2 })]);
    expect(copyOf([row(7)], {}, apart)).toBeNull();
    // Chỉ cặp đó: bản ghi ở tệp khác nữa vẫn được xét.
    expect(copyOf([row(7), row(9)], {}, apart)).toEqual([9, 2]);
  });
});
