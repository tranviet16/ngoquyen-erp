/** Trang duyệt phiếu giao hàng dựng tĩnh: tệp một phiếu giữ bố cục cũ, tệp nhiều phiếu có thẻ và dải tóm tắt (số liệu tổng hợp). */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), unstable_isUnrecognizedActionError: () => false }));
vi.mock("@/lib/hop-tep-ai/inbox-service", () => ({ commitDeliverySlip: vi.fn(), reloadDeliveryReview: vi.fn() }));

import { duplicateText } from "@/app/(app)/hop-tep-ai/[itemId]/delivery-duplicate-list";
import { DeliveryReview } from "@/app/(app)/hop-tep-ai/[itemId]/delivery-review";
import { RereadDeliveryButton } from "@/app/(app)/hop-tep-ai/[itemId]/item-actions";
import type { CrossFileHint } from "@/lib/hop-tep-ai/delivery-cross-file-match";
import type { DeliveryDuplicate } from "@/lib/hop-tep-ai/delivery-duplicate-match";
import { buildDeliverySlipSet } from "@/lib/hop-tep-ai/delivery-slip-set";
import { reviewCatalogOf, type DeliveryReviewModel } from "@/lib/hop-tep-ai/delivery-slip-state";
import type { StoredSlip } from "@/lib/hop-tep-ai/extract/delivery-extract-schema";

