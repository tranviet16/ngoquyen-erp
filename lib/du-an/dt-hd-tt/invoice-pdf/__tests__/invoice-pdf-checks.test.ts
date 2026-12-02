import { describe, expect, it } from "vitest";
import { draftFromExtraction } from "../draft-from-extraction";
import type { InvoiceDraft } from "../draft-types";
import type { InvoiceExtraction } from "../extraction-schema";
import { arithmeticIssues } from "../invoice-arithmetic-checks";
import type { ReviewFacts } from "../invoice-db-checks";
import { runChecks, unresolvedIssues, type ReviewChoice } from "../invoice-pdf-checks";
import { extraction, facts, line } from "./invoice-fixture";

const GOOD_CHOICE: ReviewChoice = { supplierId: 1, confirmedKind: "goc", retypedGrandTotal: 1_650_000, reviewedConfirmed: true, attachTaxCode: false };

function check(opts: { ext?: InvoiceExtraction; edit?: (d: InvoiceDraft) => void; choice?: Partial<ReviewChoice>; facts?: Partial<ReviewFacts> } = {}) {
  const ext = opts.ext ?? extraction();
  const build = draftFromExtraction(ext);
  const draft = structuredClone(build.draft);
  opts.edit?.(draft);
  return runChecks({ extraction: ext, build, draft, choice: { ...GOOD_CHOICE, ...opts.choice }, facts: facts(opts.facts) });
}

const codes = (issues: ReturnType<typeof check>, level?: string) => issues.filter((i) => !level || i.level === level).map((i) => i.code);

/** Bản nháp tối giản để kiểm biên dung sai. */
function draft(over: Partial<InvoiceDraft>): InvoiceDraft {
  return { ...draftFromExtraction(extraction()).draft, ...over };
}
const L = (amount: number, over: Partial<InvoiceDraft["lines"][number]> = {}) => ({
  srcIndex: null, itemName: "X", unit: "", qty: null, unitPrice: null, amount, vatRate: { kind: "pct" as const, pct: 10 }, vatAmount: null, lineKind: "hang_hoa" as const, ...over,
});

describe("hóa đơn hợp lệ", () => {
  it("không có mục chặn, không cần xác nhận", () => {
    expect(check()).toEqual([]);
  });
});

