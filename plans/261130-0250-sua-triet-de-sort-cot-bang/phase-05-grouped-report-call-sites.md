---
phase: 5
title: "Gắn engine nhóm vào báo cáo"
status: completed
priority: P1
effort: "6h"
dependencies: [2]
---

# Phase 5: Gắn engine nhóm vào báo cáo

## Goal

Mọi báo cáo có nhóm dùng engine của phase 2. Sort cột tiền hoặc số thì nhóm di chuyển theo tổng, trừ module SL-DT giữ thứ tự mẫu giấy. Sort không còn bị cắt đoạn.

## Bằng chứng

- Nhóm C (sort trông như không chạy): `components/ledger/detail-report-table.tsx:157-161` nhóm (chủ thể, NCC), mỗi nhóm 1–2 dòng.
- Nhóm D (cắt đoạn): `app/(app)/du-an/[id]/can-doi-vat-tu/can-doi-vat-tu-client.tsx:605-645`, `app/(app)/du-an/[id]/dinh-muc/dinh-muc-client.tsx:193-216`. Khóa nhóm gồm `category + ungrouped|material:N`, nên dòng lẻ hai bên một khối nhóm vật tư nằm ở hai đoạn khác nhau.

## Files và chế độ nhóm

| File | Cấp nhóm | `groupOrder` |
|---|---|---|
| `components/ledger/detail-report-table.tsx` | chủ thể → NCC/đối tác | `by-aggregate` |
| `components/tai-chinh/obligation-report-table.tsx` | theo khóa hiện có | `by-aggregate` |
| `app/(app)/du-an/[id]/du-toan/du-toan-client.tsx` | hạng mục | `fixed` |
| `app/(app)/du-an/[id]/du-toan-dieu-chinh/du-toan-dieu-chinh-client.tsx` | hạng mục | `fixed` |
| `app/(app)/du-an/[id]/can-doi-vat-tu/can-doi-vat-tu-client.tsx` | hạng mục → khối nhóm vật tư hoặc dòng lẻ | `["fixed", "by-aggregate"]` |
| `app/(app)/du-an/[id]/dinh-muc/dinh-muc-client.tsx` | hạng mục → khối nhóm vật tư hoặc dòng lẻ | `["fixed", "by-aggregate"]` |

<!-- Updated: Validation Session 1 - hạng mục giữ thứ tự workbook; Chủ thể/NCC sort theo tên -->
Hạng mục ở Dự toán, Dự toán điều chỉnh, Cân đối vật tư, Định mức giữ thứ tự workbook (chủ đầu tư chốt 30/11). Bên trong hạng mục, khối nhóm vật tư được xếp như một đơn vị cùng các dòng lẻ.
| `app/(app)/sl-dt/chi-tieu/chi-tieu-client.tsx` | theo khóa hiện có | `fixed` |
| `app/(app)/sl-dt/tien-do-nop-tien/payment-plan-client.tsx` | theo khóa hiện có | `fixed` |
| `app/(app)/sl-dt/tien-do-xd/tien-do-xd-client.tsx` | theo khóa hiện có | `fixed` |
| `components/sl-dt/sortable-doanh-thu-report-table.tsx` | theo khóa hiện có | `fixed` |
| `components/sl-dt/sortable-san-luong-report-table.tsx` | theo khóa hiện có | `fixed` |

`project-debt-pivot-table.tsx` đã đúng hành vi; chỉ chuyển sang engine chung nếu không đổi kết quả, có test chứng minh.

## Implementation Steps

1. Mỗi file: thay `groupKey` chuỗi bằng `groupPath` mảng đúng cấp hiển thị, đặt `groupOrder` theo bảng trên.
2. Cân đối vật tư và Định mức: khối nhóm vật tư là một nhóm con của hạng mục. Dòng lẻ là các nhóm một dòng trong cùng hạng mục, nên dòng lẻ và khối được xếp chung trong hạng mục và không còn bị cắt đoạn. Giữ nguyên cách render header/subtotal của khối.
3. Kiểm tổng engine dùng để xếp nhóm phải bằng đúng subtotal bảng đang hiển thị (cùng accessor, cùng tập dòng sau lọc).
4. Báo cáo chi tiết công nợ: cột Chủ thể (`groupLevel: 1`) và NCC/đối tác (`groupLevel: 2`) chuyển từ `<th>` thường sang `SortableTableHead`, sort nhóm theo tên (chủ đầu tư chốt 30/11).
5. Dòng tổng, footer, subtotal, trạng thái thu gọn/mở rộng giữ nguyên vị trí và danh tính.

## Verification

- Unit cho mỗi bảng được trích hàm build-rows thuần (nếu đã có), hoặc test engine với fixture có cùng hình dạng dữ liệu.
- Trình duyệt dev:
  - Chi tiết công nợ: sort `Cuối kỳ` giảm dần đưa NCC nợ lớn nhất lên đầu trong mỗi chủ thể, và chủ thể nợ lớn nhất lên đầu.
  - Cân đối vật tư: dòng lẻ hai bên khối nhóm vật tư sort đúng với nhau.
  - Báo cáo SL-DT: thứ tự nhóm không đổi ở cả ba trạng thái.
  - Subtotal và tổng cuối không đổi giá trị.
