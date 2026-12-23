---
phase: 4
title: "Trang sau khi ghi và tài liệu"
status: done
priority: P2
effort: "5 phút viết"
dependencies: [3]
---

# Phase 4: Trang sau khi ghi và tài liệu

## Goal

Sau khi ghi, trang của tệp cho thấy phiếu nào đã vào đâu, phiếu nào bị bỏ qua, và dòng nào chưa vào công nợ kèm lý do. Hướng dẫn khớp với cách làm mới, gồm cách sửa khi ghi nhầm.

## Context

- Trang tệp đã chuyển chỉ có một câu chung cho phiếu giao hàng (`UI/page.tsx:170-180`). Câu "Đã ghi … dòng" ở trang duyệt mất ngay vì `router.refresh()` đổi sang trang đã chuyển (`UI/delivery-review.tsx:146-147`), nên thông tin phải nằm ở trang đã chuyển.
- Tình trạng công nợ của dòng thay đổi sau khi ghi: đóng kỳ đưa dòng vào sổ mà không đụng tới bàn giao (`lib/vat-tu-ncc/period-close-service.ts:282-309`). Vì vậy đếm trực tiếp từ sổ mỗi lần mở trang. Dòng không có đơn giá thì không bao giờ có bút toán (`lib/vat-tu-ncc/delivery-lines-tx.ts:70-91`).
- `proposal-facts.tsx:37` khuyên tách tệp khi có nhiều chứng từ; với phiếu giao hàng thì lời khuyên này không còn đúng.

## Files

- **Modify:** `HTA/inbox-queries.ts` (`OwnerCardModel` thêm `recordedDelivery`), `UI/page.tsx`, `UI/proposal-facts.tsx`, `docs/user-guide/hop-tep-ai.md` (§4 dòng Phiếu giao hàng, §4b), `docs/system-architecture.md` (mục Hộp tệp AI), `docs/project-changelog.md`.
- **Create:** `HTA/delivery-ledger-state.ts` (đọc sổ theo `deliveryIds`), `UI/delivery-recorded-slips.tsx`; test `test/unit/delivery-recorded-slips.test.ts` (render tĩnh), thêm ca vào file integration nhiều phiếu.

## Steps

1. `delivery-ledger-state.ts`: từ `deliveryIds` của từng phiếu, đọc các dòng và bút toán còn sống, trả bốn số: đã ghi, còn trong sổ, chưa có đơn giá, có đơn giá mà chưa vào công nợ. Với loại cuối kèm lý do: công trình chưa gán Chủ thể, hoặc ngày chưa có kỳ đối chiếu.
2. Trang đã chuyển liệt kê từng phiếu đã ghi: số phiếu, ngày, NCC, công trình, bốn số trên, link `/vat-tu-ncc/<NCC>/ngay?projectId=<công trình>`, và dòng thuế (nếu có) kèm link trang Thanh toán của NCC. Sau đó là các phiếu bỏ qua (vị trí, số, ngày) kèm câu nhắc nhập tay.
3. Có dòng chưa vào công nợ vì chưa có kỳ thì hiện cách sửa ngắn và link tới mục hướng dẫn.
4. Gợi ý ở `proposal-facts.tsx`: loại phiếu giao hàng đổi thành "AI thấy nhiều phiếu — đọc chi tiết sẽ chép từng phiếu"; loại khác giữ câu cũ. Máy đọc đổi ở Phase 5 và cả năm phase lên cùng lúc nên câu này đúng khi phát hành.
5. Hướng dẫn §4b, viết cho chủ:
   - cách duyệt ảnh nhiều phiếu, đổi NCC / công trình từng phiếu, ngày và ô chưa chắc;
   - bỏ qua phiếu: chỉ khi **đã so giấy** và đúng là cùng một tờ; hai cách lấy lại phiếu đã bỏ qua là nhập tay, hoặc bấm Bỏ tệp rồi tải ảnh lên lại (dòng đã ghi vẫn còn và sẽ được cảnh báo trùng);
   - các loại cảnh báo trùng, mục "Sổ đã có — để so sánh"; bảng kê công nợ được so theo ngày, vật tư, số lượng;
   - sửa dòng `:152` ("Sửa phiếu sau khi đã hiện danh sách thì phải kiểm lại"): nay chỉ phiếu vừa sửa phải kiểm lại;
   - thêm vật tư mới ở tab khác rồi bấm "Tải lại danh mục";
   - **thứ tự duyệt:** với một NCC ở một công trình chưa có kỳ nào, duyệt phiếu tháng trước rồi mới tới phiếu tháng sau;
   - **ghi nhầm công trình:** sửa công trình của dòng ở trang phiếu ngày;
   - **ghi nhầm NCC:** xóa các dòng, xóa dòng thuế, xóa kỳ "Tự tạo khi có phát sinh trong tháng" nếu kỳ đó trống, rồi nhập lại cho đúng NCC;
   - **phiếu cũ nằm ngoài kỳ:** xóa kỳ sau chưa ký ở tab Đối chiếu, mở dòng cũ và lưu lại, rồi bấm "Tạo kỳ đối chiếu" để thêm lại kỳ vừa xóa;
   - chụp tối đa khoảng 6 phiếu mỗi ảnh, không chồng lên nhau.
