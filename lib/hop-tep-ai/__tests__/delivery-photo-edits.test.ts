/** Chọn vật tư một lần cho cả ảnh, đổi NCC nhiều phiếu, báo sớm phiếu đã ghi, dòng chưa có giá (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import { lacksPrice, type CatalogItem } from "../delivery-draft";
import type { DeliveryDuplicate, LedgerRowForMatch } from "../delivery-duplicate-match";
import { indexItems, prefillForSupplier } from "../delivery-item-suggest";
import { followerCount, pickItem, switchSupplier } from "../delivery-photo-edits";
import {
  commitPayloadOf, fileProblems, openTasks, recordedElsewhere, reviewProblems, supplierMismatchesOf, targetsWarningOf, unpricedLineCount,
} from "../delivery-review-submit";
import { buildDeliverySlipSet } from "../delivery-slip-set";
import {
  editSlip, initialReview, receiveDuplicates, removeLine, reviewCatalogOf, toggleAck, toggleSkip, updateLine, type DeliveryReviewModel, type ReviewState,
} from "../delivery-slip-state";
import type { StoredSlip } from "../extract/delivery-extract-schema";

const PLAIN: CatalogItem = { id: 1, code: "CX", name: "Cát xây", unit: "m3" };
const GRADED: CatalogItem = { id: 2, code: "CX1", name: "Cát xây loại 1", unit: "m3" };
const STONE: CatalogItem = { id: 3, code: "D12", name: "Đá 1x2", unit: "m3" };
const ITEMS = [PLAIN, GRADED, STONE];
const [S1, S2] = [10, 11];
const DAY = "2026-12-03";

const readLine = (name = "Cát xây", over: Partial<StoredSlip["lines"][number]> = {}): StoredSlip["lines"][number] =>
  ({ name, unit: "m3", qty: "4", unitPrice: null, amount: null, note: null, date: null, ...over });
const quote = (id: number, itemId: number, unitPrice: string) => ({ id, itemId, unitPrice, effectiveFrom: "2026-11-01" });

/** Trang vừa mở: vật tư và giá điền sẵn theo NCC mặc định S1, NCC chỉ báo giá "Cát xây loại 1". */
function open(slips: Partial<StoredSlip>[], over: Partial<DeliveryReviewModel> = {}) {
  const set = buildDeliverySlipSet({
    slipsSeen: slips.length, warnings: [], legacy: false,
    slips: slips.map((s, i) => ({
      position: "", slipNumber: `007${i + 1}`, date: "03/12/2026", supplierName: null, supplierTaxCode: null, projectText: null, receiverName: null,
      lines: [readLine()], subtotal: null, vatRate: null, vatAmount: null, totalAmount: null, unsure: [], ...s,
    })),
  }, ITEMS, { severalDocuments: false, readerCopiesAll: true, today: "2026-12-22" });
  const model: DeliveryReviewModel = {
    itemId: 5, readToken: "read-1", set, items: ITEMS,
    suppliers: [{ id: S1, name: "Vật liệu An Bình", taxCode: null }, { id: S2, name: "Cơ giới Đại Phát", taxCode: null }],
    projects: [{ id: 20, code: "HT-1", name: "Trường mầm non" }], defaults: { supplierId: S1, projectId: 20 },
    quotesBySupplier: { [S1]: [quote(1, GRADED.id, "250000")], [S2]: [quote(2, PLAIN.id, "300000")] }, comparisonRows: [], crossFileHints: [], ...over,
  };
  const index = indexItems(ITEMS);
  model.set.slips = model.set.slips.map((s) => ({ ...s, lines: s.lines.map((l) => prefillForSupplier(l, index, model.quotesBySupplier[S1])) }));
  return { model, catalog: reviewCatalogOf(model), state: initialReview(model) };
}
const itemsOf = (state: ReviewState) => state.slips.map((s) => s.lines.map((l) => l.itemId));
const pricesOf = (state: ReviewState) => state.slips.map((s) => s.lines.map((l) => l.unitPriceText));

