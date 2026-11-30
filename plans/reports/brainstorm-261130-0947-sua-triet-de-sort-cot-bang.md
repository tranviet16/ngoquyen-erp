---
title: "Brainstorm: sửa triệt để sort theo cột trên mọi bảng"
status: approved
created: 2026-11-30
---

# Brainstorm: sửa triệt để sort theo cột

## Kết luận

Chu kỳ `mặc định → tăng → giảm → mặc định` và các header đều đúng. Lỗi nằm ở **giá trị được đem ra so sánh**. Bộ so sánh dùng chung âm thầm quay về so chuỗi khi giá trị không khớp kiểu đã khai báo. Vì vậy mỗi bảng mới hoặc mỗi lần sửa bảng đều có thể làm hỏng sort mà không test nào phát hiện. 85 test sort hiện có đều pass.

Audit độc lập: [kongming-261130-0937-table-sort-defect-audit.md](./kongming-261130-0937-table-sort-defect-audit.md). Các phát hiện A, B, D bên dưới đã được kiểm lại trực tiếp trong code.

## Lỗi đã chứng minh

| Nhóm | Hiện tượng người dùng thấy | Bằng chứng |
|---|---|---|
| A. Ngày sort như chữ | Cột Ngày xếp theo ngày trong tháng (`01/12/2026` đứng trước `05/03/2026`). | 11 lưới Glide lưu `formatDate(...)` với `kind: "text"`, ví dụ `components/vat-tu-ncc/delivery-grid.tsx:161` và `du-an/[id]/giao-dich/giao-dich-client.tsx:178,228`. Cột `MM/yyyy` ở `vat-tu-ncc/[supplierId]/thang/thang-grid.tsx:51` cũng bị. |
| B. Danh sách sort ở server | Tên bắt đầu bằng `Đ`/`Á` đứng sau `V`, chữ thường đứng sau chữ hoa, `DA10` đứng trước `DA2`. Khi sort giảm dần, dòng trống lên đầu. | `lib/table/query-params.ts:231-256` không có `nulls: "last"` và dùng collation code-point của DB. Ảnh hưởng `/du-an`, các trang master-data và `tai-chinh/vay`. |
| C. Sort trong báo cáo nhóm trông như không chạy | Bấm cột tiền gần như không đổi thứ tự, vì mỗi nhóm chỉ có 1–2 dòng và nhóm đứng yên. | `components/ledger/detail-report-table.tsx:157` và 8 báo cáo nhóm khác. Tất cả làm theo quyết định ngày 20/08: "giữ thứ tự group, chỉ sort leaf trong group". |
| D. Sort bị cắt đoạn | Trong một hạng mục, dòng lẻ nằm hai bên một khối nhóm vật tư không được so với nhau. | `use-grouped-sortable-rows.ts:23-31` chỉ sort các đoạn liền nhau. Ảnh hưởng `can-doi-vat-tu-client.tsx:641` và `dinh-muc-client.tsx:212`. |
| E. Không có sort | Khoảng 15 bảng của module Dự án (làm tháng 11) không bấm sort được. | `du-an/[id]/cong-no`, `hop-dong`, `hoa-don-cdt`, chi tiết hợp đồng, `dt-hd-tt/anh-xa/*`, `components/du-an/dt-hd-tt/*`. |
| Lõi | Chuỗi đã format và chữ có dấu không ra thứ tự toàn phần. | `semantic-compare.ts`: tiền `1.234.567 < 25.000.000 < 999.000`. `Hòa/Hoa/Hóa` hòa nhau (`sensitivity: "base"`). `kind` không bắt buộc. Whitelist dùng `in` nên `?sort=constructor:asc` lọt qua (C8). Sort số danh mục dự án đếm cả bản ghi đã xóa (C7). |

## Hợp đồng giao hàng

