# Phase 6: Bảng phẳng module Dự án — báo cáo triển khai

Ngày 30/11/2026. Nhánh `fix/sua-triet-de-sort-cot-bang`, chưa commit.

## Kết quả

Tám bảng của module Dự án dùng `useSortableRows` + `SortableTableHead` với chu kỳ `mặc định → tăng → giảm → mặc định`. Accessor trả giá trị gốc (số, chuỗi thập phân, `Date`/ISO, nhãn đang hiện), không trả chuỗi đã format. Dòng tổng và footer giữ nguyên số của server, không đi theo sort. Không đổi nạp dữ liệu hay server action.

Bảng shadcn `<Table>` truyền `className="h-10 align-middle text-xs font-semibold uppercase tracking-wider"` cho tiêu đề sort (kiểu chữ của `TableHead`). Khoảng đệm và màu chữ do nút sort lo.

## Từng bảng

| Bảng | Cột sort (kind) | Không sort |
|---|---|---|
| `cong-no/cong-no-client.tsx` | Nhà cung cấp (text, `rowSpan=2`, giữ sticky); 8 cột tiền TT/HĐ: Đầu kỳ, Phát sinh, Đã trả, Còn nợ (currency, chuỗi thập phân); Phiếu chưa chốt (number, `rowSpan=2`; 0 hiện trống nên tính là ô trống, xếp cuối) | Hai header nhóm `colSpan` "Thực tế (TT)", "Hóa đơn (HĐ)" |
| `hop-dong/hop-dong-client.tsx` | Tên tài liệu, Loại (nhãn `docTypeLabel`), Đối tác (chữ đang hiện "NCC · tên", không gồm ghi chú "(đã xóa…)"), Trạng thái (nhãn) — text; Giá trị theo DT, Giá trị theo TT (null với tài liệu không phải hợp đồng), Công nợ còn lại (TT) (null = "—") — currency; Ngày ký, Hết hạn — date | Cột hành động Sửa/Xóa |
| `hop-dong/hoa-don-cdt/hoa-don-cdt-client.tsx` | Ngày HĐ (date ISO); Ký hiệu, Số HĐ, Đợt nghiệm thu, Ghi chú (text); Giá trị chưa VAT, VAT, Tổng (currency) | Cột hành động. Dòng nhập mới luôn ở đầu, không vào sort. Dòng đang sửa giữ `key = id`, sort đọc số đã lưu chứ không đọc bản nháp. |
| `[contractId]/contract-scan-section.tsx` | Tên tệp, Loại (nhãn PDF/JPG/PNG), Người tải — text; Cỡ (number, số byte); Ngày (date) | Cột hành động. Một trạng thái sort cho cả hai danh sách: sort chung rồi tách, nên bản đã xóa (chỉ admin) luôn nằm sau bản đang dùng. |
| `[contractId]/contract-source-lists.tsx` + `contract-source-list-table.tsx` (mới) | Sáu danh sách. Ngày → date ISO; Loại, Nội dung, Đợt, Hạng mục, Ký hiệu, Số HĐ, Bên trả/nhận → text; Số lượng, Số dòng → number; mọi cột tiền → currency (chuỗi thập phân) | Dòng tổng (`TableFooter`) |
| `dt-hd-tt/anh-xa/anh-xa-key-table.tsx` | Tên hàng, ĐVT, NCC/Đầu mối, Mã nhóm, Trạng thái (nhãn, gồm "chưa gán") — text; Số dòng (number); Σ tiền (currency). Chỉ tab DT: Loại (text). Chỉ tab HĐ/TT: Dòng DT (text), Hệ số (number) | Cột nút Gán/Sửa |
| `dt-hd-tt/anh-xa/anh-xa-orphans.tsx` | Nguồn (nhãn), Tên hàng, ĐVT, Mã nhóm, Trạng thái (nhãn) — text | Cột "Bỏ ánh xạ" |
| `dt-hd-tt/anh-xa/anh-xa-source-lines.tsx` | NCC/Đầu mối, Số HĐ (chỉ HĐ) — text; SL (number); Đơn giá, Thành tiền (currency). Sort cục bộ của bảng con. | — |

Loại trừ theo quyết định: `contract-unfulfilled-section.tsx` là bảng tóm tắt nhãn cố định.

## Điểm thiết kế

