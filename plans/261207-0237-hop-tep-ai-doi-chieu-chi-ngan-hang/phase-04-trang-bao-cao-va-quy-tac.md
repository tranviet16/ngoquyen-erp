---
title: "Phase 4: Trang báo cáo, bảng quy tắc, tài liệu"
status: done
effort: 2d
---

# Phase 4: Trang báo cáo, bảng quy tắc, tài liệu

## Tổng quan

Chủ mở tệp và thấy ngay khoản chi ngân hàng trả NCC nào chưa ghi nhận, theo công trình; vì sao mỗi khoản được coi là đã ghi; dòng nào chưa xếp loại; và chiều ngược. Chủ thêm, sắp xếp, xóa quy tắc ngay trên trang, với bước xem trước bắt buộc. Phát hành nằm ở phase 5 cùng bản xuất Excel.

Ngữ cảnh: `app/(app)/hop-tep-ai/[itemId]/page.tsx` (kiểm chủ :40, `OwnerBody` :78, nhánh `proposed` :152, nhánh `handed_off` :163, link "Mở nơi đã chuyển" :169, nút nhận diện :207), `confirm-card.tsx` (:24, :53), `item-actions.tsx`, `app/(app)/hop-tep-ai/inbox-tabs.tsx` (:54–61), `app/(app)/hop-tep-ai/inbox-list.tsx` (nút bỏ tệp :38, :106), `docs/user-guide/hop-tep-ai.md` (§4a ở :70–79), prototype sheet "Cách đọc".

## Yêu cầu

