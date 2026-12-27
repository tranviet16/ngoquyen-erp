/** Quy tắc của trang duyệt phiếu giao hàng nhiều phiếu: sửa, bỏ qua, còn thiếu gì, so với sổ, dữ liệu gửi (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import { deliveryCommitSchema } from "../delivery-commit-schema";
import type { CatalogItem } from "../delivery-draft";
import { matchDeliveryDuplicates, separateKey, type DeliveryDuplicate, type LedgerRowForMatch } from "../delivery-duplicate-match";
import { applyQuotePrice } from "../delivery-quote-prefill";
import {
  commitPayloadOf, fileProblems, ledgerComparisons, ledgerMatchesOf, nearKeysOf, orFailure, reviewProblems, slipProblems, slipStatus,
  onlyConfirmedCopies, recordedElsewhere, slipTaxCodeMismatch, summedRows, targetsWarningOf, withHolds, writtenLineCount,
} from "../delivery-review-submit";
import { acceptLineDate, acceptSlipDate, changeDate, suggestedLineDate } from "../delivery-slip-dates";
import { isNumberDoubted } from "../delivery-slip-number";
import { buildDeliverySlipSet, printedLinesOf } from "../delivery-slip-set";
import {
  changeSupplier, editSlip, initialReview, receiveCatalog, receiveDuplicates, removeLine, reviewCatalogOf, toggleAck, toggleSkip, updateLine,
  type DeliveryReviewModel, type ReviewState, type SlipState,
} from "../delivery-slip-state";
import type { StoredSlip } from "../extract/delivery-extract-schema";

const SAND: CatalogItem = { id: 1, code: "CV", name: "Cát vàng", unit: "m3" };
const BRICK: CatalogItem = { id: 2, code: "GD", name: "Gạch đặc", unit: "viên" };
const [S1, S2] = [10, 11];
const [P1, P2] = [20, 21];

const readLine = (over: Partial<StoredSlip["lines"][number]> = {}) =>
  ({ name: "Cát vàng", unit: "m3", qty: "4", unitPrice: null, amount: null, note: null, date: null, ...over });
const readSlip = (over: Partial<StoredSlip> = {}): StoredSlip => ({
  position: "", slipNumber: "0071", date: "03/12/2026", supplierName: null, supplierTaxCode: null, projectText: null, receiverName: null,
  lines: [readLine()], subtotal: null, vatRate: null, vatAmount: null, totalAmount: null, unsure: [], ...over,
});

function modelOf(slips: Partial<StoredSlip>[], over: Partial<DeliveryReviewModel> & { slipsSeen?: number } = {}): DeliveryReviewModel {
  const { slipsSeen = slips.length, ...rest } = over;
  const set = buildDeliverySlipSet(
    { slipsSeen, slips: slips.map((s) => readSlip(s)), warnings: [], legacy: false }, [SAND, BRICK],
    { severalDocuments: false, readerCopiesAll: true, today: "2026-12-22" },
  );
  const model: DeliveryReviewModel = {
    itemId: 5, readToken: "read-1", set, items: [SAND, BRICK],
    suppliers: [{ id: S1, name: "Xi măng Phương Minh", taxCode: "0100000001" }, { id: S2, name: "Bãi cát Sông Lam", taxCode: "0200000002" }],
    projects: [{ id: P1, code: "HT-1", name: "Trường mầm non" }, { id: P2, code: "HT-2", name: "Nhà văn hóa" }],
    defaults: { supplierId: S1, projectId: P1 },
    quotesBySupplier: {
      [S1]: [{ id: 1, itemId: SAND.id, unitPrice: "250000", effectiveFrom: "2026-11-01" }],
      [S2]: [{ id: 2, itemId: SAND.id, unitPrice: "300000", effectiveFrom: "2026-11-01" }, { id: 3, itemId: SAND.id, unitPrice: "310000", effectiveFrom: "2026-12-05" }],
    },
    comparisonRows: [], crossFileHints: [], confirmedCopies: [], separate: [], ...rest,
  };
  // Như dữ liệu trang: giá điền sẵn theo báo giá của NCC mặc định.
  const quotes = model.defaults.supplierId !== null ? model.quotesBySupplier[model.defaults.supplierId] : [];
  model.set.slips = model.set.slips.map((s) => ({ ...s, lines: s.lines.map((l) => applyQuotePrice(l, quotes)) }));
  return model;
}
const open = (slips: Partial<StoredSlip>[], over: Parameters<typeof modelOf>[1] = {}) => {
  const model = modelOf(slips, over);
  return { model, catalog: reviewCatalogOf(model), state: initialReview(model) };
};
const prices = (state: ReviewState) => state.slips.map((s) => s.lines.map((l) => l.unitPriceText));
const duplicate = (key: string, kind: DeliveryDuplicate["kind"], ...nos: number[]): DeliveryDuplicate => ({
  key, kind, at: nos.map((no) => ({ no, lineIndexes: [0] })), targetId: 1, itemId: SAND.id, qty: "4", date: "2026-12-03", projectId: P1, amount: null,
  source: "nhập tay", recorded: null, ways: null,
});
/** Phần sổ mà các hàm so trùng của trang cần. */
const ledgerOf = (comparisonRows: LedgerRowForMatch[]) => ({ comparisonRows, separate: [] });
const ledgerRow = (over: Partial<LedgerRowForMatch> = {}): LedgerRowForMatch => ({
  id: 100, supplierId: S1, projectId: P1, date: "2026-12-03", itemId: SAND.id, qty: "12", source: "nhập tay", recorded: null, ...over,
});

