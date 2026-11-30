---
phase: 3
title: "Cột ngày trong DataGrid"
status: completed
priority: P1
effort: "4h"
dependencies: [1]
---

# Phase 3: Cột ngày trong DataGrid

## Goal

Cột Ngày trong mọi lưới Glide sort theo thời gian trong khi ô vẫn hiển thị `dd/MM/yyyy`, và test quét mã nguồn chặn lỗi này quay lại.

## Bằng chứng

Audit nhóm A. Các lưới lưu chuỗi từ `formatDate(...)` hoặc `isoToDmy(...)` với `kind: "text"`, nên lưới xếp theo ngày trong tháng. Đã kiểm lại `components/vat-tu-ncc/delivery-grid.tsx:161` và `app/(app)/du-an/[id]/giao-dich/giao-dich-client.tsx:178,228`.

## Files

- Modify: `components/data-grid/types.ts` (thêm `sortKind?: SemanticKind`)
- Modify: `components/data-grid/apply-filter-sort.ts` (`sortKind` ưu tiên hơn kind suy từ `kind`)
- Modify, cột ngày:
  - `components/vat-tu-ncc/delivery-grid.tsx:161`
  - `app/(app)/du-an/[id]/giao-dich/giao-dich-client.tsx:228`
  - `app/(app)/du-an/[id]/dong-tien-3-ben/dong-tien-3-ben-client.tsx:148`
  - `app/(app)/du-an/[id]/phat-sinh/phat-sinh-client.tsx:233`
  - `app/(app)/du-an/[id]/tien-do/tien-do-client.tsx:184-187`
  - `app/(app)/du-an/[id]/nghiem-thu/nghiem-thu-client.tsx:185-186`
  - `app/(app)/tai-chinh/phan-loai-giao-dich/phan-loai-giao-dich-client.tsx:60`
  - `components/tai-chinh/loan-payment-schedule.tsx:85,89`
  - `app/(app)/vat-tu-ncc/[supplierId]/thang/thang-grid.tsx:51` (`MM/yyyy`)
  - `app/(app)/du-an/[id]/dt-hd-tt/chi-thuc-te/chi-thuc-te-client.tsx:111`
  - `app/(app)/du-an/[id]/dt-hd-tt/hoa-don/hoa-don-client.tsx:116`
  - `app/(app)/du-an/[id]/dt-hd-tt/thuc-te-nhap/thuc-te-nhap-client.tsx:103`
- Create: `test/unit/data-grid-date-sort-guard.test.ts`

## Implementation Steps

1. Thêm `sortKind` vào `DataGridColumn`. `applySort` dùng `colDef.sortKind ?? semanticKind(colDef.kind)`.
2. Đặt `sortKind: "date"` cho các cột ngày ở danh sách trên.
3. Ba lưới DT-HĐ-TT: ô ngày có thể là ngày ghi tự do từ workbook (`dateText`, `invoiceDateText`). Thêm `sortAccessor` trả ngày ISO gốc của dòng (giữ trường gốc trong row ẩn khỏi lưới) để dòng có ngày tự do xếp như ô trống thay vì sinh cảnh báo dev.
4. Rà lại toàn bộ `<DataGrid` bằng `rg -n "formatDate\(|isoToDmy\(|toLocaleDateString" app components -g "*.tsx"` để bắt lưới nào chưa có trong danh sách. Cột thêm vào đều ghi vào coverage manifest.
5. Viết test quét: với mỗi file `.tsx` có `DataGridColumn`, mọi trường row gán từ `formatDate(`/`isoToDmy(` phải có cột cùng `id` khai báo `sortKind: "date"` hoặc `sortAccessor`. Test phải fail trên `main` hiện tại.

## Verification

- Unit: `applySort` với `sortKind: "date"` trên `["01/12/2026","05/03/2026","15/01/2026"]` cho đúng thứ tự thời gian ở cả hai chiều. `MM/yyyy` cho `12/2025 < 11/2026`.
- Test quét pass sau khi sửa.
- Trình duyệt dev: lưới Giao dịch dự án, Phiếu giao vật tư, Lịch trả nợ sort cột Ngày đúng ở cả ba trạng thái. Filter text trên cột ngày vẫn chạy như cũ.
