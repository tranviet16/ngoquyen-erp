# Tổng hợp tranh luận: nhập hóa đơn đầu vào từ PDF bằng AI

Ngày 01/12/2026. Ba bản kế hoạch được viết độc lập từ cùng [bộ bằng chứng](./debate-evidence-packet.md):

- [Bản 1](./planner-debate-candidate-1.md), do kongming viết, ưu tiên an toàn dữ liệu và khả năng truy vết.
- [Bản 2](./planner-debate-candidate-2.md) ưu tiên ít code mới nhất.
- [Bản 3](./planner-debate-candidate-3.md) ưu tiên quy trình làm việc thật của chủ doanh nghiệp.

## Đồng thuận (cả 3 bản)

1. **Không dùng engine `/admin/import`.** Làm luồng "Nhập từ PDF" riêng trong Sổ hóa đơn của từng công trình. Lý do đã kiểm trong code:
   - Lúc ghi, engine parse lại file nguồn (`lib/import/import-engine.ts:82-84`), nên AI sẽ bị gọi lần hai.
   - `apply()` của engine bỏ qua audit.
   - Hoàn tác của engine bị từ chối khi công trình có dòng sổ không thuộc run (`lib/import/du-an-book-rollback.ts:118-119`).
   - Màn import chỉ dành cho admin và chỉ nhận `.xlsx`/`.csv`.
2. **Ghi qua đúng đường nhập tay.** Khóa `lockProjectDtHdTt`, chạy 4 assert, `create` từng dòng có audit, rồi `syncDerivedTransactions`. Hàm `lineData` phải chuyển ra khỏi file `"use server"`.
3. **Mọi kiểm tra chạy trước lần ghi đầu tiên.** Audit được ghi trên một kết nối riêng ngoài transaction (`lib/prisma.ts:83-107`), nên nếu từ chối sau khi đã ghi thì dòng audit vẫn ở lại. `createMany` bị cấm (`lib/prisma.ts:121-129`).
4. **Bảng mới giữ một dòng cho mỗi hóa đơn**, chứa kết quả AI ghi một lần và khóa chống trùng (MST, ký hiệu, số). Unique một phần `WHERE status = 'committed'`, áp cho toàn công ty. Hình dạng index theo `project_cdt_invoices`, nhưng index đó chỉ theo từng công trình (đã sửa sau red-team). Khóa lưu dạng chuẩn: xem phase 1. `project_invoice_lines` chỉ thêm một khóa ngoại nullable.
5. `ANTHROPIC_API_KEY` là **tùy chọn** trong `lib/env.ts`, vì nếu bắt buộc thì cả ERP không khởi động được. Thêm biến này vào danh sách `environment:` của docker compose.
6. Dùng `claude-opus-5-5`, gửi PDF dạng base64, lấy kết quả có cấu trúc bằng zod. Bước 1 của phase 2 kiểm `zodOutputFormat` với zod 4, nếu không được thì dùng `z.toJSONSchema`.
7. Kiểm số học: từng dòng, tổng dòng, VAT theo thuế suất, tổng thanh toán. Phần chênh làm tròn của VAT được dồn vào một dòng để tổng VAT lưu bằng đúng số in trên hóa đơn.
8. Khi trùng với dòng nhập tay hoặc dòng import từ workbook (các dòng này không có ký hiệu): yêu cầu tick xác nhận, không chặn.
9. MST lạ: người duyệt chọn NCC có sẵn. Chỉ lưu MST vào NCC khi NCC đó chưa có MST và không NCC nào khác đang giữ MST này. Không tạo NCC ở màn này.
10. **Hoàn tác:** xóa mềm các dòng qua `update` có audit, gọi `syncDerivedTransactions`, không gọi AI lại.
11. Đăng ký route và action mới vào `test/risk-manifest*.ts` và `test/unit/module-release-entrypoints.test.ts`. Test tích hợp chỉ chạy trên 127.0.0.1:5435. Sao lưu DB trước khi chạy migration.

## Bất đồng và quyết định

