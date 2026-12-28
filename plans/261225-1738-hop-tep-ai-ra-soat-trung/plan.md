---
title: "Hộp tệp AI: rà soát phiếu giao hàng trùng sau khi nhập, xác nhận một lần rồi phần mềm tự xử lý"
description: "Tab «Rà soát trùng» gom các bản chụp của cùng một tờ phiếu, chủ xác nhận, phần mềm giữ một bản và xử lý bản thừa; phiếu chắc chắn trùng được giữ lại lúc ghi; ảnh xong thì đánh dấu đã kiểm tra và duyệt."
status: completed
priority: P1
branch: feat/hop-tep-ai-duplicate-review
tags: [feature, database, frontend, hop-tep-ai, vat-tu-ncc]
blockedBy: []
blocks: []
created: 2026-12-25
---

# Hộp tệp AI: rà soát phiếu trùng

## Hợp đồng với chủ

- **Kết quả:** chủ nhập hết một lượt ảnh, rồi vào một chỗ thấy từng tờ phiếu có ở nhiều ảnh (ảnh nào, chỗ nào trong ảnh, mấy lần, vì sao nghi), xác nhận, phần mềm tự xử lý; ảnh xong thì được đánh dấu «Đã kiểm tra và duyệt».
- **Lúc ghi:** phiếu chắc chắn trùng với phiếu đã ghi thì không ghi, không phải tick, giữ lại chờ rà soát (chủ chọn 25/12/2026). Công nợ không bị cộng hai lần.
- **Ràng buộc:** không đổi prompt hay schema đọc của AI; không tự gỡ dòng nhập tay hoặc import; kỳ đã ký thì không gỡ, báo lý do; không ghi production ngoài kịch bản phát hành.
- **Ngoài phạm vi:** cho AI so hai ảnh; tự bỏ phiếu không cần chủ xác nhận; khôi phục dòng sổ đã xóa mềm (muốn lấy lại thì ghi mới).
- **Nghiệm thu:** các tiêu chí ở cuối trang.

## Đo trên dữ liệu thật (chỉ đọc, 25/12/2026)

34 ảnh, 71 phiếu, 55 tờ; 16 tờ có ở đúng hai ảnh. Quy tắc đang chạy tìm đủ 16, không báo nhầm. Mức chắc chắn bắt được 10, còn 6 cần nhìn (không số, số AI đọc chưa chắc, ngày đã sửa, lệch số dòng). Nới quy tắc (cùng NCC và số lượng trong 3 ngày, hoặc số lệch một chữ số) thêm khoảng 100 cặp sai, nên không nới.

## Quyết định

1. **Hai mức.** *Chắc chắn*: cùng số phiếu (đúng từng cụm số, AI không nghi ngờ), cùng NCC, cùng các cặp ngày và số lượng, không bên nào là bảng kê. *Cần xem*: mọi cặp khác mà quy tắc báo sớm nhận ra, xét từ cả hai phía.
2. **Nhóm** là các phiếu nối với nhau. Nhóm chỉ được chọn sẵn khi mọi cặp trong nhóm đều chắc chắn, mỗi ảnh một phiếu, và có tối đa một bản đã ghi. Bảng kê chứa phiếu lẻ thành cặp riêng, không gộp nhóm.
3. **Quyết định lưu theo cặp** ở một bảng mới, kèm dấu lần đọc của cả hai bên. Đọc lại tệp thì quyết định hết hiệu lực. Quyết định chỉ nói các bản này là **một tờ** (`same`), phiếu lẻ **nằm trong bảng kê** (`listed`), hoặc là **hai phiếu khác nhau** (`different`); nó không chốt bản nào được giữ. Bản nào vào sổ trước là bản được giữ, và một bản chỉ được bỏ qua khi bản khác của tờ đó đang nằm trong sổ. Nhờ vậy không có thứ tự ghi nào làm mất một lần giao.
4. **Phiếu giữ lại** nằm trong bàn giao của tệp (`held`) cùng dữ liệu đã duyệt, nên «phiếu khác» ghi được bằng một lần bấm. Gỡ bản thừa khỏi sổ cũng đưa phiếu về `held`, nên lấy lại được.
5. **Server quyết định** phiếu nào phải giữ và từ chối ghi phiếu đã xác nhận trùng; trang chỉ báo trước.
6. **Tệp chờ mà mọi phiếu đã xác nhận trùng** và bản giữ lại đã ghi thì tự đóng, không có phiếu nào vào sổ.
7. **Đã kiểm tra** là hai cột trên tệp, không phải trạng thái mới. Không chặn việc sửa sổ sau đó; phát sinh thay đổi thì hiện ngay cạnh dấu.

