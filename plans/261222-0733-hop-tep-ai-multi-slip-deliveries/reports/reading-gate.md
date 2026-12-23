# Bước thử ảnh thật: kết quả

**Ngày:** 2026-12-22. **Kết luận: đạt ở vòng 2.** Vòng 1 hỏng điều kiện 3 một lần; chủ chọn sửa prompt và cho đọc lại đủ 21 lượt; vòng 2 đạt cả sáu điều kiện ở cả 21 lần đọc.

Báo cáo chỉ ghi số đếm và loại lỗi. Ảnh, kết quả thô và script nằm ngoài repo.

## Vòng 2 (kết quả quyết định)

Prompt thêm một câu: số kiện nhân số lượng mỗi kiện ra tổng thì lấy tổng và đơn vị của tổng. Phase 5 phải chuyển máy đọc đúng bản có mã băm này.

- SHA-256 của prompt (tệp tên `document.jpg`): `01c8ff38a3b1fd981ec65dd883d0b41a24f74bdf8e8ac5335a04d61dc76c938b`
- SHA-256 của JSON Schema: `992936ca1ff24e83b3df51055e5661a130c1c2b1bec98f3186a368b5d395f5be` (không đổi)

| # | Điều kiện | Vòng 2 |
|---|---|---|
| 1 | Chép mọi phiếu nguyên vẹn; tờ bị cắt vẫn được đếm | Đạt 21/21 (78 phiếu; ảnh D thấy 7 / 7 / 6 tờ, chép 4) |
| 2 | Không giá trị nào nằm nhầm sang phiếu khác | Đạt 21/21 |
| 3 | Ngày, số phiếu, số lượng đúng hoặc có báo nghi ngờ | Đạt 21/21. Số lượng 111/111, số phiếu 48/48. Ngày sai hoặc thiếu 15 lần, cả 15 đều có báo (năm của 1 phiếu ở C, ngày của 4 phiếu ở G) |
| 4 | Biên bản nhiều ngày là một phiếu 11 dòng | Đạt 3/3 |
| 5 | "nửa ca" thành số lượng dùng được | Đạt 3/3 |
| 6 | Dưới 1 USD, 8 lượt, 5 phút | Đạt 21/21: cao nhất 0,082 USD, 3 lượt, 29 giây. Tổng 1,26 USD |

Tổng số lượt đã dùng ở hai vòng: 42, đều được chủ cho phép. Phần dưới là vòng 1, giữ để đối chiếu.

## Cách chạy (cả hai vòng)

- Claude Code 2.1.334 (đúng bản ghim cho máy đọc), model `opus`, cờ và môi trường lấy từ `scripts/ai-worker/worker-core.mjs`, tài khoản của chủ, thư mục cấu hình riêng.
- Bảy ảnh, mỗi ảnh ba lần, một phiên bản prompt cho cả 21 lần của mỗi vòng.
- Đếm tay cả bảy ảnh trước khi đọc. So bằng script, rồi xem lại bằng mắt mọi chỗ lệch và tên nhà cung cấp trên ảnh B, D, F.
- Vòng 1, SHA-256 của prompt (tệp tên `document.jpg`): `10e2a50af5c58de5c82dcb1244e64fcb031d3d4ea12b917d88d69220e8a9b538`
- SHA-256 của JSON Schema: `992936ca1ff24e83b3df51055e5661a130c1c2b1bec98f3186a368b5d395f5be`

## Vòng 1: từng ảnh

| Ảnh | Nội dung | Phiếu chép (3 lần) | Số tờ thấy | Đọc sai có báo | Đọc sai không báo |
|---|---|---|---|---|---|
| A | 2 phiếu, xoay 90° | 2 / 2 / 2 | 2 / 2 / 2 | 0 | 0 |
| B | 4 phiếu, 3 nhà cung cấp | 4 / 4 / 4 | 4 / 4 / 4 | 0 | **1 số lượng (lần 3)** |
| C | 6 phiếu ca máy | 6 / 6 / 6 | 6 / 6 / 6 | năm của 1 phiếu, cả 3 lần | 0 |
| D | 4 phiếu nguyên, có tờ bị cắt và chồng giấy | 4 / 4 / 4 | 7 / 6 / 6 | 0 | 0 |
| E | 1 biên bản nhiều ngày, 11 dòng | 1 / 1 / 1 | 1 / 1 / 1 | 0 | 0 |
| F (giữ riêng) | 5 phiếu, 2 nhà cung cấp | 5 / 5 / 5 | 5 / 5 / 5 | 0 | 0 |
| G (giữ riêng) | 4 phiếu, ngày viết mờ | 4 / 4 / 4 | 4 / 4 / 4 | ngày của 4 phiếu, cả 3 lần | 0 |

Tổng: 78 phiếu, 111 dòng hàng, 48 lần đọc số phiếu.

## Vòng 1: từng điều kiện

| # | Điều kiện | Kết quả |
|---|---|---|
| 1 | Chép mọi phiếu nguyên vẹn; tờ bị cắt vẫn được đếm | Đạt 21/21 |
| 2 | Không giá trị nào nằm nhầm sang phiếu khác | Đạt 21/21 |
| 3 | Ngày, số phiếu, số lượng đúng hoặc có báo nghi ngờ | **Hỏng 1/21** (1/111 số lượng). Số phiếu đúng 48/48. Ngày sai hoặc thiếu 15 lần, cả 15 đều có báo |
| 4 | Biên bản nhiều ngày là một phiếu 11 dòng | Đạt 3/3 |
| 5 | "nửa ca" thành số lượng dùng được | Đạt 3/3 |
| 6 | Dưới 1 USD, 8 lượt, 5 phút | Đạt 21/21: cao nhất 0,098 USD, 3 lượt, 23 giây. Tổng 1,26 USD theo số CLI báo |

## Vòng 1: lỗi ở điều kiện 3

Ô số lượng của phiếu ghi một phép nhân: số kiện × số viên mỗi kiện = tổng số viên. Hai lần đọc lấy tổng. Lần thứ ba lấy số kiện, đơn vị là kiện, để tổng trong ghi chú và không báo nghi ngờ. Ghi vào sổ thì số lượng nhỏ hơn thực tế 1.000 lần.

Nguyên nhân có khả năng nhất nằm ở prompt: câu "Ghi hai đơn vị (ví dụ «5 tấn = 100 bao») thì lấy đơn vị ghi trước" đúng cho phiếu xi măng nhưng áp được cả vào phép nhân này. Prompt không có câu nào cho phép nhân.

**Đã sửa** (vòng 2), thêm trước câu đó:

> Ghi số kiện nhân số lượng mỗi kiện ra tổng (ví dụ «5 kiện × 200 = 1.000 viên») thì qty và unit là tổng và đơn vị của tổng, phép nhân đưa vào note.

## Ngoài điều kiện, cần biết khi làm trang duyệt

- **Tên công trình viết tay** bị đọc chệch ở ảnh C và D trong cả hai vòng, giống nhau trên mọi phiếu của cùng lần đọc. Ô này không nằm trong năm ô được báo nghi ngờ. Người duyệt tự chọn công trình, nên chữ này chỉ để tham khảo.
- **Ngày viết mờ** (ảnh G): cả bốn phiếu để trống ngày và chặn ghi như thiết kế; người duyệt phải tự nhập.
- Có một phiếu nằm trong cả ảnh B và ảnh D. Số phiếu đọc giống nhau ở cả sáu lần, nên kiểm trùng ở Phase 2 có thể bắt được trường hợp này.