const items = [{ id: 1, code: "CV", name: "Cát vàng", unit: "m3" }];
const slip = (over: Partial<StoredSlip> = {}): StoredSlip => ({
  position: "hàng trên, bên trái", slipNumber: "0071", date: "03/12/2026", supplierName: "Xi măng Phương Minh", supplierTaxCode: null,
  projectText: null, receiverName: null,
  lines: [{ name: "Cát vàng", unit: "m3", qty: "4", unitPrice: null, amount: null, note: null, date: null }],
  subtotal: null, vatRate: null, vatAmount: null, totalAmount: null, unsure: [], ...over,
});
const modelOf = (slips: StoredSlip[], over: Partial<DeliveryReviewModel> = {}, read: { slipsSeen?: number; warnings?: string[] } = {}): DeliveryReviewModel => ({
  itemId: 5, readToken: "read-1",
  set: buildDeliverySlipSet(
    { slipsSeen: read.slipsSeen ?? slips.length, slips, warnings: read.warnings ?? [], legacy: false }, items,
    { severalDocuments: false, readerCopiesAll: true, today: "2026-12-22" },
  ),
  items,
  suppliers: [{ id: 10, name: "Xi măng Phương Minh", taxCode: "0100000001" }, { id: 11, name: "Bãi cát Sông Lam", taxCode: null }],
  projects: [{ id: 20, code: "HT-1", name: "Trường mầm non" }],
  defaults: { supplierId: 10, projectId: 20 }, quotesBySupplier: {}, comparisonRows: [], crossFileHints: [], confirmedCopies: [], separate: [], ...over,
});
const render = (model: DeliveryReviewModel) => renderToStaticMarkup(createElement(DeliveryReview, { model }));
/** Chữ hiện trên trang, bỏ thẻ. */
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("trang duyệt phiếu giao hàng", () => {
  it("tệp một phiếu: không tiêu đề phiếu, không nút bỏ qua, không dải tóm tắt; NCC và dự án là chữ kèm nút Đổi", () => {
    const html = render(modelOf([slip()]));
    const text = textOf(html);
    expect(text).not.toMatch(/Phiếu 1\/1|Bỏ qua phiếu này/);
    expect(html).not.toContain("Các phiếu trong tệp");
    expect(html).toMatch(/aria-label="Đổi NCC"/);
    expect(html).toMatch(/aria-label="Đổi Dự án"/);
    expect(text).toContain("Ghi 1 dòng vào sổ phiếu ngày");
    expect(html).toContain('aria-label="Số lượng dòng 1"');
  });

  it("tệp một phiếu mà AI thấy ba tờ: có câu báo và ô tick; cảnh báo của AI luôn hiện", () => {
    const text = textOf(render(modelOf([slip()], {}, { slipsSeen: 3, warnings: ["Góc dưới bị che"] })));
    expect(text).toContain("AI thấy 3 phiếu, chép được 1");
    expect(text).toContain("Cần tick xác nhận số phiếu của tệp.");
    expect(textOf(render(modelOf([slip()], {}, { warnings: ["Góc dưới bị che"] })))).toContain("Góc dưới bị che");
  });

  it("ba phiếu: đủ ba thẻ, dải tóm tắt nhảy tới thẻ, một nút ghi cho cả tệp", () => {
    const html = render(modelOf([slip(), slip({ slipNumber: null, date: null, supplierName: null }), slip({ slipNumber: "0073" })]));
    const text = textOf(html);
    for (const title of ["Phiếu 1/3 · hàng trên, bên trái · số 0071", "Phiếu 2/3 · hàng trên, bên trái · không có số", "Phiếu 3/3"]) expect(text).toContain(title);
    for (const no of [1, 2, 3]) {
      expect(html).toContain(`href="#phieu-${no}"`);
      expect(html).toContain(`id="phieu-${no}"`);
    }
    expect(text).toContain("chưa có ngày · Xi măng Phương Minh Thiếu ngày");
    expect(text).toContain("Ghi 3 phiếu (3 dòng) vào sổ phiếu ngày");
    expect(text).toMatch(/Còn 1 việc trước khi ghi được: *Phiếu 2 *: chọn ngày của phiếu/);
    expect(text).toContain("Phiếu không in tên NCC — đang dùng NCC đã xác nhận cho tệp.");
    expect(html).toContain('aria-label="Số lượng dòng 1 phiếu 2"');
  });

  it("mọi loại nghi ngờ của AI đều hiện, kèm cách đọc và nút dùng ngày", () => {
    const text = textOf(render(modelOf([slip({
      unsure: [
        { field: "date", line: null, note: "số 3 hay 8" }, { field: "slipNumber", line: null, note: "chữ số cuối mờ" }, { field: "name", line: 1, note: "nét chữ ngoáy" },
        { field: "qty", line: 1, note: "4 hay 9" }, { field: "unit", line: 1, note: "m3 hay m2" },
      ],
    })])));
    expect(text).toContain("AI đọc là 03/12/2026, chưa chắc: số 3 hay 8");
    expect(text).toContain("Dùng ngày này");
    for (const note of ["chữ số cuối mờ", "nét chữ ngoáy", "4 hay 9", "ĐVT: AI đọc chưa chắc — m3 hay m2"]) expect(text).toContain(note);
  });

  it("ô của dòng hàng mà AI không nói dòng nào vẫn hiện ở đầu phiếu", () => {
    const { lines } = slip();
    const text = textOf(render(modelOf([slip({ lines: [...lines, ...lines], unsure: [{ field: "qty", line: null, note: "một số bị nhòe" }] })])));
    expect(text).toContain("Số lượng: AI đọc chưa chắc — một số bị nhòe");
  });

  it("NCC in khác nhau để chung một NCC: có câu báo và ô tick", () => {
    const text = textOf(render(modelOf([slip(), slip({ slipNumber: "0072", supplierName: "Bãi cát Sông Lam" })])));
    expect(text).toContain("Các phiếu in tên NCC khác nhau nhưng đang chọn chung một NCC");
    expect(text).toContain("tick xác nhận NCC và công trình của các phiếu");
  });

  it("phiếu in đúng tên một NCC khác trong danh mục: có nút đổi một lần, nêu số phiếu khi tệp có nhiều phiếu", () => {
    const printed = slip({ supplierName: "BÃI CÁT, SÔNG LAM" });
    const text = textOf(render(modelOf([printed, slip({ slipNumber: "0072", supplierName: null }), { ...printed, slipNumber: "0073" }])));
    expect(text).toContain("Phiếu 1, 3 in tên «Bãi cát Sông Lam»");
    expect(text).toMatch(/Đổi phiếu 1, 3 sang «Bãi cát Sông Lam»/);
    expect(textOf(render(modelOf([printed])))).toMatch(/Đổi sang «Bãi cát Sông Lam»/);
    expect(textOf(render(modelOf([slip()])))).not.toMatch(/Đổi (phiếu .*)?sang «/);
  });

  it("dòng còn trống vật tư có nút chọn nhanh; dòng có vật tư mà chưa có giá có cảnh báo và được đếm cạnh nút ghi", () => {
    const quoted = [...items, { id: 2, code: "CV1", name: "Cát vàng loại 1", unit: "m3" }];
    const quotesBySupplier = { 10: [{ id: 1, itemId: 2, unitPrice: "250000", effectiveFrom: "2026-11-01" }] };
    const empty = modelOf([slip()], { items: quoted, quotesBySupplier });
    empty.set.slips[0].lines[0].itemId = null;
    const text = textOf(render(empty));
    expect(text).toMatch(/Cát vàng loại 1 \(m3\) · có báo giá.*Cát vàng \(m3\) · chưa có báo giá/);
    expect(text).not.toContain("chưa có đơn giá");
    const unpriced = textOf(render(modelOf([slip(), slip({ slipNumber: "0072" })])));
    expect(unpriced).toContain("chưa có đơn giá — ghi được, nhưng chưa vào công nợ");
    expect(unpriced).toContain("2 dòng chưa có đơn giá: vẫn ghi được, nhưng chưa vào công nợ NCC cho tới khi có giá.");
  });

  it("phiếu cùng số đã ghi ở tệp khác: báo ở dải tóm tắt và trên thẻ, kèm link tệp kia, không bắt tick", () => {
    const recorded = { fileId: 77, filename: "anh-cu.jpg", no: 1, slipNumber: "0072", numberDoubted: false, date: "2026-11-28", projectId: 20, totalLines: 2, liveLines: 1, statement: false };
    const row = { id: 100, supplierId: 10, projectId: 20, date: "2026-11-28", itemId: 1, qty: "9", source: "hộp tệp", recorded };
    const html = render(modelOf([slip(), slip({ slipNumber: "0072" })], { comparisonRows: [row] }));
    const text = textOf(html);
    expect(text).toContain("Có thể đã ghi ở tệp khác · Đủ");
    expect(text).toContain("Mục hộp tệp #77 («anh-cu.jpg») đã ghi phiếu số 0072 ngày 28/11/2026, HT-1, còn 1/2 dòng trong sổ.");
    expect(html).toContain('href="/api/hop-tep-ai/77/file"');
    expect(html.match(/role="note"/g)).toHaveLength(1);
    expect(text).not.toMatch(/Có thể trùng — tick|Còn \d+ việc/);
  });

  it("phiếu có ở tệp khác theo kết quả đọc: báo ở dải tóm tắt và trên thẻ, lời khuyên theo tình trạng, không bắt tick", () => {
    const hint = (over: Partial<CrossFileHint>): CrossFileHint => ({
      no: 1, state: "waiting", by: "number", fileId: 33, filename: "anh-hai.jpg", openable: true, otherNo: 2, slipNumber: "0071", date: "2026-12-03",
      readDate: null, ledger: null, ...over,
    });
    const crossFileHints = [
      hint({}),
      hint({ no: 2, state: "skipped", fileId: 37, filename: "anh-ba.jpg", openable: false, slipNumber: "0072" }),
      hint({ no: 3, state: "recorded", by: "content", fileId: 36, otherNo: null, slipNumber: null, date: "2026-12-09", readDate: "2026-12-02", ledger: { totalLines: 2, liveLines: 1 } }),
    ];
    const html = render(modelOf([slip(), slip({ slipNumber: "0072" }), slip({ slipNumber: null })], { crossFileHints }));
    const text = textOf(html);
    for (const status of ["Có thể có ở tệp khác đang chờ · Đủ", "Có thể đã bỏ qua ở tệp khác · Đủ", "Có thể đã ghi ở tệp khác · Đủ"]) expect(text).toContain(status);
    expect(text).toContain("Tệp #33 («anh-hai.jpg») đang chờ duyệt phiếu 2, số 0071, ngày 03/12/2026 — cùng số phiếu.");
    expect(text).toContain("chỉ ghi ở một tệp, tệp kia bỏ qua");
    expect(text).toContain("Tệp #37 («anh-ba.jpg») đã bỏ qua phiếu 2, số 0072, ngày 03/12/2026 — cùng số phiếu.");
    expect(text).toContain("xem sổ đã có lần giao này chưa, chưa có thì ghi ở đây");
    expect(text).toContain("Tệp #36 («anh-hai.jpg») đã ghi phiếu không có số, ngày 09/12/2026 (AI đọc là 02/12/2026), còn 1/2 dòng trong sổ — cùng NCC, ngày,");
    expect(html).toContain('href="/api/hop-tep-ai/33/file"');
    expect(html).not.toContain('href="/api/hop-tep-ai/37/file"');
    expect(text).not.toMatch(/Có thể trùng — tick|Còn \d+ việc/);
  });

  it("phiếu đã ghi mà phép so với sổ đã nêu thì không báo lần thứ hai", () => {
    const recorded = { fileId: 77, filename: "anh-cu.jpg", no: 1, slipNumber: "0071", numberDoubted: false, date: "2026-12-03", projectId: 20, totalLines: 1, liveLines: 1, statement: false };
    const row = { id: 100, supplierId: 10, projectId: 20, date: "2026-12-03", itemId: 1, qty: "4", source: "hộp tệp", recorded };
    const same: CrossFileHint = {
      no: 1, state: "recorded", by: "number", fileId: 77, filename: "anh-cu.jpg", openable: true, otherNo: null, slipNumber: "0071", date: "2026-12-03",
      readDate: null, ledger: { totalLines: 1, liveLines: 1 },
    };
    const notes = (over: Partial<DeliveryReviewModel>) => render(modelOf([slip()], over)).match(/role="note"/g)?.length ?? 0;
    expect(notes({ comparisonRows: [row], crossFileHints: [same] })).toBe(1);
    // NCC đang chọn khác NCC đã ghi: phép so với sổ không nêu, nên câu theo kết quả đọc phải hiện.
    expect(textOf(render(modelOf([slip()], { comparisonRows: [{ ...row, supplierId: 11 }], crossFileHints: [same] })))).toContain("Tệp #77 («anh-cu.jpg») đã ghi phiếu số 0071");
    expect(notes({ crossFileHints: [same, { ...same, fileId: 78, state: "waiting", ledger: null }] })).toBe(1);
  });

  it("dòng sổ cùng ngày, cùng vật tư, khác số lượng: hiện hai tổng để so, không bắt tick", () => {
    const row = { id: 100, supplierId: 10, projectId: 20, date: "2026-12-03", itemId: 1, qty: "12", source: "nhập tay", recorded: null };
    const text = textOf(render(modelOf([slip(), slip({ slipNumber: "0072" })], { comparisonRows: [row] })));
    expect(text).toContain("03/12/2026 · Cát vàng · Xi măng Phương Minh — sổ: 1 dòng, tổng 12 · ảnh này: 4 + 4 = 8");
    expect(text).toContain("#100: 12, HT-1, nhập tay");
    expect(text).not.toMatch(/Cần |Còn \d+ việc/);
  });

  it("dòng nhập tay bằng tổng hai phiếu: báo trên thẻ của cả hai và ở dải tóm tắt, chưa bắt tick", () => {
    const row = { id: 100, supplierId: 10, projectId: 20, date: "2026-12-03", itemId: 1, qty: "8", source: "nhập tay", recorded: null };
    const html = render(modelOf([slip(), slip({ slipNumber: "0072" }), slip({ slipNumber: "0073", lines: [] })], { comparisonRows: [row] }));
    const text = textOf(html);
    expect(text.match(/Phiếu này có thể đã nhập tay vào sổ/g)).toHaveLength(2);
    expect(text).not.toContain("tạm so theo tên in");
    expect(text).toContain("Phiếu ngày #100 (nhập tay) ngày 03/12/2026: Cát vàng, HT-1, SL 8, đúng bằng phiếu 1 số 0071 (4) + phiếu 2 số 0072 (4).");
    expect(text).toContain("bấm «Bỏ qua phiếu này»");
    expect(text.match(/Có thể đã nhập tay vào sổ · Đủ/g)).toHaveLength(2);
    expect(text).not.toContain("Có thể trùng — tick");
    // Hai phiếu 4 và một phiếu hai chuyến 4 đều có thể là dòng 8: thẻ nào chỉ nêu cách cộng có phiếu của thẻ đó.
    const several = textOf(render(modelOf([slip(), slip({ slipNumber: "0072" }), slip({ slipNumber: "0073", lines: [...slip().lines, ...slip().lines] })], { comparisonRows: [row] })));
    expect(several.match(/đúng bằng phiếu 1 số 0071 \(4\) \+ phiếu 2 số 0072 \(4\)\./g)).toHaveLength(2);
    expect(several.match(/đúng bằng phiếu 3 số 0073 \(8\)\./g)).toHaveLength(1);
    // Tệp một phiếu không có nút bỏ qua.
    const single = textOf(render(modelOf([slip({ lines: [...slip().lines, ...slip().lines] })], { comparisonRows: [row] })));
    expect(single).toContain("đúng bằng phiếu này (8).");
    expect(single).toContain("Nếu dòng đó đã gồm phiếu này, không ghi phiếu này;");
  });

  it("phiếu chưa gán vật tư, ngày còn nghi ngờ: thẻ vẫn báo dòng nhập tay và nói đang so theo chữ AI đọc", () => {
    const row = { id: 100, supplierId: 10, projectId: 20, date: "2026-12-03", itemId: 1, qty: "8", source: "nhập tay", recorded: null };
    const [line] = slip().lines;
    const unfilled = slip({ lines: [{ ...line, name: "Cát vàng hạt to" }, { ...line, name: "Cát vàng hạt to" }], unsure: [{ field: "date", line: null, note: "số 3 hay 8" }] });
    const skippedElsewhere: CrossFileHint = {
      no: 1, state: "skipped", by: "number", fileId: 9, filename: "anh-kia.jpg", openable: true, otherNo: null, slipNumber: "0071", date: "2026-12-03", readDate: null, ledger: null,
    };
    const text = textOf(render(modelOf([unfilled, slip({ slipNumber: "0072", lines: [{ ...line, qty: "5" }] })], { comparisonRows: [row], crossFileHints: [skippedElsewhere] })));
    expect(text).toContain("đúng bằng phiếu 1 số 0071 (8).");
    expect(text).toContain("tạm so theo tên in và ngày AI đọc");
    // Bản ở tệp kia đã bị bỏ qua: dải tóm tắt nêu dòng nhập tay, thẻ thì nêu cả hai.
    expect(text).toContain("Có thể đã nhập tay vào sổ · Thiếu ngày");
    expect(text).toContain("Phiếu này có thể có cả ở tệp khác");
  });

  it("NCC mặc định đã bị xóa: trang vẫn mở, ô NCC trống để chọn lại", () => {
    const html = render(modelOf([slip()], { defaults: { supplierId: null, projectId: 20 } }));
    expect(html).toContain('data-searchable-select-input="delivery-supplier-1"');
    expect(textOf(html)).toContain("Cần chọn NCC.");
  });
});