- **Kết quả:** mọi cột dữ liệu trên mọi bảng nghiệp vụ sort đúng theo giá trị đang hiển thị. Ngày theo thời gian, tiền và số theo giá trị số, chữ theo thứ tự tiếng Việt tự nhiên. Ô trống luôn ở cuối. Bảng phân trang sort trên toàn bộ tập kết quả. Các bảng Dự án tháng 11 có sort.
- **Ràng buộc:** giữ chu kỳ ba trạng thái và các header hiện có. Không migration schema. Không đổi cấu trúc dòng tổng, footer, cột ma trận. Chỉ kiểm thử trên dev (`ngoquyen-dev-pg` 5434). Production (5433/3001) chỉ đụng tới qua quy trình release thường lệ.
- **Không làm:** sort nhiều cột, lưu trạng thái sort vào URL cho bảng client, viết lại renderer, đổi bộ lọc (ngoài phần filter ngày được sửa kèm nếu đổi lưới sang lưu ISO).
- **Tiêu chí nghiệm thu:**
  1. Test bộ so sánh dạng property: bắc cầu trên đầu vào hỗn hợp, ô trống luôn cuối, desc đúng là đảo của asc. Có ca `dd/MM/yyyy`, `MM/yyyy`, tiền đã format, chữ có dấu.
  2. Test nhóm xen kẽ khóa (A,B,A) sort đúng theo bucket.
  3. Test quét mã nguồn fail khi một cột lưới gán từ `formatDate(` mà không khai báo kiểu sort ngày.
  4. Server sort: ô trống cuối ở cả hai chiều. `?sort=constructor:asc` bị bỏ qua, không gây lỗi.
  5. Cả 11 lưới nhóm A, các danh sách nhóm B và các bảng nhóm E được kiểm trên trình duyệt dev.
  6. `pnpm test`, `tsc --noEmit`, `lint`, `build` đều xanh.

## Phương án

| Phương án | Giả định chịu tải | Hỏng đầu tiên khi |
|---|---|---|
| 1. Vá từng điểm gọi (đổi `kind`, thêm `nulls`) | Sẽ không ai thêm bảng mới với giá trị đã format. | Bảng mới tiếp theo. Đây chính là cách lỗi tái phát sau đợt 20/08. |
| **2. Lõi so sánh chặt + vá điểm gọi + test chặn (đề xuất)** | Mọi chuỗi ngày thuộc một trong vài định dạng đã biết (ISO, `dd/MM/yyyy`, `MM/yyyy`, `Date`). | Có cột ngày nhập tự do. Ở bản dev, giá trị không parse được sẽ báo lỗi chứ không âm thầm sai. |
| 3. Bộ so sánh tự đoán "chuỗi trông như ngày" | Đoán đúng định dạng. | Mã hàng hoặc số HĐ trông giống ngày. Lại sai âm thầm, nên loại. |

Chi tiết phương án 2:

- Chuẩn hóa từng kiểu dữ liệu trong `semantic-compare.ts` và bắt buộc khai báo `kind`. Collator dùng `sensitivity: "variant"`, `numeric: true`. Giá trị số hoặc ngày không parse được xếp như ô trống và cảnh báo một lần ở dev.
- `DataGridColumn` có thêm `sortKind` (hoặc dùng `sortAccessor` trả ISO) cho 11 lưới nhóm A, giữ nguyên cách hiển thị.
- Sort nhóm theo bucket để sửa D. Thêm `groupValue` tùy chọn nếu chủ đầu tư chọn cho nhóm di chuyển (xem câu hỏi).
- Server: `nulls: "last"` và `Object.hasOwn`. Các danh sách master-data nhỏ (bản dev có items 135, suppliers 50, projects 13) sort trong bộ nhớ bằng bộ so sánh chung, theo cách `tai-chinh/vay` đang làm. Danh sách lớn và phân trang (sổ chi phí) giữ sort ở DB, chỉ thêm nulls-last.
- Nhóm E: thêm sort cho các bảng phẳng. Màn báo cáo dạng khối hoặc cây áp dụng cùng quy tắc nhóm như các báo cáo khác. Không sort bảng tóm tắt nhãn cố định (`contract-unfulfilled-section`).

Better approaches: không có. Hướng đề xuất chính là hướng được yêu cầu, sửa triệt để ở lõi. Bằng chứng: bộ so sánh fallback âm thầm là nguyên nhân chung của nhóm A và phần lõi.

## Quyết định của chủ đầu tư (30/11/2026)

- **Sort nhóm: "Nhóm di chuyển".** Trong báo cáo có nhóm, sort cột tiền hoặc số sẽ xếp lại các nhóm theo tổng nhóm và đồng thời sort dòng trong nhóm. Sort cột tên giữ nhóm đứng yên, chỉ sort dòng trong nhóm. Báo cáo SL-DT giữ thứ tự theo mẫu giấy. Quyết định này thay quy tắc nhóm của ngày 20/08 cho cột tiền và số.
- **Phạm vi: "Không, sửa hết".** Không có màn ưu tiên. Sửa và kiểm toàn bộ theo danh sách lỗi ở trên.

## Câu hỏi chưa giải quyết

1. Ba cột ngày `dt-hd-tt` (`chi-thuc-te`, `hoa-don`, `thuc-te-nhap`) đang lưu định dạng nào? Sẽ xác minh ở phase 1 của plan.