describe("tệp một phiếu", () => {
  it("đủ dữ liệu thì không còn việc gì, và payload hợp lệ với schema của server", () => {
    const { model, catalog, state } = open([{ receiverName: " Người nhận " }]);
    expect(reviewProblems(state, model, catalog)).toEqual([]);
    const payload = commitPayloadOf(state, model);
    expect(deliveryCommitSchema.parse(payload)).toEqual({
      readToken: "read-1", held: [], copies: [],
      slips: [{
        no: 1, supplierId: S1, projectId: P1, date: "2026-12-03", slipNumber: "0071", receiverName: "Người nhận", taxCodeConfirmed: false,
        lines: [{ date: "2026-12-03", itemId: SAND.id, qty: 4, unitPrice: 250_000, totalAmount: null, note: null }], vat: null,
      }],
      skipped: [], countConfirmed: false, targetsConfirmed: false, acks: [],
    });
  });

  it("nêu đủ từng việc còn thiếu như trang một phiếu trước đây, không có tiền tố phiếu", () => {
    const { model, catalog, state } = open([{
      date: null, supplierTaxCode: "0200000002", totalAmount: "5.000.000", vatRate: "8%", vatAmount: "80.000", lines: [readLine(), readLine({ name: "Thứ lạ", qty: null })],
    }]);
    const priced = editSlip(state, 1, (s) => updateLine(s, 1, { qtyText: "1", unitPriceText: "100.000", itemId: null }, catalog));
    expect(reviewProblems(priced, model, catalog)).toEqual([
      "chọn ngày của phiếu", "tick xác nhận phiếu đúng của NCC đã chọn", "dòng 2: chưa gán vật tư",
      "thuế GTGT: chưa có số hóa đơn",
    ]);
    const dated = editSlip(priced, 1, (s) => changeDate(s, "2026-12-03", catalog));
    expect(reviewProblems(dated, model, catalog)).toContain("tick xác nhận tổng các dòng khác tổng in");
  });

  it("AI thấy ba tờ mà chép được một: phải tick, tick xong thì ghi được", () => {
    const { model, catalog, state } = open([{}], { slipsSeen: 3 });
    expect(model.set.countWarning).toMatch(/^AI thấy 3 phiếu, chép được 1/);
    expect(reviewProblems(state, model, catalog)).toEqual(["tick xác nhận số phiếu của tệp"]);
    const ticked = { ...state, countConfirmed: true };
    expect(reviewProblems(ticked, model, catalog)).toEqual([]);
    expect(commitPayloadOf(ticked, model).countConfirmed).toBe(true);
  });

  it("NCC hoặc công trình mặc định đã bị xóa: phải chọn lại", () => {
    const { model, catalog, state } = open([{}], { defaults: { supplierId: null, projectId: null } });
    expect(reviewProblems(state, model, catalog)).toEqual(["chọn NCC", "chọn công trình"]);
    const chosen = editSlip(state, 1, (s) => ({ ...changeSupplier(s, S2, catalog), projectId: P2 }));
    expect(reviewProblems(chosen, model, catalog)).toEqual([]);
    expect(prices(chosen)).toEqual([["300.000"]]);
  });
});

describe("ngày AI đọc chưa chắc", () => {
  it("ngày phiếu: để trống và chặn ghi; dùng ngày đó thì các dòng theo phiếu cũng có ngày và giá theo báo giá", () => {
    const { model, catalog, state } = open([{ unsure: [{ field: "date", line: null, note: "số 3 hay 8" }] }]);
    expect(state.slips[0]).toMatchObject({ date: "", read: { suggestedDate: "2026-12-03" } });
    expect(reviewProblems(state, model, catalog)).toEqual(["chọn ngày của phiếu"]);
    expect(slipStatus(state.slips[0], catalog)).toBe("Thiếu ngày");
    const accepted = editSlip(state, 1, (s) => acceptSlipDate(s, catalog));
    expect(accepted.slips[0]).toMatchObject({ date: "2026-12-03", lines: [{ date: "2026-12-03", unitPriceText: "250.000" }] });
    expect(slipStatus(accepted.slips[0], catalog)).toBe("Có chỗ chưa chắc");
  });

  it("ngày dòng: dùng ngày đó điền cả các dòng trống ngay dưới, dừng ở dòng có ngày in riêng, kể cả sau khi đã bỏ dòng phía trên", () => {
    const { catalog, state } = open([{
      lines: [readLine({ date: "01/12" }), readLine({ date: "02/12" }), readLine(), readLine({ date: "04/12" }), readLine()],
      unsure: [{ field: "date", line: 2, note: "mờ" }],
    }]);
    const dates = (s: ReviewState) => s.slips[0].lines.map((l) => l.date);
    expect(dates(state)).toEqual(["2026-12-01", "", "", "2026-12-04", "2026-12-04"]);
    expect(slipProblems(state.slips[0], catalog)).toEqual(["dòng 2, 3: chưa có ngày"]);
    expect(dates(editSlip(state, 1, (s) => acceptLineDate(s, 1, catalog)))).toEqual(["2026-12-01", "2026-12-02", "2026-12-02", "2026-12-04", "2026-12-04"]);
    const shorter = editSlip(state, 1, (s) => removeLine(s, 0));
    expect(dates(editSlip(shorter, 1, (s) => acceptLineDate(s, 0, catalog)))).toEqual(["2026-12-02", "2026-12-02", "2026-12-04", "2026-12-04"]);
  });

  it("năm của phiếu bị đọc sai: chọn lại ngày thì các dòng «dd/mm» theo năm mới, trừ dòng đã sửa và dòng in đủ năm", () => {
    const { catalog, state } = open([{
      date: "03/12/2025",
      lines: [readLine({ date: "01/12" }), readLine(), readLine({ date: "02/12" }), readLine({ date: "02/12/2025" }), readLine({ date: "04/12" })],
      unsure: [{ field: "date", line: null, note: "2025 hay 2026" }, { field: "date", line: 5, note: "mờ" }],
    }]);
    const dates = (s: ReviewState) => s.slips[0].lines.map((l) => l.date);
    expect(dates(state)).toEqual(["2025-12-01", "2025-12-01", "2025-12-02", "2025-12-02", ""]);
    const corrected = editSlip(editSlip(state, 1, (s) => updateLine(s, 2, { date: "2025-12-09" }, catalog)), 1, (s) => changeDate(s, "2026-12-03", catalog));
    expect(dates(corrected)).toEqual(["2026-12-01", "2026-12-01", "2025-12-09", "2025-12-02", ""]);
    // Ngày gợi ý của dòng còn trống cũng theo năm mới, cả câu đang hiện lẫn ngày được điền.
    expect(suggestedLineDate(corrected.slips[0], corrected.slips[0].lines[4])).toBe("2026-12-04");
    const accepted = editSlip(corrected, 1, (s) => acceptLineDate(s, 4, catalog));
    expect(dates(accepted)[4]).toBe("2026-12-04");
    // Đổi năm lần nữa, và ô ngày bị xóa giữa chừng, vẫn không mất ngày của dòng.
    const cleared = editSlip(accepted, 1, (s) => changeDate(s, "", catalog));
    expect(dates(cleared)).toEqual(dates(accepted));
    expect(dates(editSlip(accepted, 1, (s) => changeDate(s, "2024-12-03", catalog)))).toEqual(["2024-12-01", "2024-12-01", "2025-12-09", "2025-12-02", "2024-12-04"]);
  });

  it("dòng đổi năm thì tra lại giá báo giá theo ngày mới", () => {
    const { catalog, state } = open([{ date: "03/12/2025", lines: [readLine({ date: "01/12" })] }]);
    expect(prices(state)).toEqual([[""]]); // báo giá có từ 01/11/2026
    expect(prices(editSlip(state, 1, (s) => changeDate(s, "2026-12-03", catalog)))).toEqual([["250.000"]]);
  });
});