describe("câu báo trùng", () => {
  const catalog = reviewCatalogOf(modelOf([slip()]));
  const duplicate = (over: Partial<DeliveryDuplicate>): DeliveryDuplicate => ({
    key: "k", kind: "row", at: [{ no: 2, lineIndexes: [0, 2] }], targetId: 9, itemId: 1, qty: "4.5", date: "2026-12-03", projectId: 20, amount: null,
    source: "nhập tay", recorded: null, ways: null, ...over,
  });

  it("nêu phiếu nào, dòng nào, công trình nào và còn bao nhiêu dòng trong sổ", () => {
    expect(duplicateText(duplicate({}), true, catalog)).toMatch(/^Phiếu 2: Dòng 1, 3 trùng phiếu ngày #9 \(nhập tay\): Cát vàng, SL 4,5 ngày 03\/12\/2026\./);
    expect(duplicateText(duplicate({}), false, catalog)).toMatch(/^Dòng 1, 3 trùng/);
    const recorded = { no: 3, slipNumber: "0071", liveLines: 1, totalLines: 2 };
    expect(duplicateText(duplicate({ kind: "slip", source: "anh-cu.jpg", recorded, projectId: 99 }), true, catalog))
      .toMatch(/^Phiếu 2: Mục hộp tệp #9 \(«anh-cu\.jpg»\) đã ghi phiếu số 0071 ngày 03\/12\/2026, công trình #99, còn 1\/2 dòng trong sổ\. Dòng 1, 3 trùng/);
    expect(duplicateText(duplicate({ kind: "pair", at: [{ no: 1, lineIndexes: [] }, { no: 3, lineIndexes: [] }] }), true, catalog))
      .toMatch(/^Phiếu 1 và phiếu 3 trong ảnh này có thể là một lần giao \(cùng số phiếu\)/);
    const part = (no: number) => ({ fileId: null, no, slipNumber: null, state: null, qty: 4 });
    const summed = { kind: "sum" as const, qty: "8", at: [{ no: 1, lineIndexes: [0] }, { no: 3, lineIndexes: [0] }], ways: [[part(1), part(3)]] };
    expect(duplicateText(duplicate(summed), true, catalog))
      .toMatch(/^Phiếu 1, 3: Phiếu ngày #9 \(nhập tay\) ngày 03\/12\/2026: Cát vàng, HT-1, SL 8, đúng bằng phiếu 1 \(4\) \+ phiếu 3 \(4\)\. Dòng đó đã gồm phiếu nào thì bỏ qua phiếu đó; chỉ tick khi/);
    expect(duplicateText(duplicate({ ...summed, at: [{ no: 2, lineIndexes: [0] }], ways: [[part(2)]] }), true, catalog)).toMatch(/^Phiếu 2: .*đã gồm phiếu này, bỏ qua phiếu này;/);
    const taxed = { kind: "vatpair" as const, at: [{ no: 1, lineIndexes: [] }, { no: 3, lineIndexes: [] }] };
    expect(duplicateText(duplicate({ ...taxed, source: "HĐ-71" }), true, catalog)).toContain("đều ghi thuế GTGT, cùng số hóa đơn «HĐ-71».");
    expect(duplicateText(duplicate({ ...taxed, source: "" }), true, catalog)).toContain("cùng công trình và cùng tháng.");
  });
});

describe("nút Đọc lại", () => {
  const button = (disabledReason: string | null) => renderToStaticMarkup(createElement(RereadDeliveryButton, { itemId: 5, readToken: "read-1", disabledReason }));

  it("bấm được khi AI đang bật; AI tắt thì khóa và nêu lý do", () => {
    expect(button(null)).toContain("Đọc lại");
    expect(button(null)).not.toMatch(/<button[^>]* disabled=/);
    expect(button("AI đang tắt")).toMatch(/<button[^>]* disabled=/);
    expect(textOf(button("AI đang tắt"))).toContain("AI đang tắt");
  });
});
