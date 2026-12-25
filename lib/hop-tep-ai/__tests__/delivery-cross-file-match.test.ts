/** Báo sớm phiếu có ở nhiều tệp: so kết quả đọc với kết quả đọc, mỗi quy tắc có ca báo và ca không báo (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import { crossFileMatcher, crossFileSummary, type CrossFileHint, type NamedLine, type OtherSlip, type ReadSlip } from "../delivery-cross-file-match";

const DAY = "2026-12-03";
const line = (qty = 4, name = "Cát vàng", date = DAY): NamedLine => ({ qty, name, date });
const slip = (over: Partial<ReadSlip> = {}): ReadSlip =>
  ({ no: 1, slipNumber: "0071", numberDoubted: false, date: DAY, printedSupplierName: "Bãi cát Sông Lam", supplierId: 10, lines: [line()], ...over });
const other = (over: Partial<OtherSlip> = {}): OtherSlip =>
  ({ ...slip(), fileId: 7, filename: "anh-khac.jpg", slipCount: 3, no: 2, openable: true, state: "waiting", recorded: null, ...over });
const recorded = (over: Partial<NonNullable<OtherSlip["recorded"]>> = {}): Partial<OtherSlip> =>
  ({ state: "recorded", recorded: { slipNumber: "0071", numberDoubted: false, date: DAY, statement: false, totalLines: 1, liveLines: [line()], ...over } });
/** Báo trùng cho các phiếu của tệp #1. */
const crossFileHints = (slips: ReadSlip[], others: OtherSlip[]) => crossFileMatcher(others)(1, slips);
const by = (a: Partial<ReadSlip>, b: Partial<OtherSlip>) => crossFileHints([slip(a)], [other(b)]).map((h) => h.by);
const noNumber = { slipNumber: null };

describe("cùng số phiếu", () => {
  it("cùng NCC thì báo dù khác ngày, khác số lượng; nêu phiếu nào của tệp nào", () => {
    expect(crossFileHints([slip()], [other({ date: "2026-12-08", lines: [line(9, "Đá 1x2", "2026-12-08")] })])).toEqual([{
      no: 1, state: "waiting", by: "number", fileId: 7, filename: "anh-khac.jpg", openable: true, otherNo: 2,
      slipNumber: "0071", date: "2026-12-08", readDate: null, ledger: null,
    }]);
  });

  it("phiếu của chính tệp đó không được tính: trùng trong một ảnh đã có phép kiểm riêng", () => {
    expect(crossFileHints([slip()], [other({ fileId: 1 })])).toEqual([]);
  });

  it("tệp kia chỉ có một phiếu thì không nêu số thứ tự", () => {
    expect(crossFileHints([slip()], [other({ slipCount: 1, no: 1 })])[0]).toMatchObject({ otherNo: null });
  });

  it("hai NCC khác nhau trùng số là tình cờ, kể cả khi hai tệp cùng một NCC mặc định", () => {
    expect(by({}, { printedSupplierName: "Xi măng Phương Minh", lines: [line(6, "Xi măng")] })).toEqual([]);
  });

  it("tên NCC in đọc ra khác nhau mà số và nội dung đều trùng: vẫn là một tờ", () => {
    expect(by({}, { printedSupplierName: "Bến Sống Lâm" })).toEqual(["number"]);
  });

  it("một bên không in tên NCC thì so NCC đã chọn", () => {
    expect(by({ printedSupplierName: null }, { lines: [] })).toEqual(["number"]);
    expect(by({ printedSupplierName: null }, { supplierId: 11, lines: [] })).toEqual([]);
    expect(by({ printedSupplierName: null, supplierId: null }, { supplierId: null, lines: [] })).toEqual([]);
  });

  it("hai số khác hẳn nhau là hai lần giao dù nội dung y hệt; số bị nghi ngờ thì để nội dung quyết định", () => {
    expect(by({}, { slipNumber: "0076" })).toEqual([]);
    expect(by({}, { slipNumber: "0076", numberDoubted: true })).toEqual(["content"]);
  });
});

describe("không rõ số phiếu", () => {
  it("cùng NCC, ngày, số lượng, tên hàng đọc hơi khác: báo", () => {
    expect(by({ ...noNumber, lines: [line(1500, "Gạch ống B7, (1N)")] }, { ...noNumber, lines: [line(1500, "Gạch ống B2 (TN)")] })).toEqual(["content"]);
  });

  it("khác mặt hàng, khác số lượng, khác ngày hay khác NCC: không báo", () => {
    expect(by(noNumber, { ...noNumber, lines: [line(4, "Đá 1x2")] })).toEqual([]);
    expect(by(noNumber, { ...noNumber, lines: [line(5)] })).toEqual([]);
    expect(by(noNumber, { ...noNumber, lines: [line(4, "Cát vàng", "2026-12-04")] })).toEqual([]);
    expect(by(noNumber, { ...noNumber, printedSupplierName: "Vật liệu An Bình" })).toEqual([]);
  });

  it("chữ một ký tự không làm hai mặt hàng thành giống nhau; tên chỉ có số thì phải y hệt", () => {
    expect(by({ ...noNumber, lines: [line(4, "Đá B")] }, { ...noNumber, lines: [line(4, "Cát B")] })).toEqual([]);
    expect(by({ ...noNumber, lines: [line(1, "Máy 5")] }, { ...noNumber, lines: [line(1, "5")] })).toEqual([]);
    expect(by({ ...noNumber, lines: [line(1, "5")] }, { ...noNumber, lines: [line(1, "5")] })).toEqual(["content"]);
  });

  it("chưa đọc được ngày, chưa đọc được số lượng, hay phiếu không có dòng nào: không đủ để báo", () => {
    expect(by({ ...noNumber, lines: [line(4, "Cát vàng", "")] }, { ...noNumber, lines: [line(4, "Cát vàng", "")] })).toEqual([]);
    expect(by({ ...noNumber, lines: [line(NaN)] }, { ...noNumber, lines: [line(NaN)] })).toEqual([]);
    expect(by({ ...noNumber, lines: [] }, noNumber)).toEqual([]);
    expect(by({ ...noNumber, lines: [] }, { ...noNumber, lines: [] })).toEqual([]);
  });

  it("phải khớp đủ mọi dòng: NCC giao nhiều chuyến cùng khối lượng trong ngày thì phiếu một chuyến không trùng phiếu hai chuyến", () => {
    const lines = [line(4), line(4)];
    expect(by({ ...noNumber, lines }, { ...noNumber, lines })).toEqual(["content"]);
    expect(by({ ...noNumber, lines }, { ...noNumber, lines: [line(4)] })).toEqual([]);
    expect(by({ ...noNumber, lines: [line(4)] }, { ...noNumber, lines })).toEqual([]);
    expect(by({ ...noNumber, lines }, { ...noNumber, lines: [line(4), line(9)] })).toEqual([]);
  });

  it("bảng kê nhiều ngày mang số riêng: phiếu lẻ nằm trọn trong nó thì báo dù khác số, cả hai chiều", () => {
    const statement = { slipNumber: "BK-12", lines: [line(4), line(6, "Cát vàng", "2026-12-05")] };
    expect(by({}, statement)).toEqual(["content"]);
    expect(by(statement, {})).toEqual(["content"]);
    expect(by({ lines: [line(5)] }, statement)).toEqual([]);
  });
});

