/** Trang của tệp phiếu giao hàng đã chuyển, và câu gợi ý khi AI thấy nhiều tài liệu — dựng tĩnh (số liệu tổng hợp). */
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { DeliveryRecordedSlips } from "@/app/(app)/hop-tep-ai/[itemId]/delivery-recorded-slips";
import { ProposalFacts } from "@/app/(app)/hop-tep-ai/[itemId]/proposal-facts";
import type { RecordedDelivery, RecordedSlipState } from "@/lib/hop-tep-ai/delivery-ledger-state";
import type { Proposal } from "@/lib/hop-tep-ai/proposal-resolve";

const slip = (over: Partial<RecordedSlipState> = {}): RecordedSlipState => ({
  no: 1, position: "hàng trên, bên trái", slipNumber: "0071", date: "2026-12-03", supplier: { id: 10, name: "Xi măng Phương Minh" },
  project: { id: 20, label: "HT-1 — Trường mầm non" }, recordedLines: 2, liveLines: 2, unpricedLines: 0, waiting: [], vat: null, ...over,
});
const waitingFor = (reason: RecordedSlipState["waiting"][number]["reason"], project = { id: 20, label: "HT-1 — Trường mầm non" }) => ({ reason, count: 2, project });
const render = (node: ReactNode) => renderToStaticMarkup(node);
const page = (recorded: RecordedDelivery) => render(createElement(DeliveryRecordedSlips, { recorded }));
/** Chữ hiện trên trang, bỏ thẻ. */
const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