describe("chọn vật tư một lần cho cả ảnh", () => {
  it("mọi dòng còn trống cùng tên in ở mọi phiếu nhận theo, kèm giá báo giá; tên khác thì không", () => {
    const { model, catalog, state } = open([{ lines: [readLine(), readLine("CÁT XÂY")] }, {}, { lines: [readLine("Đất đắp"), readLine()] }]);
    expect(itemsOf(state)).toEqual([[null, null], [null], [null, null]]);
    const picked = pickItem(state, 2, 0, GRADED.id, catalog);
    expect(itemsOf(picked)).toEqual([[GRADED.id, GRADED.id], [GRADED.id], [null, GRADED.id]]);
    expect(pricesOf(picked)).toEqual([["250.000", "250.000"], ["250.000"], ["", "250.000"]]);
    expect(picked.slips[0].lines[0].itemFrom).toEqual({ no: 2, readNo: 1 });
    expect([followerCount(state, picked, 2, 0), followerCount(picked, pickItem(picked, 2, 0, GRADED.id, catalog), 2, 0)]).toEqual([3, 0]);
    expect(reviewProblems(picked, model, catalog)).toEqual(["phiếu 3: dòng 1: chưa gán vật tư"]);
  });

  it("sửa dòng gốc thì các dòng theo nó đổi cùng; xóa trống dòng gốc thì chúng cũng trống lại", () => {
    const { catalog, state } = open([{}, {}, {}]);
    const picked = pickItem(state, 1, 0, STONE.id, catalog);
    expect(itemsOf(pickItem(picked, 1, 0, GRADED.id, catalog))).toEqual([[GRADED.id], [GRADED.id], [GRADED.id]]);
    const cleared = pickItem(picked, 1, 0, null, catalog);
    expect(itemsOf(cleared)).toEqual([[null], [null], [null]]);
    expect(itemsOf(pickItem(cleared, 3, 0, GRADED.id, catalog))).toEqual([[null], [GRADED.id], [GRADED.id]]); // dòng 1 do người duyệt xóa trống
  });

  it("dòng ngoại lệ chọn khác thì chỉ mình nó khác, và không bị kéo theo khi sửa dòng gốc", () => {
    const { catalog, state } = open([{}, {}, {}]);
    const exception = pickItem(pickItem(state, 1, 0, GRADED.id, catalog), 2, 0, PLAIN.id, catalog);
    expect(itemsOf(exception)).toEqual([[GRADED.id], [PLAIN.id], [GRADED.id]]);
    expect(itemsOf(pickItem(exception, 1, 0, STONE.id, catalog))).toEqual([[STONE.id], [PLAIN.id], [STONE.id]]);
  });

  it("không đè dòng đã điền sẵn và không lan sang phiếu của NCC khác", () => {
    const { catalog, state } = open([{ lines: [readLine("Đá 1×2")] }, { lines: [readLine("Đá 1x2")] }, {}, {}]);
    expect(itemsOf(pickItem(state, 1, 0, GRADED.id, catalog))).toEqual([[GRADED.id], [STONE.id], [null], [null]]);
    const other = switchSupplier(state, [4], S2, catalog);
    expect(itemsOf(other)[3]).toEqual([PLAIN.id]); // S2 báo giá đúng "Cát xây"
    expect(itemsOf(pickItem(other, 3, 0, GRADED.id, catalog))).toEqual([[STONE.id], [STONE.id], [GRADED.id], [PLAIN.id]]);
  });

  it("bỏ dòng gốc: dòng nhận theo giữ vật tư; dòng nhận theo bị đổi số lượng vẫn đi theo dòng gốc", () => {
    const { catalog, state } = open([{ lines: [readLine(), readLine()] }, {}]);
    const picked = editSlip(pickItem(state, 1, 0, GRADED.id, catalog), 2, (s) => updateLine(s, 0, { qtyText: "9" }, catalog));
    expect(itemsOf(editSlip(picked, 1, (s) => removeLine(s, 0)))).toEqual([[GRADED.id], [GRADED.id]]);
    const corrected = pickItem(picked, 1, 0, PLAIN.id, catalog);
    expect(itemsOf(corrected)).toEqual([[PLAIN.id, PLAIN.id], [PLAIN.id]]);
    expect(corrected.slips[1].lines[0].qtyText).toBe("9");
  });

  it("chỉ mất cảnh báo trùng của những phiếu thật sự đổi vật tư", () => {
    const { catalog, state } = open([{}, {}, { lines: [readLine("Đá 1x2")] }]);
    const about = (no: number): DeliveryDuplicate => ({
      key: `row:${no}:9`, kind: "row", at: [{ no, lineIndexes: [0] }], targetId: 9, itemId: 1, qty: "4", date: DAY, projectId: 20, amount: null, source: "nhập tay", recorded: null,
    });
    const ticked = [1, 2, 3].map((no) => about(no).key).reduce(toggleAck, receiveDuplicates(state, [1, 2, 3].map(about)));
    expect([...pickItem(ticked, 1, 0, GRADED.id, catalog).acks]).toEqual(["row:3:9"]);
  });

  it("phiếu hoặc dòng không có thật thì không đổi gì", () => {
    const { catalog, state } = open([{}]);
    expect(pickItem(state, 9, 0, GRADED.id, catalog)).toBe(state);
    expect(pickItem(state, 1, 5, GRADED.id, catalog)).toBe(state);
  });
});