describe("phiếu kia đã ghi, đã được người duyệt sửa", () => {
  it("sửa ngày lúc ghi: hai bản đọc giống nhau vẫn được báo, kèm ngày đã ghi và ngày AI đọc", () => {
    const hints = crossFileHints([slip(noNumber)], [other({
      ...noNumber, ...recorded({ slipNumber: null, date: "2026-12-09", totalLines: 2, liveLines: [line(4, "Cát vàng", "2026-12-09")] }),
    })]);
    expect(hints).toMatchObject([{ state: "recorded", by: "content", date: "2026-12-09", readDate: DAY, ledger: { totalLines: 2, liveLines: 1 } }]);
  });

  it("bản kia đọc sai, sổ ghi đúng: so được với dòng trong sổ", () => {
    expect(by(noNumber, { ...noNumber, lines: [line(40)], ...recorded({ slipNumber: null }) })).toEqual(["content"]);
    expect(by(noNumber, { ...noNumber, lines: [line(40)], ...recorded({ slipNumber: null, liveLines: [line(5)] }) })).toEqual([]);
  });

  it("bảng kê của một ngày, đã nhận ra lúc ghi: phiếu lẻ nằm trọn trong nó thì báo dù khác số", () => {
    const lines = [line(4), line(6)];
    const listed = { slipNumber: "BK-12", lines };
    expect(by({}, { ...listed, ...recorded({ slipNumber: "BK-12", statement: true, totalLines: 2, liveLines: lines }) })).toEqual(["content"]);
    expect(by({}, { ...listed, ...recorded({ slipNumber: "BK-12", totalLines: 2, liveLines: lines }) })).toEqual([]);
  });

  it("sửa số lúc ghi: số đã sửa là số đúng; chỉ khớp số đọc nhầm cũ thì phải trùng cả nội dung", () => {
    const corrected = recorded({ slipNumber: "0077" });
    expect(by({ slipNumber: "0077", lines: [] }, corrected)).toEqual(["number"]);
    expect(by({}, corrected)).toEqual(["content"]);
    expect(by({ lines: [line(9)] }, corrected)).toEqual([]);
    expect(by({ slipNumber: "0079" }, corrected)).toEqual([]);
  });
});

describe("thứ tự và câu ở danh sách tệp", () => {
  const copies = [
    other({ fileId: 9, state: "waiting" }), other({ fileId: 8, state: "skipped" }), other({ fileId: 7, ...recorded() }), other({ fileId: 6, state: "waiting" }),
  ];

  it("phiếu đã ghi đứng trước, rồi phiếu bị bỏ qua, rồi phiếu đang chờ", () => {
    expect(crossFileHints([slip()], copies).map((h) => [h.state, h.fileId])).toEqual([["recorded", 7], ["skipped", 8], ["waiting", 6], ["waiting", 9]]);
  });

  const hint = (no: number, state: CrossFileHint["state"], fileId: number): CrossFileHint =>
    ({ no, state, by: "number", fileId, filename: "a.jpg", openable: true, otherNo: 1, slipNumber: null, date: null, readDate: null, ledger: null });

  it("gom theo tệp và tình trạng; mỗi phiếu chỉ nêu tình trạng đã xong nhất", () => {
    expect(crossFileSummary([
      hint(1, "skipped", 12), hint(2, "skipped", 12), hint(3, "recorded", 12), hint(3, "waiting", 15), hint(4, "recorded", 12), hint(5, "recorded", 13),
      hint(6, "waiting", 15), hint(6, "waiting", 16),
    ], 7)).toBe(
      "Có thể trùng: phiếu 3, 4 đã ghi ở #12; phiếu 5 đã ghi ở #13; phiếu 1, 2 đã bỏ qua ở #12; phiếu 6 đang chờ ở #15; phiếu 6 đang chờ ở #16",
    );
  });

  it("tệp một phiếu không nêu số thứ tự; không có gì thì không có câu nào", () => {
    expect(crossFileSummary([hint(1, "recorded", 14)], 1)).toBe("Có thể trùng: đã ghi ở #14");
    expect(crossFileSummary([], 3)).toBeNull();
  });
});