describe("biên dung sai (đúng biên qua, vượt 0,01 trượt)", () => {
  it("K6: |SL × ĐG − thành tiền| ≤ max(1, 0,5 × |SL|)", () => {
    const ok = draft({ lines: [L(1001, { qty: 4, unitPrice: 250 })], subtotal: 1001, vatTotal: 100, grandTotal: 1101 }); // lệch 1 = max(1, 2)? → 2
    expect(arithmeticIssues(ok).filter((i) => i.code === "K6")).toEqual([]);
    const edge = draft({ lines: [L(1002, { qty: 4, unitPrice: 250 })], subtotal: 1002, vatTotal: 100, grandTotal: 1102 });
    expect(arithmeticIssues(edge).filter((i) => i.code === "K6")).toEqual([]);
    const over = draft({ lines: [L(1002.01, { qty: 4, unitPrice: 250 })], subtotal: 1002.01, vatTotal: 100, grandTotal: 1102.01 });
    expect(codes(arithmeticIssues(over))).toContain("K6");
  });

  it("K7: |Σ thành tiền − Cộng tiền hàng| ≤ 1", () => {
    expect(codes(arithmeticIssues(draft({ lines: [L(1000)], subtotal: 1001, vatTotal: 100, grandTotal: 1101 })))).not.toContain("K7");
    expect(codes(arithmeticIssues(draft({ lines: [L(1000)], subtotal: 1001.01, vatTotal: 100, grandTotal: 1101.01 })))).toContain("K7");
  });

  it("K8 một thuế suất: ≤ max(1, 0,5 × số dòng)", () => {
    const lines = [L(1000), L(1000), L(1000), L(1000)]; // 4 dòng → dung sai 2
    expect(codes(arithmeticIssues(draft({ lines, subtotal: 4000, vatTotal: 402, grandTotal: 4402 })))).not.toContain("K8");
    expect(codes(arithmeticIssues(draft({ lines, subtotal: 4000, vatTotal: 402.01, grandTotal: 4402.01 })))).toContain("K8");
  });

  it("K8 bảng tổng hợp: tổng bảng = Tiền thuế ± 1", () => {
    const lines = [L(1000, { vatRate: { kind: "pct", pct: 8 } }), L(2000)];
    const rows = [
      { srcIndex: 0, rate: { kind: "pct" as const, pct: 8 }, taxable: 1000, vat: 80 },
      { srcIndex: 1, rate: { kind: "pct" as const, pct: 10 }, taxable: 2000, vat: 200 },
    ];
    expect(codes(arithmeticIssues(draft({ lines, vatBreakdown: rows, subtotal: 3000, vatTotal: 281, grandTotal: 3281 })))).not.toContain("K8");
    expect(codes(arithmeticIssues(draft({ lines, vatBreakdown: rows, subtotal: 3000, vatTotal: 281.01, grandTotal: 3281.01 })))).toContain("K8");
    const missing = [rows[0]];
    expect(codes(arithmeticIssues(draft({ lines, vatBreakdown: missing, subtotal: 3000, vatTotal: 80, grandTotal: 3080 })))).toContain("K8");
  });

  it("K8 KCT không có thuế", () => {
    const lines = [L(1000, { vatRate: { kind: "exempt", label: "KCT" } })];
    expect(arithmeticIssues(draft({ lines, subtotal: 1000, vatTotal: 0, grandTotal: 1000 }))).toEqual([]);
  });

  it("K9: |Cộng tiền hàng + Tiền thuế − Tổng| ≤ 1", () => {
    expect(codes(arithmeticIssues(draft({ lines: [L(1000)], subtotal: 1000, vatTotal: 100, grandTotal: 1101 })))).not.toContain("K9");
    expect(codes(arithmeticIssues(draft({ lines: [L(1000)], subtotal: 1000, vatTotal: 100, grandTotal: 1101.01 })))).toContain("K9");
  });
});

