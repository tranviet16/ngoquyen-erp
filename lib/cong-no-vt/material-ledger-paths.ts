/**
 * Các trang sổ công nợ vật tư cần làm mới sau khi ghi / xóa dòng sổ. Dùng chung cho đường ghi tay
 * (`material-ledger-service.ts`) và đường ghi từ sổ ngân hàng của Hộp tệp AI. Không "use server".
 * Trang của từng NCC (`/vat-tu-ncc/<NCC>`, layout) do người gọi làm mới theo NCC bị đụng.
 */
export const MATERIAL_LEDGER_PATHS = [
  "/cong-no-vt", "/cong-no-vt/nhap-lieu", "/cong-no-vt/so-du-ban-dau", "/cong-no-vt/bao-cao-thang", "/cong-no-vt/chi-tiet", "/cong-no-vt/tong-hop",
] as const;
