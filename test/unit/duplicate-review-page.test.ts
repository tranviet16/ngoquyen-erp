/** Trang «Rà soát trùng» dựng tĩnh: mỗi loại nhóm hiện đúng câu và đúng nút (số liệu tổng hợp). */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), unstable_isUnrecognizedActionError: () => false }));
vi.mock("@/lib/hop-tep-ai/duplicate-review-service", () => ({
  decideDuplicateGroup: vi.fn(), confirmCertainGroups: vi.fn(), reviewDecisionAgain: vi.fn(), markChecked: vi.fn(), unmarkChecked: vi.fn(),
}));

import { DuplicateReview } from "@/app/(app)/hop-tep-ai/ra-soat-trung/duplicate-review";
import { DuplicateGroupCard } from "@/app/(app)/hop-tep-ai/ra-soat-trung/duplicate-group-card";
import type { DuplicateReviewModel, GroupView, SlipView } from "@/lib/hop-tep-ai/duplicate-review-data";

const DAY = "2026-12-03";
const slip = (fileId: number, state: SlipView["state"], over: Partial<SlipView> = {}): SlipView => ({
  key: `${fileId}:1`, fileId, no: 1, filename: `anh-${fileId}.jpg`, slipCount: 3, position: "hàng trên, bên trái", state, openable: true, image: true,
  supplier: "Bãi cát Sông Lam", supplierId: 10, printedSupplier: "Bãi cát Sông Lam", project: "Trường mầm non", projectId: 20,
  slipNumber: "0071", numberDoubted: false, date: DAY,
  lines: [{ date: DAY, name: "Cát vàng", qty: 4 }], pricedLines: 0, withVat: false, ...over,
});
const group = (open: SlipView[], over: Partial<GroupView> = {}): GroupView => ({
  key: open.map((s) => s.key).join("|"), fingerprint: "f", kind: "paper", certain: false, mergeable: true, by: "number", open, settled: [], apart: [], listedCopy: null, asksNext: false,
  keepable: open.filter((s) => s.state === open[0].state).map((s) => s.key), ...over,
});
const modelOf = (over: Partial<DuplicateReviewModel> = {}): DuplicateReviewModel => ({ groups: [], handRows: [], decisions: [], photos: [], waitingFiles: 0, ...over });
const page = (model: DuplicateReviewModel) => renderToStaticMarkup(createElement(DuplicateReview, { model }));
const card = (g: GroupView, warnings: { key: string; text: string }[] = []) =>
  renderToStaticMarkup(createElement(DuplicateGroupCard, { group: g, pending: false, warnings, onDecide: vi.fn() }));
/** Chữ hiện trên trang, bỏ thẻ. */
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => textOf(m[1]).trim());