describe("đổi NCC", () => {
  it("in tên NCC khác trong danh mục: phải tick, và đổi một lần cho mọi phiếu đó thì hết câu", () => {
    const { model, catalog, state } = open([{ supplierName: "CƠ GIỚI, ĐẠI PHÁT" }, { supplierName: "Cơ giới Đại Phát" }, {}]);
    expect(targetsWarningOf(state, model)).toBe("Phiếu 1, 2 in tên «Cơ giới Đại Phát» — NCC này có trong danh mục, nhưng đang chọn NCC khác.");
    expect(fileProblems(state, model)).toEqual(["tick xác nhận NCC và công trình của các phiếu"]);
    const [mismatch] = supplierMismatchesOf(state, model);
    expect([mismatch.supplier.id, mismatch.nos]).toEqual([S2, [1, 2]]);
    const switched = switchSupplier(state, mismatch.nos, mismatch.supplier.id, catalog);
    expect(switched.slips.map((s) => s.supplierId)).toEqual([S2, S2, S1]);
    expect(targetsWarningOf(switched, model)).toBeNull();
    // Vật tư và giá điền sẵn theo NCC mới.
    expect([itemsOf(switched), pricesOf(switched)]).toEqual([[[PLAIN.id], [PLAIN.id], [null]], [["300.000"], ["300.000"], [""]]]);
  });

  it("tick rồi thì gửi xác nhận lên server; bỏ qua các phiếu đó thì không còn gì phải tick", () => {
    const { model, state } = open([{ supplierName: "Cơ giới Đại Phát" }, {}]);
    const ticked = { ...state, targetsAck: targetsWarningOf(state, model) };
    expect(fileProblems(ticked, model)).toEqual([]);
    expect(commitPayloadOf(ticked, model).targetsConfirmed).toBe(true);
    expect(targetsWarningOf(toggleSkip(state, 1), model)).toBeNull();
  });

  it("tệp một phiếu: câu không nêu số thứ tự phiếu", () => {
    const { model, state } = open([{ supplierName: "Cơ giới Đại Phát" }]);
    expect(targetsWarningOf(state, model)).toMatch(/^Phiếu in tên «Cơ giới Đại Phát»/);
  });

  it("vật tư nhận theo được xét lại theo NCC mới, vật tư tự chọn thì giữ; dòng trống nhận lựa chọn có sẵn của NCC đó", () => {
    const { catalog, state } = open([{}, {}, { lines: [readLine("Đất đắp")] }, { lines: [readLine("Đất đắp")] }]);
    const picked = pickItem(state, 1, 0, GRADED.id, catalog);
    expect(itemsOf(switchSupplier(picked, [1, 2], S2, catalog)).slice(0, 2)).toEqual([[GRADED.id], [PLAIN.id]]);
    // Phiếu 3 đã sang S2 và được chọn vật tư; phiếu 4 sang S2 sau thì nhận theo.
    const third = pickItem(switchSupplier(state, [3], S2, catalog), 3, 0, STONE.id, catalog);
    expect(itemsOf(third)[3]).toEqual([null]);
    expect(itemsOf(switchSupplier(third, [4], S2, catalog))[3]).toEqual([STONE.id]);
  });

  it("có dòng ngoại lệ thì đổi NCC đi rồi đổi lại không tự điền: hai lựa chọn khác nhau, để người duyệt chọn", () => {
    const { catalog, state } = open([{}, {}, {}, {}]);
    const exception = pickItem(pickItem(state, 2, 0, GRADED.id, catalog), 1, 0, PLAIN.id, catalog);
    expect(itemsOf(exception)).toEqual([[PLAIN.id], [GRADED.id], [GRADED.id], [GRADED.id]]);
    for (const other of [S2, null]) {
      const back = switchSupplier(switchSupplier(exception, [4], other, catalog), [4], S1, catalog);
      expect(itemsOf(back)).toEqual([[PLAIN.id], [GRADED.id], [GRADED.id], [null]]);
    }
    expect(switchSupplier(exception, [4], S1, catalog)).toEqual(exception); // chọn lại đúng NCC đang có
  });

  it("đổi NCC của phiếu này không điền dòng trống của phiếu khác", () => {
    const { catalog, state } = open([{}, {}, {}, {}]);
    const cleared = pickItem(pickItem(pickItem(state, 1, 0, GRADED.id, catalog), 2, 0, PLAIN.id, catalog), 1, 0, null, catalog);
    expect(itemsOf(cleared)).toEqual([[null], [PLAIN.id], [null], [null]]);
    expect(itemsOf(switchSupplier(cleared, [4], S2, catalog))).toEqual([[null], [PLAIN.id], [null], [PLAIN.id]]);
  });

  it("vật tư chọn theo NCC cũ không lan sang NCC mới khi NCC mới báo giá vật tư tên gần giống mà không báo giá nó", () => {
    const OTHER_GRADE = { [S1]: [quote(1, GRADED.id, "250000")], [S2]: [quote(2, 4, "300000")] };
    const items = [...ITEMS, { id: 4, code: "CX2", name: "Cát xây loại 2", unit: "m3" }];
    const { catalog, state } = open([{}, {}, {}], { items, quotesBySupplier: OTHER_GRADE });
    const picked = pickItem(state, 1, 0, GRADED.id, catalog);
    // Dòng người duyệt tự chọn thì giữ; các dòng nhận theo trống lại.
    expect(itemsOf(switchSupplier(picked, [1, 2, 3], S2, catalog))).toEqual([[GRADED.id], [null], [null]]);
    // NCC mới không báo giá gì gần giống: lựa chọn đi theo như thường.
    const quiet = reviewCatalogOf({ items, suppliers: [], projects: [], quotesBySupplier: { [S1]: OTHER_GRADE[S1] } });
    expect(itemsOf(switchSupplier(pickItem(open([{ lines: [readLine("CX")] }, { lines: [readLine("CX")] }]).state, 1, 0, GRADED.id, quiet), [1, 2], S2, quiet)))
      .toEqual([[GRADED.id], [GRADED.id]]);
  });
});

