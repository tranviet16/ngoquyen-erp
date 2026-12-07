/**
 * Chữ ký mẫu import: mỗi mẫu khớp workbook của nó và chỉ của nó; workbook lạ không khớp mẫu nào. Dùng workbook dựng
 * tối thiểu (theo bố cục tệp thật) và các tệp thật trong `SOP/` (đều qua zip-guard trước).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { listAdapters } from "@/lib/import/adapters/adapter-registry";
import { syntheticWorkbookBuffer } from "@/lib/import/adapters/du-an-dt-hd-tt/__tests__/synthetic-workbook-fixture";
import { matchTemplates, readWorkbookHead, SIGNATURE_ADAPTERS } from "../excel-signature";
import { checkXlsxZip } from "../zip-guard";
import { inspectBankLedgerHead } from "../bank-reconcile/bank-ledger-layout";
import { ledgerBuffer, SAMPLE_ENTRIES } from "./bank-ledger-fixture";

function wbBuffer(sheets: Record<string, unknown[][]>): Buffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const adaptersOf = (buf: Buffer) => {
  expect(checkXlsxZip(buf)).toMatchObject({ ok: true });
  return matchTemplates(readWorkbookHead(buf)).map((m) => m.adapter);
};

const BUILT: Record<string, () => Buffer> = {
  "bang-can-doi-vat-tu": () => wbBuffer({
    "Bảng vật tư theo dự toán": [
      ["CÔNG TY CP XÂY DỰNG NGÔ QUYỀN"], [""], ["BẢNG CÂN ĐỐI VẬT TƯ"], ["Công trình: Mầm non Trại Chuối"], ["HM: Kết cấu khối nhà xây mới"],
      ["STT", "Tên vật tư", "ĐV", "Dự Toán", "", "", "Hoá đơn", "", "", "Còn phải nhập", "", "", "Số HĐ"],
      ["", "", "", "SL", "ĐG", "TT", "SL", "ĐG", "TT", "SL", "ĐG", "TT"],
      ["I", "Vật liệu"], ["1", "Cát vàng", "m3", "10", "500,000", "5,000,000", "10", "500,000", "5,000,000", "", "", "", "12"],
    ],
  }),
  "du-toan-tong-hop-vt": () => wbBuffer({
    "Bìa": [["DỰ TOÁN"]],
    "Tổng hợp VT": [
      ["BẢNG TỔNG HỢP VẬT TƯ VÀ CHÊNH LỆCH GIÁ"], ["CÔNG TRÌNH : Mầm non"], ["KẾT CẤU KHỐI NHÀ XÂY MỚI"],
      ["STT", "Mã số", "Tên vật tư", "Đơn vị", "Khối lượng", "Giá gốc\n(đ)", "Thành tiền\n(đ)", "Giá T.B\n(đ)", "Thành tiền\n(đ)", "Hệ số"],
      ["I", "", "VẬT LIỆU"], ["1", "A24.0180", "Cát vàng", "m3", "10", "450000", "4500000", "560000", "5600000", "1"],
    ],
  }),
  "cong-no-nhan-cong": () => wbBuffer({
    "Nhập Liệu": [
      ["BẢNG NHẬP LIỆU CÔNG NỢ"], ["năm 2026"],
      ["Ngày GD", "Loại GD", "Chủ Thể", "Đội Thi Công", "Dự Án / Công Trình", "Hạng Mục", "Tổng TT (VND)", "Tổng HĐ (VND)", "Số HĐ", "Nội dung"],
      ["01/11/2026", "Lấy hàng", "Ngô Quyền", "Đội A", "CT 1", "Móng", "1000000", "0", "", ""],
    ],
  }),
  "du-an-xay-dung": () => wbBuffer({
    "Dự Toán": [["📋 DỰ TOÁN NGÂN SÁCH"], ["Hạng Mục", "Mã Item", "Tên Hạng Mục / Vật Tư", "ĐVT", "Khối Lượng DT"], ["1. Chuẩn Bị", "CKMB-001", "Phá dỡ", "m²", "120"]],
    "Giao Dịch": [["📝 GIAO DỊCH THỰC TẾ"], ["Ngày", "Tháng (Tự động)", "Phân Loại GD", "Loại Giao Dịch", "Hạng Mục", "Mã Item"], ["05/01/2024", "", "", "Giao vật liệu", "2. Móng", "MON-001"]],
    "Cài Đặt": [["Mã dự án: DA-77"]],
  }),
  "tai-chinh-nq": () => wbBuffer({
    "Hợp đồng vay": [["Mã hợp đồng", "Tên đối tác", "Loại hợp đồng", "Số tiền gốc ban đầu", "Lãi suất"], ["HD01", "Ngân hàng A", "Vay", "1,000,000,000", "9"]],
  }),
  "sl-dt": () => wbBuffer({
    "Báo cáo sản lượng Tháng 06 năm ": [[""], [""], [""], ["BÁO CÁO SẢN LƯỢNG THÁNG"], [""], ["Tháng 06 Năm 2025"], [""], ["STT", "Danh mục"], ["1", "Lô 5A"]],
    CauHinh: [["Hạng mục", "Điểm số"], ["Móng", "20"]],
  }),
  "du-an-dt-hd-tt": () => syntheticWorkbookBuffer(),
};

describe("matchTemplates — workbook dựng tối thiểu", () => {
  it.each(Object.keys(BUILT))("%s khớp đúng một mẫu là chính nó", (adapter) => {
    expect(adaptersOf(BUILT[adapter]())).toEqual([adapter]);
  });

  it("mỗi adapter một tệp trong registry đều có chữ ký (trừ adapter nhận cả thư mục)", () => {
    const singleFile = listAdapters().filter((a) => !a.acceptsBundle).map((a) => a.name).sort();
    expect([...SIGNATURE_ADAPTERS].sort()).toEqual(singleFile);
  });

  it("mẫu cố định công trình và mẫu đọc mã công trình trong tệp mang đủ thông tin cho thẻ", () => {
    const [bcd] = matchTemplates(readWorkbookHead(BUILT["bang-can-doi-vat-tu"]()));
    expect(bcd).toMatchObject({ fixedProjectCode: "MNTC-GD1", warning: expect.stringContaining("MNTC-GD1") });
    const [qlda] = matchTemplates(readWorkbookHead(BUILT["du-an-xay-dung"]()));
    expect(qlda).toMatchObject({ fixedProjectCode: null, fileProjectCode: "DA-77", label: "Quản lý Dự án Xây dựng" });
  });

  it("workbook lạ / sổ công nợ vật tư (nhà cung cấp) / một sheet trống không khớp mẫu nào", () => {
    expect(adaptersOf(wbBuffer({ Sheet1: [[]] }))).toEqual([]);
    expect(adaptersOf(wbBuffer({ "Danh sách": [["Họ tên", "Số điện thoại"], ["A", "0900"]] }))).toEqual([]);
    expect(adaptersOf(wbBuffer({
      "Nhập Liệu": [
        ["NHẬP LIỆU GIAO DỊCH CÔNG NỢ NHÀ CUNG CẤP"], [""],
        ["Ngày GD", "Loại GD", "Chủ Thể", "Nhà Cung Cấp", "Dự Án", "Tên Vật Tư", "Tổng TT", "Tổng HĐ", "Số HĐ", "Nội dung"],
      ],
    }))).toEqual([]);
  });

  it("workbook của đội (đủ 10 sheet) không kéo theo mẫu dự toán / cân đối dù có sheet trùng tên", () => {
    const head = readWorkbookHead(BUILT["du-an-dt-hd-tt"]());
    expect(matchTemplates(head).map((m) => m.adapter)).toEqual(["du-an-dt-hd-tt"]);
  });
});

describe("sổ kế toán (sổ ngân hàng / sổ chi tiết TK) và mẫu import loại trừ nhau", () => {
  it("sổ ngân hàng và sổ chi tiết TK (TCVN3 và Unicode) không khớp mẫu import nào", () => {
    for (const f of [{}, { encoding: "unicode" as const }, { title: "Sổ chi tiết TK" }]) {
      expect(adaptersOf(ledgerBuffer({ ...f, entries: SAMPLE_ENTRIES }))).toEqual([]);
    }
  });

  it.each(Object.keys(BUILT))("mẫu import %s không bị nhận là sổ kế toán", (adapter) => {
    expect(inspectBankLedgerHead(readWorkbookHead(BUILT[adapter]()))).toBeNull();
  });
});

describe("matchTemplates — sổ nhân công / sổ nhà cung cấp", () => {
  const opening = (party: string, title = "SỐ DƯ BAN ĐẦU CÔNG NỢ") => wbBuffer({
    "Số Dư Ban Đầu": [[title], [""], [""], [""], ["Chủ Thể", party, "Dự Án", "Số Dư TT", "Số Dư HĐ", "Ngày Xác Nhận"], ["Ngô Quyền", "X", "CT 1", "100", "0", ""]],
  });

  it("chỉ có sheet số dư: đối tác là đội → nhân công; là Nhà Cung Cấp / NCC → không đề xuất", () => {
    expect(adaptersOf(opening("Đội Thi Công"))).toEqual(["cong-no-nhan-cong"]);
    expect(adaptersOf(opening("Nhà Cung Cấp"))).toEqual([]);
    expect(adaptersOf(opening("NCC"))).toEqual([]);
    expect(adaptersOf(opening("Đội Thi Công", "SỐ DƯ CÔNG NỢ NHÀ CUNG CẤP"))).toEqual([]);
  });

  it("sổ công nợ vật tư thật đã gỡ sheet Nhập Liệu vẫn không bị đề xuất là nhân công", () => {
    const wb = XLSX.read(readFileSync(path.join(process.cwd(), "SOP", "Quản Lý Công Nợ Vật Tư.xlsx")), { type: "buffer" });
    const tx = wb.SheetNames.find((n) => n.toLowerCase().includes("nhập liệu"));
    expect(tx).toBeDefined();
    wb.SheetNames = wb.SheetNames.filter((n) => n !== tx);
    delete wb.Sheets[tx!];
    expect(adaptersOf(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer)).toEqual([]);
  });

  it("tiêu đề không đúng nguyên văn như parse (chữ in hoa) → không đề xuất (import sẽ đọc ra rỗng)", () => {
    expect(adaptersOf(wbBuffer({
      "Nhập Liệu": [["BẢNG NHẬP LIỆU CÔNG NỢ"], [""], ["NGÀY GD", "LOẠI GD", "CHỦ THỂ", "ĐỘI THI CÔNG", "DỰ ÁN", "HẠNG MỤC", "TỔNG TT (VND)"]],
    }))).toEqual([]);
  });

  it("mẫu cố định công trình đọc dòng 'Công trình:' trong tệp để chủ đối chiếu", () => {
    const [bcd] = matchTemplates(readWorkbookHead(BUILT["bang-can-doi-vat-tu"]()));
    expect(bcd.fileProjectName).toBe("Mầm non Trại Chuối");
  });
});

describe("matchTemplates — mẫu thật dạng .xls / .csv đổi sang .xlsx", () => {
  const toXlsx = (wb: XLSX.WorkBook) => XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  it("dự toán (.xls thật) → du-toan-tong-hop-vt", () => {
    const wb = XLSX.read(readFileSync(path.join(process.cwd(), "SOP", "1. Du toan xay dung MN Trai Chuoi.xls")), { type: "buffer" });
    expect(adaptersOf(toXlsx(wb))).toEqual(["du-toan-tong-hop-vt"]);
  }, 60_000);

  it("bảng cân đối (.csv thật) → bang-can-doi-vat-tu", () => {
    const csv = readFileSync(path.join(process.cwd(), "SOP", "Bang cân đối vật tư.xlsx - Bảng vật tư theo dự toán.csv"), "utf8").replace(/^﻿/, "");
    expect(adaptersOf(toXlsx(XLSX.read(csv, { type: "string" })))).toEqual(["bang-can-doi-vat-tu"]);
  });
});

describe("matchTemplates — tệp thật trong SOP/", () => {
  const sop = (name: string) => readFileSync(path.join(process.cwd(), "SOP", name));
  it.each([
    ["Quản Lý Dự Án Xây Dựng.xlsx", ["du-an-xay-dung"]],
    ["SL - DT 2025.xlsx", ["sl-dt"]],
    ["Hệ thống quản lý tài chính NQ.xlsx", ["tai-chinh-nq"]],
    ["Quản Lý Công Nợ Vật Tư.xlsx", []],
    ["Gạch Nam Hương.xlsx", []],
    ["Quang Minh cát,gạch.xlsx", []],
    ["Ke_hoach_TT_tien_vat_tu.xlsx", []],
    ["Tổng_hợp_thanh_toán_tháng.xlsx", []],
    ["theo-doi-vat-tu-thang/Xi măng Phương Minh.xlsx", []],
  ])("%s → %j", (name, expected) => {
    expect(adaptersOf(sop(name))).toEqual(expected);
  });
});