describe("trang phiếu giao hàng đã chuyển", () => {
  it("bàn giao một phiếu: không đánh số thứ tự, có link phiếu ngày của NCC và công trình", () => {
    const html = page({ slips: [slip({ position: null })], held: [], skipped: [] });
    expect(textOf(html)).toContain("Phiếu số 0071 · 03/12/2026 · Xi măng Phương Minh · HT-1 — Trường mầm non · Mở phiếu ngày");
    expect(textOf(html)).toContain("2 dòng trong sổ phiếu ngày, đã vào công nợ.");
    expect(html).toContain('href="/vat-tu-ncc/10/ngay?projectId=20"');
    expect(textOf(html)).not.toMatch(/Phiếu 1|bỏ qua/);
  });

  it("nhiều phiếu: mỗi phiếu vào NCC của nó, kèm dòng thuế; phiếu bỏ qua nêu chỗ, số, ngày", () => {
    const html = page({
      slips: [slip(), slip({ no: 3, position: "hàng dưới", slipNumber: null, supplier: { id: 11, name: "Bãi cát Sông Lam" }, vat: { amount: "96000", invoiceNo: "HĐ-71" } })],
      held: [],
      skipped: [{ no: 2, position: "hàng trên, bên phải", slipNumber: "0072", date: "2026-12-04", keptFor: null },
        { no: 4, position: "góc dưới", slipNumber: null, date: null, keptFor: null }, { no: 5, position: "góc trái", slipNumber: null, date: "tháng 12", keptFor: null }],
    });
    const text = textOf(html);
    expect(text).toContain("Phiếu 1 · hàng trên, bên trái · số 0071 · 03/12/2026 · Xi măng Phương Minh");
    expect(text).toContain("Phiếu 3 · hàng dưới · không có số · 03/12/2026 · Bãi cát Sông Lam");
    expect(text).toContain("Thuế GTGT 96.000 đ, số hóa đơn «HĐ-71»");
    expect(html).toContain('href="/vat-tu-ncc/11/thanh-toan?projectId=20"');
    expect(text).toContain("Phiếu 2 · hàng trên, bên phải · số 0072 · 04/12/2026");
    expect(text).toContain("Phiếu 4 · góc dưới · không có số");
    expect(text).toContain("Phiếu 5 · góc trái · không có số · ngày in «tháng 12»");
    expect(text).toContain("nhập tay ở trang phiếu ngày");
  });

  it("dòng đã xóa, chưa có giá và chưa vào công nợ có câu riêng; chỉ khi xóa kỳ sau có tác dụng mới khuyên xóa", () => {
    const text = textOf(page({ slips: [slip({ recordedLines: 5, liveLines: 4, unpricedLines: 1, waiting: [waitingFor("no_entity")] })], held: [], skipped: [] }));
    expect(text).toContain("Còn 4/5 dòng trong sổ phiếu ngày.");
    expect(text).toContain("1 dòng chưa có đơn giá — vào công nợ khi có giá.");
    expect(text).toContain("2 dòng có đơn giá nhưng chưa vào công nợ: công trình chưa gán Chủ thể.");
    expect(text).not.toMatch(/đã vào công nợ|kỳ đối chiếu/);

    const before = page({ slips: [slip({ waiting: [waitingFor("later_periods")] })], held: [], skipped: [] });
    expect(textOf(before)).toContain("cặp này đã có kỳ đối chiếu sau ngày của dòng");
    expect(textOf(before)).toContain("Tạo kỳ đối chiếu");
    expect(before).toContain('href="/vat-tu-ncc/10/doi-chieu?projectId=20"');

    const others = { resave: "rồi lưu lại", signed: "cần admin gỡ ký trước", in_opening: "ngày chốt số dư đầu kỳ", no_period: "chưa có kỳ đối chiếu cho ngày của dòng" } as const;
    for (const [reason, says] of Object.entries(others) as [keyof typeof others, string][]) {
      const html = page({ slips: [slip({ waiting: [waitingFor(reason)] })], held: [], skipped: [] });
      expect(textOf(html)).toContain(says);
      expect(html).not.toContain("/doi-chieu");
    }
  });

  it("dòng đã được chuyển sang công trình khác: nêu công trình mới, link sửa mở đúng công trình đó", () => {
    const moved = { id: 21, label: "HT-2 — Nhà văn hóa" };
    const html = page({ slips: [slip({ waiting: [waitingFor("later_periods", moved)] })], held: [], skipped: [] });
    expect(textOf(html)).toContain("2 dòng có đơn giá nhưng chưa vào công nợ (đã chuyển sang HT-2 — Nhà văn hóa)");
    expect(html).toContain('href="/vat-tu-ncc/10/doi-chieu?projectId=21"');
    expect(html).toContain('href="/vat-tu-ncc/10/ngay?projectId=21"');
    expect(html).not.toContain('href="/vat-tu-ncc/10/doi-chieu?projectId=20"');
  });

  it("mọi dòng đã bị xóa thì không nói là đã vào công nợ; dòng thuế đã xóa được nêu", () => {
    const text = textOf(page({ slips: [slip({ liveLines: 0, vat: "removed" })], held: [], skipped: [] }));
    expect(text).toContain("Còn 0/2 dòng trong sổ phiếu ngày.");
    expect(text).not.toContain("đã vào công nợ");
    expect(text).toContain("Dòng Thuế HĐ ghi cùng phiếu đã bị xóa khỏi công nợ.");
  });
});

describe("gợi ý khi AI thấy nhiều tài liệu trong tệp", () => {
  const facts = (docType: Proposal["docType"]) => textOf(render(createElement(ProposalFacts, {
    proposal: {
      docType, docTypeConfidence: "high", summary: "", documentNumber: null, documentDate: null, containsSeveralDocuments: true, warnings: [], dropped: [],
      project: { evidence: [] }, counterparty: { evidence: [], printedName: null, printedTaxCode: null },
    } as unknown as Proposal,
  })));

  it("phiếu giao hàng: đọc chi tiết chép từng phiếu; loại khác vẫn khuyên tách tệp", () => {
    expect(facts("delivery_slip")).toContain("AI thấy nhiều phiếu — bước đọc chi tiết chép từng phiếu.");
    expect(facts("delivery_slip")).not.toContain("tách tệp");
    expect(facts("invoice")).toContain("cân nhắc tách tệp");
  });
});
