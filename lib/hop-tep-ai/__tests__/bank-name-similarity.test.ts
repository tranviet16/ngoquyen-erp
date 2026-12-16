/**
 * Gợi ý NCC cho người nhận theo độ khớp tên: tách token (bỏ dấu, mở viết tắt, bỏ phần pháp lý), các bậc trùng tên /
 * cao / vừa / chưa chắc / không có, và gợi ý không bao giờ có hiệu lực trước khi lưu gán. Tên NCC bịa.
 */
import { describe, expect, it } from "vitest";
import { coreTokens, distinctiveTokens, nameTokens, sameCompanyName, suggestSupplier } from "../bank-reconcile/name-similarity";
import { resolveParties } from "../bank-reconcile/payee-normalize";
import { unc } from "./bank-reconcile-fixture";

/** Danh mục bịa; thêm 20 NCC "Thương mại Xây dựng Mẫu n" để các từ chung như thương mại / xây dựng nhẹ như ở danh mục thật. */
const NAMED = [
  { id: 1, name: "Công ty TNHH Bê tông Minh Khoa và XD Hải Phòng" },
  { id: 2, name: "Công ty CP Bê tông Minh Khoa và VLXD Hải Phòng" },
  { id: 3, name: "Đức Chi kính nhôm" },
  { id: 4, name: "Công ty TNHH TM DV Kim Long" },
  { id: 5, name: "Công ty CP Thương mại Xây dựng Hà An" },
  { id: 6, name: "Cửa hàng VLXD Tân Phát" },
  { id: 7, name: "Công ty TNHH Thương mại Sơn Hà" },
  { id: 8, name: "Công ty TNHH Hương Sơn" },
  { id: 9, name: "Doanh nghiệp tư nhân Thép Bảo An" },
  { id: 10, name: "Công ty TNHH Xây lắp Phúc Thịnh" },
  { id: 12, name: "Sơn Kovaro" },
  { id: 13, name: "Công ty TNHH Hoà Khánh" },
];
const FILLERS = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, name: `Công ty TNHH Thương mại Xây dựng Mẫu ${i + 1}` }));
const SUPPLIERS = [...NAMED, ...FILLERS];

describe("tách token tên", () => {
  it("bỏ dấu, đ → d, dấu câu và & thành khoảng trắng", () => {
    expect(nameTokens("Cty TNHH Đức-Chi & Cộng sự.")).toEqual(["cty", "tnhh", "duc", "chi", "cong", "su"]);
  });

  it("mở viết tắt (không mở «vt»), bỏ phần pháp lý theo cụm và từ nối «và»", () => {
    expect(coreTokens("Cty TNHH TM XD Đức Chi")).toEqual(["thuong", "mai", "xay", "dung", "duc", "chi"]);
    expect(coreTokens("Chi nhánh Công ty Cổ phần VLXD và DV Hải Long")).toEqual(["vat", "lieu", "xay", "dung", "dich", "vu", "hai", "long"]);
    expect(coreTokens("VT Hải Long")).toEqual(["vt", "hai", "long"]);
    // Bỏ theo cụm: "chi" đứng riêng (tên người) được giữ.
    expect(coreTokens("Hộ kinh doanh Đức Chi")).toEqual(["duc", "chi"]);
    expect(coreTokens("Công ty TNHH MTV")).toEqual([]);
    // Viết dính "CtyTNHH" vẫn là phần pháp lý.
    expect(coreTokens("CtyTNHH Kim Long")).toEqual(["kim", "long"]);
  });

  it("phần riêng: bỏ token thuộc cụm phổ biến theo vị trí", () => {
    expect([...distinctiveTokens(coreTokens("Cty TNHH TM XD Đức Chi Hải Phòng"))]).toEqual(["duc", "chi"]);
    // "phong" của tên riêng không phải cụm "Hải Phòng".
    expect([...distinctiveTokens(coreTokens("Cty TNHH Phát triển Lâm Phong"))]).toEqual(["lam", "phong"]);
  });
});