describe("báo ngay khi mở trang", () => {
  const recordedRow = (over: Partial<LedgerRowForMatch> = {}): LedgerRowForMatch => ({
    id: 100, supplierId: S1, projectId: 20, date: "2026-11-28", itemId: GRADED.id, qty: "4", source: "hộp tệp",
    recorded: { fileId: 77, filename: "anh-cu.jpg", no: 2, slipNumber: "0072", numberDoubted: false, date: "2026-11-28", projectId: 20, totalLines: 1, liveLines: 1, statement: false },
    ...over,
  });

  it("phiếu cùng số đã ghi ở tệp khác được báo dù khác ngày và chưa chọn vật tư; chỉ báo, không chặn", () => {
    const { model, catalog, state } = open([{}, {}], { comparisonRows: [recordedRow()] });
    const found = recordedElsewhere(state, model.comparisonRows);
    expect(found.map((d) => [d.key, d.at[0].no])).toEqual([["slip:2:77:2", 2]]);
    expect(fileProblems(state, model)).toEqual([]);
    expect(commitPayloadOf(state, model).acks).toEqual([]); // server vẫn bắt tick lúc ghi
    // Server đã trả đúng trường hợp đó thì danh sách phải tick thay cho câu báo sớm.
    expect(recordedElsewhere(receiveDuplicates(state, found), model.comparisonRows)).toEqual([]);
    expect(recordedElsewhere(toggleSkip(state, 2), model.comparisonRows)).toEqual([]);
    expect(recordedElsewhere(switchSupplier(state, [2], S2, catalog), model.comparisonRows)).toEqual([]);
  });

  it("dòng có vật tư và ngày mà không có giá thì đếm; điền giá, bỏ qua phiếu hay chưa chọn vật tư thì không", () => {
    const { catalog, state } = open([{}, { lines: [readLine("Đá 1x2")] }]);
    expect(state.slips.map((s) => lacksPrice(s.lines[0]))).toEqual([false, true]); // phiếu 1 còn trống vật tư
    expect(unpricedLineCount(state)).toBe(1);
    expect(unpricedLineCount(pickItem(state, 1, 0, PLAIN.id, catalog))).toBe(2);
    expect(unpricedLineCount(pickItem(state, 1, 0, GRADED.id, catalog))).toBe(1);
    expect(unpricedLineCount(toggleSkip(state, 2))).toBe(0);
    expect(unpricedLineCount(editSlip(state, 2, (s) => updateLine(s, 0, { unitPriceText: "90.000" }, catalog)))).toBe(0);
  });

  it("ô giá chỉ có dấu gạch là ô trống: điền giá theo báo giá, không có báo giá thì vẫn cảnh báo", () => {
    const dashes = [{ unitPrice: "-", amount: "-" }, { amount: "—" }, { unitPrice: "–" }];
    const { catalog, state } = open([{ lines: dashes.map((over) => readLine("Cát xây loại 1", over)) }, { lines: dashes.map((over) => readLine("Đá 1x2", over)) }]);
    expect(pricesOf(state)[0]).toEqual(["250.000", "250.000", "250.000"]);
    expect(state.slips[1].lines.map(lacksPrice)).toEqual([true, true, true]);
    expect(unpricedLineCount(state)).toBe(3);
    const typed = editSlip(state, 1, (s) => updateLine(s, 0, { unitPriceText: "-" }, catalog));
    expect(unpricedLineCount(typed)).toBe(4);
  });

  it("việc còn thiếu nêu đủ mọi việc của từng phiếu, các dòng thiếu cùng một thứ kể một lần; thiếu ngày phiếu cũng vậy", () => {
    const { model, catalog, state } = open([{ date: null, lines: [readLine(), readLine("Đá 1x2"), readLine(), readLine("Đất đắp", { qty: null })] }, { supplierName: "Cơ giới Đại Phát" }]);
    expect(openTasks(state, model, catalog)).toEqual([
      { no: 1, problems: ["chọn ngày của phiếu", "dòng 1, 3: chưa gán vật tư", "dòng 4: chưa gán vật tư, thiếu số lượng"] },
      { no: 2, problems: ["dòng 1: chưa gán vật tư"] },
      { no: null, problems: ["tick xác nhận NCC và công trình của các phiếu"] },
    ]);
  });
});
