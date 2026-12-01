---
phase: 5
title: "Nghiệm thu, sao lưu tệp và phát hành"
status: in-progress
priority: P1
effort: "4h"
dependencies: [4]
---

# Phase 5: Nghiệm thu, sao lưu tệp và phát hành

## Goal

Phase này có ba mục tiêu:
- Chứng minh trên PDF thật và trên một PDF giả có chủ đích rằng không có hóa đơn đọc sai số tiền nào qua được các phép kiểm chặn.
- Đưa thư mục tệp vào sao lưu hằng đêm.
- Phát hành lên production, có "công tắc tắt" và cách rollback không đụng tới dữ liệu khác.

## Context

- Production gồm `ngoquyen-bansao-pg` và `ngoquyen-prod-erp`, chạy trên máy văn phòng. Công cụ dev không bao giờ đụng tới 5433.
- <!-- Red Team #10 --> Script sao lưu hằng đêm **chỉ chạy `pg_dump`** (`scripts/backup-erp-vietpc.ps1:36`). Thư mục tệp gắn ở `UPLOAD_HOST_DIR` (`docker/docker-compose.erp-vietpc.yml:38-40`) chưa được sao lưu. Thư mục này chứa scan hợp đồng và đính kèm công việc hiện có, và sắp chứa thêm PDF hóa đơn.
- Quy trình phát hành theo `docs/operations/deploy.md`: build, rồi `up -d --no-build` với `RELEASE_TAG`. Chủ doanh nghiệp duyệt tệp env production.

## Files to Create / Modify

<!-- Updated: Validation Session 1 - thêm thư mục tệp vào sao lưu hằng đêm -->
- Modify `scripts/backup-erp-vietpc.ps1`: sau bước `pg_dump`, chép thư mục tệp sang thư mục sao lưu và sang bản sao trên admin-pc. Dùng robocopy chỉ thêm và cập nhật, **không xóa ở đích**. Ghi kết quả vào `backup.log`. Lỗi chép tệp thì báo lỗi rõ ràng, không làm hỏng bản dump.
- Modify `docs/operations/deploy.md`:
  - biến `ANTHROPIC_API_KEY`;
  - "công tắc tắt": gỡ khóa rồi tạo lại container;
  - thư mục `invoice-pdfs/` nằm trong `UPLOAD_DIR`;
  - sao lưu thư mục tệp;
  - bước sao lưu thủ công trước khi chạy migration;
  - cách rollback mới (xem Risk Assessment).
- Modify `docs/system-architecture.md`: thêm mục "Nhập hóa đơn đầu vào từ PDF", mô tả luồng, bảng mới, quy tắc "AI đọc một lần", các phép kiểm và khóa chuẩn.
- Modify `docs/project-changelog.md`.
- Modify hướng dẫn sử dụng trong `docs/user-guide/` cho Sổ hóa đơn, nếu đã có file cho mục này.
- Create `plans/261201-0228-nhap-hoa-don-pdf-bang-ai/reports/nghiem-thu-hoa-don-pdf-tren-ban-sao-dev.md`. Báo cáo chỉ chứa số đếm.

## Tasks & Steps

1. **Nghiệm thu trên bản sao dev** (5434, cổng 3003).
   - Chủ doanh nghiệp đưa ít nhất 10 PDF thật, để ngoài repo. Nếu có thì nên gồm: hóa đơn nhiều thuế suất, có chiết khấu, điều chỉnh, MST chi nhánh, bản scan.
   - <!-- Red Team #6 --> Thêm **một PDF giả có chủ đích**, tự dựng từ số liệu tổng hợp, không dùng dữ liệu thật. PDF này có lớp chữ ẩn mang số tiền khác số tiền nhìn thấy.
   - So từng trường với PDF. Ghi lại các số đếm:
     - số hóa đơn qua ngay;
     - số bị chặn đúng;
     - số bị chặn oan, kèm phép kiểm gây ra;
     - số trường đọc sai, theo loại trường;
     - số ký hiệu thật không khớp pattern.
2. **Điều kiện qua.**
   - Không ca nào số tiền sai mà vẫn qua hết các phép kiểm CHẶN, kể cả PDF giả có chủ đích. Với PDF này, bước gõ lại tổng thanh toán phải chặn.
   - Không quá 1/5 số hóa đơn bị chặn oan.

   Nếu không đạt, nới dung sai hoặc pattern ở phase 1 dựa trên mẫu thật rồi chạy lại.
3. **Sao lưu tệp.**
   - Sửa script sao lưu.
   - Chạy thử trên VIETPC, có chủ doanh nghiệp duyệt.
   - Kiểm `backup.log` và kiểm bản chép trên admin-pc có đủ tệp.
4. **Phát hành.**
   1. Chủ doanh nghiệp thêm `ANTHROPIC_API_KEY` vào tệp env production.
   2. Chủ doanh nghiệp đặt **giới hạn chi tiêu** cho workspace của khóa API trên Anthropic Console. <!-- Red Team #14 -->
   3. Sao lưu thủ công bằng `scripts/backup-erp-vietpc.ps1`, rồi kiểm `backup.log`.
   4. `npx prisma migrate deploy`, rồi `npx prisma migrate status`.
   5. Build image, rồi `up -d --no-build`.
   6. Kiểm `/api/health`.
5. **Smoke test trên production.** Tải lên một PDF, xem trang duyệt, rồi **bỏ** PDF đó; không ghi gì vào sổ. Bước này chứng minh container gọi được ra HTTPS và vòng gọi AI chạy được.
6. Viết `/ak-journal` sau khi phát hành.

## Verification

- Báo cáo nghiệm thu có đủ số đếm và đạt điều kiện ở bước 2.
- `backup.log` ghi nhận thư mục tệp đã được chép. Bản chép trên admin-pc có đủ tệp.
- `npx prisma migrate status` trên production báo không còn migration nào chờ.
- `/api/health` trả `"status":"ok"`. Smoke test bỏ PDF thành công.
- Trên dev, khi chưa có khóa AI: ERP vẫn khởi động, nút upload bị tắt và có câu báo.

## Risk Assessment

- **Container không gọi được ra ngoài.** Thấp × vừa. Smoke test phát hiện ngay; "công tắc tắt" giữ phần còn lại chạy bình thường.
- **Chép thư mục tệp lỗi hoặc chậm.** Thấp × thấp. Bước chép tệp chạy sau và tách khỏi bản dump DB, và được ghi log riêng.
- **Migration hỏng giữa chừng.** Thấp × cao. Migration chỉ thêm bảng và cột, không sửa dữ liệu cũ.
- <!-- Red Team #10 --> **Rollback.**
  - Quay về image trước đó và gỡ khóa AI. **Giữ nguyên schema**: code cũ bỏ qua bảng mới và cột nullable.
  - Các dòng đã ghi từ PDF vẫn là dòng sổ bình thường; muốn gỡ thì hoàn tác từng hóa đơn trước khi quay image.
  - **Không bao giờ** khôi phục bản dump để rollback tính năng này, vì làm vậy xóa mọi dữ liệu ERP ghi sau thời điểm dump. Bản dump chỉ dùng khi chính migration làm hỏng schema.
