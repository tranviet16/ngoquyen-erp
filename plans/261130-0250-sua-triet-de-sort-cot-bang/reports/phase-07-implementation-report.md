# Phase 7 — Màn báo cáo DT-HĐ-TT: báo cáo triển khai

Ngày 30/11/2026. Nhánh `fix/sua-triet-de-sort-cot-bang`. Chưa commit.

## Kết quả theo màn

### HĐ-TT (`components/du-an/dt-hd-tt/hd-tt-screen-table.tsx` + mới `hd-tt-screen-sort.ts`)

| Cột | Kind | Nhóm đầu mối |
|---|---|---|
| Nhà cung cấp | text | đứng yên, NCC sort trong nhóm |
| 13 cột tiền (E, G, I, J, K, T, U, V, W, X, Y + HĐ chưa VAT, VAT) | currency | **đổi chỗ theo tổng nhóm** (tổng các NCC đang hiện), NCC sort trong nhóm |
| Đã trả / HĐ · L | number | đứng yên, NCC sort trong nhóm |
| Việc cần làm · Z | text | đứng yên, NCC sort trong nhóm |

- Chỉ hàng đầu cột lá sort (NCC, L, Z có `rowSpan=2` nên cũng là lá). Đầu nhóm cột (`data-col-group`) và cột ô nhập H / S (`data-edit-col`, `EDIT_COLUMN_BEFORE`) giữ `<th>` thường.
- Logic sort nằm ở hàm thuần `sortHdTtGroups(groups, sort)`, gọi `sortGroupedRows` với `groupOrder` theo từng cột. Không có comparator riêng.
- Sort chạy trên `view.groups` (đã lọc `loc`). `tfoot` tổng không đổi. Key của dòng vẫn là `supplierId`, nên ô nhập giữ danh tính khi đổi thứ tự.
- Giữ nguyên các hook `data-*`: `data-hd-tt-group`, `data-hd-tt-row`, `data-hd-tt-total`, `data-money-col`, `data-edit-col`, `data-col-group`, `data-ncc-cell`.

### DT-HĐ (`dt-hd-screen.tsx`, `dt-hd-screen-block.tsx`)

- Cột sort được: Đầu mối (text) và 7 cột `SUMMARY_COLUMNS` (currency). Accessor đọc `summary.values` (cùng trường với ô hiện). Thực tế chưa chốt (`null`) xếp cuối ở cả hai chiều.
- Loại trừ: cột "Tình trạng dòng DT". Cột này là danh sách huy hiệu đếm, không có một giá trị để sort.
- **Cách hiểu yêu cầu.** Mỗi khối (`report.blocks`) có đúng một dòng tóm tắt, nên "sort dòng tóm tắt trong mỗi khối" mà vẫn "giữ thứ tự khối" thì không đổi gì. Bản cài đặt chọn khối làm đơn vị sort: cả `<tbody>` của khối (dòng tóm tắt và bảng con đang mở) đổi chỗ cùng nhau. Bảng con giữ thứ tự nguồn.
- Trạng thái mở và đóng đã gắn theo khóa từ trước: khối theo `mo` / `blockKey`, nhóm theo `${blockKey}:${groupCodeId}`. Không cần sửa. Test render đã sort xác nhận khối 11 vẫn mở sau khi sort, và bảng con của nó nằm ngay dưới dòng tóm tắt.
- Sort áp sau lọc. `đang lọc: hiện n / m dòng`, `data-visible-lines` và `data-dt-hd-open` không đổi.

### Phần B (`dt-hd-screen-part-b.tsx`)

- Sort phẳng, mỗi danh sách (Chưa gán, Ngoài DT) giữ trạng thái sort riêng. Các cột: NCC, Số HĐ, Tên hàng, ĐVT (text, collator tiếng Việt có numeric nên số HĐ xếp tự nhiên); SL (number); Số tiền chưa VAT (currency). Số HĐ trống và SL trống xếp cuối.
- Loại trừ: cột link "Gán ở Ánh xạ".
- Thêm `"use client"`. Props của file này đều tuần tự hóa được.

### Tổng quan (`tong-quan-view.tsx` + mới `tong-quan-over-budget-table.tsx`)

- `tong-quan-view` vẫn là Server Component. Bảng "Đầu mối vượt dự toán" chuyển sang client component nhỏ `OverBudgetSortableTable`. Server dựng sẵn dòng (nhãn loại, href) nên client không kéo mô hình Tổng quan vào bundle.
- Cột sort được: Đầu mối, Loại (nhãn đang hiện), Dự toán gồm VAT, Thực tế gồm VAT, Chênh DT − TT.
- Bảng 5 dòng đầu và bảng "Xem thêm" sort riêng. Nhờ vậy 5 đầu mối vượt nhiều nhất luôn là 5 dòng hiện sẵn: sort chỉ đổi thứ tự trong 5 dòng đó, không đẩy dòng nào ra sau "Xem thêm".
- Không dùng `ServerSortableTableHead`, vì trang `app/(app)/du-an/[id]/dt-hd-tt/page.tsx` không thuộc phase này và quyết định chung là không lưu sort của bảng client lên URL.

### report-bits (`report-bits.tsx`)

