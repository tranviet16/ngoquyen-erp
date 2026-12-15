/**
 * Bộ khớp với UNC đã ghi từ sổ ngân hàng: liên kết còn đúng như lúc ghi cho "Đã ghi sổ (lô #N)" trước mọi lượt; liên
 * kết bị sửa / không khớp UNC thì UNC đi khớp thường kèm cờ; dòng đã liên kết không gộp với dòng TT-riêng/HĐ-riêng;
 * chiều ngược mang nhãn lô và cờ "nghi trùng". Dữ liệu giả, NCC đánh số.
 */
import { describe, expect, it } from "vitest";
import { bankKeysOf } from "../bank-reconcile/bank-payment-key";
import { bankLinkInputOf, linkIssueOf, type LiveLink } from "../bank-reconcile/bank-payment-link-check";
import type { BankPayable } from "../bank-reconcile/bank-reconcile-types";
import type { DescriptionRule } from "../bank-reconcile/description-rules";
import { payeeKeyOf } from "../bank-reconcile/payee-normalize";
import { explainReverse } from "../bank-reconcile/reconcile-explain";
import type { ErpPayment, PaymentSide, ReconcileInput } from "../bank-reconcile/reconcile-types";
import { recordedReason } from "../bank-reconcile/reconcile-view";
import { EAST, erp, RULES, rowOf, run, SOUTH, unc } from "./bank-reconcile-fixture";

const withPayee = (date: string, amount: number, payee = "Người nhận A", where = "khu đông"): BankPayable =>
  unc(date, amount, where, { payee, objectCode: "DT01" });

/** Liên kết sống của `p` tới dòng sổ `x` (ảnh chụp đúng như lúc ghi). */
function linkOf(p: BankPayable, x: ErpPayment, batchId: number, side: PaymentSide = "both", over: Partial<LiveLink> = {}): LiveLink {
  return {
    id: x.id * 10, batchId, bankKey: bankKeysOf([p]).get(p.row)!, payeeKey: payeeKeyOf(p.payee!), objectCode: "DT01", payeeMappingId: 5,
    supplierId: x.supplierId, projectId: x.projectId, side, amount: p.amount, ledgerTransactionId: x.id,
    ledger: { ledgerType: "material", transactionType: "thanh_toan", partyId: x.supplierId, projectId: x.projectId, tt: x.tt, hd: x.hd },
    ...over,
  };
}

function runLinked(payables: BankPayable[], ledger: ErpPayment[], links: LiveLink[], over: Partial<ReconcileInput> = {}) {
  const keys = bankKeysOf(payables);
  const bankLinks = bankLinkInputOf(payables, keys, links, new Set(ledger.map((x) => x.id)));
  return run(payables, ledger, [], { bankLinks, ...over });
}

describe("liên kết còn hợp lệ", () => {
  it("UNC đã ghi là Đã ghi sổ qua liên kết; dòng sổ đó không khớp cho UNC khác cùng số tiền", () => {
    const written = withPayee("2026-03-10", 7_000_000);
    const twin = withPayee("2026-03-10", 7_000_000, "Người nhận B");
    const x = erp(1, "2026-03-10", EAST, 7_000_000);
    const res = runLinked([written, twin], [x], [linkOf(written, x, 4)]);
    const r = rowOf(res, written);
    expect(r.status).toBe("recorded");
    expect(r.reason).toEqual({ pass: "bank_link", window: 0, matchedBy: "tt" });
    expect(r.batchId).toBe(4);
    expect(r.erp?.ids).toEqual([1]);
    expect(recordedReason(r)).toBe("ghi từ sổ ngân hàng, lô #4");
    expect(rowOf(res, twin).status).toBe("missing");
  });

  it("chỉ HĐ: khớp theo HĐ", () => {
    const p = withPayee("2026-03-10", 7_000_000);
    const x = erp(1, "2026-03-10", EAST, 0, 7_000_000);
    expect(rowOf(runLinked([p], [x], [linkOf(p, x, 4, "hd")]), p).reason?.matchedBy).toBe("hd");
  });

  it("UNC đã ghi rồi bị quy tắc ngoài phạm vi bắt: vẫn Đã ghi sổ ở công trình của dòng đã ghi", () => {
    const p = withPayee("2026-03-10", 7_000_000, "Người nhận A", "phí công ty");
    const x = erp(1, "2026-03-10", SOUTH, 7_000_000);
    const companyCost: DescriptionRule = {
      id: 9, position: 0, anyPhrases: ["phí công ty"], allPhrases: [], excludePhrases: [], outcome: "out_of_scope", label: "Chi phí công ty",
      note: null, projects: [],
    };
    const r = rowOf(runLinked([p], [x], [linkOf(p, x, 4)], { rules: [companyCost, ...RULES] }), p);
    expect(r.status).toBe("recorded");
    expect(r.candidates).toEqual([SOUTH]);
  });
});

