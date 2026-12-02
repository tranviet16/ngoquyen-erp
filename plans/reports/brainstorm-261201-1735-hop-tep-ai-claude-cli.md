# Hộp tệp AI dùng Claude Code CLI — chốt brainstorm

Ngày 01/12/2026. Đầu vào cho bước lập kế hoạch. Repo công khai: không ghi tên NCC, số HĐ hay số tiền.

## Mục tiêu

ERP có một chỗ cố định ("Hộp tệp AI") để tải tệp lên. AI đọc tệp và đề xuất: loại tài liệu, module/luồng đích, dự án, chủ thể (`Entity`), NCC hoặc đội, kèm độ tin cậy và trích dẫn làm bằng chứng. Khi AI chưa chắc, màn hình hỏi chủ doanh nghiệp bằng câu hỏi có lựa chọn lấy từ dữ liệu ERP. Sau khi chủ xác nhận, tệp chuyển sang luồng duyệt và ghi sẵn có của module đó. AI không bao giờ tự ghi sổ.

## Quyết định của chủ doanh nghiệp (01/12/2026)

1. AI chạy qua Claude Code CLI trên máy VIETPC, không dùng API key.
2. Chỉ chủ doanh nghiệp kích hoạt việc đọc ("Cho AI đọc"). Nhân viên được tải tệp lên nhưng không kích hoạt AI.
3. Tài khoản Claude trên máy thuộc gói Team / Enterprise.
4. Phạm vi gồm: hóa đơn đầu vào PDF, Excel theo mẫu import, phiếu giao hàng / nhập vật tư, hợp đồng scan, cùng dự toán, nghiệm thu và các văn bản khác cần đọc và phân tích.
5. PR #46 giữ lại, đổi cách gọi AI sang worker CLI trên chính nhánh đó rồi mới merge.

## Ràng buộc

- ERP chạy trong Docker, còn CLI nằm trên Windows host. Vì vậy cần một worker chạy trên host. Worker nhận việc qua hai endpoint nội bộ của app (nhận việc, trả kết quả) có mã bí mật riêng, và đọc tệp từ thư mục upload đã mount. Worker không cần mật khẩu Postgres.
- Lệnh gọi CLI: `claude -p --output-format json --json-schema … --allowedTools Read --permission-mode dontAsk --no-session-persistence`. Lệnh chạy trong một thư mục tạm riêng cho từng việc. Kết quả lấy ở trường `structured_output` và được kiểm lại bằng zod ở app.
- Không dùng `--bare`, vì flag này buộc dùng API key. Không có `--bare`, CLI nạp hooks, CLAUDE.md và MCP của hồ sơ người dùng. Do đó worker chạy dưới một tài khoản Windows riêng, sạch cấu hình, đăng nhập Claude một lần.
- Chạy mỗi lần một việc, quá 5 phút thì dừng, tối đa 3 lượt đọc mỗi tệp. Khi CLI bị đăng xuất hoặc chạm giới hạn, cả hàng đợi tạm dừng, màn hình báo "AI tạm dừng" và lượt đọc không bị trừ. Log chỉ ghi mã việc, thời lượng, loại lỗi và mã thoát, không ghi nội dung.
- Tệp tải lên có thể chứa câu dụ AI. CLI chỉ được đọc, và mọi giá trị định tuyến phải là mã có trong danh sách ứng viên mà app gửi kèm.
- Điều khoản (code.claude.com/docs/en/legal-and-compliance): đăng nhập OAuth dành cho người mua gói và cho việc dùng thông thường. Anthropic không cho chuyển yêu cầu qua thông tin đăng nhập gói thay cho người dùng khác; ai xây sản phẩm hay dịch vụ thì nên dùng API key. Gói Team / Enterprise chịu Commercial Terms. Vì chỉ chủ kích hoạt nên cách dùng này được coi là dùng thông thường. Nếu sau này muốn nhân viên kích hoạt thì chuyển sang API key.

## Không làm

- Ghi sổ tự động khi chưa có người xác nhận.
- Tệp chứa nhiều hóa đơn, hóa đơn ngoại tệ, hoặc một hóa đơn chia cho nhiều công trình (như PR #46).
- Cho nhân viên kích hoạt AI.

## Chia đợt đề xuất

1. **Worker CLI, làm trên nhánh PR #46.** Thêm hàng đợi việc, hai endpoint và worker trên Windows. Thay lời gọi `extractInvoice` (SDK) bằng xếp hàng; kết quả vẫn qua `invoiceExtractionSchema`. Đường SDK giữ làm dự phòng, tắt mặc định. Merge PR #46 sau khi chạy thật với 10 hóa đơn.
2. **Hộp tệp AI và bộ định tuyến.** Thêm trang tải lên chung, bước AI phân loại và đề xuất đích, thẻ câu hỏi khi chưa chắc, nhóm "chưa rõ". Bàn giao cho hai luồng sẵn có: hóa đơn PDF sang trang duyệt của PR #46; Excel theo mẫu sang màn preview của `lib/import/`, trong đó mẫu được nhận diện theo chữ ký sheet, AI chỉ gợi ý dự án và chủ thể.
3. **Luồng mới cho từng loại, làm lần lượt:** phiếu giao hàng / nhập vật tư, hợp đồng scan, dự toán, nghiệm thu. Văn bản khác vào nhóm "chưa rõ", kèm tóm tắt của AI để chủ tự chuyển.

## Nghiệm thu

- Tải lên 10 tệp mẫu mỗi loại đã làm. Trong 5 phút sau khi chủ bấm "Cho AI đọc", mỗi tệp có đề xuất kèm trích dẫn.
- Không có dòng sổ nào trước khi người duyệt xác nhận. Mỗi lần ghi có audit.
- Khi đăng xuất CLI, màn hình báo "AI tạm dừng" và lượt đọc không giảm.
- Tệp có câu dụ AI trong nội dung không gây thao tác nào ngoài đọc. Đích đề xuất ngoài danh sách ứng viên bị app từ chối.
- Nhân viên không có quyền kích hoạt AI (kiểm bằng test).

## Câu hỏi còn mở (giải trong bước lập kế hoạch)

1. Sau hóa đơn và Excel, làm loại nào trước: phiếu giao hàng, hợp đồng, dự toán hay nghiệm thu?
2. "Nghiệm thu" và "dự toán" dạng PDF hoặc scan đi vào bảng nào? Cần scout `du-an`, `sl-dt` và các adapter dự toán.
3. Với "văn bản khác cần đọc và phân tích", kết quả mong muốn là gì: tóm tắt lưu kèm dự án, gắn tệp vào hồ sơ dự án, hay chỉ phân loại?
4. Tài khoản Windows riêng cho worker: chủ doanh nghiệp cần tạo và đăng nhập Claude trên tài khoản đó.
5. Nên nâng cấp và ghim phiên bản CLI. Còn phải kiểm thật trên máy: bản 2.1.143 có đọc PDF qua Read không, và đăng nhập giữ được bao lâu.