- Loại trừ `ReportTable` vì đây là khung trình bày, không phải bảng dữ liệu. Nó nhận `head` và các dòng đã dựng sẵn, được dùng bởi 3 bản in (snapshot phải giữ nguyên từng byte) và `dt-tt-screen.tsx`. Màn nào cần sort thì sort dòng trước khi đưa vào. Lý do đã ghi trong comment của component.
- Thêm `TH_SORT`: lớp CSS cho đầu cột sort, cùng viền và nền với `TH`, phần đệm do nút sort lo. Thêm `INLINE_LINK`: lớp link dùng chung cho Tổng quan và bảng client mới.

## Kiểm chứng

- `npx vitest run --project unit` trên 33 file test của module (`rg -l "dt-hd|hd-tt|tong-quan" test lib -g "*.test.ts"`, bỏ integration) cộng 2 file mới: **34 file pass, 1 file skipped, 441 test pass, 8 skipped.** File skipped là `real-file.smoke.test.ts`: có `skipIf` khi không có workbook thật, đã skip từ trước. Snapshot bản in (`dt-hd-tt-print-views`) pass mà không chạy `-u`.
- `npx tsc --noEmit -p .`: sạch, exit 0. Không có lỗi ở cả file của phase khác.
- `npx eslint` trên 8 file component và 3 file test đã đổi: sạch.
- Test mới:
  - `test/unit/dt-hd-tt-screen-sort.test.ts` (16 test). HĐ-TT: cột tiền asc/desc đổi chỗ nhóm theo tổng và sort NCC trong nhóm; NCC, L, Z giữ nhóm; không mất hoặc tách dòng; chỉ sort dòng đã lọc; 16 đầu cột lá sort được; đầu nhóm cột, H/S và `tfoot` không sort. DT-HĐ: thứ tự khối, ô trống xếp cuối, accessor bằng ô hiện. Phần B và Tổng quan: thứ tự theo giá trị gốc; 5 dòng đầu không đổi.
  - `test/unit/dt-hd-screen-sorted-render.test.ts` (3 test). Render DT-HĐ ở trạng thái đã sort, với `useSortableRows` thay bằng bản bắt đầu từ sort đặt sẵn, cùng phép `stableSemanticSort`. Kiểm khối đổi chỗ nguyên khối, khối mở theo khóa, bảng con giữ thứ tự nguồn, sort sau lọc.
- Test cũ đã sửa: `test/unit/hd-tt-screen-table.test.ts`, 1 assertion. Assertion cũ khớp `>Nhà cung cấp</th>`, tức nhãn là chữ trần trong `<th>`. Giờ đầu cột là nút sort, nên assertion mới kiểm cùng ý (ô đầu bảng dính trái `sticky left-0 z-40`, nhãn "Nhà cung cấp") qua `aria-label` của nút. Không test nào khẳng định thứ tự cũ.
- Chưa làm: kiểm trên trình duyệt dev. Phase này không được chạy dev server.

## Hạn chế và việc cần quyết

1. **HĐ-TT chế độ nhập + sort: Enter nhảy sai dòng.** `hd-tt-screen.tsx` (không thuộc file của phase này) tính "dòng dưới" (`nextKey`) theo `view.groups`, tức thứ tự nguồn. Khi đang sort, Enter đưa con trỏ tới dòng kế theo thứ tự nguồn, không phải dòng ngay dưới trên màn. Sau khi lưu, nếu giá trị của cột đang sort đổi (ví dụ sửa H khi đang sort theo I) thì dòng đó cũng nhảy chỗ. Cách sửa đề xuất, chỉ chạm `hd-tt-screen.tsx`: đưa `sort` state lên màn cha, tính `sortedGroups = sortHdTtGroups(view.groups, sort)`, rồi dùng cho cả bảng lẫn `nextKey`. Bảng nhận `sort` / `onToggleSort` qua props. Cách khác là tắt sort khi đang ở chế độ nhập.
2. **Tooltip công thức của đầu cột HĐ-TT bị che.** `SortableTableHead` đặt `title` trạng thái sort trên nút, mà nút phủ hết ô. Vì vậy `title` công thức (`J = max(0, E − I)`, `L = I / E`…) đặt trên `<th>` vẫn có trong markup nhưng không hiện khi rê chuột. Dòng hướng dẫn "rê chuột lên đầu cột để xem công thức" vì thế không còn đúng. `debt-matrix.tsx` đang có cùng tình trạng. Cách sửa nằm ở component dùng chung, không thuộc phase này: `SortableTableHead` gộp `title` truyền vào với nhãn trạng thái trên nút.
3. **Đầu cột cao hơn.** Nút sort dùng chung có `min-h-11 px-3 py-2 whitespace-nowrap`, nên đầu bảng HĐ-TT hai tầng cao hơn và cột tiền rộng hơn trước. Mã cột (· E) giờ cùng kiểu chữ với nhãn, không còn màu nhạt.
4. **Bảng chưa được phase nào nhận.** `components/du-an/dt-hd-tt/dt-tt-screen.tsx` có 3 bảng dữ liệu trên màn hình (Phần I, II, III) dùng `ReportTable`. File này không nằm trong danh sách của phase 7 nên chưa có sort. Cần ghi vào coverage manifest ở phase 8.
5. File phase (`phase-07-dt-hd-tt-report-screens.md`) và `plan.md` chưa cập nhật trạng thái. Hai file này để orchestrator cập nhật.
