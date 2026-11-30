---
phase: 6
title: "Bảng phẳng module Dự án"
status: completed
priority: P2
effort: "5h"
dependencies: [1]
---

# Phase 6: Bảng phẳng module Dự án

## Goal

Các bảng danh sách của module Dự án làm trong tháng 11 có sort ba trạng thái theo giá trị hiển thị, dùng `useSortableRows` và `SortableTableHead` như phần còn lại của app.

## Bằng chứng

Không file nào dưới đây dùng hook hay header sort (`rg` ngày 30/11). Một số file có từ trước nhưng đã được viết lại sau đợt sửa 20/08 (`cong-no-client.tsx` ngày 27/11, `hop-dong-client.tsx` ngày 18/11).

## Files

| File | Ghi chú |
|---|---|
| `app/(app)/du-an/[id]/cong-no/cong-no-client.tsx` | header 2 tầng với `colSpan` TT/HĐ, `tfoot` tổng. Cột NCC sticky trái. Footer giữ nguyên. |
| `app/(app)/du-an/[id]/hop-dong/hop-dong-client.tsx` | tiền theo DT/TT, công nợ còn lại (có thể null), ngày ký/hết hạn, trạng thái theo nhãn. Không sort cột hành động. |
| `app/(app)/du-an/[id]/hop-dong/hoa-don-cdt/hoa-don-cdt-client.tsx` | dòng có thể sửa trực tiếp; sort giữ danh tính dòng theo id. `TableFooter` tổng giữ nguyên. Dòng đang thêm mới không bị sort xen vào. |
| `app/(app)/du-an/[id]/hop-dong/[contractId]/contract-scan-section.tsx` | hai danh sách active và deleted; sort áp cho cả hai nhưng deleted luôn nằm sau. |
| `app/(app)/du-an/[id]/hop-dong/[contractId]/contract-source-lists.tsx` | component dùng chung nhận mảng chuỗi đã format. Đổi sang nhận giá trị gốc + kind + hàm format cho từng cột, để sort không chạy trên chuỗi đã format. |
| `app/(app)/du-an/[id]/dt-hd-tt/anh-xa/anh-xa-key-table.tsx` | cột thay đổi theo tab (`isDt`); khóa sort phải khớp cột đang hiện. |
| `app/(app)/du-an/[id]/dt-hd-tt/anh-xa/anh-xa-orphans.tsx` | danh sách phẳng. |
| `app/(app)/du-an/[id]/dt-hd-tt/anh-xa/anh-xa-source-lines.tsx` | bảng con lồng trong một dòng; sort cục bộ cho bảng con. |

Loại trừ: `contract-unfulfilled-section.tsx` là bảng tóm tắt nhãn cố định (hai cột số cho các nhãn định sẵn), không phải danh sách dữ liệu.

## Implementation Steps

1. Mỗi bảng: khai báo cột sort với accessor trả giá trị gốc (số, ISO date, nhãn hiển thị cho select/trạng thái) và kind đúng. Thay `<th>`/`<TableHead>` bằng `SortableTableHead` cho cột dữ liệu. Không sort STT, checkbox, hành động.
2. Header nhiều tầng: chỉ hàng header lá được sort; header nhóm `colSpan` giữ nguyên.
3. Dòng tổng/footer tính từ toàn bộ dòng, không từ dòng đã sort, và không thay đổi.
4. Server Component (nếu có): tách phần bảng thành client component nhỏ, hoặc dùng `ServerSortableTableHead` với tham số URL riêng không đụng tham số lọc hiện có.

## Verification

- Trình duyệt dev cho từng bảng: ba trạng thái, ô trống cuối, footer không đổi, sửa một dòng ở Hóa đơn xuất CĐT khi đang sort không làm nhảy sang dòng khác.
- `npx tsc --noEmit`, `npm run lint` sạch.
