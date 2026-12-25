---
title: "Hộp tệp AI: đọc lại phiếu giao hàng và mở lại tệp chỉ tóm tắt"
description: "Hai nút trên trang của tệp để xử lý ảnh đã đọc bằng máy đọc cũ hoặc bị xếp nhầm loại, và chặn tab cũ ghi vào sổ."
status: completed
priority: P1
branch: feat/hop-tep-ai-reread-files
tags: [feature, hop-tep-ai, vat-tu-ncc]
blockedBy: []
blocks: []
created: 2026-12-25
---

# Hộp tệp AI: đọc lại và mở lại tệp

## Vì sao

Máy đọc nhiều phiếu chỉ áp dụng cho lần đọc mới. Tệp đã đọc trước đó giữ kết quả cũ, và trang của tệp không có cách nào đọc lại: `extraction` chỉ ghi được một lần. So 34 ảnh với kết quả đọc thì còn 4 ảnh vướng:

- Một ảnh 2 phiếu, máy đọc cũ chỉ chép 1 phiếu, chưa ghi sổ.
- Ba ảnh biên nhận ca máy (10 tờ) được xếp là "văn bản khác", đã đóng ở dạng chỉ tóm tắt, chưa vào sổ.

Hiện chỉ có cách bấm **Bỏ** rồi tải ảnh lên lại, và phải còn ảnh gốc.

## Hợp đồng

- **Kết quả:** đọc đủ và ghi được cả 4 ảnh ngay từ trang của tệp.
- **Ràng buộc:** không migration; không đổi prompt hay JSON schema đọc phiếu; mọi từ chối xảy ra trước khi đụng tới kết quả cũ; không đọc thử bằng máy đọc thật.
- **Ngoài phạm vi:** đọc lại tệp đã ghi sổ; thêm phiếu bằng tay; đọc lại nghiệm thu, dự toán, báo giá.
- **Đạt khi:**
  1. Tệp phiếu giao hàng chờ duyệt đọc lại được, giữ NCC và công trình đã xác nhận.
  2. Tệp chỉ tóm tắt chưa lưu vào hồ sơ dự án mở lại được và xác nhận thành loại khác.
  3. Trang mở với kết quả cũ không ghi được dòng nào vào sổ.
  4. Xếp việc hỏng thì kết quả cũ còn nguyên.

## Cách làm

`HTA` = `lib/hop-tep-ai`, `UI` = `app/(app)/hop-tep-ai/[itemId]`.

| Việc | Quy tắc | Chỗ sửa |
|---|---|---|
| Đọc lại | Một lệnh compare-and-set: `extracted` → `extracting`, xóa `extraction`, lượt về 1, mốc đọc mới. Đòi đúng mốc đọc và lựa chọn trang đang hiện | `HTA/delivery-reread.ts` (mới), `HTA/detail-read.ts` |
| Xếp việc hỏng | Trả lại trạng thái, kết quả, số lượt, mốc đọc cũ; audit `ai_refund`. Lệnh giành quyền và audit giữ kết quả cũ đi cùng một transaction | như trên |
| Việc đọc biến mất | Quá 10 phút thì trang của tệp có nút **Cho AI đọc chi tiết lại** | `HTA/inbox-queries.ts`, `UI/page.tsx` |
| Lần đọc mới hỏng | Theo đường có sẵn: về `proposed`, có nút đọc lại. Kết quả cũ nằm ở audit `ai_read_request` | không sửa |
| Mở lại | Một lệnh compare-and-set: `handed_off` với đúng `{kind: "summary_only"}`, chưa đọc chi tiết → `proposed`, giai đoạn `classify`, 0 lượt; xóa bàn giao và lựa chọn cũ; audit `reopen` | `HTA/inbox-reopen.ts` (mới) |
| Tab cũ | Trang giữ mốc đọc (`readToken`) và gửi kèm khi ghi, tải lại danh mục, đọc lại, "chỉ giữ tóm tắt". Server so trước; lúc ghi và lúc giữ tóm tắt thì so lại dưới khóa dòng | `HTA/delivery-commit*.ts`, `HTA/handoff-tx.ts`, `HTA/delivery-review-*.ts` |
| Câu báo thiếu phiếu | Chỉ tới nút **Đọc lại** thay cho "bỏ tệp rồi tải lại" | `HTA/delivery-slip-set.ts` |

## Kiểm

- Test tích hợp: đọc lại thành công, bị từ chối ở mọi trạng thái khác, AI tắt, xếp việc hỏng, lần đọc mới hỏng, kết quả muộn của lần trước; ghi bằng mốc đọc cũ; mở lại, bị từ chối khi đã lưu hồ sơ hoặc đã đọc chi tiết, bấm song song với lưu hồ sơ.
- `npx tsc --noEmit`, `npm run lint`, `npm run test`, test tích hợp Hộp tệp AI, `npm run build`.
- Xem trang thật ở máy phát triển với dữ liệu tổng hợp.

## Rủi ro

- Đọc lại làm mất kết quả cũ khi lần đọc mới hỏng: hộp hỏi lại nói rõ; bản cũ còn trong audit; cho đọc lại được.
- Ba ảnh biên nhận có ngày chồng nhau: ghi xong một tệp rồi mới mở tệp kế tiếp để trang báo trùng.
- Quay lui: phát hành lại ảnh container trước. Không có thay đổi cấu trúc dữ liệu.

## Kết quả

Đã gộp (#94) và phát hành 25/12/2026 09:14 ở `e9d1a58` (đợt 16 trong `plans/261201-1051-hop-tep-ai-claude-cli/reports/trien-khai-production-hop-tep-ai.md`). Còn chờ chủ xử lý bốn tệp trên production.

- Test tích hợp Hộp tệp AI: 16 tệp, 228 test đạt, trên Postgres tạm trống. `tsc`, lint phần đã sửa và `npm run build` đạt.
- Test đơn vị: 2956 đạt. Một test quét cả kho mã (`verify-risk-manifest`) quá 5 giây khi chạy cả bộ trên máy này; chạy riêng thì đạt trong 0,3 giây. Lỗi hết giờ này đã có trong log ngày 22/12 và 24/12, trước thay đổi này.
- Đã đi hết luồng trên trang với dữ liệu bịa và máy đọc giả: đọc lại, tab cũ bị chặn, mở lại, lần đọc hỏng rồi đọc tiếp, việc kẹt, ghi hai phiếu.
- Rà soát độc lập nêu 7 điểm. Đã sửa: tab cũ đóng được tệp vừa đọc lại; kết quả cũ mất dấu khi ứng dụng dừng giữa chừng; mở lại không đặt lại lượt đọc; hộp hỏi lại chưa nói kết quả cũ mất ngay; lời khuyên đọc lại lặp vô ích; mất kết nối làm mất bản đang sửa; thiếu test.
- Chưa kiểm: đọc bằng máy đọc thật trên 4 ảnh, do chủ bấm trên production.