8. **Bảng kê:** mỗi dòng còn trong sổ của bảng kê chỉ tính cho một phiếu lẻ; phiếu đã duyệt thì so theo số đã duyệt, không theo số AI đọc. Phiếu giống một phiếu lẻ đã tính vào bảng kê thì hỏi có phải bản chụp lại của đúng phiếu đó không, mỗi lần một phiếu.

## Kiểm chứng (25/12/2026)

- Vòng rà thứ hai tìm ra 10 lỗi, đều tái hiện được trên dữ liệu bịa; các lỗi nặng ở chỗ bảng kê có phiếu lẻ và có thể làm mất một lần giao. Đã sửa hết, mỗi lỗi có kiểm thử.
- 530 lượt thao tác ngẫu nhiên (130 lượt chạy hai thao tác cùng lúc) trên dữ liệu bịa: không mất phiếu, không ghi hai lần, không còn nhóm không đóng được.
- Kiểm thử tích hợp 568 đạt; đơn vị 3089 đạt, còn `verify-risk-manifest` chỉ đạt khi `duplicate-review-service.ts` đã được đưa vào git. Kiểm kiểu, lint, bản build production sạch.
- Lúc viết phần này chưa phát hành (xem "Phát hành"). Lần phát hành này có migration: sao lưu rồi chạy `prisma migrate deploy` trước khi đổi bản ứng dụng.

## Dữ liệu

Migration chỉ thêm: bảng `ai_slip_duplicate_decisions`; cột `checkedAt`, `checkedById` ở `ai_inbox_files`. Bản ứng dụng cũ bỏ qua cả hai. Sao lưu trước khi phát hành.

## Phases

| # | Phase | Tệp chính | Trạng thái |
|---|-------|-----------|------------|
| 1 | Bảng quyết định, cột đã kiểm tra | `prisma/` | Xong |
| 2 | Quy tắc gom nhóm, hai mức | `delivery-certain-copy.ts`, `delivery-slip-relation.ts`, `delivery-duplicate-groups.ts`, `delivery-duplicate-resolve.ts` | Xong |
| 3 | Giữ lại phiếu trùng lúc ghi | `delivery-commit.ts`, trang duyệt | Xong |
| 4 | Xác nhận, ghi bổ sung, gỡ bản thừa | `duplicate-review-apply.ts`, `duplicate-decision-changes.ts`, `delivery-delete-tx.ts` | Xong |
| 5 | Trang «Rà soát trùng» | `app/(app)/hop-tep-ai/ra-soat-trung/` | Xong |
| 6 | Đánh dấu đã kiểm tra và duyệt | `photo-check.ts` | Xong |
| 7 | Kiểm thử, xem trên trình duyệt, rà mã hai vòng, hướng dẫn | `test/`, `docs/` | Xong |

## Rủi ro

- **Gộp nhầm hai lần giao thật:** chỉ chọn sẵn mức chắc chắn; mọi xử lý đều cần chủ bấm; mỗi quyết định có nút «Xét lại».
- **Mất một lần giao:** phiếu giữ lại hoặc bỏ qua mà không còn bản nào trong sổ được nêu ở mục ảnh và chặn đánh dấu hàng loạt.
- **Hai thao tác cùng lúc:** khóa dòng tệp theo thứ tự id rồi khóa NCC, tính lại nhóm trong transaction, khác với lúc mở trang thì từ chối.
- **Quay lui:** bản ứng dụng cũ đọc được bàn giao mới (bỏ qua `held`). Dấu tệp phải quay lui: `9e829d6`.

## Tiêu chí nghiệm thu

- Ghi một phiếu chắc chắn trùng với phiếu đã ghi: không có dòng mới trong sổ, không phải tick, phiếu hiện ở «Rà soát trùng».
- Xác nhận cùng phiếu: chỉ một bản còn trong sổ và công nợ; bản kia nêu rõ trùng với ảnh nào.
- Chọn phiếu khác: phiếu giữ lại được ghi ngay với dữ liệu đã duyệt, cặp đó không bị báo lại.
- Phiếu đã ghi hai lần: gỡ bản thừa khỏi sổ phiếu ngày, công nợ và dòng thuế; kỳ đã ký thì không đổi gì và nêu lý do.
- Ảnh còn phiếu chờ xử lý thì không đánh dấu được; đánh dấu được cả đợt; nhân viên không thấy các phần này.

## Phát hành

Đã gộp (#98) và phát hành 26/12/2026 08:07 ở `a9543f1`. Hai lần sửa tiếp theo, #99 (dòng nhập tay gộp nhiều phiếu, ba chỗ hiển thị) và #100 (báo khi phiếu chưa điền xong), phát hành 27/12/2026 17:32 ở `c669420` và 28/12/2026 00:41 ở `abaede8`. Chi tiết ở đợt 18 đến 20 trong `plans/261201-1051-hop-tep-ai-claude-cli/reports/trien-khai-production-hop-tep-ai.md`.
