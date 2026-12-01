---
title: Kế hoạch nhập hóa đơn PDF bằng AI qua debate và red-team
date: 2026-12-01
summary: "Debate 3 bản chốt luồng riêng trong Sổ hóa đơn; red-team tìm 14 vấn đề, có lỗi hoàn tác luôn bị từ chối"
---

# Kế hoạch nhập hóa đơn PDF bằng AI qua debate và red-team

## Chuyện gì đã xảy ra
- Brainstorm "có nên gắn AI": chủ doanh nghiệp chọn bước đầu là hóa đơn đầu vào. Hóa đơn chỉ có PDF, được gửi lên cloud, chủ doanh nghiệp tự duyệt.
- Debate 3 bản: kongming viết bản an toàn dữ liệu, hai planner viết bản ít code và bản theo quy trình làm việc. Cả 3 cùng loại engine `/admin/import` vì bốn lý do:
  - commit parse lại `sourceFile` (`lib/import/import-engine.ts:82-84`), nên AI bị gọi lần hai;
  - `apply()` bỏ qua audit;
  - rollback từ chối khi có dòng sổ không thuộc run;
  - màn import chỉ cho admin và chỉ nhận xlsx/csv.
- Tổng hợp: một bảng `project_invoice_pdfs`, AI trả chuỗi đúng như in, code parse số kiểu VN, ghi qua đúng đường nhập tay (`lockProjectDtHdTt`, 4 assert, create có audit, `syncDerivedTransactions`).
- Red-team (3 người duyệt) đưa ra 28 phát hiện, gộp còn 14. Phát hiện Critical: hoàn tác luôn bị từ chối, vì `committedAt` ghi trước khi tạo dòng mà `updatedAt` là `@updatedAt`. Cách sửa: dùng một mốc `now` chung, như `apply-import.ts:32`.
- Các phát hiện High: khóa chống trùng phụ thuộc AI có đọc được mẫu số hay không; đổi trạng thái thiếu compare-and-set; hạn mức token và timeout của AI; PDF có lớp chữ ẩn; rollback bằng bản dump xóa dữ liệu toàn ERP.

## Quyết định
- Chỉ admin được gắn MST vào NCC.
- Hóa đơn thay thế bị chặn khi hóa đơn gốc còn trong sổ.
- Thêm thư mục tệp (`UPLOAD_HOST_DIR`) vào `scripts/backup-erp-vietpc.ps1`; script hiện chỉ chạy `pg_dump`.
- Khóa chống trùng lưu dạng chuẩn: MST qua `normalizeMst`, ký hiệu 6 ký tự, số bỏ số 0 đầu. Số HĐ trên dòng sổ vẫn giữ như in, vì 30/56 số trên bản sao dev giữ số 0 đầu.
- Người duyệt phải gõ lại "Tổng thanh toán" nhìn trên PDF, và xác nhận loại hóa đơn.

## Phát hiện ngoài phạm vi
- `safeReadBefore` (`lib/prisma.ts:67-73`) tìm delegate theo tên model PascalCase, nên `beforeJson` trong audit của mọi lệnh `update` luôn null. Lỗi có sẵn, chưa sửa.

## Bước tiếp
- `/ak-cook plans/261201-0228-nhap-hoa-don-pdf-bang-ai/plan.md`. Phase 2 bắt đầu bằng spike: zod 4 với `zodOutputFormat`, streaming, đo hóa đơn 50 và 100 dòng, hành vi server action.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