describe("gợi ý NCC", () => {
  it("trùng tên (giữ dấu, không phân biệt hoa thường / khoảng trắng): bậc exact", () => {
    expect(suggestSupplier("công ty tnhh  TM DV Kim Long", SUPPLIERS)).toEqual({ tier: "exact", supplierId: 4, alternatives: [] });
  });

  it("hai NCC bê tông khác nhau một cụm từ: mỗi người nhận về đúng NCC của mình", () => {
    expect(suggestSupplier("CTY BE TONG MINH KHOA VA XAY DUNG HAI PHONG", SUPPLIERS)).toMatchObject({ tier: "high", supplierId: 1 });
    expect(suggestSupplier("Bê tông Minh Khoa và vật liệu xây dựng Hải Phòng", SUPPLIERS)).toMatchObject({ tier: "high", supplierId: 2 });
    expect(suggestSupplier("Công ty Bê tông Minh Khoa VLXD HP", SUPPLIERS)).toMatchObject({ tier: "high", supplierId: 2 });
  });

  it("biến thể dấu: bậc high; hai NCC chỉ khác dấu cùng điểm: tie, không điền", () => {
    expect(suggestSupplier("CONG TY TNHH HUONG SON", SUPPLIERS)).toEqual({ tier: "high", supplierId: 8, alternatives: [] });
    const twins = [{ id: 1, name: "Công ty TNHH Hưng Khải" }, { id: 2, name: "Công ty TNHH Hùng Khải" }, { id: 3, name: "Thép Bảo An" }];
    const tie = suggestSupplier("Hung Khai", twins);
    expect([tie.tier, tie.supplierId, [...tie.alternatives].sort()]).toEqual(["tie", null, [1, 2]]);
    expect(suggestSupplier("Công ty TNHH Hùng Khải", twins)).toMatchObject({ tier: "exact", supplierId: 2 });
    // Viết có dấu thì phân biệt được: chọn đúng NCC cùng dấu.
    expect(suggestSupplier("Cty TNHH Hưng Khải", twins)).toEqual({ tier: "high", supplierId: 1, alternatives: [] });
  });

  it("lệch dấu ở một từ cả hai bên viết có dấu: chỉ bậc Vừa (không tick hàng loạt); chỗ đặt dấu thanh không tính", () => {
    const only = [{ id: 2, name: "Công ty TNHH Hùng Khải" }, { id: 3, name: "Thép Bảo An" }];
    expect(suggestSupplier("Cty TNHH Hưng Khải", only)).toEqual({ tier: "medium", supplierId: 2, alternatives: [] });
    expect(suggestSupplier("CTY TNHH HUNG KHAI", only)).toEqual({ tier: "high", supplierId: 2, alternatives: [] });
    expect(suggestSupplier("Cty TNHH Hòa Khánh", SUPPLIERS)).toEqual({ tier: "high", supplierId: 13, alternatives: [] });
  });

  it("tên đầy đủ kiểu sổ ngân hàng ↔ tên ngắn kiểu danh mục: bậc medium", () => {
    expect(suggestSupplier("Cty TNHH TM XD Đức Chi", SUPPLIERS)).toEqual({ tier: "medium", supplierId: 3, alternatives: [] });
  });

  it("chỉ chung một token: không medium, chỉ trả ứng viên gần nhất", () => {
    expect(suggestSupplier("Nguyễn Văn Phúc", SUPPLIERS)).toEqual({ tier: "tie", supplierId: null, alternatives: [10] });
  });

  it("chỉ chung các từ phổ biến (thương mại, xây dựng, Hải Phòng…): không phải ứng viên", () => {
    expect(suggestSupplier("Công ty TNHH Thương mại Xây dựng Ngọc Lâm", SUPPLIERS)).toEqual({ tier: "none", supplierId: null, alternatives: [] });
    expect(suggestSupplier("Cty CP Phát triển Hải Phòng", SUPPLIERS).tier).toBe("none");
  });

  it("chung một token riêng ngắn cùng địa danh: không điền", () => {
    const s = suggestSupplier("Hội đồng an toàn Hải Phòng", SUPPLIERS);
    expect(s.tier).toBe("tie");
    expect(s.supplierId).toBeNull();
    expect(s.alternatives.length).toBeLessThanOrEqual(3);
  });

  it("một token riêng dài là toàn bộ phần riêng của một bên: bậc medium", () => {
    expect(suggestSupplier("Công ty CP Kovaro Việt Nam", SUPPLIERS)).toEqual({ tier: "medium", supplierId: 12, alternatives: [] });
  });

  it("không token nào chung, hay tên chỉ có phần pháp lý: none", () => {
    expect(suggestSupplier("Kho bạc nhà nước", SUPPLIERS)).toEqual({ tier: "none", supplierId: null, alternatives: [] });
    expect(suggestSupplier("Công ty TNHH", SUPPLIERS)).toEqual({ tier: "none", supplierId: null, alternatives: [] });
    expect(suggestSupplier("Đức Chi", [])).toEqual({ tier: "none", supplierId: null, alternatives: [] });
  });

  it("cùng một công ty: gộp viết tắt, phần pháp lý, thiếu dấu; lệch dấu hay khác tên là hai công ty", () => {
    expect(sameCompanyName("Cty TNHH Hương Sơn", "Công ty TNHH Huong Son")).toBe(true);
    expect(sameCompanyName("Công ty TM Hoàng Kim", "CTY Thương mại Hoàng Kim")).toBe(true);
    expect(sameCompanyName("Công ty TNHH Hưng Mộc Lan", "Công ty TNHH Hùng Mộc Lan")).toBe(false);
    expect(sameCompanyName("Công ty TNHH Hương Sơn", "Công ty TNHH Hương Sơn Bắc")).toBe(false);
    expect(sameCompanyName("Công ty TNHH", "Công ty CP")).toBe(false);
  });

  it("gợi ý không bao giờ có hiệu lực: chưa lưu gán thì dòng chưa có NCC", () => {
    const payee = "Công ty TNHH TM DV Kim Long";
    const row = unc("2026-03-02", 1_000_000, "", { payee, objectCode: "KL01" });
    expect(suggestSupplier(payee, SUPPLIERS).tier).toBe("exact");
    expect(resolveParties([row], { payees: [] }).get(row.row)).toMatchObject({ supplierId: null, payeeMappingId: null });
  });
});
