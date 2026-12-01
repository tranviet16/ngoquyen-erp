---
title: Kế hoạch Hộp tệp AI chạy bằng Claude Code CLI qua debate và red-team
date: 2026-12-01
summary: "Debate 3 bản chọn kênh thư mục spool; red-team 39 phát hiện gộp 15, có lỗi ghi trùng khi bấm hai lần ở phase 4-7"
---

# Kế hoạch Hộp tệp AI chạy bằng Claude Code CLI qua debate và red-team

﻿## Chuyện gì đã xảy ra

- Chủ doanh nghiệp đổi hướng AI. AI không gọi qua API key nữa mà dùng Claude Code CLI trên VIETPC, với gói Team. Chỉ chủ được kích hoạt đọc. Đích đến là một "Hộp tệp AI" chung cho mọi loại tài liệu: hóa đơn, Excel theo mẫu, phiếu giao hàng, hợp đồng, nghiệm thu, dự toán và văn bản khác.
- Điều khoản (code.claude.com/docs/en/legal-and-compliance) quy định:
  - đăng nhập OAuth chỉ dành cho việc dùng thông thường;
  - không được chuyển yêu cầu qua thông tin đăng nhập của gói thay cho người dùng khác.

  Vì vậy chủ chọn chỉ mình kích hoạt đọc.
- Nghiên cứu CLI:
  - bản 2.1.143 đang cài cũ khoảng 190 bản;
  - `setup-token` cho token dài hạn một năm;
  - `--bare` buộc dùng API key nên không dùng được;
  - CLI không đọc được `.xlsx`; PDF trên 10 trang thì cần poppler.
- Debate 3 bản: kongming (an toàn), ít code mới nhất, quy trình hằng ngày của chủ. Hai trên ba bản chọn kênh thư mục spool thay cho HTTP, vì cổng 3001 chỉ gắn loopback nhưng `tailscale serve` đưa nó ra tailnet.
- Red-team (4 người duyệt) báo 39 phát hiện, gộp còn 15; chủ cho áp dụng cả 15. Phát hiện Critical: ở phase 4–7, dòng hộp tệp chỉ đổi sang `handed_off` **sau** transaction nghiệp vụ. Bấm hai lần, hoặc gắn scan lỗi rồi thử lại, sẽ ghi trùng phiếu vào sổ công nợ và trùng nghiệm thu vào SL-DT. Ba người duyệt độc lập cùng chỉ ra lỗi này.

## Quyết định

- Kênh: thư mục spool trên một bind mount riêng, ngoài `uploads` và ngoài sao lưu. Nếu mount hỏng thì dừng và lên kế hoạch lại; không mở HTTP qua cổng 3001.
- Khung `withInboxHandoff`: khóa dòng hộp tệp `FOR UPDATE`; lệnh ghi đầu tiên là `handed_off`; timeout 60 giây; `withUserContext`. Gắn tệp là bước riêng, thử lại được.
- Tạm dừng và hoàn lượt chỉ dựa vào trường có cấu trúc trong JSON của CLI, không dựa vào chữ do model tạo. Worker và app dùng chung `cli-signals.json`.
- App chỉ gửi PDF ≤ 10 trang (phân loại chỉ 5 trang đầu), nên không cài poppler. Tường lửa chỉ cho `claude.exe` ra mạng.
- Dự án luôn là câu hỏi cho chủ, trừ khi có bằng chứng tất định. Bỏ "Xác nhận nhanh".
- Kiểm định: chủ là một tài khoản (`AI_OWNER_USER_ID`); thứ tự Excel, hợp đồng, phiếu, nghiệm thu, dự toán; văn bản khác thì tóm tắt kèm nút lưu; thông báo theo đợt tải; Sonnet phân loại, Opus đọc chi tiết.

## Bước tiếp

- Phase 1 bắt đầu bằng bước 1.0 trên VIETPC, cần chủ làm: tạo tài khoản worker và thư mục spool, chạy `setup-token`, cài theo hash, đặt tường lửa, rồi chạy probe trên image phát hành.
- Merge `main` vào `feat/nhap-hoa-don-pdf-ai` trước khi làm lại PR #46.
- Kế hoạch: `plans/261201-1051-hop-tep-ai-claude-cli/plan.md`.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
