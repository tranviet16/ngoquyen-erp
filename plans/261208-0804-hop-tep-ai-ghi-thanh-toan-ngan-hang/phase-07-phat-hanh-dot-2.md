---
title: "Phase 7: Phát hành đợt 2 (ghi sổ)"
status: in-progress
effort: 0.5d
---

# Phase 7: Phát hành đợt 2 (ghi sổ)

## Tổng quan

Đưa phase 5–6 lên production. Đợt này lần đầu cho Hộp tệp AI ghi vào sổ công nợ vật tư, nên nghiệm thu đi từ lô nhỏ, kiểm từng dòng ở sổ công nợ, thử hoàn tác (cả sau khi bỏ tệp nguồn), rồi mới ghi phần còn lại. Chỉ UNC sau mốc chuyển đổi ghi được (27/156 ở tệp đã kiểm).

Ngữ cảnh: như phase 4 (`docs/operations/deploy.md`, biên bản `trien-khai-production-hop-tep-ai.md`, script một lần, duyệt `prod.env` qua hook).

## Yêu cầu

- PR đợt 2 đã merge vào `main`, CI xanh gồm `image-build`.
- Số đo giữ khóa của phase 6 (lô 25 dòng trên dev copy) đã ghi và đạt.
- Sao lưu DB production + uploads **ngay trước** migration, và một lần nữa trước lô ghi thật đầu tiên nếu cách nhau quá một giờ.
- Không ghi lô thật nào khi kiểm sau chưa đạt.

## Các bước

1. **Kiểm trước (chỉ đọc):** số migration; hai bảng lô / liên kết chưa có; số dòng `ledger_transactions` loại `material` / `thanh_toan` còn sống (mốc); số dòng `audit_logs` (mốc); số đợt thanh toán chưa đóng; hàng đợi AI rỗng; image đang chạy (để rollback).
2. **Sao lưu**, **phát hành** (build + `migrate deploy` một migration `…_hop_tep_ai_bank_payment_batches` + đổi container), **kiểm sau** (bảng, CHECK, unique một phần, health, 307, worker, log).
3. **Nghiệm thu với chủ** (chủ thao tác trên trình duyệt của mình):
   1. lô thử 2–3 UNC sau mốc, không cảnh báo, không kỳ khóa → mở sổ công nợ của NCC đó kiểm dòng (ngày, công trình, Chủ thể, TT / HĐ) → mở lại báo cáo thấy "Đã ghi sổ (lô #N)";
   2. kiểm UNC trước mốc hiện lý do "Trước mốc chuyển đổi" và không tick được;
   3. hoàn tác lô thử từ danh sách lô → dòng sổ biến mất khỏi sổ công nợ, UNC trở lại "Chưa ghi nhận";
   4. ghi lại lô thử, rồi các UNC sau mốc còn lại (≤ 25 dòng mỗi lô), gồm cả "Sau ngày dữ liệu ERP" với xác nhận nhóm; báo đội các khoản đã ghi để khỏi nhập lại (đội vẫn nhập tay song song); xử lý cảnh báo; dòng bị chặn thì chủ đối chiếu và nhập tay nếu cần;
   5. tải tệp xuất lần sau (hoặc tải lại cùng tệp), bỏ tệp cũ → không ghi trùng; danh sách lô vẫn hiện các lô của tệp đã bỏ và hoàn tác được.
4. **Kiểm sau nghiệm thu (chỉ đọc):**
   - số dòng `thanh_toan` tăng đúng bằng tổng dòng các lô còn sống;
   - mỗi liên kết sống trỏ dòng sổ còn sống, không có hai liên kết sống cùng khóa;
   - không dòng ghi từ ngân hàng nào có ngày ≤ mốc chuyển đổi;
   - số audit mới khớp số dòng sổ + liên kết + lô (kể cả hoàn tác), cộng audit của ghi phụ (kỳ tháng, phiếu chờ, đông cứng lại); không có dòng `write_rolled_back` nào chưa giải thích;
   - các kỳ bị ghi đè (nếu có) đã đông cứng lại một lần mỗi cặp;
   - ngày cắt («ngày dữ liệu ERP») trước và sau các lô không đổi;
   - chiều ngược không liệt kê dòng ghi từ ngân hàng của các UNC có trong tệp; dòng của UNC không có trong tệp mang nhãn lô; dòng "nghi trùng" (nếu có) đã được chủ xem.