- **contract-source-lists**: `ContractSourceLists` vẫn là Server Component với props cũ, nên `page.tsx` không đổi. Mỗi danh sách khai báo cột `{ head, kind, empty? }` và truyền giá trị gốc từng ô (`{ key, cells }`) sang client component mới `SourceListTable`. Bảng này sort trên giá trị gốc và format theo kind lúc render (date → `formatDate`, number/currency → `formatNumber`, text giữ nguyên). Hàm format không qua được ranh giới server → client, nên mỗi cột chọn hàm format theo `kind` thay vì truyền hàm. Khóa dòng là id dòng sổ hoặc `key` nhóm hóa đơn, không còn là chỉ số mảng. Nhóm "Chưa ghi số HĐ" vẫn hiện nhãn đó nhưng sort như ô trống (cột có `empty: MISSING_INVOICE_NO_LABEL`), nên luôn ở cuối thay vì xen giữa các số HĐ.
- **anh-xa-key-table**: bộ cột sort được dựng theo tab. Nếu sort đang trên cột không có ở tab mới, sort đó không có tác dụng và bảng về thứ tự mặc định, không sort theo cột bị ẩn. Ô gán đi theo khóa của nó vì nằm chung một `Fragment key={itemKey}`.
- `anh-xa-source-lines.tsx` thêm `"use client"`. Trước đây file này đã chạy ở client qua `anh-xa-key-table`, giờ thêm vì dùng hook.

## Kiểm tra

- `npx tsc --noEmit -p .`: exit 0. Lần chạy đầu có 2 lỗi ở `du-toan-client.tsx` (`categoryTreeGroupKey`, `CATEGORY_GROUP_ORDER`, file của phase khác đang sửa). Lần chạy lại đã sạch.
- `npx eslint` trên 9 file component + file test: exit 0, không cảnh báo.
- `npx vitest run --project unit test/unit/contract-source-list-table.test.ts test/unit/sortable-table-rows.test.ts test/unit/module-release-entrypoints.test.ts`: 3 file, 73 test pass.
- Toàn bộ `npx vitest run --project unit`: 186 file pass, 1 skip; 1946 test pass, 8 skip.
- Test mới `test/unit/contract-source-list-table.test.ts` (không cần trình duyệt):
  - tiền sort theo số, kèm ca chứng minh chuỗi đã format sort sai ("1.000.000" < "999");
  - ngày ISO qua năm;
  - số dòng;
  - số HĐ trống luôn cuối cả hai chiều dù hiện nhãn;
  - chế độ mặc định giữ thứ tự nguồn;
  - format từng kind khớp `formatDate`/`formatNumber` cũ;
  - render tĩnh `SourceListTable`: thứ tự nguồn, `aria-sort="none"`, footer trong `<tfoot>`, dòng rỗng.
- Không có test e2e/unit nào chọn phần tử theo chữ của các header này (đã `grep` `e2e/` và `test/`).

## Giới hạn và việc còn lại

1. **Chưa kiểm trên trình duyệt.** Ràng buộc của lượt này là không dev server, không trình duyệt. Còn phải kiểm trên dev:
   - ba trạng thái sort;
   - ô trống luôn cuối;
   - footer không đổi;
   - sửa một dòng ở Hóa đơn xuất CĐT khi đang sort.
2. **Ánh xạ, "Lưu và sang dòng kế"**: khóa kế tiếp vẫn theo thứ tự lọc của `AnhXaClient` (`listKeys`), không theo thứ tự sort của bảng. Khi một khóa đang mở, bảng chỉ còn đúng khóa đó (lọc `key`), nên người dùng không thấy danh sách đã sort lúc chuyển. Muốn đi theo thứ tự sort thì phải sửa `anh-xa-client.tsx`, file này không thuộc phase 6.
3. **Chiều cao header**: nút của `SortableTableHead` có `min-h-11 px-3 py-2`. Các bảng gọn (header Ánh xạ `px-2 py-1`, bảng con dòng nguồn `py-0.5`) vì vậy có header cao hơn trước. Đây là giao diện chuẩn của component dùng chung, không sửa được từ file gọi. Màu chữ header bảng Công nợ chuyển sang muted khi không sort, theo nút chuẩn.
4. **Nhãn trùng ở Công nợ**: "Đầu kỳ / Phát sinh / Đã trả / Còn nợ" xuất hiện ở cả nhóm TT và HĐ, nên `aria-label` của nút sort trùng nhau giữa hai nhóm. `SortableTableHead` dùng `label` cho cả chữ hiện và `aria-label`.
5. **Hằng `SORT_HEAD`** (kiểu chữ `TableHead`) bị lặp ở 4 file. Nếu muốn gom, chỗ hợp lý là `components/sortable-table`, nhưng thư mục đó không thuộc phase này.
6. Chưa cập nhật trạng thái trong `phase-06-du-an-flat-lists.md`. Bước kiểm trình duyệt chưa làm, nên để orchestrator chốt trạng thái.
