# Hướng Dẫn Sử Dụng — Hộp Tệp AI

**Dành cho:** mọi nhân viên được cấp quyền tải tệp; chủ doanh nghiệp
**Vị trí:** menu **Vận hành → Hộp tệp AI** (`/hop-tep-ai`)

---

## 1. Tổng Quan

Hộp tệp AI là một chỗ cố định để gửi giấy tờ: hóa đơn, hợp đồng, phiếu giao hàng, biên bản nghiệm thu, dự toán, công văn… Nhân viên chỉ cần tải tệp lên. Chủ doanh nghiệp cho AI đọc, AI đề xuất tệp là loại gì, thuộc dự án nào, đối tác nào, kèm câu trích làm căn cứ. Chủ xác nhận từng tệp, rồi tệp được chuyển sang đúng nơi xử lý.

**AI chỉ đề xuất.** AI không tự ghi sổ hay sửa dữ liệu nền. Mọi con số vẫn qua bước duyệt của module đích (ví dụ trang duyệt hóa đơn ở Sổ hóa đơn).

Quyền:

| Việc | Ai làm được |
|---|---|
| Tải tệp lên, xem tệp mình đã tải | Người được cấp quyền **tạo** ở module Hộp tệp AI |
| Bỏ tệp của mình khi tệp chưa được xử lý | Người tải lên |
| Cho AI đọc, xem đề xuất, xác nhận, lưu vào hồ sơ dự án | Chỉ tài khoản chủ doanh nghiệp |

Module mới mở ở trạng thái **Đang phát triển**: chỉ admin vào được cho tới khi admin bật ở trang phát hành module. Sau đó admin cấp quyền cho từng người ở trang phân quyền.

---

## 2. Nhân Viên: Tải Tệp Lên

1. Chọn **Dự án (nếu biết)**: danh sách chỉ gồm dự án bạn được xem. Có thể bỏ trống.
2. Ghi **Ghi chú** ngắn nếu cần (tối đa 200 ký tự), ví dụ "hóa đơn xi măng tháng 11".
3. Bấm **Chọn tệp để tải lên** và chọn một hoặc nhiều tệp. Dự án và ghi chú áp cho cả đợt.

Tệp nhận: PDF, JPG, PNG hoặc Excel (.xlsx), mỗi tệp tối đa 20 MB. Tệp được tải lần lượt; đừng rời trang khi còn tệp đang tải.

- Tải lại đúng tệp mình đã tải (cùng nội dung) sẽ báo **Đã có**, không tạo bản thứ hai.
- Bảng bên dưới chỉ hiện tệp của bạn: tên tệp, thời gian, trạng thái (**Chờ xử lý**, **Đang đọc**, **Chờ chủ xác nhận**, **Đã chuyển**, **Đã bỏ**…). Bạn không thấy kết quả AI đọc.
- Bấm tên tệp để mở tệp ở tab mới. Bấm **Bỏ** để bỏ tệp khi tệp còn **Chờ xử lý**.

Chủ doanh nghiệp nhận một thông báo cho mỗi đợt tải (các tệp tải cách nhau không quá 10 phút tính là một đợt).

---

## 3. Chủ Doanh Nghiệp: Cho AI Đọc

Trang của chủ có bốn tab:

| Tab | Gồm |
|---|---|
| **Chờ cho AI đọc** | Tệp mới tải và tệp đang chờ máy đọc |
| **Chờ xác nhận** | Tệp AI đã đọc xong, chờ chủ xác nhận |
| **Đã chuyển** | Tệp đã chuyển sang module đích, kèm link |
| **Chưa rõ** | AI không đọc được tài liệu, hoặc đã hết 3 lượt đọc |

Tệp hiện **Kẹt — chọn để đọc lại** (đang đọc mà quá 10 phút không còn việc ở máy đọc) chọn lại được ở tab **Chờ cho AI đọc**; lần đọc lại dùng thêm một lượt. Trang của chủ cũng tự nhận kết quả đọc của hóa đơn vừa chuyển sang Sổ hóa đơn, không cần mở trang Nhập từ PDF của từng dự án.