describe("tệp nhiều phiếu", () => {
  const three = [{}, { slipNumber: "0072", date: "05/12/2026" }, { slipNumber: "0073" }];

  it("đổi NCC của phiếu 2 chỉ tra lại giá của phiếu 2; giá in và giá gõ tay giữ nguyên; dấu tick MST mất", () => {
    const { catalog, state } = open([{}, {
      slipNumber: "0072", date: "05/12/2026", supplierTaxCode: "0300000003",
      lines: [readLine(), readLine({ unitPrice: "111.000" }), readLine(), readLine({ name: "Gạch đặc", unit: "viên" })],
    }]);
    const typed = editSlip(state, 2, (s) => ({ ...updateLine(s, 2, { unitPriceText: "222.000" }, catalog), taxCodeConfirmed: true }));
    expect(prices(typed)).toEqual([["250.000"], ["250.000", "111.000", "222.000", ""]]);
    const changed = editSlip(typed, 2, (s) => changeSupplier(s, S2, catalog));
    expect(prices(changed)).toEqual([["250.000"], ["310.000", "111.000", "222.000", ""]]);
    expect(changed.slips[1].taxCodeConfirmed).toBe(false);
    expect(slipTaxCodeMismatch(changed.slips[1], catalog)).toBe(true);
    // NCC không có báo giá: giá của NCC cũ không được để lại.
    expect(prices(editSlip(changed, 2, (s) => changeSupplier(s, null, catalog)))[1]).toEqual(["", "111.000", "222.000", ""]);
  });

  it("đổi ngày phiếu 2 chỉ đổi các dòng đi theo ngày của phiếu 2", () => {
    const { catalog, state } = open([{}, { slipNumber: "0072", lines: [readLine(), readLine({ date: "01/12" })] }]);
    const changed = editSlip(state, 2, (s) => changeDate(s, "2026-12-08", catalog));
    expect(changed.slips.map((s) => [s.date, ...s.lines.map((l) => l.date)])).toEqual([["2026-12-03", "2026-12-03"], ["2026-12-08", "2026-12-08", "2026-12-01"]]);
  });

  it("phiếu bỏ qua không chặn ghi, số thứ tự trong payload giữ đúng; lấy lại thì còn nguyên bản sửa", () => {
    const { model, catalog, state } = open([{}, { slipNumber: "0072", date: null }, { slipNumber: "0073" }]);
    expect(reviewProblems(state, model, catalog)).toEqual(["phiếu 2: chọn ngày của phiếu"]);
    const edited = editSlip(state, 2, (s) => ({ ...s, slipNumber: "0072A" }));
    const skipped = toggleSkip(edited, 2);
    expect(reviewProblems(skipped, model, catalog)).toEqual([]);
    expect(slipStatus(skipped.slips[1], catalog)).toBe("Bỏ qua");
    const payload = deliveryCommitSchema.parse(commitPayloadOf(skipped, model));
    expect([payload.slips.map((s) => [s.no, s.slipNumber]), payload.skipped]).toEqual([[[1, "0071"], [3, "0073"]], [2]]);
    expect(toggleSkip(skipped, 2).slips[1]).toMatchObject({ slipNumber: "0072A", skipped: false });
  });

  it("mỗi phiếu gửi NCC, công trình của chính nó theo số thứ tự, kể cả khi phiếu trước bị bỏ qua", () => {
    const { model, catalog, state } = open(three);
    const chosen = editSlip(editSlip(state, 2, (s) => changeSupplier(s, S2, catalog)), 3, (s) => ({ ...s, projectId: P2 }));
    expect(commitPayloadOf(chosen, model).slips.map((s) => [s.no, s.supplierId, s.projectId])).toEqual([[1, S1, P1], [2, S2, P1], [3, S1, P2]]);
    expect(commitPayloadOf(toggleSkip(chosen, 1), model).slips.map((s) => [s.no, s.supplierId, s.projectId])).toEqual([[2, S2, P1], [3, S1, P2]]);
  });

  it("sửa ô nào chỉ mất cảnh báo tính từ ô đó: thuế không đụng tới cảnh báo trùng dòng, giá và người nhận không đụng tới gì", () => {
    const { catalog, state } = open([{ vatRate: "8%", vatAmount: "80.000" }, { slipNumber: "0072" }]);
    const all = [duplicate("row:1:100", "row", 1), duplicate("vat:1:7", "vat", 1), duplicate("vatpair:1:2", "vatpair", 1, 2), duplicate("row:2:100", "row", 2)];
    const ticked = all.map((d) => d.key).reduce(toggleAck, receiveDuplicates(state, all));
    const left = (edit: (s: SlipState) => SlipState) => {
      const next = editSlip(ticked, 1, edit);
      expect([...next.acks]).toEqual(next.duplicates.map((d) => d.key));
      return next.duplicates.map((d) => d.key);
    };
    const everything = all.map((d) => d.key);
    const vat = (patch: Partial<SlipState["vat"]>) => left((s) => ({ ...s, vat: { ...s.vat, ...patch } }));
    expect(vat({ invoiceNo: "HĐ-1" })).toEqual(["row:1:100", "row:2:100"]);
    expect(vat({ record: false })).toEqual(["row:1:100", "row:2:100"]);
    expect(vat({ open: false })).toEqual(["row:1:100", "row:2:100"]);
    expect(vat({ amountText: "1" })).toEqual(everything);
    for (const patch of [{ unitPriceText: "1" }, { amountText: "9" }, { note: "x" }, { unitConfirmed: true }]) {
      expect(left((s) => updateLine(s, 0, patch, catalog))).toEqual(everything);
    }
    expect(left((s) => ({ ...s, receiverName: "A", taxCodeConfirmed: true, totalAck: "x" }))).toEqual(everything);
    const onlyOther = ["row:2:100"];
    for (const patch of [{ qtyText: "5" }, { itemId: BRICK.id }, { date: "2026-12-04" }]) expect(left((s) => updateLine(s, 0, patch, catalog))).toEqual(onlyOther);
    expect(left((s) => removeLine(s, 0))).toEqual(onlyOther);
    expect(left((s) => ({ ...s, slipNumber: "0079" }))).toEqual(onlyOther);
    expect(left((s) => ({ ...s, projectId: P2 }))).toEqual(onlyOther);
    expect(left((s) => changeSupplier(s, S2, catalog))).toEqual(onlyOther);
    expect(left((s) => changeDate(s, "2026-12-08", catalog))).toEqual(onlyOther);
  });

  it("bỏ qua hết hoặc quá 100 dòng thì chưa ghi được", () => {
    const { model, state } = open(three);
    expect(fileProblems([1, 2, 3].reduce(toggleSkip, state), model)).toEqual([expect.stringMatching(/^ghi ít nhất một phiếu/)]);
    const long = { lines: Array.from({ length: 51 }, () => readLine()) };
    const big = open([long, { ...long, slipNumber: "0072" }]);
    expect(fileProblems(big.state, big.model)).toEqual([expect.stringMatching(/cả tệp có 102 dòng, mỗi lần ghi tối đa 100/)]);
    expect(fileProblems(toggleSkip(big.state, 2), big.model)).toEqual([]);
  });

  it("sửa phiếu 2 giữ dấu tick chỉ thuộc phiếu 1; cảnh báo nhắc cả hai phiếu thì mất", () => {
    const { model, catalog, state } = open(three);
    const received = receiveDuplicates(state, [duplicate("row:1:100", "row", 1), duplicate("row:2:100", "row", 2), duplicate("pair:1:2", "pair", 1, 2)]);
    const ticked = ["row:1:100", "row:2:100", "pair:1:2"].reduce(toggleAck, received);
    expect(fileProblems(received, model)).toEqual(["tick xác nhận từng trường hợp trùng"]);
    expect(fileProblems(ticked, model)).toEqual([]);
    const edited = editSlip(ticked, 2, (s) => updateLine(s, 0, { qtyText: "5" }, catalog));
    expect([edited.duplicates.map((d) => d.key), [...edited.acks]]).toEqual([["row:1:100"], ["row:1:100"]]);
    // Bỏ qua phiếu 2 cũng chỉ xóa phần của phiếu 2; danh sách mới giữ dấu tick còn khớp.
    expect([...toggleSkip(ticked, 2).acks]).toEqual(["row:1:100"]);
    expect([...receiveDuplicates(ticked, [duplicate("row:1:100", "row", 1), duplicate("row:3:9", "row", 3)]).acks]).toEqual(["row:1:100"]);
  });

  it("hai tên NCC in khác nhau trỏ cùng một NCC: phải tick đúng câu đang hiện; bỏ qua phiếu kia vẫn phải tick", () => {
    const { model, catalog, state } = open([{ supplierName: "Xi măng Phương Minh" }, { slipNumber: "0072", supplierName: "Bãi cát Sông Lam" }, { slipNumber: "0073" }]);
    const warning = targetsWarningOf(state, model)!;
    expect(warning).toMatch(/phiếu 1 in «Xi măng Phương Minh», phiếu 2 in «Bãi cát Sông Lam»/);
    const ticked = { ...state, targetsAck: warning };
    expect(fileProblems(ticked, model)).toEqual([]);
    expect(commitPayloadOf(ticked, model).targetsConfirmed).toBe(true);
    expect(fileProblems(toggleSkip(ticked, 1), model)).toEqual([]); // vẫn cùng câu: phiếu 1 mang NCC mặc định
    expect(targetsWarningOf(toggleSkip(state, 1), model)).toBe(warning);
    // Đổi phiếu 3 sang NCC khác làm câu đổi: dấu tick cũ hết hiệu lực.
    const other = editSlip(ticked, 3, (s) => changeSupplier(s, S2, catalog));
    expect(fileProblems(other, model)).toEqual(["tick xác nhận NCC và công trình của các phiếu"]);
    expect(commitPayloadOf(other, model).targetsConfirmed).toBe(false);
    expect(targetsWarningOf(editSlip(state, 2, (s) => changeSupplier(s, S2, catalog)), model)).toBeNull();
  });

  it("đã tick rồi đổi cả hai phiếu sang một NCC hoặc công trình khác: câu y như cũ nhưng phải tick lại", () => {
    const { model, catalog, state } = open([
      { supplierName: "Bãi Đồng Xuân", projectText: "Trường mầm non" }, { slipNumber: "0072", supplierName: "Bãi Phú Thịnh", projectText: "Nhà văn hóa" },
    ]);
    const warning = targetsWarningOf(state, model)!;
    const ticked = { ...state, targetsAck: warning };
    const moves: ((s: SlipState) => SlipState)[] = [(s) => changeSupplier(s, S2, catalog), (s) => ({ ...s, projectId: P2 })];
    for (const move of moves) {
      const moved = editSlip(editSlip(ticked, 1, move), 2, move);
      expect(targetsWarningOf(moved, model)).toBe(warning);
      expect(fileProblems(moved, model)).toEqual(["tick xác nhận NCC và công trình của các phiếu"]);
      expect(commitPayloadOf(moved, model).targetsConfirmed).toBe(false);
    }
    // Sửa thứ khác thì dấu tick còn.
    expect(fileProblems(editSlip(ticked, 1, (s) => updateLine(s, 0, { qtyText: "5" }, catalog)), model)).toEqual([]);
  });

  it("tải lại danh mục: ĐVT hoặc MST đã khác thì phải xác nhận lại, mọi bản sửa còn nguyên", () => {
    const { model, catalog, state } = open([
      { supplierTaxCode: "0300000003", lines: [readLine({ unit: "xe" }), readLine({ name: "Gạch đặc", unit: "thùng" })] },
      { slipNumber: "0072", supplierTaxCode: "0300000003" },
    ]);
    const confirm = (s: SlipState): SlipState => ({
      ...s, taxCodeConfirmed: true, receiverName: "Người nhận", lines: s.lines.map((l) => ({ ...l, unitConfirmed: true, qtyText: "7" })),
    });
    const edited = editSlip(editSlip(state, 1, confirm), 2, (s) => confirm(changeSupplier(s, S2, catalog)));
    expect(receiveCatalog(edited, catalog, reviewCatalogOf(model))).toEqual(edited);

    const reloaded = reviewCatalogOf({
      ...model, items: [{ ...SAND, unit: "khối" }, BRICK], suppliers: model.suppliers.map((s) => (s.id === S1 ? { ...s, taxCode: "0400000004" } : s)),
    });
    const next = receiveCatalog(edited, catalog, reloaded);
    expect(next.slips.map((s) => [s.taxCodeConfirmed, ...s.lines.map((l) => l.unitConfirmed)])).toEqual([[false, false, true], [true, false]]);
    expect(next.slips.map((s) => [s.receiverName, s.supplierId, ...s.lines.map((l) => l.qtyText)])).toEqual([["Người nhận", S1, "7", "7"], ["Người nhận", S2, "7"]]);
    // Vật tư đã bị xóa khỏi danh mục: dấu tick không còn nghĩa.
    expect(receiveCatalog(edited, catalog, reviewCatalogOf({ ...model, items: [BRICK] })).slips[0].lines.map((l) => l.unitConfirmed)).toEqual([false, true]);
  });

  it("tải lại danh mục sau khi thêm báo giá: dòng chờ giá được điền; giá đã gõ và giá đã chủ động xóa trống giữ nguyên", () => {
    const quote = { id: 1, itemId: SAND.id, unitPrice: "300000", effectiveFrom: "2026-11-01" };
    const { model, catalog, state } = open([{ lines: [readLine(), readLine()] }], { quotesBySupplier: { [S1]: [] } });
    const typed = editSlip(state, 1, (s) => updateLine(s, 1, { unitPriceText: "290.000" }, catalog));
    const quoted = reviewCatalogOf({ ...model, quotesBySupplier: { [S1]: [quote] } });
    const filled = receiveCatalog(typed, catalog, quoted);
    expect(filled.slips[0].lines.map((l) => l.unitPriceText)).toEqual(["300.000", "290.000"]);
    const emptied = editSlip(filled, 1, (s) => updateLine(s, 0, { unitPriceText: "" }, quoted));
    expect(receiveCatalog(emptied, quoted, quoted).slips[0].lines[0].unitPriceText).toBe("");
    // Báo giá đổi thì giá đã điền theo báo giá đổi theo.
    const raised = reviewCatalogOf({ ...model, quotesBySupplier: { [S1]: [{ ...quote, unitPrice: "310000" }] } });
    expect(receiveCatalog(filled, quoted, raised).slips[0].lines.map((l) => l.unitPriceText)).toEqual(["310.000", "290.000"]);
  });
});