describe("các phép kiểm tài liệu và người duyệt", () => {
  it("K1: không phải hóa đơn / nhiều hóa đơn", () => {
    expect(codes(check({ ext: extraction({ invoiceCount: 2 }) }), "block")).toContain("K1");
    expect(codes(check({ ext: extraction({ isInvoice: false }) }), "block")).toContain("K1");
  });

  it("K2: ngoại tệ chặn; không ghi tiền tệ → xác nhận; chi phí khác chặn", () => {
    expect(codes(check({ ext: extraction({ currency: "USD" }) }), "block")).toContain("K2");
    expect(codes(check({ ext: extraction({ currency: null }) }), "confirm")).toEqual(["K2"]);
    expect(codes(check({ ext: extraction({ otherChargesText: "50.000" }) }), "block")).toContain("K2");
    expect(codes(check({ ext: extraction({ otherChargesText: "0" }) }))).toEqual([]);
  });

  it("K3: ô AI không đọc ra phải gõ lại; ngày tương lai chặn", () => {
    const ext = extraction({ lines: [line({ qtyText: "hai" }), line({ itemName: "Cát", amountText: "500.000", qtyText: null, unitPriceText: null })] });
    expect(codes(check({ ext }), "block")).toContain("K3");
    expect(codes(check({ ext, edit: (d) => { d.lines[0].qty = 2; } }), "block")).not.toContain("K3");
    expect(codes(check({ edit: (d) => { d.invoiceDate = "2026-04-02"; } }), "block")).toContain("K3");
  });

  it("K4: MST / ký hiệu / số sai dạng chặn; năm ký hiệu lệch chỉ cảnh báo", () => {
    expect(codes(check({ edit: (d) => { d.sellerTaxCode = "123"; } }), "block")).toContain("K4");
    expect(codes(check({ edit: (d) => { d.symbol = "XYZ"; } }), "block")).toContain("K4");
    expect(codes(check({ edit: (d) => { d.invoiceNo = "000"; } }), "block")).toContain("K4");
    expect(codes(check({ edit: (d) => { d.symbol = "1C25TAA"; } }), "warn")).toEqual(["K4"]);
  });

  it("K5: không có dòng / dòng thiếu tên", () => {
    expect(codes(check({ edit: (d) => { d.lines = []; } }), "block")).toContain("K5");
    expect(codes(check({ edit: (d) => { d.lines[0].itemName = " "; } }), "block")).toContain("K5");
  });

  it("K16: gõ lại tổng phải khớp đúng; tick bắt buộc; chưa chọn loại", () => {
    expect(codes(check({ choice: { retypedGrandTotal: 1_650_001 } }), "block")).toEqual(["K16"]);
    expect(codes(check({ choice: { retypedGrandTotal: null } }), "block")).toEqual(["K16"]);
    expect(codes(check({ choice: { reviewedConfirmed: false } }), "block")).toEqual(["K16"]);
    expect(codes(check({ choice: { confirmedKind: null } }), "block")).toEqual(["K16"]);
  });

  it("K17: dòng ghi chú bị bỏ và chỗ AI không chắc cần xác nhận", () => {
    const ext = extraction({ uncertain: ["Số tiền bằng chữ mờ"], lines: [...extraction().lines, line({ lineKind: "ghi_chu", amountText: null })] });
    expect(codes(check({ ext }), "confirm")).toEqual(["K17", "K17"]);
  });

  it("K18: sửa tổng in phát sinh mã xác nhận gắn cả giá trị cũ và mới", () => {
    const issues = check({
      edit: (d) => { d.lines[1].amount = 500_001; d.subtotal = 1_500_001; d.grandTotal = 1_650_001; },
      choice: { retypedGrandTotal: 1_650_001 },
    });
    const k18 = issues.filter((i) => i.code === "K18");
    expect(k18.map((i) => i.ackCode)).toEqual(["K18:subtotal:1500000:1500001", "K18:grandTotal:1650000:1650001"]);
    expect(unresolvedIssues(issues, ["K18:subtotal:1500000:1500001"]).map((i) => i.code)).toEqual(["K18"]);
    expect(unresolvedIssues(issues, k18.map((i) => i.ackCode!))).toEqual([]);
  });

  it("K20: hóa đơn cũ hơn 12 tháng chỉ cảnh báo", () => {
    expect(codes(check({ facts: { today: "2027-04-01" } }), "warn")).toEqual(["K20"]);
  });
});

