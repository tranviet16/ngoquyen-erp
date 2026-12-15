---
title: "Phase 4: Phát hành đợt 1 (chỉ xem)"
status: in-progress
effort: 0.5d
---

# Phase 4: Phát hành đợt 1 (chỉ xem)

## Tổng quan

Đưa phase 1–3 lên production và để chủ gán người nhận / mã trên tệp thật. Đợt này không ghi sổ; kết quả là số "Chưa ghi nhận" thật theo NCC và công trình (tách trước / sau mốc chuyển đổi), cùng chiều ngược "ERP có, sổ ngân hàng không" cho tệp mới — đầu vào cho đợt 2.

Ngữ cảnh: `docs/operations/deploy.md`; biên bản phát hành `plans/261201-1051-hop-tep-ai-claude-cli/reports/trien-khai-production-hop-tep-ai.md` (đợt 6 là mẫu gần nhất: kiểm trước chỉ đọc, sao lưu, một script dừng ở lỗi đầu tiên cho build + migrate + đổi container, kiểm sau). Production: app `ngoquyen-prod-erp` cổng 3001, DB `ngoquyen-bansao-pg` 127.0.0.1:5433. Mọi lệnh đọc `prod.env` cần chủ duyệt qua hook riêng tư; gộp build + migrate + up vào một script để hỏi một lần.

## Yêu cầu

- PR đợt 1 (phase 1–3) đã merge vào `main`, CI xanh, gồm kiểm `image-build`.
- Sao lưu DB production (kèm thư mục uploads) trước migration; ghi tên tệp sao lưu và SHA vào biên bản.
- Thời gian ngừng dưới 30 giây.

## Các bước

1. **Kiểm trước (chỉ đọc):** số migration đã chạy; hai bảng gán chưa có; hàng đợi AI rỗng, worker rảnh; image đang chạy (để rollback); không có tệp `bank_reconciliation` nào còn `handed_off` với bản đọc phiên bản 1 (tệp #9 đã bỏ 08/12; nếu có tệp khác: ghi id để chủ bấm "Đọc lại tệp").
2. **Sao lưu:** `erp-prod-<yyyymmdd-hhmm>.dump` + uploads.
3. **Phát hành:** một script dừng ở lỗi đầu tiên: build image từ commit merge, `migrate deploy` (một migration `…_hop_tep_ai_bank_payee_mappings`), đổi container.
4. **Kiểm sau:** số migration tăng 1; hai bảng có mặt với CHECK và unique một phần; health ok; trang trả 307 khi chưa đăng nhập; worker có nhịp sau khi đổi; log app không lỗi.
5. **Nghiệm thu với chủ trên tệp thật** (chủ thao tác trên trình duyệt của mình):
   1. tải tệp "Sổ chi tiết tài khoản" (toàn bộ TK 112) → "Nhận diện mẫu Excel" → "Mở bảng đối chiếu";
   2. gán người nhận → NCC / "không phải NCC" (NCC trùng tên đã được chọn sẵn, chủ kiểm rồi lưu) và mã → công trình / "không mang công trình";
   3. xem mục "Chưa ghi nhận" theo công trình × NCC, các cờ "khớp dòng của NCC khác", mục "Trước mốc chuyển đổi" (thu gọn); xem chiều ngược (hai nhóm trước / sau mốc); tải Excel;
   4. đo thời gian mở trang (lần đầu và các lần sau).
6. **Ghi biên bản** "Đợt 7" trong `trien-khai-production-hop-tep-ai.md`: commit, migration, sao lưu, kiểm trước / sau, số đếm nghiệm thu (UNC 331; số người nhận, số mã đã gán; số "Chưa ghi nhận" sau mốc; số "Sau ngày dữ liệu ERP" sau mốc (đợt 2 ghi được với xác nhận nhóm); số UNC ở mục "Trước mốc"; "Đã ghi sổ" và số có cờ NCC khác; "Không phải NCC"; số dòng chiều ngược; thời gian mở trang). Chỉ hash, số đếm, đường dẫn; không tên, không số tiền.
7. Ghi kết quả đo của đợt 6 còn treo (mở lần đầu 0,73 s, các lần sau ~0,24 s, đo 08/12) vào `plans/261207-0237-hop-tep-ai-doi-chieu-chi-ngan-hang/phase-04-…` và `plan.md` của kế hoạch đó, kèm nghiệm thu đợt 6.

## Rollback

Code: đổi container về image ghi ở bước 1 (hiện là `1d108ea`). DB: migration chỉ thêm hai bảng, không bảng nào cũ tham chiếu tới chúng — để nguyên khi quay code về; muốn gỡ hẳn thì chạy rollback ở đầu tệp migration sau khi đã sao lưu.

## Tiêu chí hoàn thành

- [x] Production chạy commit merge của PR đợt 1; kiểm sau đạt. (15/12 08:54: `d29ca1c` gộp đợt 1 và 2, ghi ở "Đợt 7" của biên bản phát hành Hộp tệp AI.)
- [ ] Chủ đã gán người nhận và mã trên tệp thật; mọi UNC 331 hiện NCC hoặc lý do chưa có; chiều ngược hiện với tệp mới; trang mở dưới 2 giây.
- [ ] Biên bản đợt 7 và nghiệm thu đợt 6 đã ghi, PR biên bản đã merge.

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Migration production lỗi | `migrate deploy` báo lỗi | Script dừng trước khi đổi container; app cũ vẫn chạy; sửa migration, phát hành lại |
| Tệp thật đọc lệch tổng trên production (khác tệp đã kiểm) | Bàn giao bị từ chối với thông báo có số liệu | Kiểm tệp ngoài repo bằng script phase 1; nếu kế toán xuất lại khác mẫu thì sửa bí danh cột, không nới kiểm tổng |
| Chiều ngược quá dài (dòng `thanh_toan` của sổ khác, trước kỳ tệp) | Chủ thấy chiều ngược nhiều dòng không liên quan | Chiều ngược chỉ xét kỳ của tệp như hiện nay; ghi số dòng vào biên bản; xem lại với chủ trước đợt 2 |
| Docker Desktop treo khi đổi container | `docker` không phản hồi | Theo ghi chú vận hành VIETPC (socket cũ); không reset Docker Desktop |