describe("so với sổ", () => {
  it("dòng khác số lượng được hiện và khóa của nó đi kèm payload; đổi vật tư sang chỗ khác thì thôi", () => {
    const rows = [ledgerRow(), ledgerRow({ id: 101, qty: "4" }), ledgerRow({ id: 102, date: "2026-12-04" })];
    const { model, catalog, state } = open([{}, { slipNumber: "0072" }], { comparisonRows: rows });
    // Dòng 101 trùng hẳn số lượng là việc của danh sách phải tick, không nằm ở đây.
    expect(nearKeysOf(state, ledgerOf(rows))).toEqual(["near:1:100", "near:2:100"]);
    expect(commitPayloadOf(state, model).acks).toEqual(["near:1:100", "near:2:100"]);
    const moved = editSlip(state, 1, (s) => updateLine(s, 0, { itemId: BRICK.id }, catalog));
    expect(nearKeysOf(moved, ledgerOf(rows))).toEqual(["near:2:100"]);
    expect(nearKeysOf(toggleSkip(moved, 2), ledgerOf(rows))).toEqual([]);
  });

  it("số phiếu còn nghi ngờ và dòng đã bỏ khỏi bảng kê: trang vẫn ra cùng khóa với server", () => {
    const recorded = (fileId: number, slipNumber: string) =>
      ({ fileId, filename: "cu.jpg", no: 1, slipNumber, numberDoubted: false, date: "2026-12-03", projectId: P1, totalLines: 1, liveLines: 1, statement: false });
    const { model, state } = open([
      { slipNumber: "0071", unsure: [{ field: "slipNumber", line: null, note: "1 hoặc 7" }] },
      { slipNumber: "BB-1", lines: [readLine({ date: "03/12" }), readLine({ date: "04/12", qty: "6" }), readLine({ date: "05/12", qty: "8" })] },
    ], { comparisonRows: [ledgerRow({ recorded: recorded(7, "0077") }), ledgerRow({ id: 101, date: "2026-12-04", qty: "9", recorded: recorded(8, "0078") })] });
    // Bỏ bớt dòng: phiếu 2 vẫn là bảng kê vì xét theo các dòng in trên giấy.
    const edited = editSlip(state, 2, (s) => removeLine(removeLine(s, 2), 0));
    const serverKeys = (s: ReviewState, asServer: boolean) => matchDeliveryDuplicates(commitPayloadOf(s, model).slips.map((slip) => {
      const { read } = s.slips.find((x) => x.read.no === slip.no)!;
      return { ...slip, numberDoubted: asServer && isNumberDoubted(read.doubts, read.slipNumber, slip.slipNumber), printed: asServer ? printedLinesOf(read) : slip.lines };
    }), model.comparisonRows).filter((d) => d.kind === "near").map((d) => d.key);
    expect(nearKeysOf(edited, model)).toEqual(serverKeys(edited, true));
    expect(nearKeysOf(edited, model)).toEqual(["near:1:100", "near:2:101"]);
    // Phép so bỏ qua hai điều đó cho kết quả khác: chính chúng làm khóa hiện ra.
    expect(serverKeys(edited, false)).toEqual([]);
    // Người duyệt sửa số phiếu thì hết nghi ngờ: hai số khác hẳn là hai lần giao.
    const renumbered = editSlip(edited, 1, (s) => ({ ...s, slipNumber: "0079" }));
    expect(nearKeysOf(renumbered, model)).toEqual(["near:2:101"]);
  });

  it("cho cùng khóa với hàm so của server trên cùng dữ liệu", () => {
    const recorded = { fileId: 7, filename: "cu.jpg", no: 1, slipNumber: null, numberDoubted: false, date: "2026-12-03", projectId: P1, totalLines: 1, liveLines: 1, statement: false };
    const rows = [ledgerRow(), ledgerRow({ id: 101, projectId: P2, qty: "4" }), ledgerRow({ id: 102, qty: "9", recorded })];
    const { model, state } = open([{}, { slipNumber: null }], { comparisonRows: rows });
    const server = matchDeliveryDuplicates(
      commitPayloadOf(state, model).slips.map((s) => ({ ...s, numberDoubted: false, printed: s.lines })), rows,
    ).filter((d) => d.kind === "near").map((d) => d.key);
    expect(nearKeysOf(state, ledgerOf(rows))).toEqual(server);
    expect(server).toHaveLength(6);
  });

  it("dòng server vừa trả mà trang chưa có cũng được hiện; gộp theo ngày và vật tư, mỗi dòng sổ một lần", () => {
    const { state } = open([{}, { slipNumber: "0072" }], { comparisonRows: [ledgerRow()] });
    const near = { ...duplicate("near:1:200", "near", 1), targetId: 200, qty: "3", projectId: P2, source: "import #4" };
    const received = receiveDuplicates(state, [near]);
    expect(ledgerComparisons(received, ledgerMatchesOf(received, ledgerOf([ledgerRow()])))).toEqual([{
      key: `${S1}|2026-12-03|${SAND.id}`, supplierId: S1, date: "2026-12-03", itemId: SAND.id,
      ledger: [{ id: 100, qty: 12, projectId: P1, source: "nhập tay" }, { id: 200, qty: 3, projectId: P2, source: "import #4" }],
      photo: [4, 4],
    }]);
  });

  it("dòng trùng hệt được cộng vào tổng của sổ khi đã có mục so sánh, nhưng không tự thành mục và không được tính là đã xem", () => {
    const exact = ledgerRow({ id: 101, qty: "4" });
    const alone = open([{}], { comparisonRows: [exact] });
    expect(ledgerComparisons(alone.state, ledgerMatchesOf(alone.state, ledgerOf([exact])))).toEqual([]);
    const rows = [exact, ledgerRow()];
    const { model, state } = open([{}], { comparisonRows: rows });
    expect(ledgerComparisons(state, ledgerMatchesOf(state, ledgerOf(rows)))).toMatchObject([{ ledger: [{ id: 100, qty: 12 }, { id: 101, qty: 4 }], photo: [4] }]);
    expect(commitPayloadOf(state, model).acks).toEqual(["near:1:100"]);
  });
});

