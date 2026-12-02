/** Xếp hạng hồ sơ hợp đồng cho bản scan: đối tác khớp trước, rồi số hợp đồng, rồi ngày ký; không dấu hiệu thì không đề xuất. */
import { describe, expect, it } from "vitest";
import { contractScore, rankContracts, type ContractLite, type ContractSignals } from "../contract-rank";

const c = (over: Partial<ContractLite> & { id: number }): ContractLite => ({
  docName: `HĐ ${over.id}`, docType: "contract", supplierId: null, contractorId: null, partyKind: null, partyName: null, signedDate: null, ...over,
});

const signals = (over: Partial<ContractSignals> = {}): ContractSignals => ({
  counterparty: { role: "supplier", id: 7 }, printedName: "Xi măng Phương Minh", documentNumber: "12/2026/HĐKT", documentDate: "2026-11-30", ...over,
});

describe("rankContracts", () => {
  it("NCC đã xác nhận khớp đứng trước số hợp đồng khớp, số khớp đứng trước ngày khớp", () => {
    const list = [
      c({ id: 1, signedDate: "2026-11-30" }),
      c({ id: 2, docName: "Hợp đồng 12/2026/HĐKT cung cấp xi măng" }),
      c({ id: 3, supplierId: 7 }),
      c({ id: 4, docName: "Hợp đồng khác" }),
    ];
    expect(rankContracts(list, signals()).map((x) => x.id)).toEqual([3, 2, 1]);
  });

  it("đội: khớp theo đội đã xác nhận; tên đối tác in trên giấy khớp khi chưa có mã (bỏ dấu, hoa thường)", () => {
    expect(contractScore(c({ id: 1, contractorId: 9 }), signals({ counterparty: { role: "contractor", id: 9 } }))).toBeGreaterThanOrEqual(100);
    expect(contractScore(c({ id: 2, partyName: "XI MANG PHUONG MINH" }), signals({ counterparty: { role: "supplier", id: null } }))).toBe(45);
  });

  it("chủ đầu tư: hồ sơ có đối tác CĐT khớp", () => {
    const list = [c({ id: 1, partyKind: "cdt" }), c({ id: 2, partyKind: "ncc", supplierId: 7 })];
    expect(rankContracts(list, signals({ counterparty: { role: "owner", id: null }, documentNumber: null, documentDate: null, printedName: null })).map((x) => x.id)).toEqual([1]);
  });

  it("không dấu hiệu nào → không đề xuất; số quá ngắn không tính", () => {
    expect(rankContracts([c({ id: 1, docName: "HĐ 12" })], signals({ counterparty: { role: "none", id: null }, printedName: null, documentNumber: "12", documentDate: null }))).toEqual([]);
  });

  it("cùng điểm: hồ sơ ký gần đây trước", () => {
    const list = [c({ id: 1, supplierId: 7, signedDate: "2025-01-01" }), c({ id: 2, supplierId: 7, signedDate: "2026-06-01" })];
    expect(rankContracts(list, signals({ documentNumber: null, documentDate: null })).map((x) => x.id)).toEqual([2, 1]);
  });
});
