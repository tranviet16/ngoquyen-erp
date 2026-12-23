---
phase: 5
title: "Chuyển máy đọc và phát hành"
status: in-progress
priority: P1
effort: "2 phút viết, chưa gồm build và ảnh đầu tiên của chủ"
dependencies: [4]
---

# Phase 5: Chuyển máy đọc và phát hành

## Goal

Máy đọc dùng prompt v3, ảnh thật đầu tiên được ghi đúng dưới sự theo dõi của chủ, rồi mới tới các ảnh còn lại.

**Bắt đầu khi:** Phase 4 sạch, và kết quả bước thử ảnh thật vẫn đúng cho **từng byte** của prompt và JSON Schema (so mã băm trong `reports/reading-gate.md`). Khác thì thử lại cả bảy ảnh, theo cùng cách chạy ở Phase 1, sau khi hỏi chủ về số lượt đọc thêm.

## Files

- **Modify (một commit riêng):** `HTA/extract/delivery-extract-prompt.ts` (`DELIVERY_READER` dùng prompt, JSON Schema và phiên bản v3; `schema` vẫn là union), `HTA/__tests__/delivery-draft.test.ts:340-370` (kỳ vọng về prompt và schema), kỳ vọng phiên bản prompt ở `test/integration/hop-tep-ai-delivery.integration.test.ts:167`.
- Sau khi commit này chạy ổn định, việc gỡ prompt v2 là một dọn dẹp riêng; `deliveryExtractSchema` (v2) phải ở lại để mở kết quả đã lưu.

## Steps

1. Commit chuyển máy đọc. Máy đọc trên VIETPC không phải cài lại: prompt và schema đi theo từng việc (`HTA/detail-read.ts:157-160`).
2. `npm run build`; test toàn bộ.
3. **Chỉ khi chủ yêu cầu phát hành:** chờ không còn tệp nào `extracting`; sao lưu database, build image, thay container theo `docs/operations/deploy.md`. Không migration. Đóng hoặc tải lại các tab trang duyệt đang mở: tab cũ không ghi được nữa sau khi thay bản.
4. Ảnh đầu tiên: một ảnh đã đếm tay, 2 phiếu. Chủ duyệt và so từng dòng trong sổ với giấy.
5. Đạt thì duyệt các ảnh còn lại:
   - Trước đó chạy một truy vấn chỉ đọc liệt kê các cặp NCC và công trình **chưa có kỳ nào**. Với các cặp này, duyệt phiếu tháng trước rồi mới tới tháng sau. Hai ảnh chéo nhau (mỗi ảnh có phiếu cũ hơn của một cặp) thì không thứ tự nào đúng; dùng cách sửa ở hướng dẫn §4b.
   - Phiếu báo "đã ghi từ tệp …": mở hai ảnh, so ngày và dòng, **đúng là cùng một tờ giấy mới bỏ qua**.
6. Tệp đã đọc bằng v2 (một phiếu trên hai): bấm Bỏ, tải lại, xác nhận lại.
7. Sau khi ghi xong loạt ảnh, chạy một lượt kiểm **chỉ đọc**, đưa chủ ba danh sách để so với giấy, không ghi kết quả vào repo:
   - dòng từ các tệp khác nhau có cùng NCC, ngày, vật tư và số lượng;
   - phiếu từ các tệp khác nhau có cùng số, hoặc cùng ngày, vật tư, số lượng, mà nằm ở **khác NCC**;
   - phiếu bị bỏ qua mà không có phiếu đã ghi nào cùng số ở tệp khác.
8. Xóa thư mục thử `%USERPROFILE%\.ngoquyen-doc-thu` (ảnh, kết quả thô, bản CLI và đăng nhập riêng) sau khi hỏi chủ.

## Verification

- Việc v2 xếp trước khi chuyển, kết quả về sau khi chuyển: vẫn nhận được, không mất lượt đọc.
- JSON Schema gửi máy đọc chỉ có dạng nhiều phiếu.
- Luồng đủ trên test: xác nhận → kết quả v3 ba phiếu → trang duyệt → ghi → trang đã chuyển.
- Lệnh: `npx tsc --noEmit`, `npm run lint`, `npm run test`, `npm run test:integration`, `npm run build`.
- Sau phát hành: health ok, trang Hộp tệp AI mở được, không có lỗi mới trong log.

## Risks

| Rủi ro | Dấu hiệu | Xử lý |
|---|---|---|
| Máy đọc production đọc kém hơn bước thử | Chủ đếm trên ảnh nhiều phiếu hơn trang báo; giá trị nằm nhầm phiếu | Dừng duyệt, revert commit chuyển máy đọc, thêm ảnh đó vào bộ thử |
| Đọc chạm trần chi phí hoặc lượt | `readError` ở ảnh nhiều phiếu | Đo rồi mới nâng trần trong `detail-read.ts` |
| Chủ xác nhận ảnh chờ trước khi phát hành | Tệp ở `extracted` với kết quả v2 | Bỏ tệp, tải lại sau phát hành |

**Hoàn tác, nhẹ trước nặng sau**
1. **Ưu tiên:** revert commit chuyển máy đọc và phát hành lại. Ảnh mới đọc kiểu v2, tệp v3 đã đọc vẫn duyệt được vì schema vẫn nhận cả hai. Trang tự đổi lời khuyên sang nhập tay phiếu còn lại, vì tải lại lúc này cũng chỉ ra một phiếu.
2. Quay về image trước, khi trang hoặc đường ghi hỏng: **chờ không còn tệp nào `extracting`**, nếu không bản cũ coi kết quả v3 là hỏng, trừ lượt đọc và xóa kết quả (`HTA/inbox-ingest.ts:49-50, 97-113`). Tệp v3 chưa ghi hiện "Không dựng được trang duyệt" (`UI/page.tsx:141-152`) nhưng kết quả còn nguyên. Trong lúc này: không xác nhận phiếu mới, không bấm Đọc lại (bản cũ sẽ lưu vĩnh viễn một phiếu), không duyệt ảnh phiếu nào, không bấm "chỉ giữ tóm tắt" hay "Bỏ" trên các tệp đó.
3. Dòng đã ghi là dòng sổ bình thường, sửa theo hướng dẫn §4b. Không khôi phục bản sao lưu cho việc này.

## Kết quả — 2026-12-22

- **Bước 1 xong:** commit chuyển máy đọc `98ac1f2`, đứng riêng nên revert được một mình. Prompt và JSON Schema đúng hai mã băm của lần đọc thử đạt; một test giữ hai mã băm đó, đổi một chữ là test hỏng.
- **Bước 2 xong:** typecheck, lint sạch; 2923 test unit và 504 test integration đạt; `npm run build` đạt.
- Kết quả dạng một phiếu về sau khi đã chuyển vẫn nhận và ghi được: các test integration cũ gửi đúng dạng đó qua máy đọc mới.
- **Bước 3 xong (23/12/2026):** #90 đã gộp, production chạy `2776bbf` từ 22:05. Chi tiết ở "Đợt 14" của [báo cáo triển khai](../261201-1051-hop-tep-ai-claude-cli/reports/trien-khai-production-hop-tep-ai.md).
- **Bước 6:** có một tệp như vậy, tệp #45.
- **Còn lại, cần chủ:** ảnh thật đầu tiên và các ảnh sau (bước 4–7), xóa thư mục thử (bước 8).
