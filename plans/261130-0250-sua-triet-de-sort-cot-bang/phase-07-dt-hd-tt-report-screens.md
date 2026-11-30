---
phase: 7
title: "Màn báo cáo DT-HĐ-TT"
status: completed
priority: P2
effort: "5h"
dependencies: [2]
---

# Phase 7: Màn báo cáo DT-HĐ-TT

## Goal

Các màn báo cáo Đối chiếu DT-HĐ-TT có sort theo cùng quy tắc nhóm như mọi báo cáo khác. Cấu trúc khối, dòng thu gọn, chip lọc và dòng tổng dính dưới cùng giữ nguyên.

## Files

| File | Hình dạng | Sort |
|---|---|---|
| `components/du-an/dt-hd-tt/hd-tt-screen-table.tsx` | nhóm → dòng NCC, `tfoot` tổng dính dưới | Cột tiền: nhóm di chuyển theo tổng nhóm và NCC sort trong nhóm. Cột NCC: chỉ sort trong nhóm. Header 2 tầng: chỉ hàng lá sort. Cột cột-sửa (`EDIT_COLUMN_BEFORE`) không sort. |
| `components/du-an/dt-hd-tt/dt-hd-screen.tsx` + `dt-hd-screen-block.tsx` | khối (`report.blocks`) → dòng tóm tắt đầu mối, mỗi dòng mở ra bảng con | Sort dòng tóm tắt theo `SUMMARY_COLUMNS` trong mỗi khối. Khối giữ thứ tự (nhóm theo vị trí báo cáo). Bảng con giữ thứ tự nguồn. Trạng thái mở/đóng gắn theo khóa dòng, không theo vị trí. |
| `components/du-an/dt-hd-tt/dt-hd-screen-part-b.tsx` | danh sách dòng | Sort phẳng. |
| `components/du-an/dt-hd-tt/tong-quan-view.tsx` | Server Component, bảng đầu mối (Đầu mối, Loại, Dự toán, Thực tế, Chênh) | Sort phẳng qua client component nhỏ hoặc `ServerSortableTableHead`. |
| `components/du-an/dt-hd-tt/report-bits.tsx` | kiểm xem bảng trong file là bảng dữ liệu hay khung trình bày | Sort nếu là dữ liệu, nếu không ghi loại trừ vào manifest. |

## Implementation Steps

1. Dùng `useGroupedSortableRows`/`sortGroupedRows` của phase 2 cho bảng có nhóm, `useSortableRows` cho bảng phẳng. Không tự viết comparator.
2. Giữ các `data-*` attribute đang được test/CSS dùng (`data-hd-tt-group`, `data-hd-tt-row`, `data-hd-tt-total`, `data-dt-hd-summary-row`, `data-col-group`, `data-money-col`).
3. Chip lọc trạng thái và dòng "đang lọc: hiện n / m dòng" chạy trên dữ liệu đã lọc; sort áp sau lọc.
4. Kiểm test hiện có của module (`rg -l "dt-hd" test lib -g "*.test.ts*"`) vẫn pass; cập nhật test chỉ khi test đang khẳng định thứ tự cũ một cách không cần thiết, và ghi lý do.

## Verification

- Trình duyệt dev trên một dự án có dữ liệu DT-HĐ-TT: HĐ-TT sort cột tiền đưa nhóm có tổng lớn lên đầu; dòng tổng dính dưới không đổi; DT-HĐ mở một đầu mối, sort, đầu mối đó vẫn mở.
- `npx vitest run --project unit` cho các test module này pass.