| # | Điểm | Bản 1 | Bản 2 | Bản 3 | Chọn | Lý do |
|---|---|---|---|---|---|---|
| 1 | Số bảng | 1, mỗi file 1 hóa đơn | 1, mỗi file 1 hóa đơn | 2 (file + hóa đơn), nhiều hóa đơn/file | **1 bảng, chặn file nhiều hóa đơn** | Chưa biết file nhiều hóa đơn có hay gặp không. Hỏi chủ doanh nghiệp ở bước kiểm định. |
| 2 | AI trả số thế nào | chuỗi đúng như in, code parse | số JSON | số JSON | **Chuỗi như in + bộ parse cố định** | Khớp quyết định đã chốt "làm sạch số do code làm". `parseNumberCell` hiện có không đọc được dạng `1.234.567` (`lib/du-an/dt-hd-tt/entry-cell-parse.ts:41-46`). |
| 3 | Lưu bản đang sửa | `reviewJson` + version trên server | chỉ ở trình duyệt, server kiểm lại lúc ghi | `draftJson` trên server | **Chỉ ở trình duyệt** | Hóa đơn trung bình khoảng 5 dòng. Server kiểm lại toàn bộ lúc ghi nên vẫn an toàn. |
| 4 | Gọi AI | action riêng, giành quyền bằng trạng thái `extracting`, thu hồi sau 10 phút | chung action upload | có thử lại | **Action riêng, có giành quyền** | Bảo đảm "AI đọc một lần" ngay cả khi mở hai tab. |
| 5 | Chặn sửa kết quả AI | trigger DB | chỉ bằng code | chỉ bằng code | **Code + CHECK, không trigger** | Repo chưa có tiền lệ trigger. |
| 6 | Giới hạn file | 15 MB | 10 MB | 20 MB | **10 MB** | Đủ cho hóa đơn. Base64 vẫn dưới mức 32 MB của API. |
| 7 | Hóa đơn điều chỉnh | chép đúng như in + xác nhận | AI tự đổi dấu | AI chép như in, code đổi dấu + xác nhận | **AI chép, code đổi dấu, bắt buộc xác nhận** | AI chỉ chép lại, code quyết định. |
| 8 | Hóa đơn thay thế | xác nhận | cảnh báo | chặn khi bản gốc còn trong sổ | **Hỏi chủ doanh nghiệp**, đề xuất chặn khi tìm thấy bản gốc | Tránh tính trùng tiền. |
| 9 | Ai được gắn MST vào NCC | chỉ admin | chỉ admin | người có quyền `create`, chỉ khi NCC chưa có MST | **Hỏi chủ doanh nghiệp**, đề xuất chỉ admin | Hiện nay sửa NCC là việc chỉ admin làm (`lib/master-data/supplier-service.ts:80-82`). |
| 10 | Hoàn tác khi dòng đã bị sửa | vẫn xóa mềm | từ chối | vẫn xóa mềm | **Từ chối** | Theo tiền lệ hoàn tác sổ: dòng đã sửa sau khi ghi thì bị từ chối (`du-an-book-rollback.ts:94-116`). |
| 11 | Số HĐ lưu trên dòng | như in | bỏ số 0 đầu | bỏ số 0 đầu | **Giữ như in. Bỏ số 0 đầu chỉ trong khóa chống trùng** | Bản sao dev có 30/56 số HĐ khác nhau giữ số 0 đầu (truy vấn chỉ đọc ngày 01/12). Bỏ số 0 sẽ lệch với sổ hiện có. |
| 12 | Fallback khi AI từ chối | không | không | không | **Bật `fallbacks: "default"` nếu `beta.messages.parse` hỗ trợ, và lưu `response.model`** | Đây là mặc định của skill claude-api. Bản ghi vẫn biết model nào đã đọc. |
| 13 | Timeout | client 180 s; tx 120 s | 90 s, thử lại 1 lần; tx 30 s | 180 s, thử lại 2 lần; tx 60 s | ~~Client 120 s, thử lại 1 lần; tối đa 200 dòng~~ → **sau red-team: streaming, `max_tokens` 32000, timeout 300 s, `maxRetries: 0`, `MAX_LINES` lấy từ số đo ở spike; tx 60 s** | Hạn mức ban đầu mâu thuẫn với giới hạn 200 dòng (red-team #5). |
| 14 | Chọn nhiều file | không | có, chạy lần lượt | 2 file song song | **Có, chạy lần lượt** | Chủ doanh nghiệp duyệt theo lô; chạy lần lượt là đơn giản nhất. |

## Điểm riêng của từng bản được giữ lại

- **Bản 1:** trước khi gọi AI, chạy kiểm công trình ở chế độ chỉ đọc để không tốn tiền gọi AI vô ích. Tick "đã so số, ký hiệu, MST, ngày với PDF" là bắt buộc, vì các trường này không có phép kiểm số học nào. Giới hạn số dòng mỗi hóa đơn (nay là `MAX_LINES`, lấy từ số đo). Kiểm tra cổng 5435 ngay trong file test tích hợp.
- **Bản 2:** cập nhật trạng thái `committed` trước khi ghi dòng, để vi phạm unique xảy ra trước mọi lần ghi có audit. Có "công tắc tắt" bằng cách gỡ khóa API.
- **Bản 3:** có cột "Nguồn" trong Sổ hóa đơn. Ghi chú trên dòng điều chỉnh nêu hóa đơn gốc. Mỗi lần mở trang thì tính lại việc khớp MST, nên MST admin vừa thêm sẽ được nhận ngay mà không cần gọi AI. Smoke test trên production chỉ bỏ hóa đơn, không ghi vào sổ.
