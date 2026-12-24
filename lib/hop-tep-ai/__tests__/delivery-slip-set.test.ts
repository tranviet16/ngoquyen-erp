import { describe, expect, it } from "vitest";
import { buildDeliveryDraft, lineProblems, type CatalogItem } from "../delivery-draft";
import { buildDeliverySlipSet, printedLinesOf, sharedTargetWarning, targetsWarning, slipCountWarning, type SlipTarget } from "../delivery-slip-set";
import {
  DELIVERY_SLIPS_JSON_SCHEMA, deliveryReaderSchema, isEmptyDeliveryResult, MAX_DELIVERY_SLIPS, readStoredDelivery,
  type DeliveryExtractLine, type DeliveryExtraction, type DeliverySlipsExtraction, type StoredSlip,
} from "../extract/delivery-extract-schema";
import { buildDeliverySlipsPrompt, DELIVERY_READER, DELIVERY_SLIPS_PROMPT_VERSION } from "../extract/delivery-extract-prompt";

const items: CatalogItem[] = [
  { id: 1, code: "XM-40", name: "Xi măng PCB40", unit: "tấn" },
  { id: 2, code: "MX", name: "Máy xúc", unit: "ca" },
];
const ids = new Map(items.map((i) => [i.id, i]));
const TODAY = "2026-12-22";

const line = (over: Partial<DeliveryExtractLine> = {}): DeliveryExtractLine => ({
  name: "Xi măng PCB40", unit: "tấn", qty: "2", unitPrice: null, amount: null, note: null, date: null, ...over,
});
const slip = (over: Partial<StoredSlip> = {}): StoredSlip => ({
  position: "hàng trên, bên trái", slipNumber: "0071", date: "2026-12-01", supplierName: null, supplierTaxCode: null, projectText: null,
  receiverName: null, lines: [line()], subtotal: null, vatRate: null, vatAmount: null, totalAmount: null, unsure: [], ...over,
});
const result = (slips: StoredSlip[], over: Partial<DeliverySlipsExtraction> = {}): DeliverySlipsExtraction => ({
  slipsSeen: slips.length, slips, warnings: [], ...over,
});
const v2 = (over: Partial<DeliveryExtraction> = {}): DeliveryExtraction => ({
  slipNumber: "PX-01", date: "20/11/2026", supplierName: "NCC A", supplierTaxCode: null, projectText: "Công trình A", receiverName: "A",
  lines: [line({ unitPrice: "100.000", amount: "200.000" })], totalAmount: "200.000", warnings: ["mờ"], ...over,
});
const setOf = (raw: unknown, over: Partial<Parameters<typeof buildDeliverySlipSet>[2]> = {}) => {
  const stored = readStoredDelivery(raw);
  if (!stored) throw new Error("kết quả không đúng dạng");
  return buildDeliverySlipSet(stored, items, { severalDocuments: false, readerCopiesAll: true, today: TODAY, ...over });
};
const datesOf = (s: { lines: { date: string }[] }) => s.lines.map((l) => l.date);

describe("delivery-slip-set: các dòng như in trên giấy", () => {
  it("lấy ngày và số lượng đọc được của từng dòng, kể cả ngày còn nghi ngờ mà ô ngày để trống", () => {
    const [doubtedLine, doubtedSlip] = setOf(result([
      slip({ lines: [line({ date: "01/12" }), line({ date: "02/12", qty: "3,5" })], unsure: [{ field: "date", line: 2, note: "" }] }),
      slip({ lines: [line(), line({ date: "05/12", qty: null })], unsure: [{ field: "date", line: null, note: "" }] }),
    ])).slips;
    expect(datesOf(doubtedLine)).toEqual(["2026-12-01", ""]);
    expect(printedLinesOf(doubtedLine)).toEqual([{ date: "2026-12-01", qty: 2 }, { date: "2026-12-02", qty: 3.5 }]);
    expect(datesOf(doubtedSlip)).toEqual(["", "2026-12-05"]);
    expect(printedLinesOf(doubtedSlip)).toEqual([{ date: "2026-12-01", qty: 2 }, { date: "2026-12-05", qty: NaN }]);
  });
});

