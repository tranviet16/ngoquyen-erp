import { describe, expect, it } from "vitest";
import { diffAgainstExtraction, draftFromExtraction, suggestKind } from "../draft-from-extraction";
import { allocateVat, toLedgerLineInputs } from "../draft-to-ledger-lines";
import type { InvoiceDraft } from "../draft-types";
import { commitPayloadSchema } from "../commit-payload-schema";
import { extraction, line } from "./invoice-fixture";

const ctx = { projectId: 7, supplierId: 9, confirmedKind: "goc" as const, referenced: null };

describe("draftFromExtraction", () => {
  it("parse số kiểu Việt Nam, giữ số HĐ như in", () => {
    const b = draftFromExtraction(extraction());
    expect(b.style).toBe("vn");
    expect(b.usedAltStyle).toBe(false);
    expect(b.invalid).toEqual([]);
    expect(b.draft).toMatchObject({ invoiceNo: "00000123", invoiceDate: "2026-03-15", subtotal: 1_500_000, vatTotal: 150_000, grandTotal: 1_650_000 });
    expect(b.draft.lines[1]).toMatchObject({ srcIndex: 1, qty: 2, unitPrice: 250_000, amount: 500_000, vatRate: { kind: "pct", pct: 10 } });
  });

  it("số viết kiểu Anh: kiểu Việt trượt, kiểu Anh qua hết → dùng kiểu Anh và cảnh báo", () => {
    const b = draftFromExtraction(extraction({
      lines: [line({ qtyText: "1.5", unitPriceText: "1,000,000", amountText: "1,500,000" })],
      subtotalText: "1,500,000", vatTotalText: "150,000", grandTotalText: "1,650,000",
    }));
    expect(b.usedAltStyle).toBe(true);
    expect(b.draft.lines[0]).toMatchObject({ qty: 1.5, amount: 1_500_000 });
  });

  it("dấu phẩy ngăn nghìn, mọi số tiền dưới 1 triệu: không đọc thành nhỏ đi 1000 lần", () => {
    const b = draftFromExtraction(extraction({
      lines: [line({ qtyText: "2", unitPriceText: "125,000", amountText: "250,000" })],
      subtotalText: "250,000", vatTotalText: "25,000", grandTotalText: "275,000",
    }));
    expect(b.usedAltStyle).toBe(true);
    expect(b.draft).toMatchObject({ subtotal: 250_000, vatTotal: 25_000, grandTotal: 275_000 });
    expect(b.draft.lines[0]).toMatchObject({ unitPrice: 125_000, amount: 250_000 });
  });

  it("tài liệu lẫn hai kiểu viết số: ô tiền mơ hồ để trống, bắt gõ lại", () => {
    const b = draftFromExtraction(extraction({
      lines: [line({ qtyText: "1,5", unitPriceText: "100,000", amountText: "150,000" })],
      subtotalText: "150,000", vatTotalText: "15,000", grandTotalText: "165,000",
    }));
    expect(b.usedAltStyle).toBe(false);
    expect(b.draft.grandTotal).toBeNull();
    expect(b.invalid.map((f) => f.field)).toEqual(expect.arrayContaining(["amount", "unitPrice", "grandTotal"]));
  });

  it("chữ không đọc ra số → ô trống và ghi lại để bắt gõ lại", () => {
    const b = draftFromExtraction(extraction({ lines: [line({ qtyText: "hai" })] }));
    expect(b.draft.lines[0].qty).toBeNull();
    expect(b.invalid).toContainEqual({ scope: "line", srcIndex: 0, field: "qty", text: "hai" });
  });

  it("bỏ dòng ghi chú; chiết khấu in số dương đổi thành âm", () => {
    const b = draftFromExtraction(extraction({
      lines: [
        line({ qtyText: "2", unitPriceText: "500.000", amountText: "1.000.000" }),
        line({ itemName: "Chiết khấu thương mại", qtyText: null, unitPriceText: null, amountText: "100.000", lineKind: "chiet_khau" }),
        line({ itemName: "Hàng giao theo HĐ số 5", qtyText: null, unitPriceText: null, amountText: null, vatRateText: null, lineKind: "ghi_chu" }),
      ],
    }));
    expect(b.droppedNoteLines).toBe(1);
    expect(b.flippedDiscounts).toBe(1);
    expect(b.draft.lines.map((l) => l.amount)).toEqual([1_000_000, -100_000]);
    expect(b.draft.lines.map((l) => l.srcIndex)).toEqual([0, 1]);
  });

  it("loại hóa đơn điền sẵn theo nhãn AI", () => {
    expect(suggestKind({ invoiceNature: "dieu_chinh", adjustDirection: "giam" })).toBe("dieu_chinh_giam");
    expect(suggestKind({ invoiceNature: "dieu_chinh", adjustDirection: "thong_tin" })).toBeNull();
    expect(suggestKind({ invoiceNature: "thay_the", adjustDirection: null })).toBe("thay_the");
  });
});

