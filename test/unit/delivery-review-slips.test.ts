/** Trang duyệt phiếu giao hàng dựng tĩnh: tệp một phiếu giữ bố cục cũ, tệp nhiều phiếu có thẻ và dải tóm tắt (số liệu tổng hợp). */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), unstable_isUnrecognizedActionError: () => false }));
vi.mock("@/lib/hop-tep-ai/inbox-service", () => ({ commitDeliverySlip: vi.fn(), reloadDeliveryReview: vi.fn() }));

import { duplicateText } from "@/app/(app)/hop-tep-ai/[itemId]/delivery-duplicate-list";
import { DeliveryReview } from "@/app/(app)/hop-tep-ai/[itemId]/delivery-review";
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
  itemId: 5,
  set: buildDeliverySlipSet(
    { slipsSeen: read.slipsSeen ?? slips.length, slips, warnings: read.warnings ?? [], legacy: false }, items,
    { severalDocuments: false, readerCopiesAll: true, today: "2026-12-22" },
  ),
  items,
  suppliers: [{ id: 10, name: "Xi măng Phương Minh", taxCode: "0100000001" }, { id: 11, name: "Bãi cát Sông Lam", taxCode: null }],
  projects: [{ id: 20, code: "HT-1", name: "Trường mầm non" }],
  defaults: { supplierId: 10, projectId: 20 }, quotesBySupplier: {}, comparisonRows: [], ...over,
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
    expect(text).toContain("Cần phiếu 2: chọn ngày của phiếu.");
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

  it("dòng sổ cùng ngày, cùng vật tư, khác số lượng: hiện hai tổng để so, không bắt tick", () => {
    const row = { id: 100, supplierId: 10, projectId: 20, date: "2026-12-03", itemId: 1, qty: "12", source: "nhập tay", recorded: null };
    const text = textOf(render(modelOf([slip(), slip({ slipNumber: "0072" })], { comparisonRows: [row] })));
    expect(text).toContain("03/12/2026 · Cát vàng · Xi măng Phương Minh — sổ: 1 dòng, tổng 12 · ảnh này: 4 + 4 = 8");
    expect(text).toContain("#100: 12, HT-1, nhập tay");
    expect(text).not.toContain("Cần ");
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
    source: "nhập tay", recorded: null, ...over,
  });

  it("nêu phiếu nào, dòng nào, công trình nào và còn bao nhiêu dòng trong sổ", () => {
    expect(duplicateText(duplicate({}), true, catalog)).toMatch(/^Phiếu 2: Dòng 1, 3 trùng phiếu ngày #9 \(nhập tay\): Cát vàng, SL 4,5 ngày 03\/12\/2026\./);
    expect(duplicateText(duplicate({}), false, catalog)).toMatch(/^Dòng 1, 3 trùng/);
    const recorded = { no: 3, slipNumber: "0071", liveLines: 1, totalLines: 2 };
    expect(duplicateText(duplicate({ kind: "slip", source: "anh-cu.jpg", recorded, projectId: 99 }), true, catalog))
      .toMatch(/^Phiếu 2: Mục hộp tệp #9 \(«anh-cu\.jpg»\) đã ghi phiếu số 0071 ngày 03\/12\/2026, công trình #99, còn 1\/2 dòng trong sổ\. Dòng 1, 3 trùng/);
    expect(duplicateText(duplicate({ kind: "pair", at: [{ no: 1, lineIndexes: [] }, { no: 3, lineIndexes: [] }] }), true, catalog))
      .toMatch(/^Phiếu 1 và phiếu 3 trong ảnh này có thể là một lần giao \(cùng số phiếu\)/);
    const taxed = { kind: "vatpair" as const, at: [{ no: 1, lineIndexes: [] }, { no: 3, lineIndexes: [] }] };
    expect(duplicateText(duplicate({ ...taxed, source: "HĐ-71" }), true, catalog)).toContain("đều ghi thuế GTGT, cùng số hóa đơn «HĐ-71».");
    expect(duplicateText(duplicate({ ...taxed, source: "" }), true, catalog)).toContain("cùng công trình và cùng tháng.");
  });
});