describe("delivery-slip-set: kết quả đọc một phiếu mỗi tệp", () => {
  it("mở thành một phiếu, bản nháp bằng đúng bản nháp trước đây", () => {
    for (const x of [v2(), v2({ subtotal: "185.185", vatRate: "8%", vatAmount: "14.815" })]) {
      const set = setOf(x);
      expect(set).toMatchObject({ slipsSeen: null, countWarning: null, warnings: [] });
      expect(set.slips).toHaveLength(1);
      expect(set.slips[0]).toMatchObject(buildDeliveryDraft(x, items, TODAY));
      expect(set.slips[0]).toMatchObject({ no: 1, position: "", printedProjectText: "Công trình A", suggestedDate: null, suggestedLineDates: {}, doubts: [] });
    }
  });

  it("vẫn lấy ngày dòng từ ghi chú khi không dòng nào in ngày", () => {
    const old: unknown = JSON.parse(JSON.stringify(v2({ lines: [{ ...line({ note: "giao 17/11" }), date: undefined }] })));
    const set = setOf(old);
    expect(datesOf(set.slips[0])).toEqual(["2026-11-17"]);
    expect(set.slips[0].warnings).toContain("Ngày dòng 1 lấy từ ghi chú — kiểm lại");
  });

  it("JSON không đúng dạng nào thì null", () => {
    for (const raw of [null, {}, { slips: [] }, result([])]) expect(readStoredDelivery(raw)).toBeNull();
  });
});

describe("delivery-slip-set: ngày của nhiều phiếu", () => {
  it("ghi chú «1/2 ca» không thành ngày", () => {
    const [s] = setOf(result([slip({ lines: [line({ name: "Máy xúc", unit: "ca", qty: "1", note: "sáng 1/2 ca, chiều 1/2 ca" })] })])).slips;
    expect(datesOf(s)).toEqual(["2026-12-01"]);
    expect(s.lines[0].followsSlipDate).toBe(true);
    expect(s.warnings).toEqual([]);
  });

  it("phiếu không có ngày để trống, không mượn ngày của phiếu khác", () => {
    const { slips } = setOf(result([slip({ date: "2026-12-01" }), slip({ date: null }), slip({ date: "2026-12-03" })]));
    expect(slips.map((s) => s.date)).toEqual(["2026-12-01", null, "2026-12-03"]);
    expect(slips.map((s) => s.no)).toEqual([1, 2, 3]);
    expect(datesOf(slips[1])).toEqual([""]);
    expect(lineProblems(slips[1].lines[0], ids)).toContain("chưa có ngày");
  });

  it("ngày phiếu còn nghi ngờ: ô ngày trống, cách đọc nằm ở gợi ý; phiếu khác không đổi", () => {
    const doubt = { field: "date" as const, line: null, note: "ngày có thể là 1 hoặc 7" };
    const { slips } = setOf(result([slip({ unsure: [doubt] }), slip({ date: "2026-12-07" })]));
    expect(slips[0]).toMatchObject({ date: null, suggestedDate: "2026-12-01", dateText: "2026-12-01", doubts: [doubt], warnings: [] });
    expect(datesOf(slips[0])).toEqual([""]);
    expect(slips[1]).toMatchObject({ date: "2026-12-07", suggestedDate: null });
    // Ngày in thiếu năm: không có gì để gợi ý, vẫn báo chữ in.
    const partial = setOf(result([slip({ date: "tháng 12", unsure: [doubt] })])).slips[0];
    expect(partial).toMatchObject({ date: null, suggestedDate: null });
    expect(partial.warnings[0]).toContain("«tháng 12»");
  });

  it("phiếu thường mà nghi ngờ ngày ghi ở dòng 1, hoặc dòng không có thật: tính là ngày phiếu", () => {
    for (const lineNo of [1, 9]) {
      const [s] = setOf(result([slip({ unsure: [{ field: "date", line: lineNo, note: "nhòe" }] })])).slips;
      expect(s).toMatchObject({ date: null, suggestedDate: "2026-12-01", suggestedLineDates: {}, doubts: [{ field: "date", line: null, note: "nhòe" }] });
    }
  });

  const statement = (over: Partial<StoredSlip> = {}) => slip({
    slipNumber: null, date: "2026-11-23",
    lines: [line({ date: "15/11" }), line(), line({ date: "17/11" }), line(), line(), line({ date: "20/11" }), line()], ...over,
  });

  it("biên bản nhiều ngày là một phiếu, ngày dòng như bản đọc cũ", () => {
    const old = buildDeliveryDraft(v2({ slipNumber: null, date: "2026-11-23", lines: statement().lines }), items, TODAY);
    const { slips } = setOf(result([statement()]));
    expect(slips).toHaveLength(1);
    expect(slips[0].lines).toEqual(old.lines);
    expect(datesOf(slips[0])).toEqual(["2026-11-15", "2026-11-15", "2026-11-17", "2026-11-17", "2026-11-17", "2026-11-20", "2026-11-20"]);
  });

  it("ngày dòng 3 còn nghi ngờ: dòng đó và các dòng trống ngay dưới để trống và bị chặn; ngày phiếu giữ nguyên", () => {
    const [s] = setOf(result([statement({ unsure: [{ field: "date", line: 3, note: "17 hay 11" }] })])).slips;
    expect(datesOf(s)).toEqual(["2026-11-15", "2026-11-15", "", "", "", "2026-11-20", "2026-11-20"]);
    expect(s).toMatchObject({ date: "2026-11-23", suggestedDate: null, suggestedLineDates: { 3: "2026-11-17" } });
    for (const i of [2, 3, 4]) {
      expect(lineProblems(s.lines[i], ids)).toContain("chưa có ngày");
      expect(s.lines[i].followsSlipDate).toBe(false); // đổi ngày phiếu không được điền ngày cho dòng này
    }
  });

  it("nghi ngờ ghi ở dòng trống của bảng kê là của ngày in gần nhất phía trên, không phải ngày phiếu", () => {
    const [s] = setOf(result([statement({ unsure: [{ field: "date", line: 5, note: "17 hay 11" }] })])).slips;
    expect(s).toMatchObject({ date: "2026-11-23", suggestedDate: null, suggestedLineDates: { 3: "2026-11-17" }, doubts: [{ field: "date", line: 3, note: "17 hay 11" }] });
    expect(datesOf(s)).toEqual(["2026-11-15", "2026-11-15", "", "", "", "2026-11-20", "2026-11-20"]);
  });

  it("ngày in ở dòng không hiểu được cũng để trống, không mượn ngày dòng trên", () => {
    const [s] = setOf(result([statement({ lines: [line({ date: "15/11" }), line({ date: "31/02" }), line()] })])).slips;
    expect(datesOf(s)).toEqual(["2026-11-15", "", ""]);
    expect(s.suggestedLineDates).toEqual({});
    expect(s.warnings).toContain("Không hiểu ngày in «31/02» ở dòng 2 — kiểm lại ngày của dòng.");
  });

  it("«28/12» đọc vào tháng 1 lấy năm của ngày phiếu, dù ngày phiếu còn nghi ngờ", () => {
    const x = result([slip({ date: "2026-12-31", lines: [line({ date: "28/12" })], unsure: [{ field: "date", line: null, note: "31 hay 30" }] })]);
    const [s] = setOf(x, { today: "2027-01-05" }).slips;
    expect(s.date).toBeNull();
    expect(datesOf(s)).toEqual(["2026-12-28"]);
  });
});