- Trước khi viết code, đọc hướng dẫn liên quan trong `node_modules/next/dist/docs/` (server component, server action, `revalidatePath`) theo AGENTS.md.
- Báo cáo là server component; chỉ form quy tắc và nút bấm là client component.
- Nhân viên mở URL chỉ thấy trạng thái tệp (nhánh báo cáo nằm trong `OwnerBody`).
- Không dòng TK 331 nào chỉ nằm trong một tổng thu gọn. [RT#7]

## Tệp

**Tạo mới** (thư mục `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/`)
- `bank-ledger-confirm.tsx` (client): thẻ cho tệp `proposed` mang `bank_ledger` — loại sổ, tiêu đề, kỳ, nút "Mở bảng đối chiếu" (gọi `openBankReconciliation`) và câu "Muốn bỏ tệp: bỏ ở danh sách Hộp tệp AI" (nút bỏ chỉ có ở `inbox-list.tsx`). [RT#8]
- `bank-reconcile-report.tsx` (server): khung báo cáo, đầu trang và các mục.
- `bank-reconcile-tables.tsx` (server): các bảng dòng và câu giải thích (từ `reconcile-explain`).
- `bank-rule-panel.tsx` (client): danh sách quy tắc theo thứ tự (cụm từ, kết quả, dự án kèm trạng thái, số dòng bắt trong tệp này, tổng tiền); nút lên/xuống, xóa; form thêm với ba ô cụm từ (bất kỳ / bắt buộc thêm / loại trừ), chọn dự án (mọi trạng thái, trừ xóa mềm) hoặc nhãn ngoài phạm vi. Nút "Lưu" chỉ bật sau "Xem trước"; bảng xem trước hiện số dòng và tổng tiền chuyển nhóm ở **từng** tệp sổ ngân hàng đang có. [RT#6, RT#15]
- `bank-reread-button.tsx` (client): nút "Đọc lại tệp" khi báo cáo trả `canReread`. [RT#9]

**Sửa**
- `page.tsx`: tệp `proposed` có `proposal.docType = bank_ledger` dựng `BankLedgerConfirm` thay cho `ConfirmCard` (trước :152); tệp `handed_off` có `bank_reconciliation` dựng `BankReconcileReport` (cạnh :163) và **không** hiện link "Mở nơi đã chuyển" (:169), vì nó trỏ về chính trang này. [RT#8]
- `confirm-card.tsx`: danh sách chọn loại (:24, :53) loại `bank_ledger`. [RT#8]
- `inbox-tabs.tsx`: bảng chữ của kết quả nhận diện (:54–61) đổi sang kiểu `Record<DetectOutcome["result"], string>` để `tsc` bắt nhánh thiếu; thêm chữ cho `bank_ledger` ("sổ ngân hàng — chờ mở đối chiếu") và `bank_ledger_unreadable`. [RT#8]
- `docs/user-guide/hop-tep-ai.md`: thêm dòng vào bảng §4a và mục "4f. Sổ ngân hàng — đối chiếu chi NCC":
  - cách xuất: luôn xuất "Sổ tiền gửi Ngân hàng" **từ đầu năm đến hiện tại**; mỗi lần tải tệp mới thì bỏ tệp cũ ở danh sách; [RT#9]
  - "Sổ chi tiết TK" của một tài khoản cũng đọc được, nhưng không có mục chiều ngược; [RT#2]
  - ý nghĩa từng trạng thái, nhóm "chưa xếp loại", cách thêm quy tắc lần đầu, "Đọc lại tệp";
  - tệp và bản đọc được giữ như mọi tệp của Hộp tệp AI (kể cả bản sao lưu đêm 30 ngày); bỏ tệp thì xóa bản đọc. [RT#9]
- `docs/system-architecture.md`: một đoạn ở phần Hộp tệp AI. `docs/project-changelog.md`.

## Bố cục báo cáo (từ trên xuống)

1. **Đầu trang:**
   - loại sổ và tiêu đề nguyên văn, kỳ từ–đến, người tải lên (ghi chú khi không phải chủ), số dòng chi TK 331; [RT#14]
   - huy hiệu "Đã đọc đủ dòng — tổng phát sinh và số dư khớp", kèm **số dư cuối kỳ** để chủ so với app ngân hàng; [RT#14]
   - ngày cắt của ERP và thời điểm tính; thời điểm sửa quy tắc gần nhất; [RT#10, RT#15]
   - cảnh báo: quy tắc không còn dự án, "đã có tệp sổ ngân hàng mới hơn" (link), số dòng Thu 331 không đối chiếu, số lần chạm trần tổ hợp;
   - tóm tắt TK đối ứng (thu gọn).
2. **Tổng hợp theo công trình:** số UNC và tổng tiền theo trạng thái, ngày nhập thanh toán gần nhất của công trình trong ERP. Không có cột chênh lệch thô. [RT#10, RT#13]
3. **Chưa ghi nhận** (mở sẵn): nhóm theo công trình suy ra ("TL-VU hoặc TL-SH", "Chưa rõ công trình"), mỗi nhóm có số UNC và tổng tiền. Cột: ngày, số tiền, diễn giải, quy tắc đã bắt, ghi chú, gợi ý (dòng ERP gần bằng: NCC, ngày, chênh lệch). Nhóm "Chưa rõ công trình" có nút "Thêm quy tắc" điền sẵn diễn giải.
4. **Chi TK 331 chưa xếp loại** (mở sẵn, có tổng tiền): dòng không theo cách viết trả NCC và không quy tắc nào bắt; nút "Thêm quy tắc" ở từng dòng. [RT#7]
5. **Có ở Chi tiền Dự án, chưa có ở sổ công nợ NCC** (mở sẵn, màu riêng).
6. **Sau ngày dữ liệu ERP** (mở sẵn, tách riêng để không báo động giả).
7. **Đã ghi sổ** (thu gọn): NCC (link trang thanh toán NCC; "đã xóa" nếu NCC xóa mềm), công trình ERP, ngày, TT/HĐ, Chủ thể, câu lý do ("bằng HĐ, lệch 2 ngày", "3 UNC gộp 1 dòng", "khác công trình cùng họ"). Khớp có cờ xếp đầu. Câu cố định ở đầu mục: sổ ngân hàng không ghi NCC, "đã ghi sổ" nghĩa là có dòng cùng công trình, cùng số tiền, gần ngày.
8. **ERP có, sổ ngân hàng không có** (chỉ với `bank_all`): nhóm theo Chủ thể rồi công trình; cột NCC, ngày, TT, HĐ, nội dung, lý do. Ghi chú: thường là đội trả tiền mặt hoặc ghi khác ngày. Với `account_detail`: câu "Tệp là sổ một tài khoản — chiều ngược chỉ có nghĩa với sổ tiền gửi gộp mọi tài khoản". [RT#2]
9. **Ngoài phạm vi** (thu gọn, mở xem được từng dòng): tổng theo nhãn (Điện nước, nhãn quy tắc) và theo quy tắc.
10. **Quy tắc:** `bank-rule-panel`.
11. **Cách đọc:** chuyển từ sheet cùng tên của prototype, viết lại cho người dùng.

Tệp không có dòng chi TK 331 (như sổ quỹ hiện nay): hiện "Tệp này không có khoản chi TK 331 nên không có gì để đối chiếu với NCC", kèm tóm tắt TK đối ứng — không khẳng định đó là sổ quỹ. [RT#2]

Báo cáo trả `{ error, canReread }`: hiện lỗi và `bank-reread-button`. [RT#9]

## Các bước

1. Đọc `node_modules/next/dist/docs/` phần liên quan.
2. Viết `bank-ledger-confirm` và nhánh `proposed` của `page.tsx`; sửa `confirm-card`, `inbox-tabs`.
3. Viết báo cáo và bảng; nhánh `handed_off`; ẩn link tự trỏ; nút đọc lại.
4. Viết `bank-rule-panel` (xem trước bắt buộc, rồi lưu; lên/xuống; xóa có xác nhận).
5. Tài liệu người dùng, kiến trúc, changelog.

## Test

- Unit: hàm dựng nhãn lý do và nhóm công trình (nếu tách khỏi component); `bank-ledger-confirm` không hiện cho tệp không phải `bank_ledger`.
- Integration (trang): chủ thấy báo cáo; người tải lên chỉ thấy trạng thái; tệp không có dòng 331 ra trạng thái rỗng; tệp `account_detail` không có mục 8; trang tệp `bank_reconciliation` không có link "Mở nơi đã chuyển".
- Kiểm tay trên bản build ngoài OneDrive (cổng 3003) với dev copy 5434 và tệp tổng hợp: tạo quy tắc qua xem trước, đổi thứ tự, xóa; báo cáo cập nhật sau mỗi thao tác; "Đọc lại tệp". `next build` xanh.

## Tiêu chí hoàn thành

- [ ] Trang tệp khoảng 1.150 dòng mở dưới 2 giây trên VIETPC. (Chưa đo trên VIETPC — kiểm khi nghiệm thu production. Bộ khớp: 2.000 UNC × 2.000 dòng sổ khoảng 0,3 giây trong unit test.)
- [x] Mọi dòng TK 331 của tệp nằm trong đúng một mục có thể mở xem (kiểm bằng tổng số dòng các mục = số dòng chi 331).
- [x] Không lượt AI nào bị dùng; số dòng `ledger_transactions` không đổi.

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Chủ đọc "đã ghi sổ" là chắc chắn đúng NCC | Câu hỏi của chủ lúc nghiệm thu | Câu cố định ở đầu mục 7 và khớp có cờ xếp đầu; không đổi thuật toán |
| Quy tắc `out_of_scope` quá rộng che khoản trả NCC thật | Mục 9 tăng bất thường sau khi thêm quy tắc | Xem trước trên mọi tệp, server kiểm token; mục 9 luôn hiện tổng theo quy tắc |
| Chiều ngược nhiều dòng giả do khác Chủ thể | Hơn nửa dòng mục 8 thuộc Chủ thể khác | Mục 8 đã nhóm theo Chủ thể; nếu vẫn ồn thì hỏi chủ để lọc cố định |
| Trang chậm | Mở quá 2 giây | Đo phần nạp ERP; thêm chỉ mục `(ledgerType, transactionType, date)` (hiện chưa có) |
