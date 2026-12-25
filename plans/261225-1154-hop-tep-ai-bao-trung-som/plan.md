---
title: "Hộp tệp AI: báo sớm phiếu giao hàng có ở nhiều tệp"
description: "Danh sách tệp và trang duyệt nêu phiếu nào có thể đã ghi, đã bỏ qua hay đang chờ ở tệp khác. Chỉ để báo, không đổi phép kiểm lúc ghi."
status: completed
priority: P2
branch: feat/hop-tep-ai-early-duplicates
tags: [feature, hop-tep-ai, vat-tu-ncc]
blockedBy: []
blocks: []
created: 2026-12-25
---

# Hộp tệp AI: báo trùng sớm

## Vì sao

Cùng một tờ phiếu hay nằm ở nhiều ảnh, mỗi ảnh xếp các phiếu thành nhóm khác nhau, nên so nội dung tệp không thấy. Phép kiểm trùng có sẵn chỉ so với sổ và chỉ hiện khi mở trang duyệt. Còn ba chỗ người duyệt không được báo:

- hai tệp cùng đang chờ duyệt;
- phiếu đã bị bỏ qua lúc ghi tệp kia;
- phiếu không có số, được sửa ngày lúc ghi.

## Hợp đồng

- **Kết quả:** danh sách tệp ghi một câu cho tệp có phiếu trùng, thẻ của phiếu ghi rõ tệp kia, phiếu nào, tình trạng và vì sao nghi trùng.
- **Ràng buộc:** không migration; không đổi prompt hay JSON schema đọc phiếu; không đổi phép kiểm lúc ghi; không thêm tick; không tự bỏ phiếu.
- **Ngoài phạm vi:** so hình ảnh; phiếu mà AI đọc sai cả số lẫn nội dung; bắt tick với phiếu đã bị bỏ qua ở tệp khác.

## Cách làm

`HTA` = `lib/hop-tep-ai`, `UI` = `app/(app)/hop-tep-ai`.

| Việc | Quy tắc | Chỗ sửa |
|---|---|---|
| So hai phiếu | So kết quả đọc với kết quả đọc. Cùng số và (cùng NCC in hoặc cùng nội dung) thì báo. Số không rõ thì phải cùng NCC và khớp đủ mọi dòng: ngày, số lượng, tên hàng gần giống. Hai số khác hẳn thì không báo, trừ bảng kê | `HTA/delivery-cross-file-match.ts` (mới, thuần) |
| Khớp một phần | Chỉ với bảng kê. Phiếu thường phải đủ từng ấy dòng, vì một NCC có thể giao nhiều chuyến cùng khối lượng trong một ngày | như trên |
| Nạp dữ liệu | Tệp chờ duyệt, và 300 tệp đã ghi gần nhất. Phiếu đã ghi mà mọi dòng đã xóa khỏi sổ thì bỏ; tệp đã ghi rồi bỏ vẫn tính | `HTA/delivery-cross-file.ts` (mới) |
| Danh sách tệp | Mỗi phiếu nêu ở tình trạng đã xong nhất: đã ghi, rồi đã bỏ qua, rồi đang chờ | `HTA/inbox-queries.ts`, `UI/inbox-list.tsx` |
| Trang duyệt | Ghi chú trên thẻ và ở dải tóm tắt; không nhắc lại phiếu mà phép so với sổ đã nêu | `UI/[itemId]/delivery-cross-file-notes.tsx` (mới), `delivery-slip-card.tsx`, `delivery-review-summary.tsx` |

## Kiểm

- Unit: từng quy tắc có ca báo và ca không báo; câu ở danh sách; ghi chú trên trang.
- Tích hợp: hai tệp cùng chờ, đã ghi, đã bỏ qua, sửa ngày lúc ghi, xóa dòng sổ, bỏ tệp, nhân viên không thấy, ghi không bị chặn.
- Chạy thử quy tắc trên các tệp đang chờ thật (chỉ đọc): đúng mọi cặp đã đối chiếu bằng mắt, thêm một cặp trước đó bỏ sót, không báo nhầm.
- Tốc độ với 300 tệp đã ghi và 40 tệp chờ (dữ liệu giả): danh sách thêm khoảng 0,4 giây, trang duyệt thêm khoảng 0,1 giây.

## Rủi ro

- Báo nhầm hai chuyến giống hệt nhau trong một ngày khi phiếu không có số: câu chữ luôn là "có thể", và người duyệt mở được tệp kia để so.
- Hai tệp cùng bỏ qua một phiếu thì lần giao đó không vào sổ: phiếu đã bỏ qua có lời nhắc riêng, xem sổ trước khi bỏ qua lần nữa.
- Quay lui: phát hành lại ảnh container trước. Không có thay đổi cấu trúc dữ liệu.

## Phát hành

Đã gộp (#96) và phát hành 25/12/2026 14:43 ở `9e829d6` (đợt 17 trong `plans/261201-1051-hop-tep-ai-claude-cli/reports/trien-khai-production-hop-tep-ai.md`).
