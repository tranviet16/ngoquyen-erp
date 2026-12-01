/** Đường dẫn của "Nhập hóa đơn từ PDF" (module thuần, dùng ở client và server). */

export const invoicePdfListHref = (projectId: number) => `/du-an/${projectId}/dt-hd-tt/hoa-don/nhap-pdf`;

export const invoicePdfReviewHref = (projectId: number, pdfId: number) => `${invoicePdfListHref(projectId)}/${pdfId}`;

/** Tệp PDF gốc (route GET có kiểm quyền đọc và ghi audit) — mở ở tab mới, app không cho nhúng iframe. */
export const invoicePdfFileHref = (projectId: number, pdfId: number) => `/api/du-an/${projectId}/hoa-don-pdf/${pdfId}`;