5. **Ghi biên bản** "Đợt 8": commit, migration, sao lưu, kiểm trước / sau, số lô, số dòng đã ghi, số dòng bị chặn theo lý do, số dòng ghi đè, số cảnh báo đã tick, thời gian lô lớn nhất. Chỉ hash, số đếm, đường dẫn.
6. Cập nhật `plan.md` (trạng thái phase, tiêu chí thành công) và tài liệu nếu nghiệm thu đổi hành vi.

## Rollback

- **Code:** đổi container về image của đợt 1. Dòng sổ đã ghi vẫn là dòng thanh toán bình thường, sổ công nợ vẫn đúng; chỉ mất nút ghi và nhãn "lô #N" (bản đợt 1 không biết bước liên kết, nên các UNC đó được khớp lại bằng lượt 1:1 cùng ngày, cùng số tiền). Bản đợt 1 không bỏ dòng ghi từ ngân hàng khỏi ngày cắt, nên ngày cắt có thể nhảy tới ngày dòng đã ghi mới nhất (chỉ ảnh hưởng hiển thị).
- **Dữ liệu sai:** hoàn tác lô bằng chính tính năng (trước khi quay code); nếu không dùng được: khôi phục từ bản sao lưu ngay trước lô (mất mọi ghi sau thời điểm đó — chỉ dùng khi chủ đồng ý).
- **DB:** migration chỉ thêm; giữ bảng khi quay code.

## Tiêu chí hoàn thành

- [x] Production chạy commit merge của PR đợt 2; kiểm sau đạt. (15/12 08:54: `d29ca1c`, cùng lần với đợt 1 — "Đợt 7" của biên bản phát hành Hộp tệp AI; số đo kiểm sau nghiệm thu so với mốc 205 dòng `thanh_toan`, 2.769 dòng audit.)
- [ ] Chủ nghiệm thu: lô thử, hoàn tác, ghi lại, các lô còn lại, hoàn tác sau khi bỏ tệp; không dòng ghi trùng; số "Chưa ghi nhận" sau mốc còn lại là các dòng chủ chủ động chưa ghi hoặc bị chặn có lý do.
- [ ] Biên bản đợt 8 đã ghi, PR biên bản đã merge; mọi tiêu chí thành công trong `plan.md` đã tick hoặc ghi rõ lý do.

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Gán NCC sai phát hiện sau khi ghi nhiều lô | Chủ thấy dòng ở sai NCC trong sổ công nợ | Sửa gán; hoàn tác các lô có dòng sai (liên kết giữ `payeeMappingId` để tìm lô bị ảnh hưởng); ghi lại |
| Lô lớn chậm trên máy VIETPC | Ghi > 20 giây hoặc người khác lưu phiếu bị hết giờ | Ghi lô nhỏ hơn; hạ trần lô ở bản vá |
| Đợt thanh toán lập sau khi đã ghi từ ngân hàng cho cùng khoản | Khi đóng đợt, sổ có hai dòng `thanh_toan` cho một khoản | Hướng dẫn: khoản đã trả qua ngân hàng và đã ghi từ báo cáo thì không đưa vào đợt; chiều ngược của tệp xuất sau sẽ liệt kê dòng đợt không có UNC |
| Nhập tay trùng sau khi đã ghi từ ngân hàng (hai kênh cùng mở, chủ chọn 09/12) | Chiều ngược có dòng "nghi trùng với lô #N" | Chủ xóa dòng nhập tay trùng ở sổ công nợ; nhắc đội. Chiều ngược lại (đội nhập trước, chủ ghi sau) đã bị xem trước chặn: cùng NCC, cùng số tiền ±10 ngày, dòng chưa dùng |
