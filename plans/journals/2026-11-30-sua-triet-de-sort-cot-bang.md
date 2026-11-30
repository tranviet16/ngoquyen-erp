# 2026-11-30 — Sửa triệt để sort theo cột

Chủ đầu tư báo sort "chưa ổn" mà không chỉ màn nào. Đợt sửa 20/08 đã chuẩn hóa chu kỳ ba trạng thái, và chu kỳ đó vẫn đúng. Lỗi nằm ở giá trị đem ra so sánh. `semanticCompare` âm thầm quay về so chuỗi khi giá trị không parse được theo kiểu cột, nên lưới lưu ngày `dd/MM/yyyy` với `kind: "text"` xếp theo ngày trong tháng. Lỗi đó qua được cả 85 test sort lúc ấy.

Bài học chính: một bộ so sánh "khoan dung" che lỗi ở điểm gọi. Giờ `kind` là bắt buộc. Giá trị không hợp lệ xếp sau giá trị hợp lệ, trước ô trống, và có cảnh báo dev. Có thêm một test quét mã nguồn chặn cột lưới dựng từ `formatDate(` mà không khai báo kiểu sort. Kongming đề xuất hướng này và cũng là bên bác ý tưởng cho bộ so sánh "tự đoán chuỗi trông giống ngày".

Những điều không thấy được nếu chỉ đọc code:
- Engine nhóm cũ sort theo đoạn liền nhau, không theo bucket. Cân đối vật tư và Định mức chèn khối nhóm vật tư vào giữa các dòng lẻ nên sort bị cắt đoạn.
- "Nhóm di chuyển theo tổng" chỉ đúng với cột tiền cộng được. Với %, đơn giá và số lượng khác đơn vị, nhóm phải xếp theo dòng con đứng đầu (`groupAggregate: "extreme"`).
- Review độc lập bắt được một chỗ: khối vật tư chỉ hiện dòng nhãn ở chế độ "Thi công vs DT". Ở chế độ khác, coi khối là đơn vị làm bảng trông như sort sai, dù về logic thì đúng.
- `deriveResourceSpec` ghi đè `base.sortable`, nên khóa sort thêm tay phải gộp vào sau khi derive. Test đơn vị không bắt được lỗi này; kiểm trên trình duyệt mới thấy.
- Build ngay trong checkout OneDrive lỗi `EPERM` do OneDrive khóa thư mục `.next`; phải build trong worktree ngoài OneDrive.

Quyết định của chủ đầu tư: cột tiền và số di chuyển nhóm theo tổng nhóm; hạng mục theo workbook và SL-DT giữ thứ tự; cột Chủ thể và NCC sort theo tên.