1. Ở tab **Chờ cho AI đọc**, tick các tệp cần đọc (tối đa 20 tệp mỗi lần), bấm **Cho AI đọc**.
2. Tệp chuyển sang **Đang chờ máy đọc**. Trang tự nhận kết quả 5 giây một lần; mỗi tệp thường xong trong vài phút.
3. Khi máy đọc tạm dừng (hết lượt của ghế, đăng xuất), trang báo **AI tạm dừng** và lượt đọc không bị trừ.

Ghi chú:

- AI chỉ đọc **5 trang đầu** của PDF để phân loại.
- Tệp Excel xem mục 4a: nhận diện mẫu trước, không tốn lượt AI.
- Hai người tải cùng một tệp: chủ thấy dòng **Trùng nội dung với #n**.
- AI chỉ chạy khi hệ thống ở chế độ máy đọc (`cli`). Ở chế độ khác, nút **Cho AI đọc** bị tắt và trang ghi lý do.

---

## 4a. Chủ Doanh Nghiệp: Bảng Excel

Tệp Excel (.xlsx) hiện **Chờ nhận diện mẫu**. Tick các tệp Excel ở tab **Chờ cho AI đọc** rồi bấm **Nhận diện mẫu Excel**. Hệ thống không dùng AI: nó kiểm tệp có an toàn để mở không, rồi so tên sheet và dòng tiêu đề với các mẫu của màn **Quản trị → Import**:

| Mẫu nhận diện được | Ghi chú |
|---|---|
| Đối chiếu DT-HĐ-TT (file Cân đối vật tư của đội) | Dự án chọn ở bước xem trước của màn import |
| Bảng cân đối vật tư (Dự toán + Hóa đơn) | Chỉ nhập cho công trình cố định MNTC-GD1 |
| Dự toán — Tổng hợp VT | Chỉ nhập cho công trình cố định MNTC-GD1 |
| Công nợ Nhân công | Có thể tạo đội, chủ thể hoặc công trình mới |
| Quản lý Dự án Xây dựng | Có thể tạo công trình mới; thẻ hiện mã công trình đọc trong tệp |
| Tài chính NQ 2025 | |
| SL - DT | |

Kết quả:

- **Khớp một mẫu:** tệp sang tab **Chờ xác nhận**. Trên thẻ, loại tài liệu là **Bảng Excel theo mẫu import**; bấm **Xác nhận và tạo bản xem trước import**. Hệ thống tạo một bản xem trước ở màn import (chưa ghi dữ liệu nào) và tab **Đã chuyển** có link tới đó. Duyệt và ghi ở màn import như import tay.
- **Khớp nhiều mẫu:** thẻ hỏi chọn đúng mẫu, chỉ trong các mẫu đã khớp.
- **Mẫu chỉ nhập cho công trình cố định** (MNTC-GD1): thẻ hiện dòng "Công trình:" đọc trong tệp và cảnh báo nếu dự án người tải gợi ý khác. Phải tick **Tệp này đúng là của công trình MNTC-GD1** thì mới xác nhận được.
- **Không khớp mẫu nào:** tệp ở lại với ghi chú **Không khớp mẫu — cho AI đọc bản tóm tắt được**. Bấm **Cho AI đọc** để AI đọc bản tóm tắt (tối đa 10 sheet × 60 dòng đầu); AI chỉ xếp được tệp là **Văn bản khác** hoặc không đọc được.
- **Tệp hỏng hoặc bất thường** (nghi zip bomb, quá 500 mục, giải nén quá 50 MB): tệp sang tab **Chưa rõ** kèm lý do; bỏ tệp hoặc import tay.

Bảng Excel cũng có thể xác nhận là **Văn bản khác** để chỉ giữ bản tóm tắt. Hồ sơ dự án chỉ nhận PDF, JPG, PNG, nên tệp Excel không có nút **Lưu vào hồ sơ dự án**.

## 4. Chủ Doanh Nghiệp: Xác Nhận Từng Tệp

Bấm tên tệp để mở trang của tệp. Bấm **Mở tệp ↗** để xem tài liệu ở tab mới và đối chiếu.

Phần trên là những gì AI đọc được: loại tài liệu, số và ngày tài liệu, tóm tắt, **căn cứ** (câu trích từ tài liệu) và cảnh báo. Phần dưới là **thẻ xác nhận**:

- **Loại tài liệu:** AI điền sẵn, chọn lại nếu sai.
- **Dự án:** luôn phải chọn, trừ khi dự án người tải gợi ý trùng với dự án AI đề xuất. Có tối đa 3 lựa chọn lấy từ ERP, kèm **Khác…** (tìm trong mọi dự án đang hoạt động) và **Không có trong danh sách**. AI tự nhận "độ tin cao" cũng không bỏ được câu hỏi này.
- **Chủ thể:** lấy theo dự án đã chọn. Nếu bên mua trên giấy có vẻ khác chủ thể của dự án, thẻ hiện cảnh báo màu vàng.
- **Đối tác trên giấy là:** nhà cung cấp, đội thi công, chủ đầu tư hay không có. AI chọn sẵn (ghi "AI đọc"); chọn lại nếu AI đọc nhầm vai trò.
- **Nhà cung cấp / Đội thi công:** điền sẵn khi khớp đúng một (NCC khớp MST trước, rồi khớp tên). Khớp nhiều hoặc không khớp thì thành câu hỏi. Đổi vai trò đối tác thì chọn trong cả danh sách bằng **Khác…**.

Không có nút "xác nhận nhanh": mỗi tệp xác nhận riêng, mọi câu hỏi phải được trả lời. Sau khi bấm:

| Loại đã chọn | Kết quả |
|---|---|
| **Hóa đơn đầu vào** (nút **Xác nhận và cho AI đọc chi tiết**) | Tệp sang **Nhập từ PDF** của Sổ hóa đơn dự án đã chọn và được xếp cho máy đọc. Duyệt và ghi sổ như hướng dẫn Đối chiếu DT-HĐ-TT §4.3. Hóa đơn phải là PDF ≤ 10 MB, ≤ 10 trang. Nếu PDF đó đã có ở Sổ hóa đơn và đã đọc, tệp được nối tới PDF có sẵn, không đọc lại. |
| **Hợp đồng** (nút **Xác nhận và gắn vào hồ sơ hợp đồng**) | Sau khi chọn dự án, thẻ hiện tối đa 3 hồ sơ hợp đồng của dự án khớp nhất (cùng NCC / đội, số hợp đồng, ngày ký), **Khác…** (mọi hồ sơ của dự án) và **Tạo hồ sơ mới** (tên, ngày ký, tên đối tác điền sẵn từ tài liệu; giá trị hợp đồng không lấy từ AI — nhập sau ở trang hợp đồng). Tệp được gắn làm bản scan; tab **Đã chuyển** có link tới trang hợp đồng. Nếu gắn tệp lỗi, trang của tệp có nút **Gắn tệp lại** — bấm lại không bao giờ tạo hồ sơ thứ hai. Chỉ nhận PDF, JPG, PNG. |
| **Các loại khác** | Tệp được giữ ở dạng **Chỉ tóm tắt** (tab **Đã chuyển**). |

Tệp **Chỉ tóm tắt** đã gắn dự án có nút **Lưu vào hồ sơ dự án**: hệ thống tạo một tài liệu loại "Khác" ở tab **Hợp Đồng** của dự án và gắn tệp làm bản scan. Nếu gắn tệp lỗi, bấm lại: hệ thống dùng lại tài liệu đã tạo, không tạo bản thứ hai.

---

## 5. Bỏ Tệp

- Chủ bỏ được tệp ở mọi bước. Tệp đang chờ máy đọc thì việc đọc được rút lại; kết quả về muộn bị bỏ qua.
- Bỏ tệp đã chuyển chỉ gỡ khỏi Hộp tệp AI: hóa đơn ở Sổ hóa đơn, tài liệu ở tab Hợp Đồng giữ nguyên.

---

## 6. Câu Hỏi Thường Gặp

**Vì sao dự án luôn phải chọn?** Tài liệu có thể chứa câu cố ý dẫn AI chọn sai dự án. Bắt chủ chọn dự án là cách chắc chắn nhất để tệp không vào nhầm sổ.

**AI đọc sai loại tài liệu thì sao?** Chọn lại loại đúng trên thẻ. Nếu tệp không xử lý được, bấm **Bỏ** và nhập tay ở module tương ứng.

**Nhân viên có thấy AI đề xuất gì không?** Không. Nhân viên chỉ thấy trạng thái tệp của mình.