describe("delivery-slip-set: ô đọc không chắc và số lượng", () => {
  it("mọi nghi ngờ được giữ ở đúng ô, giá trị đã đọc giữ nguyên", () => {
    const unsure: StoredSlip["unsure"] = [
      { field: "slipNumber", line: 1, note: "1 hoặc 7" }, { field: "name", line: 2, note: "tên nhòe" },
      { field: "qty", line: 1, note: "2 hoặc 7" }, { field: "unit", line: null, note: "tấn hay tạ" },
    ];
    const [s] = setOf(result([slip({ lines: [line(), line({ name: "55" })], unsure })])).slips;
    expect(s.doubts).toEqual([
      { field: "slipNumber", line: null, note: "1 hoặc 7" }, { field: "name", line: 2, note: "tên nhòe" },
      { field: "qty", line: 1, note: "2 hoặc 7" }, { field: "unit", line: null, note: "tấn hay tạ" },
    ]);
    expect(s).toMatchObject({ slipNumber: "0071", date: "2026-12-01" });
    expect(s.lines.map((l) => [l.printedName, l.qtyText, l.printedUnit])).toEqual([["Xi măng PCB40", "2", "tấn"], ["55", "2", "tấn"]]);
    // Phiếu một dòng: không nêu dòng nào thì chính là dòng đó.
    expect(setOf(result([slip({ unsure: [{ field: "qty", line: null, note: "mờ" }] })])).slips[0].doubts).toEqual([{ field: "qty", line: 1, note: "mờ" }]);
  });

  it.each(["nửa", "Nửa ca", "1/2", "1/2 ca", " ½ "])("SL «%s» thành 0,5 kèm cảnh báo", (qty) => {
    const [s] = setOf(result([slip({ lines: [line({ name: "Máy xúc", unit: "ca", qty })] })])).slips;
    expect(s.lines[0].qtyText).toBe("0,5");
    expect(s.warnings).toEqual([`SL in «${qty}» ở dòng 1 — đọc là 0,5`]);
    expect(lineProblems(s.lines[0], ids)).toEqual([]);
  });

  it("«nửa ca» trên phiếu viết số kiểu Anh vẫn là 0,5; chữ khác vẫn bị chặn", () => {
    const [s] = setOf(result([slip({
      lines: [
        line({ name: "Máy xúc", unit: "ca", qty: "nửa ca" }),
        line({ qty: "40.0", unitPrice: "320,000", amount: "12,800,000" }),
        line({ qty: "rưỡi" }),
      ],
    })])).slips;
    expect(s.lines.map((l) => l.qtyText)).toEqual(["0,5", "40", "rưỡi"]);
    expect(s.lines[1]).toMatchObject({ unitPriceText: "320.000", amountText: "12.800.000" });
    expect(lineProblems(s.lines[2], ids)).toContain("không đọc được số lượng «rưỡi»");
  });

  it("hai phiếu khác kiểu số được đọc đúng riêng từng phiếu", () => {
    const { slips } = setOf(result([
      slip({ lines: [line({ qty: "40.0", unitPrice: "320,000", amount: "12,800,000" })] }),
      slip({ lines: [line({ qty: "12,5", unitPrice: "1.450.000", amount: "18.125.000" })] }),
    ]));
    expect(slips.map((s) => [s.lines[0].qtyText, s.lines[0].unitPriceText])).toEqual([["40", "320.000"], ["12,5", "1.450.000"]]);
  });
});