describe("các phép kiểm dữ liệu DB", () => {
  it("K10: chưa chọn NCC; NCC đã khớp chỉ admin đổi", () => {
    expect(codes(check({ choice: { supplierId: null } }), "block")).toEqual(["K10"]);
    expect(codes(check({ choice: { supplierId: 2 } }), "block")).toEqual(["K10"]);
    expect(codes(check({ choice: { supplierId: 2 }, facts: { isAdmin: true } }), "block")).toEqual([]);
  });

  it("K11: đã ghi ở nơi khác chặn", () => {
    expect(codes(check({ facts: { committedDuplicate: { canRead: false } } }), "block")).toEqual(["K11"]);
  });

  it("K12, K19: cần xác nhận", () => {
    expect(codes(check({ facts: { sameNumberLineCount: 2 } }), "confirm")).toEqual(["K12"]);
    expect(codes(check({ facts: { projectHasBookLines: false } }), "confirm")).toEqual(["K19"]);
  });

  it("K13: NCC có MST khác (kể cả chi nhánh) cần xác nhận", () => {
    const issues = check({ facts: { isAdmin: true, suppliers: [{ id: 1, name: "NCC 1", taxCode: "0100000009" }] } });
    expect(issues.find((i) => i.code === "K13")?.ackCode).toBe("K13:1:0100000009:0100000001");
    const branch = check({ edit: (d) => { d.sellerTaxCode = "0100000001-002"; } });
    expect(codes(branch, "confirm")).toEqual(["K13", "K18"]); // MST sửa so với AI cũng phải xác nhận
    const override = check({ choice: { supplierId: 2 }, facts: { isAdmin: true } });
    expect(override.filter((i) => i.code === "K13").map((i) => i.ackCode)).toEqual(["K13:2:override:1"]);
  });

  it("H1: hóa đơn viết dấu phẩy ngăn nghìn, tiền dưới 1 triệu — gõ lại tổng theo số thật mới qua", () => {
    const ext = extraction({
      lines: [line({ qtyText: "2", unitPriceText: "125,000", amountText: "250,000" })],
      subtotalText: "250,000", vatTotalText: "25,000", grandTotalText: "275,000",
    });
    expect(codes(check({ ext, choice: { retypedGrandTotal: 275_000 } }), "block")).toEqual([]);
    expect(codes(check({ ext, choice: { retypedGrandTotal: 275 } }), "block")).toEqual(["K16"]);
  });

  it("K8: VAT in trên dòng phải khớp thành tiền × thuế suất của dòng", () => {
    const ext = extraction({
      lines: [
        line({ amountText: "1.000.000", vatAmountText: "100.000" }),
        line({ itemName: "Cát", qtyText: "2", unitPriceText: "250.000", amountText: "500.000", vatAmountText: "200.000" }),
      ],
      vatTotalText: "150.000",
    });
    expect(codes(check({ ext }), "block")).toContain("K8");
  });

  it("K18: sửa MST / ký hiệu / số so với AI phải xác nhận; chỉ đổi cách viết thì không", () => {
    const edited = check({ edit: (d) => { d.invoiceNo = "124"; } });
    expect(edited.find((i) => i.code === "K18")?.ackCode).toBe("K18:invoiceNo:123:124");
    expect(codes(check({ edit: (d) => { d.symbol = "1C26TAA"; d.sellerTaxCode = "0100-000-001"; d.invoiceNo = "123"; } }), "confirm")).toEqual([]);
  });

  it("K2: mọi cách viết VND đều nhận; ngoại tệ chặn; chữ lạ cần xác nhận", () => {
    for (const currency of ["Việt Nam đồng", "VND - Đồng Việt Nam", "VNĐ (Việt Nam đồng)", "đ"]) {
      expect(codes(check({ ext: extraction({ currency }) })), currency).toEqual([]);
    }
    expect(codes(check({ ext: extraction({ currency: "US Dollar (USD)" }) }), "block")).toEqual(["K2"]);
    expect(codes(check({ ext: extraction({ currency: "tiền" }) }), "confirm")).toEqual(["K2"]);
  });

  it("K15: hóa đơn thay thế khi bản gốc còn trong sổ chặn, không thấy bản gốc thì xác nhận", () => {
    expect(codes(check({ choice: { confirmedKind: "thay_the" }, facts: { replacedOriginalInBook: true } }), "block")).toEqual(["K15"]);
    expect(codes(check({ choice: { confirmedKind: "thay_the" }, facts: { replacedOriginalInBook: false } }), "confirm")).toEqual(["K15"]);
  });

  it("lưu MST: chỉ admin, NCC chưa có MST, không NCC nào khác giữ MST", () => {
    const none = { suppliers: [{ id: 2, name: "NCC 2", taxCode: null }, { id: 3, name: "NCC 3", taxCode: "0300000003" }] };
    expect(codes(check({ choice: { supplierId: 2, attachTaxCode: true }, facts: none }), "block")).toEqual(["K10"]);
    expect(check({ choice: { supplierId: 2, attachTaxCode: true }, facts: { ...none, isAdmin: true } })).toEqual([]);
    expect(codes(check({ choice: { supplierId: 3, attachTaxCode: true }, facts: { ...none, isAdmin: true } }), "block")).toEqual(["K10"]);
    expect(codes(check({ choice: { supplierId: 2, attachTaxCode: true }, facts: { isAdmin: true } }), "block")).toEqual(["K10"]);
  });
});