describe("liên kết không dùng được", () => {
  it("dòng sổ bị sửa số tiền / NCC / loại: không dùng liên kết, UNC đi khớp thường, cờ edited", () => {
    const p = withPayee("2026-03-10", 7_000_000);
    const x = erp(1, "2026-03-10", EAST, 7_000_000);
    expect(linkIssueOf(linkOf(p, x, 4, "both", { ledger: { ...linkOf(p, x, 4).ledger, tt: 6_000_000 } }), p, true)).toBe("edited");
    expect(linkIssueOf(linkOf(p, x, 4, "both", { ledger: { ...linkOf(p, x, 4).ledger, partyId: 2 } }), p, true)).toBe("edited");
    expect(linkIssueOf(linkOf(p, x, 4, "both", { ledger: { ...linkOf(p, x, 4).ledger, transactionType: "lay_hang" } }), p, true)).toBe("edited");
    expect(linkIssueOf(linkOf(p, x, 4), p, false)).toBe("edited");
    expect(linkIssueOf(linkOf(p, x, 4), p, true)).toBeNull();

    const edited = erp(1, "2026-03-10", EAST, 6_000_000);
    const res = runLinked([p], [edited], [linkOf(p, edited, 4, "both", { amount: 7_000_000 })]);
    const r = rowOf(res, p);
    expect(r.status).toBe("missing");
    expect(r.linkIssue).toBe("edited");
    expect(r.batchId).toBeNull();
  });

  it("người nhận trong tệp khác ảnh chụp: cờ mismatch", () => {
    const p = withPayee("2026-03-10", 7_000_000);
    const x = erp(1, "2026-03-10", EAST, 7_000_000);
    const r = rowOf(runLinked([p], [x], [linkOf(p, x, 4, "both", { payeeKey: payeeKeyOf("Người nhận khác") })]), p);
    expect(r.linkIssue).toBe("mismatch");
    expect(r.reason?.pass).toBe("one_to_one");
    expect(recordedReason(r)).toContain("không dùng liên kết");
  });

  it("dòng ghi chỉ TT cùng NCC × công trình × ngày với dòng chỉ HĐ đã khớp UNC khác: không gộp, UNC kia vẫn Đã ghi sổ", () => {
    const written = withPayee("2026-03-10", 7_000_000);
    const other = withPayee("2026-03-10", 4_100_000, "Người nhận B");
    const linked = erp(1, "2026-03-10", EAST, 7_000_000, 0);
    const manual = erp(2, "2026-03-10", EAST, 0, 4_100_000);
    const res = runLinked([written, other], [linked, manual], [linkOf(written, linked, 4, "tt")]);
    expect(rowOf(res, written).reason?.pass).toBe("bank_link");
    expect(rowOf(res, other).status).toBe("recorded");
    expect(rowOf(res, other).erp?.ids).toEqual([2]);
  });

  it("diễn giải trong tệp đã đổi (khóa trôi): khớp lượt thường với dòng đã ghi, mang nhãn lô", () => {
    const original = withPayee("2026-03-10", 7_000_000);
    const reworded = { ...original, desc: `${original.desc} (sửa)` };
    const x = erp(1, "2026-03-10", EAST, 7_000_000);
    const res = runLinked([reworded], [x], [linkOf(original, x, 4)]);
    const r = rowOf(res, reworded);
    expect(r.status).toBe("recorded");
    expect(r.reason?.pass).toBe("one_to_one");
    expect(r.matchedBatchId).toBe(4);
    expect(recordedReason(r)).toContain("khớp dòng ghi từ sổ ngân hàng, lô #4 (diễn giải hoặc người nhận trong tệp đã đổi)");
  });
});

describe("chiều ngược", () => {
  const written = withPayee("2026-03-10", 7_000_000);
  const linked = erp(1, "2026-03-10", EAST, 7_000_000);

  it("dòng nhập tay cùng NCC, cùng số tiền, lệch 4 ngày: nghi trùng với lô; lệch 11 ngày hay khác NCC thì không", () => {
    const near = erp(2, "2026-03-14", SOUTH, 7_000_000, 0);
    const far = erp(3, "2026-03-21", EAST, 7_000_000);
    const otherSupplier = erp(4, "2026-03-12", EAST, 7_000_000, 7_000_000, 2);
    const res = runLinked([written], [linked, near, far, otherSupplier], [linkOf(written, linked, 4)]);
    const byId = new Map(res.reverse.map((it) => [it.ids[0], it]));
    expect(byId.get(2)?.suspectBatchId).toBe(4);
    expect(explainReverse(byId.get(2)!)).toContain("Nghi trùng với lô #4");
    expect(byId.get(3)?.suspectBatchId).toBeNull();
    expect(byId.get(4)?.suspectBatchId).toBeNull();
    expect(byId.has(1)).toBe(false);
  });

  it("dòng ghi từ sổ ngân hàng mà tệp không có UNC đó: nhãn lô", () => {
    const res = runLinked([], [linked], [linkOf(written, linked, 4)]);
    expect(res.reverse).toHaveLength(1);
    expect(res.reverse[0].bankBatch).toEqual({ batchId: 4, uncInFile: false });
    expect(explainReverse(res.reverse[0])).toBe("Ghi từ sổ ngân hàng, lô #4 — tệp này không có UNC đó");
  });
});