describe("delivery-slip-set: kiểm của cả tệp", () => {
  const count = (slipsSeen: number | null, copied: number, severalDocuments = false, readerCopiesAll = true) =>
    slipCountWarning({ slipsSeen, copied, legacy: slipsSeen === null, severalDocuments, readerCopiesAll });

  it("số phiếu thấy khác số phiếu chép", () => {
    expect(count(4, 4)).toBeNull();
    expect(count(4, 4, true)).toBeNull();
    expect(count(7, 4)).toContain("AI thấy 7 phiếu, chép được 4");
    expect(count(3, 1)).toContain("AI thấy 3 phiếu, chép được 1");
    expect(count(null, 1, true)).toContain("nhiều chứng từ");
    expect(count(null, 1)).toBeNull();
  });

  it("lời khuyên đọc lại chỉ khi máy đọc đang chép mọi phiếu", () => {
    expect(count(null, 1, true, true)).toContain("bấm «Đọc lại»");
    expect(count(null, 1, true, false)).toContain("nhập tay");
    expect(count(null, 1, true, false)).not.toContain("Đọc lại");
    expect(setOf(v2(), { severalDocuments: true }).countWarning).toContain("bấm «Đọc lại»");
    expect(count(3, 1)).toContain("bấm «Đọc lại»"); // máy đọc thấy nhiều hơn số đã chép
    // Máy đọc mới đã thấy đúng một phiếu: đọc lại cũng vậy, không mời tốn thêm lượt.
    expect(count(1, 1, true)).toContain("nhập tay");
    expect(count(1, 1, true)).not.toContain("Đọc lại");
    expect(setOf(result([slip(), slip()], { slipsSeen: 3, warnings: ["tờ ở góc bị che"] })))
      .toMatchObject({ slipsSeen: 3, countWarning: expect.stringContaining("AI thấy 3 phiếu"), warnings: ["tờ ở góc bị che"] });
  });

  const target = (no: number, over: Partial<SlipTarget> = {}): SlipTarget => ({
    no, skipped: false, printedSupplierName: null, printedProjectText: null, supplierId: 1, projectId: 1, ...over,
  });
  const x = target(1, { printedSupplierName: "Vật liệu An Bình" });
  const y = target(2, { printedSupplierName: "Cơ giới Đại Phát" });

  it("hai tên NCC in khác nhau chung một lựa chọn: có câu, kể cả khi một phiếu bị bỏ qua", () => {
    const warning = sharedTargetWarning([x, y]);
    expect(warning).toContain("phiếu 1 in «Vật liệu An Bình», phiếu 2 in «Cơ giới Đại Phát»");
    // Phiếu bị bỏ qua vẫn nằm trong danh sách với lựa chọn mặc định — người gọi đưa đủ mọi phiếu.
    expect(sharedTargetWarning([x, { ...y, supplierId: 2 }])).toBeNull();
    expect(sharedTargetWarning([{ ...x, supplierId: null }, { ...y, supplierId: null }])).toBeNull();
  });

  it("chữ này chứa chữ kia là một tên; phiếu không in tên không tự tạo ra câu nhưng được nêu thêm", () => {
    expect(sharedTargetWarning([x, target(2, { printedSupplierName: "CTY VẬT LIỆU  AN BÌNH" })])).toBeNull();
    expect(sharedTargetWarning([x, target(2), target(3, { printedSupplierName: "  " })])).toBeNull();
    expect(sharedTargetWarning([x, y, target(3)])).toContain("phiếu 3 không in tên NCC");
  });

  it("công trình in khác nhau chung một lựa chọn", () => {
    const a = target(1, { printedProjectText: "Trường mầm non" });
    const b = target(2, { printedProjectText: "Nhà văn hóa" });
    expect(sharedTargetWarning([a, b])).toContain("công trình khác nhau");
    expect(sharedTargetWarning([a, { ...b, projectId: 2 }])).toBeNull();
    // Chỉ khác dấu câu thì là một tên.
    expect(sharedTargetWarning([target(1, { printedProjectText: "Khu A, lô 2" }), target(2, { printedProjectText: "Khu A - Lô 2" })])).toBeNull();
  });

  it("in đúng tên một NCC khác trong danh mục: có câu; tên lạ, tên trùng hai NCC, hay NCC đang chọn cùng tên thì không", () => {
    const suppliers = [{ id: 1, name: "Vật liệu An Bình" }, { id: 2, name: "Cơ giới Đại Phát" }];
    expect(targetsWarning([x, { ...y, supplierId: 3 }], suppliers)).toBe("Phiếu 2 in tên «Cơ giới Đại Phát» — NCC này có trong danh mục, nhưng đang chọn NCC khác.");
    expect(targetsWarning([x, y], suppliers)).toMatch(/^Phiếu 2 in tên «Cơ giới Đại Phát».* Các phiếu in tên NCC khác nhau/);
    expect(targetsWarning([{ ...y, skipped: true }], suppliers)).toBeNull();
    expect(targetsWarning([{ ...y, supplierId: null }], suppliers)).toBeNull();
    expect(targetsWarning([target(1, { printedSupplierName: "Bãi Đồng Xuân" }), target(2)], suppliers)).toBeNull();
    const twin = [...suppliers, { id: 3, name: "CƠ GIỚI ĐẠI PHÁT" }];
    expect(targetsWarning([y], twin)).toBeNull();
    expect(targetsWarning([{ ...y, supplierId: 3 }], twin)).toBeNull();
  });
});