6. Changelog và kiến trúc: dạng kết quả đọc v3, dạng bàn giao mới, quy tắc trùng.

Hai quy trình sửa chỉ được viết vào hướng dẫn khi test tương ứng ở Phase 2 đã qua.

## Verification

- Bàn giao cũ: hiện một phiếu, link như trước. Bàn giao mới: đủ phiếu đã ghi, phiếu bỏ qua, dòng thuế.
- Bốn số đếm: dòng có giá chưa có kỳ; dòng không giá; dòng đã xóa; và sau khi đóng kỳ thì số "chưa vào công nợ" về 0 (integration).
- Công trình chưa có Chủ thể: hiện đúng lý do đó, không hiện "chưa có kỳ".
- `handoffHref` không đổi với cả hai dạng. Tệp loại khác vẫn hiện câu gợi ý cũ.
- Lệnh: `npx tsc --noEmit`, `npm run lint`, `npm run test`, `npm run test:integration`. Kiểm link và số mục trong hướng dẫn.

## Risks

| Rủi ro | Dấu hiệu | Xử lý |
|---|---|---|
| Bàn giao cũ có dạng lạ làm hỏng trang | Test với JSON hỏng | `recordedSlipsOf` trả danh sách rỗng, trang hiện câu chung như hiện nay |

Hoàn tác: revert phase; không ảnh hưởng dữ liệu.

## Kết quả — 2026-12-22

- Lý do "chưa vào công nợ" có sáu loại thay vì hai: công trình chưa gán Chủ thể; lưu lại dòng là vào; có kỳ sau **chưa ký** (chỉ loại này cần xóa kỳ sau rồi thêm lại); có kỳ **đã ký** ở ngày đó hoặc sau đó (cần admin gỡ ký trước); ngày không sau ngày chốt số dư đầu kỳ; chưa có kỳ (vd. ngày ở tháng sau). Lý do tính bằng chính hàm tự tạo kỳ của trang phiếu ngày, sau khi review chỉ ra bản đầu khuyên xóa kỳ cả khi không có tác dụng.
- Dòng đã được chuyển sang công trình khác thì câu báo nêu công trình mới và link mở đúng công trình đó.
- Hướng dẫn sử dụng không mở được trong app, nên câu sửa ngắn chỉ ghi "mục 4b" và link tới tab Đối chiếu, không link tới hướng dẫn (khác bước 3).
- Hướng dẫn nêu thêm chỗ hệ thống không báo được: bảng kê một ngày ghi trước, phiếu lẻ tới sau ở từng ảnh.
