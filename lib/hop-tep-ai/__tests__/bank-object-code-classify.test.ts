/**
 * Phân lớp mã đối tượng của sổ ngân hàng: lõi mã, khớp viết tắt theo token, mã của NCC / mã công trình / chưa rõ,
 * dự án có anh em cùng tiền tố mã không được điền sẵn. Tên NCC, dự án và số tiền bịa.
 */
import { describe, expect, it } from "vitest";
import type { BankPayable } from "../bank-reconcile/bank-reconcile-types";
import { abbrevMatch, classifyCodes, codeCore, type ClassifyProject } from "../bank-reconcile/object-code-classify";
import { unc } from "./bank-reconcile-fixture";

const pay = (code: string, payee: string | null, amount = 1_000_000): BankPayable => unc("2026-03-02", amount, "", { payee, objectCode: code });
const project = (id: number, code: string, name: string, deleted = false): ClassifyProject => ({ id, code, name, deleted });

describe("lõi mã và khớp viết tắt", () => {
  it("lõi: bỏ tiền tố số, bỏ đoạn đầu CTY. / CT., bỏ dấu và khoảng trắng, chữ thường", () => {
    expect(codeCore("01.CTY.HKC")).toBe("hkc");
    expect(codeCore("CT.Đông Á")).toBe("donga");
    expect(codeCore("DT.B01")).toBe("dt.b01");
    // Chữ "CONGTY" dính liền ở đầu mã cũng là phần pháp lý.
    expect(codeCore("CONGTYHOANGKIM")).toBe("hoangkim");
  });

  it("mỗi token góp một tiền tố hoặc bị bỏ qua; cần token góp ≥ 3 ký tự hoặc ≥ 3 token liền nhau", () => {
    expect(abbrevMatch("hkc", ["cong", "ty", "hoang", "kim", "cuong"])).toBe(true);
    expect(abbrevMatch("hoangkim", ["cong", "ty", "hoang", "kim", "cuong"])).toBe(true);
    // Chữ cái đầu không liền nhau (bỏ qua "van" ở giữa) thì không phải viết tắt.
    expect(abbrevMatch("hkc", ["hoang", "van", "kim", "cuong"])).toBe(false);
    // Lõi dưới 3 ký tự không khớp gì.
    expect(abbrevMatch("hk", ["hoang", "kim"])).toBe(false);
    expect(abbrevMatch("hkx", ["hoang", "kim", "cuong"])).toBe(false);
  });

  it("mỗi đoạn sau dấu chấm bắt đầu ở token mới", () => {
    expect(abbrevMatch("sao.mai", ["sao", "mai"])).toBe(true);
    expect(abbrevMatch("sao.mai", ["saomai"])).toBe(false);
    expect(abbrevMatch("saomai", ["saomai"])).toBe(true);
  });
});