describe("trang rà soát trùng", () => {
  it("nhóm chắc chắn được chọn sẵn, xác nhận một lần; nhóm cần xem có thẻ riêng", () => {
    const html = page(modelOf({ groups: [
      group([slip(5, "recorded"), slip(9, "held"), slip(12, "waiting")], { certain: true }), group([slip(7, "recorded"), slip(14, "recorded", { slipNumber: "0077" })]),
    ] }));
    const text = textOf(html);
    expect(text).toContain("Chắc chắn trùng (1)");
    expect(text).toContain("Một tờ phiếu có thể đã chụp 3 lần: tệp #5, #9, #12 — Bãi cát Sông Lam, số 0071");
    expect(buttons(html)).toContain("Xác nhận 1 tờ đã chọn");
    expect(text).toContain("Cần xem (1)");
    expect(text).toContain("Một tờ phiếu có thể đã chụp 2 lần: tệp #7, #14");
  });

  it("không còn gì nghi trùng thì nói vậy; ảnh đã đủ có nút đánh dấu cả đợt, ảnh chưa xét xong thì không có nút", () => {
    const photo = { slipCount: 2, recorded: 2, reasons: [], checkedAt: null };
    const html = page(modelOf({ photos: [
      { ...photo, fileId: 5, filename: "anh-5.jpg", status: "ready" }, { ...photo, fileId: 9, filename: "anh-9.jpg", status: "blocked", reasons: ["Phiếu 1 đang chờ rà soát trùng"] },
      { ...photo, fileId: 3, filename: "anh-3.jpg", status: "ready", checkedAt: "2026-12-25T10:00:00.000Z" },
    ] }));
    expect(textOf(html)).toContain("Không còn phiếu nào nghi trùng");
    expect(buttons(html)).toEqual(["Đã kiểm tra và duyệt 1 ảnh đã đủ", "Đã kiểm tra và duyệt", "Bỏ dấu"]);
    expect(textOf(html)).toContain("Đánh dấu ảnh đã kiểm tra (2 ảnh chưa đánh dấu)");
  });

  it("quyết định đã lưu nêu rõ hai phiếu; phiếu đã bỏ qua trong tệp có nội dung khác thì không có nút xét lại", () => {
    const brief = (fileId: number) => ({ fileId, no: 2, state: "recorded" as const, slipNumber: "0071", date: DAY });
    const html = page(modelOf({ decisions: [
      { id: 3, verdict: "listed", slip: { ...brief(11), state: "skipped" }, other: { fileId: 5, no: 1, state: null, slipNumber: null, date: null }, decidedAt: "2026-12-25T10:00:00.000Z", revocable: false, lost: true },
      { id: 2, verdict: "same", slip: brief(9), other: brief(5), decidedAt: "2026-12-25T10:00:00.000Z", revocable: true, lost: false },
      { id: 1, verdict: "different", slip: brief(5), other: brief(7), decidedAt: "2026-12-25T10:00:00.000Z", revocable: false, lost: false },
    ] }));
    expect(textOf(html)).toContain("Đã xử lý (3, trong đó 1 phiếu không còn bản nào trong sổ)");
    expect(textOf(html)).toMatch(/đã có trong bảng kê ở phiếu 1 của tệp #5 \(đã bỏ, hoặc không còn trong sổ\)\. Phiếu đã bỏ qua vì trùng, nhưng nay không còn bản nào của nó trong sổ/);
    expect(textOf(html)).toMatch(/Phiếu 2 của tệp #9 \(.*0071, 03\/12\/2026\) và phiếu 2 của tệp #5 \(.*\) là cùng một tờ/);
    expect(textOf(html)).toContain("là hai phiếu khác nhau");
    expect(buttons(html)).toEqual(["Xét lại"]);
  });

  it("dòng nhập tay bằng tổng các phiếu chưa duyệt: nêu cách cộng, link tới dòng và các tệp, không có nút", () => {
    const part = { slipNumber: "0071", qty: 4 };
    const html = page(modelOf({ handRows: [{
      id: 100, date: DAY, item: "Cát vàng", unit: "m3", qty: 8, source: "nhập tay", supplierId: 10, supplier: "Công ty Hòa Bình", projectId: 20, project: "Trường mầm non",
      ways: [[{ ...part, fileId: 5, no: 1, state: "waiting" }, { ...part, fileId: 9, no: 2, slipNumber: null, state: "skipped" }]], files: [5, 9],
    }] }));
    const text = textOf(html);
    expect(text).toContain("Có thể đã nhập tay vào sổ (1)");
    expect(text).toMatch(/03\/12\/2026 · Cát vàng · 8 m3 · Công ty Hòa Bình · Trường mầm non · +dòng #100 \(nhập tay\)/);
    expect(text).toContain("Đúng bằng phiếu 1 số 0071 của tệp #5, đang chờ duyệt (4) + phiếu 2 của tệp #9, đã bỏ qua (4).");
    expect(html).toContain('href="/vat-tu-ncc/10/ngay?projectId=20"');
    expect(html).toContain('href="/hop-tep-ai/9"');
    expect(buttons(html)).toEqual([]);
    expect(textOf(page(modelOf()))).not.toContain("nhập tay vào sổ");
  });
});

describe("thẻ của một nhóm", () => {
  it("nêu phiếu ở ảnh nào, chỗ nào trong ảnh, và tô chỗ khác bản được giữ", () => {
    const html = card(group([slip(5, "recorded"), slip(9, "held", { slipNumber: "0077", lines: [{ date: DAY, name: "Cát vàng", qty: 6 }] })]));
    const text = textOf(html);
    expect(text).toContain("anh-9.jpg · hàng trên, bên trái");
    expect(text).toContain("0077 (khác bản được giữ)");
    expect(text).toContain("6 (bản được giữ không có dòng này)");
    expect(text).not.toContain("0071 (khác bản được giữ)");
    expect(buttons(html)).toEqual(["So ảnh", "Cùng một phiếu", "Không phải trùng"]);
    expect(html).not.toContain("<img"); // mỗi lần mở ảnh ghi một dòng nhật ký, nên chỉ nạp khi bấm
  });

  it("bản trong sổ hiện NCC đã duyệt kèm tên in; tên in giống nhau thì không tô là khác", () => {
    const text = textOf(card(group([slip(5, "recorded", { supplier: "Công ty Hòa Bình" }), slip(9, "waiting")])));
    expect(text).toMatch(/Công ty Hòa Bình +\(in trên phiếu: Bãi cát Sông Lam\)/);
    expect(text).not.toContain("(khác bản được giữ)");
  });

  it("hai bản cùng trong sổ: chọn bản giữ, nói trước sẽ gỡ gì và mất gì", () => {
    const html = card(group([slip(5, "recorded"), slip(9, "recorded", { withVat: true })]));
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    const text = textOf(html);
    expect(text).toContain("Gỡ phiếu 1 của tệp #9 khỏi sổ: 1 dòng và dòng thuế GTGT, kèm công nợ của chúng.");
    expect(text).toContain("Phiếu 1 của tệp #9 có thuế GTGT, phiếu 1 của tệp #5 thì không.");
  });

  it("các bản đều chờ duyệt thì không bắt chọn bản giữ; cặp từng xác nhận khác nhau được nêu và đánh dấu sẵn", () => {
    expect(card(group([slip(5, "waiting"), slip(9, "waiting")]))).not.toContain("type=\"radio\"");
    const html = card(group([slip(5, "recorded"), slip(9, "waiting"), slip(12, "waiting")], { apart: ["12:1|5:1"] }));
    expect(textOf(html)).toContain("Đã xác nhận trước đây là hai phiếu khác nhau: phiếu 1 của tệp #12 và phiếu 1 của tệp #5.");
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html.match(/type="checkbox" checked=""/g)).toHaveLength(1);
  });

  it("tệp đã bỏ thì không có đường mở, vì trang của nó không còn", () => {
    const html = card(group([slip(5, "recorded", { openable: false }), slip(9, "waiting")]));
    expect(textOf(html)).toContain("Tệp #5 (đã bỏ)");
    expect(html).not.toContain("/hop-tep-ai/5");
  });

  it("bảng kê chưa vào sổ mà phiếu lẻ đã vào: không có nút gộp, có câu hướng dẫn", () => {
    const html = card(group([slip(5, "waiting"), slip(9, "recorded")], { kind: "statement", mergeable: false, keepable: ["5:1"] }));
    expect(buttons(html)).toEqual(["So ảnh", "Không phải trùng"]);
    expect(textOf(html)).toContain("Khi duyệt bảng kê, bỏ các dòng đã có trong sổ rồi mới ghi");
  });

  it("phiếu giống một phiếu lẻ đã tính vào bảng kê: đặt cạnh phiếu lẻ đó và tô chỗ khác với nó, không phải với bảng kê", () => {
    const listed = slip(5, "recorded", { slipNumber: null, date: null, lines: [4, 6].map((qty) => ({ date: DAY, name: "Cát vàng", qty })) });
    const html = card(group([listed, slip(12, "recorded", { slipNumber: "0077" })], { kind: "statement", keepable: ["5:1"], listedCopy: slip(9, "skipped") }));
    const text = textOf(html);
    expect(text).toContain("Phiếu 1 của tệp #12 có thể là bản chụp lại của phiếu 1 của tệp #9, đã có trong bảng kê ở tệp #5");
    expect(text).toContain("Cùng NCC và cùng số phiếu với phiếu lẻ đó.");
    expect(text).toContain("0077 (khác bản được giữ)");
    expect(text).not.toContain("không có số (khác bản được giữ)");
    expect(text.indexOf("Đã xác nhận có trong bảng kê")).toBeLessThan(text.indexOf("Bảng kê "));
    expect(buttons(html)).toEqual(["So ảnh", "Cùng một phiếu", "Không phải trùng"]);
  });

  it("mọi bản kia đều được tick là phiếu khác: nút chính tách bản được giữ, các bản còn lại xét tiếp", () => {
    const html = card(group([slip(5, "recorded"), slip(9, "waiting"), slip(12, "held")], { apart: ["5:1|9:1", "12:1|5:1"] }));
    expect(buttons(html)).toEqual(["So ảnh", "Tách phiếu 1 của tệp #5", "Không phải trùng"]);
    expect(textOf(html)).toContain("Phiếu 1 của tệp #9, phiếu 1 của tệp #12: còn giống nhau thì xét tiếp ở thẻ riêng");
    expect(textOf(html)).toContain("«Không phải trùng»: Mọi phiếu trong thẻ là các tờ khác nhau.");
  });

  it("phiếu giữ lại còn một mình: ghi hoặc không ghi; còn trường hợp phải tick thì nút ghi khóa", () => {
    const alone = group([slip(9, "held")]);
    expect(buttons(card(alone))).toEqual(["So ảnh", "Ghi vào sổ", "Không ghi"]);
    const html = card(alone, [{ key: "9|row:1:3", text: "Phiếu 0071: sổ đã có dòng #3 (nhập tay) cùng vật tư, SL 4." }]);
    expect(textOf(html)).toContain("sổ đã có dòng #3 (nhập tay)");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Ghi vào sổ/);
  });
});