describe("diffAgainstExtraction", () => {
  it("ghi lại ô sửa, dòng thêm, dòng xóa; không phụ thuộc thứ tự khóa", () => {
    const ai = draftFromExtraction(extraction()).draft;
    const reviewer: InvoiceDraft = structuredClone(ai);
    reviewer.subtotal = 1_500_001;
    reviewer.lines[0].vatRate = { pct: 10, kind: "pct" } as never; // khóa khác thứ tự — không tính là sửa
    reviewer.lines.splice(1, 1);
    reviewer.lines.push({ ...ai.lines[1], srcIndex: null });
    const paths = diffAgainstExtraction(reviewer, ai).map((o) => o.path);
    expect(paths).toEqual(["subtotal", "lines[+1]", "lines[1]"]);
  });
});

describe("allocateVat", () => {
  const draft = (over: Partial<InvoiceDraft>): InvoiceDraft => ({ ...draftFromExtraction(extraction()).draft, ...over });

  it("phần chênh làm tròn dồn vào dòng lớn nhất để tổng VAT bằng số in", () => {
    const d = draft({
      lines: [
        { srcIndex: 0, itemName: "A", unit: "", qty: null, unitPrice: null, amount: 105, vatRate: { kind: "pct", pct: 10 }, vatAmount: null, lineKind: "hang_hoa" },
        { srcIndex: 1, itemName: "B", unit: "", qty: null, unitPrice: null, amount: 1005, vatRate: { kind: "pct", pct: 10 }, vatAmount: null, lineKind: "hang_hoa" },
        { srcIndex: 2, itemName: "C", unit: "", qty: null, unitPrice: null, amount: 15, vatRate: { kind: "pct", pct: 10 }, vatAmount: null, lineKind: "hang_hoa" },
      ],
      vatTotal: 112,
    });
    const vat = allocateVat(d);
    expect(vat).toEqual([11, 99, 2]); // 11 + 101 + 2 = 114 → dồn −2 vào dòng 1 005
    expect(vat.reduce((a, b) => a + b, 0)).toBe(112);
  });

  it("nhiều thuế suất có bảng tổng hợp; KCT không có VAT", () => {
    const d = draft({
      lines: [
        { srcIndex: 0, itemName: "A", unit: "", qty: null, unitPrice: null, amount: 1001, vatRate: { kind: "pct", pct: 8 }, vatAmount: null, lineKind: "hang_hoa" },
        { srcIndex: 1, itemName: "B", unit: "", qty: null, unitPrice: null, amount: 2000, vatRate: { kind: "pct", pct: 10 }, vatAmount: null, lineKind: "hang_hoa" },
        { srcIndex: 2, itemName: "C", unit: "", qty: null, unitPrice: null, amount: 500, vatRate: { kind: "exempt", label: "KCT" }, vatAmount: null, lineKind: "hang_hoa" },
      ],
      vatBreakdown: [
        { srcIndex: 0, rate: { kind: "pct", pct: 8 }, taxable: 1001, vat: 81 },
        { srcIndex: 1, rate: { kind: "pct", pct: 10 }, taxable: 2000, vat: 200 },
      ],
      vatTotal: 281,
    });
    expect(allocateVat(d)).toEqual([81, 200, 0]);
  });

  it("dùng VAT in trên dòng khi có", () => {
    const d = draft({
      lines: [{ srcIndex: 0, itemName: "A", unit: "", qty: null, unitPrice: null, amount: 1000, vatRate: { kind: "pct", pct: 10 }, vatAmount: 100, lineKind: "hang_hoa" }],
      vatTotal: 100,
    });
    expect(allocateVat(d)).toEqual([100]);
  });
});