describe("lớp mã", () => {
  const projects = [
    project(11, "SM-01", "Trường tiểu học Sao Mai"),
    project(21, "TTC-P1", "Trung tâm văn hóa Thanh Cao"),
    project(22, "TTC - P2", "Nhà thi đấu phường Đông Ngàn"),
    project(31, "CPVP", "Chi phí chung văn phòng"),
    project(41, "HM-01", "Khu nhà ở Hoa Mai"),
    project(51, "DH-01", "Bến xe Đông Hải", true),
  ];
  const classes = classifyCodes([
    pay("CTY.HKC", "Công ty TNHH Hoàng Kim Cương"), pay("cty.hkc", "CÔNG TY TNHH HOÀNG KIM CƯƠNG"),
    pay("CTY.TPL", "Công ty TNHH Tân Phú Lợi", 9_000_000), pay("CTY.TPL", "Nguyễn Văn Tèo", 1_000_000),
    pay("SAOMAI", "Người nhận A", 3_000_000), pay("SAOMAI", "Người nhận B", 2_000_000), pay("SAOMAI", "Người nhận C", 1_000_000),
    pay("HOAMAI", "Cửa hàng Hoa Mai"),
    pay("QLCPVP", "Người nhận A"), pay("QLCPVP", "Người nhận B"), pay("QLCPVP", "Người nhận C"),
    pay("THANHCAO", "Người nhận A"), pay("THANHCAO", "Người nhận B"),
    pay("DONGHAI", "Người nhận D"),
    unc("2026-03-03", 500_000, "", { payee: "Người nhận A", objectCode: null }),
  ], projects);

  it("mã một người nhận (hay người nhận chiếm ≥ 80% tiền) viết tắt tên người nhận: mã của NCC", () => {
    expect(classes["CTY.HKC"]).toEqual({ cls: "supplier", projectId: null, siblings: [], payeeCount: 1, note: null });
    expect(classes["CTY.TPL"]).toMatchObject({ cls: "supplier", payeeCount: 2 });
  });

  it("mã nhiều người nhận viết tắt tên một dự án: mã công trình, điền sẵn dự án", () => {
    expect(classes.SAOMAI).toEqual({ cls: "project", projectId: 11, siblings: [], payeeCount: 3, note: null });
  });

  it("khớp cả tên người nhận lẫn tên dự án: chưa rõ", () => {
    expect(classes.HOAMAI).toMatchObject({ cls: "unclear", projectId: null });
  });

  it("khớp tên người nhận và tên dự án của hai nhóm khác nhau: vẫn chưa rõ, không phải mã của NCC", () => {
    const res = classifyCodes([pay("HOAMAI", "Cửa hàng Hoa Mai")], [...projects, project(71, "THM-01", "Trường tiểu học Hoa Mai")]);
    expect(res.HOAMAI).toMatchObject({ cls: "unclear", projectId: null });
  });

  it("mã chứa mã dự án ngắn không khớp dự án đó; nhiều người nhận thì là mã chung", () => {
    expect(classes.QLCPVP).toEqual({ cls: "unclear", projectId: null, siblings: [], payeeCount: 3, note: "mã chung, nhiều người nhận" });
  });

  it("dự án có anh em cùng tiền tố mã: không điền sẵn, trả các anh em", () => {
    expect(classes.THANHCAO).toEqual({ cls: "project", projectId: null, siblings: [21, 22], payeeCount: 2, note: null });
  });

  it("dự án đã xóa mềm không được xét; chỉ có các mã có trong tệp", () => {
    expect(classes.DONGHAI).toEqual({ cls: "unclear", projectId: null, siblings: [], payeeCount: 1, note: null });
    expect(Object.keys(classes).sort()).toEqual(["CTY.HKC", "CTY.TPL", "DONGHAI", "HOAMAI", "QLCPVP", "SAOMAI", "THANHCAO"]);
  });

  it("tên hai giai đoạn cùng khớp mã: vẫn là mã công trình, không điền sẵn, trả cả nhóm", () => {
    const phases = [project(61, "NVH-P1", "Nhà văn hóa Hoa Sen giai đoạn 1"), project(62, "NVH-P2", "Nhà văn hóa Hoa Sen giai đoạn 2")];
    const res = classifyCodes([pay("HOASEN", "Người nhận A"), pay("HOASEN", "Người nhận B")], [...projects, ...phases]);
    expect(res.HOASEN).toMatchObject({ cls: "project", projectId: null, siblings: [61, 62] });
  });

  it("nhiều cách viết của cùng một người nhận (Cty / Công ty, có dấu / không dấu) là một người nhận: mã của NCC", () => {
    const res = classifyCodes([
      pay("HUONGSON", "Cty TNHH Hương Sơn"), pay("HUONGSON", "Công ty TNHH Huong Son"), pay("HUONGSON", "Công ty TNHH Hương Sơn"),
      pay("CONGTYHOANGKIM", "Công ty CP Hoàng Kim"),
    ], projects);
    expect(res.HUONGSON).toMatchObject({ cls: "supplier", payeeCount: 1, note: null });
    expect(res.CONGTYHOANGKIM).toMatchObject({ cls: "supplier" });
  });
});
