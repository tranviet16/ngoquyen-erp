/**
 * Cụm từ nhận ra công trình trong nội dung chuyển khoản, lấy từ lần đối chiếu một lần ngày 07/12/2026. Chỉ để ĐỀ XUẤT
 * ở bảng "Nội dung → Công trình": không có hiệu lực cho tới khi chủ lưu thành quy tắc diễn giải. Nội dung không thuộc
 * cụm nào ở đây (công trình mới) vẫn hiện thành dòng riêng để chủ tự chọn công trình.
 *
 * Các cụm hay đi cùng nhau loại trừ nhau bằng `exclude`: chủ lưu "trại chuối" trước hay sau "trường mn trại chuối" đều
 * cho cùng kết quả. Diễn giải có cụm của hai công trình khác hẳn nhau thì cụm đứng trước trong danh sách này thắng; các
 * cụm lưu cùng lúc cũng được lưu theo thứ tự này.
 *
 * Công trình tham chiếu bằng MÃ dự án; mã không còn trong danh mục thì dòng để trống công trình. Module thuần.
 */

export interface PhraseSeed {
  key: string;
  any: readonly string[];
  all: readonly string[];
  exclude: readonly string[];
  /** Mã các công trình chính; rỗng = chủ tự chọn. Nhiều mã = diễn giải không nói rõ, chọn khi ghi. */
  projectCodes: readonly string[];
  /** Mã dự án cùng họ nhưng khác tiền tố mã (cùng tiền tố thì tự nhận), chỉ để khớp chéo. */
  relatedCodes: readonly string[];
  note: string | null;
}

const PACKAGE_18 = ["tiên thanh", "gt số 18"] as const;
const seed = (key: string, s: Partial<PhraseSeed> & Pick<PhraseSeed, "any" | "projectCodes">): PhraseSeed =>
  ({ key, all: [], exclude: [], relatedCodes: [], note: null, ...s });

export const PHRASE_SEEDS: readonly PhraseSeed[] = [
  seed("hieu-bo", { any: ["hiệu bộ"], projectCodes: ["MNTC-GĐ2"] }),
  seed("truong-mn", { any: ["nhà lớp học", "trường mn trại chuối"], exclude: ["hiệu bộ"], projectCodes: ["MNTC-GD1"] }),
  seed("pha-do", { any: ["phá dỡ"], all: ["cây xanh"], projectCodes: [], note: "Gói phá dỡ chưa có công trình riêng trong ERP" }),
  seed("cay-xanh", { any: ["cây xanh"], exclude: ["phá dỡ"], projectCodes: ["DCX - GT05"] }),
  seed("goi-18-song-hong", { any: PACKAGE_18, all: ["sông hồng"], exclude: ["việt úc"], projectCodes: ["TL-SH"] }),
  seed("goi-18-viet-uc", { any: PACKAGE_18, all: ["việt úc"], exclude: ["sông hồng"], projectCodes: ["TL-VU"] }),
  seed("goi-18-ca-hai", { any: PACKAGE_18, all: ["việt úc", "sông hồng"], projectCodes: ["TL-VU", "TL-SH"], note: "Diễn giải nói cả hai gói — chọn công trình khi ghi" }),
  seed("goi-18", {
    any: PACKAGE_18, exclude: ["việt úc", "sông hồng"], projectCodes: ["TL-VU", "TL-SH"], note: "Diễn giải không nói gói nào — chọn công trình khi ghi",
  }),
  seed("ktx", { any: ["ktx"], projectCodes: ["ĐHHP-KTX"] }),
  seed("trai-chuoi", {
    any: ["trại chuối"], exclude: ["nhà lớp học", "trường mn trại chuối", "hiệu bộ"], projectCodes: ["TC"], relatedCodes: ["CDV"],
  }),
];