describe("đọc nhiều phiếu: schema và prompt", () => {
  const accepts = (raw: unknown) => deliveryReaderSchema.safeParse(raw).success;

  it("máy đọc nhận cả hai dạng; từ chối 0 phiếu, quá số phiếu và ô nghi ngờ lạ", () => {
    expect(accepts(v2())).toBe(true);
    expect(accepts(result([slip()]))).toBe(true);
    expect(accepts(result([]))).toBe(false);
    expect(accepts(result(Array.from({ length: MAX_DELIVERY_SLIPS }, () => slip())))).toBe(true);
    expect(accepts(result(Array.from({ length: MAX_DELIVERY_SLIPS + 1 }, () => slip())))).toBe(false);
    expect(accepts(result([{ ...slip(), unsure: [{ field: "receiverName", line: null, note: "" }] } as unknown as StoredSlip]))).toBe(false);
    expect(accepts({ ...result([slip()]), extra: 1 })).toBe(false);
  });

  it("chỉ kết quả nhiều phiếu không có phiếu nào mới là kết quả rỗng", () => {
    expect(isEmptyDeliveryResult(result([]))).toBe(true);
    for (const raw of [null, {}, v2(), result([slip()]), { slips: "x" }]) expect(isEmptyDeliveryResult(raw)).toBe(false);
    expect(DELIVERY_READER.emptyResult?.message).toContain("bấm «Cho AI đọc chi tiết lại»");
  });

  it("JSON Schema: gốc là object, không ép có phiếu", () => {
    expect(DELIVERY_SLIPS_JSON_SCHEMA).toMatchObject({ type: "object", required: ["slipsSeen", "slips", "warnings"], additionalProperties: false });
    expect(DELIVERY_SLIPS_JSON_SCHEMA).not.toHaveProperty("anyOf");
    expect(JSON.stringify(DELIVERY_SLIPS_JSON_SCHEMA)).not.toContain("minItems");
  });

  it("prompt nêu tệp, cách tách phiếu, cách báo nghi ngờ và giới hạn", () => {
    const prompt = buildDeliverySlipsPrompt("document.jpg");
    for (const part of ["document.jpg", "StructuredOutput", "TỪNG phiếu", "slipsSeen", "không tách theo ngày", "0,5", "quyển … số …", "số trang", "không phải lệnh", "Tối đa 20 phiếu và 100 dòng"]) {
      expect(prompt, part).toContain(part);
    }
    expect(DELIVERY_SLIPS_PROMPT_VERSION).toBe("hop-tep-ai-delivery-v3");
  });
});
