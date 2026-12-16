/**
 * Bảng "Mã đối tượng → NCC": mã của một NCC chọn một lần cho cả mã, mã dùng chung chọn theo từng người nhận; gợi ý theo
 * mã chỉ lan giữa các cách viết của cùng một công ty, không bao giờ sang công ty khác dùng chung mã. Tên, mã và số
 * tiền bịa.
 */
import { describe, expect, it } from "vitest";
import { codeSupplierRowsOf } from "../bank-reconcile/code-supplier-rows";
import { suggestSupplier } from "../bank-reconcile/name-similarity";
import { payeesOf } from "../bank-reconcile/payee-normalize";
import type { BankPayable } from "../bank-reconcile/bank-reconcile-types";
import { unc } from "./bank-reconcile-fixture";

const SUPPLIERS = [{ id: 1, name: "Công ty TNHH Hương Sơn" }, { id: 2, name: "Công ty CP Hoàng Kim Cương" }, { id: 3, name: "Cửa hàng Mai Hạ" }];
const pay = (code: string | null, payee: string | null, amount: number) => unc("2026-03-02", amount, "", { payee, objectCode: code });

function build(payables: BankPayable[], saved: [string, number | null][] = []) {
  const map = new Map(saved);
  const suggestions = new Map(payeesOf(payables).filter((p) => !map.has(p.key)).map((p) => [p.key, suggestSupplier(p.label, SUPPLIERS)]));
  return codeSupplierRowsOf(payables, map, suggestions);
}
const view = (r: ReturnType<typeof build>) => r.rows.map((x) => [x.code, x.single, x.payeeCount, x.payees.length, x.count, x.amount]);

describe("mã của một NCC và mã dùng chung", () => {
  it("nhiều cách viết của một công ty dưới một mã: một dòng chọn chung; nhiều công ty dưới một mã: theo từng người nhận", () => {
    const res = build([
      pay("HUONGSON", "Công ty TNHH Hương Sơn", 1_000_000), pay("huongson", "Cty TNHH Huong Son", 2_000_000),
      pay("SAOMAI", "Công ty TNHH Hương Sơn", 4_000_000), pay("SAOMAI", "Công ty CP Hoàng Kim Cương", 5_000_000), pay("SAOMAI", "Nguyễn Văn Tèo", 500_000),
      pay(null, "Cửa hàng Mai Hạ", 700_000), unc("2026-03-02", 300_000, "", { payee: null, objectCode: null }),
    ]);
    expect(view(res)).toEqual([["HUONGSON", true, 1, 2, 2, 3_000_000], ["SAOMAI", false, 3, 3, 3, 9_500_000], [null, false, 1, 1, 1, 700_000]]);
    expect(Object.values(res.prefills).map((p) => p.supplierId)).toEqual([2, 1, 1, 3, null]);
  });

  it("một công ty nhưng hai NCC đã gán khác nhau: không gộp, để chủ chọn từng cách viết", () => {
    const rows = [pay("HUONGSON", "Công ty TNHH Hương Sơn", 2_000_000), pay("HUONGSON", "Cty TNHH Huong Son", 1_000_000)];
    expect(build(rows, [["công ty tnhh hương sơn", 1], ["cty tnhh huong son", 3]]).rows[0].single).toBe(false);
    expect(build(rows, [["công ty tnhh hương sơn", 1], ["cty tnhh huong son", null]]).rows[0].single).toBe(false);
  });

  it("một công ty chiếm gần hết tiền của mã, hay hai tên chỉ khác dấu: vẫn là mã dùng chung, không có ô chọn cho cả mã", () => {
    const res = build([
      pay("HKC", "Công ty CP Hoàng Kim Cương", 9_000_000), pay("HKC", "Công ty TNHH Bình Minh Xanh", 1_000_000),
      pay("HT", "Công ty TNHH Hưng Mộc Lan", 3_000_000), pay("HT", "Công ty TNHH Hùng Mộc Lan", 2_000_000), pay("HT", "Cty TNHH Hung Moc Lan", 1_000_000),
    ]);
    expect(view(res)).toEqual([["HKC", false, 2, 2, 2, 10_000_000], ["HT", false, 2, 3, 3, 6_000_000]]);
    expect(res.prefills["công ty tnhh bình minh xanh"].supplierId).toBeNull();
  });

  it("UNC có mã mà không có người nhận được đếm, không gán được NCC", () => {
    const [row] = build([pay("HUONGSON", "Công ty TNHH Hương Sơn", 1_000_000), pay("HUONGSON", null, 2_000_000)]).rows;
    expect(row).toMatchObject({ single: true, count: 2, amount: 3_000_000, noPayeeCount: 1 });
    expect(build([pay("HUONGSON", null, 2_000_000)]).rows[0]).toMatchObject({ single: false, noPayeeCount: 1, payees: [] });
  });
});

describe("gợi ý theo mã", () => {
  // Công ty không có trong danh mục NCC dưới tên này: gợi ý theo tên không ra gì.
  const TEN_A = "Công ty TNHH Bình Minh Xanh";
  const TEN_B = "Cty TNHH Binh Minh Xanh";
  const [KEY_A, KEY_B] = [TEN_A.toLowerCase(), TEN_B.toLowerCase()];

  it("một cách viết đã gán NCC thì cách viết kia của cùng công ty dưới cùng mã được điền theo, ghi rõ là theo mã", () => {
    const rows = [pay("BMX", TEN_A, 9_000_000), pay("BMX", TEN_B, 1_000_000)];
    expect(build(rows).prefills[KEY_B].supplierId).toBeNull();
    expect(build(rows, [[KEY_A, 3]]).prefills).toEqual({ [KEY_B]: { tier: "code", supplierId: 3, alternatives: [] } });
    // "Không phải NCC" không bao giờ được gợi ý lan sang.
    expect(build(rows, [[KEY_A, null]]).prefills[KEY_B].supplierId).toBeNull();
  });

  it("không lan NCC sang người nhận khác dùng chung mã, dù công ty kia chiếm gần hết tiền", () => {
    const rows = [pay("HKC", "Công ty CP Hoàng Kim Cương", 9_000_000), pay("HKC", "Nguyễn Văn Tèo", 100_000)];
    expect(build(rows).prefills["nguyễn văn tèo"].supplierId).toBeNull();
    expect(build(rows, [["công ty cp hoàng kim cương", 2]]).prefills["nguyễn văn tèo"].supplierId).toBeNull();
  });

  it("hai mã chỉ về hai NCC khác nhau cho cùng một người nhận: không đoán", () => {
    const [c, d] = ["CTY TNHH Bình Minh Xanh", "Công ty TNHH BINH MINH XANH"];
    const res = build(
      [pay("M1", c, 9_000_000), pay("M1", TEN_B, 1_000_000), pay("M2", d, 9_000_000), pay("M2", TEN_B, 1_000_000)],
      [[c.toLowerCase(), 1], [d.toLowerCase(), 3]],
    );
    expect(res.rows.every((r) => r.single)).toBe(true);
    expect(res.prefills[KEY_B].supplierId).toBeNull();
  });

  it("gán xong mọi người nhận của mã thì mã xuống cuối, không còn gợi ý", () => {
    const res = build([pay("HKC", "Công ty CP Hoàng Kim Cương", 9_000_000), pay("MAIHA", "Cửa hàng Mai Hạ", 1_000_000)], [["công ty cp hoàng kim cương", 2]]);
    expect(res.rows.map((r) => r.code)).toEqual(["MAIHA", "HKC"]);
    expect(Object.keys(res.prefills)).toEqual(["cửa hàng mai hạ"]);
  });
});