describe("phiếu trùng với phiếu đã ghi ở tệp khác", () => {
  const recorded = { fileId: 7, filename: "cu.jpg", no: 2, slipNumber: "0071", numberDoubted: false, date: "2026-12-03", projectId: P2, totalLines: 1, liveLines: 1, statement: false };
  const copied = ledgerRow({ qty: "4", projectId: P2, source: "hộp tệp", recorded });

  it("chắc chắn là một tờ thì được giữ lại: không còn việc phải làm dù thiếu vật tư và công trình, chỗ trống lấy từ phiếu đã ghi", () => {
    const { model, catalog, state } = open(
      [{ lines: [readLine({ name: "Chữ không đọc được" })] }, { slipNumber: "0072", lines: [readLine({ qty: "9" })] }], { comparisonRows: [copied] },
    );
    const bare = editSlip(state, 1, (s) => ({ ...s, projectId: null }));
    expect(reviewProblems(bare, model, catalog)).not.toEqual([]);
    const held = withHolds(bare, model);
    expect(held.slips.map((s) => s.heldFor?.fileId ?? null)).toEqual([7, null]);
    expect(slipStatus(held.slips[0], catalog)).toBe("Giữ lại");
    expect(reviewProblems(held, model, catalog)).toEqual([]);
    expect(writtenLineCount(held)).toBe(1);
    const payload = commitPayloadOf(held, model);
    expect(payload).toMatchObject({ held: [1], skipped: [], slips: [{ no: 1, projectId: P2, lines: [{ itemId: SAND.id, qty: 4 }] }, { no: 2 }] });
    expect(deliveryCommitSchema.safeParse(payload).success).toBe(true);
  });

  it("sửa số phiếu hay số lượng cho khác đi thì thôi giữ lại; bỏ qua phiếu thì không tính", () => {
    const { model, catalog, state } = open([{}], { comparisonRows: [copied] });
    const heldNos = (s: ReviewState) => withHolds(s, model).slips.filter((x) => x.heldFor !== null).length;
    expect(heldNos(state)).toBe(1);
    expect(heldNos(editSlip(state, 1, (s) => ({ ...s, slipNumber: "0072" })))).toBe(0);
    expect(heldNos(editSlip(state, 1, (s) => updateLine(s, 0, { qtyText: "5" }, catalog)))).toBe(0);
    expect(heldNos(toggleSkip(state, 1))).toBe(0);
  });

  it("chủ đã xác nhận hai phiếu khác nhau thì không giữ lại và không báo trùng nữa", () => {
    const { model, state } = open([{}], { comparisonRows: [copied], separate: [separateKey(1, { fileId: 7, no: 2 })] });
    expect(withHolds(state, model).slips[0].heldFor).toBeNull();
    expect(recordedElsewhere(state, model)).toEqual([]);
  });

  it("dòng nhập tay gộp hai phiếu: báo sớm, thôi báo khi server đã đưa vào danh sách phải tick; bỏ qua một phiếu thì phiếu kia vẫn được báo", () => {
    const own = (no: number, slipNumber: string) => ({ fileId: null, no, slipNumber, state: "waiting" as const, qty: 4, ownNos: [no] });
    const { model, catalog, state } = open([{}, { slipNumber: "0072" }], { comparisonRows: [ledgerRow({ qty: "8", others: [own(1, "0071"), own(2, "0072")] })] });
    const [found, ...rest] = summedRows(state, model, catalog);
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ key: "sum:100:1.2", kind: "sum" });
    const listed = receiveDuplicates(state, [found]);
    expect(summedRows(listed, model, catalog)).toEqual([]);
    expect(fileProblems(listed, model)).toContain("tick xác nhận từng trường hợp trùng");
    expect(fileProblems(toggleAck(listed, found.key), model)).toEqual([]);

    const skipped = toggleSkip(toggleAck(listed, found.key), 1);
    expect(skipped.duplicates).toEqual([]);
    expect(summedRows(skipped, model, catalog)).toMatchObject([{ key: "sum:100:2", at: [{ no: 2 }], ways: [[{ no: 2, state: null }, { no: 1, state: "waiting" }]] }]);
    expect(summedRows(toggleSkip(skipped, 2), model, catalog)).toEqual([]);
  });

  describe("báo sớm dòng nhập tay khi phiếu chưa điền xong", () => {
    const trips = (name: string, date: string | null = null) => [readLine({ name, date }), readLine({ name })];
    const keysOf = ({ state, model, catalog }: ReturnType<typeof open>) => summedRows(state, model, catalog).map((d) => d.key);
    const row = ledgerRow({ qty: "8" });

    it("chưa gán vật tư thì so theo tên in; gán vật tư khác thì thôi, gán đúng vật tư thì vẫn báo", () => {
      const opened = open([{ lines: trips("Cát vàng hạt to") }], { comparisonRows: [row] });
      const { state, model, catalog } = opened;
      expect(state.slips[0].lines.map((l) => l.itemId)).toEqual([null, null]);
      expect(summedRows(state, model, catalog)).toMatchObject([{ key: "sum:100:1", at: [{ no: 1, lineIndexes: [0, 1] }], ways: [[{ no: 1, state: null, qty: 8 }]] }]);
      const picked = (itemId: number) => editSlip(state, 1, (s) => updateLine(updateLine(s, 0, { itemId }, catalog), 1, { itemId }, catalog));
      expect(keysOf({ ...opened, state: picked(SAND.id) })).toEqual(["sum:100:1"]);
      expect(keysOf({ ...opened, state: picked(BRICK.id) })).toEqual([]);
      // Chỉ là câu báo: phép so với sổ và dữ liệu gửi đi không lấy vật tư đoán.
      expect(ledgerMatchesOf(state, model)).toEqual([]);
      expect(commitPayloadOf(state, model).acks).toEqual([]);
    });

    it("tên in không giống vật tư của dòng, NCC hay công trình khác: không báo", () => {
      expect(keysOf(open([{ lines: trips("Thép cuộn") }], { comparisonRows: [row] }))).toEqual([]);
      for (const over of [{ supplierId: S2 }, { projectId: P2 }]) {
        expect(keysOf(open([{ lines: trips("Cát vàng hạt to") }], { comparisonRows: [{ ...row, ...over }] }))).toEqual([]);
      }
    });

    it("ngày AI đọc chưa chắc, ở đầu phiếu hay ở dòng, vẫn được so; người duyệt chọn ngày khác thì theo ngày đó", () => {
      const doubted = open([{ lines: trips("Cát vàng"), unsure: [{ field: "date", line: null, note: "số 3 hay 8" }] }], { comparisonRows: [row] });
      expect(doubted.state.slips[0].date).toBe("");
      expect(keysOf(doubted)).toEqual(["sum:100:1"]);
      expect(keysOf({ ...doubted, state: editSlip(doubted.state, 1, (s) => changeDate(s, "2026-12-08", doubted.catalog)) })).toEqual([]);
      const line = open([{ date: "05/12/2026", lines: trips("Cát vàng", "03/12"), unsure: [{ field: "date", line: 1, note: "số 3 hay 8" }] }], { comparisonRows: [row] });
      expect(line.state.slips[0].lines.map((l) => l.date)).toEqual(["", ""]);
      expect(keysOf(line)).toEqual(["sum:100:1"]);
    });

    it("phiếu một dòng bằng đúng dòng nhập tay cũng được báo, trước và sau khi gán vật tư, cho tới khi server đưa ra để tick", () => {
      const single = [ledgerRow({ qty: "4" })];
      expect(keysOf(open([{ lines: [readLine({ name: "Cát vàng hạt to" })] }], { comparisonRows: single }))).toEqual(["sum:100:1"]);
      const filled = open([{}, { slipNumber: "0072" }], { comparisonRows: single });
      expect(keysOf(filled)).toEqual(["sum:100:1.2"]);
      const listed = receiveDuplicates(filled.state, [{ ...duplicate("row:1:100", "row", 1), targetId: 100 }]);
      expect(summedRows(listed, filled.model, filled.catalog).flatMap((d) => d.at.map((a) => a.no))).toEqual([2]);
    });
  });

  it("chủ đã xác nhận là bản thừa: phiếu bỏ sẵn và không bật lại được; mọi phiếu đều vậy thì chỉ còn việc đóng tệp", () => {
    const copy = { no: 1, fileId: 7, otherNo: 2, filename: "cu.jpg" };
    const { model, catalog, state } = open([{}], { confirmedCopies: [copy] });
    expect(state.slips[0]).toMatchObject({ skipped: true, confirmedCopy: copy });
    expect(toggleSkip(state, 1).slips[0].skipped).toBe(true);
    expect(onlyConfirmedCopies(state)).toBe(true);
    expect(reviewProblems(state, model, catalog)).toEqual([]);
    expect(commitPayloadOf(state, model)).toMatchObject({ slips: [], held: [], skipped: [1], copies: [1] });
  });
});

describe("gọi server không có kết quả", () => {
  const lost = "Chưa nhận được kết quả — bấm lại.";
  const fail = async (): Promise<{ ok: true }> => { throw new Error("mất mạng"); };

  it("trả đúng kết quả của server; mất kết nối thì thành câu báo, không ném lỗi làm mất trang", async () => {
    expect(await orFailure(async () => ({ ok: true }), () => false, lost)).toEqual({ ok: true });
    expect(await orFailure(async () => ({ ok: false, message: "sai ngày" }), () => false, lost)).toEqual({ ok: false, message: "sai ngày" });
    expect(await orFailure(fail, () => false, lost)).toEqual({ ok: false, message: lost });
  });

  it("trang mở từ bản ứng dụng cũ: bảo tải lại trang, không bảo bấm lại", async () => {
    const res = await orFailure(fail, (e) => e instanceof Error && e.message === "mất mạng", lost);
    expect(res).toMatchObject({ ok: false, message: expect.stringMatching(/vừa được cập nhật.*Tải lại trang/) });
  });
});