describe("toLedgerLineInputs", () => {
  it("dòng sổ: server gắn công trình / NCC, tiền và VAT tường minh, VAT % dạng tỷ lệ", () => {
    const rows = toLedgerLineInputs(draftFromExtraction(extraction()).draft, ctx);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      projectId: 7, supplierId: 9, invoiceNo: "00000123", invoiceDate: "2026-03-15", itemName: "Xi măng PCB40", unit: "tấn",
      qty: 2, unitPrice: 500_000, amountVnd: 1_000_000, vatPct: 0.1, vatVnd: 100_000, note: null,
    });
  });

  it("điều chỉnh giảm: đổi dấu SL, thành tiền, VAT; đơn giá giữ dương; ghi chú nêu hóa đơn gốc", () => {
    const d = draftFromExtraction(extraction()).draft;
    const rows = toLedgerLineInputs(d, {
      ...ctx, confirmedKind: "dieu_chinh_giam",
      referenced: { formNo: "1", symbol: "C26TAA", number: "00000100", dateText: "01/03/2026" },
    });
    expect(rows[0]).toMatchObject({ qty: -2, unitPrice: 500_000, amountVnd: -1_000_000, vatVnd: -100_000 });
    expect(rows[0].note).toBe("Điều chỉnh giảm cho HĐ ký hiệu 1C26TAA số 00000100 ngày 01/03/2026");
  });

  it("điều chỉnh giảm đã in số âm: giữ nguyên dấu", () => {
    const d = draftFromExtraction(extraction({
      lines: [line({ qtyText: "-2", amountText: "-1.000.000" })],
      subtotalText: "-1.000.000", vatTotalText: "-100.000", grandTotalText: "-1.100.000",
    })).draft;
    const rows = toLedgerLineInputs(d, { ...ctx, confirmedKind: "dieu_chinh_giam" });
    expect(rows[0]).toMatchObject({ qty: -2, amountVnd: -1_000_000, vatVnd: -100_000 });
  });
});

describe("commitPayloadSchema", () => {
  const draft = draftFromExtraction(extraction()).draft;
  const payload = { supplierId: 1, confirmedKind: "goc", draft, retypedGrandTotal: 1_650_000, reviewedConfirmed: true, attachTaxCode: false, acks: [] };

  it("nhận payload hợp lệ", () => {
    expect(commitPayloadSchema.safeParse(payload).success).toBe(true);
  });

  it("từ chối dòng có projectId / supplierId (server tự gắn)", () => {
    const forged = { ...payload, draft: { ...draft, lines: [{ ...draft.lines[0], projectId: 99 }] } };
    expect(commitPayloadSchema.safeParse(forged).success).toBe(false);
    const forged2 = { ...payload, draft: { ...draft, lines: [{ ...draft.lines[0], supplierId: 99 }] } };
    expect(commitPayloadSchema.safeParse(forged2).success).toBe(false);
    expect(commitPayloadSchema.safeParse({ ...payload, projectId: 99 }).success).toBe(false);
  });
});
