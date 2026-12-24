---
title: "Hộp tệp AI: giảm thao tác duyệt phiếu giao hàng, chặn ghi nhầm vật tư và NCC"
description: "Chọn vật tư một lần cho mọi dòng cùng tên in, gợi ý vật tư theo báo giá của NCC, báo sai NCC và phiếu đã ghi ngay khi mở trang, nêu đủ việc còn thiếu."
status: completed
priority: P1
branch: fix/hop-tep-ai-delivery-review-effort
tags: [bugfix, frontend, hop-tep-ai, vat-tu-ncc]
blockedBy: []
blocks: []
created: 2026-12-24
---

# Hộp tệp AI: giảm thao tác duyệt phiếu giao hàng

## Vì sao

Sau bản đọc nhiều phiếu, 13 tệp chờ duyệt không ghi được ngay. Không có lỗi chặn cứng: làm đủ mọi bước trang đòi thì cả 13 tệp qua, nhưng cần ít nhất 74 thao tác. Số phiếu mỗi ảnh tăng mà mọi quyết định vẫn làm riêng từng dòng, từng phiếu.

Hai chỗ có thể ghi sai công nợ:

- Vật tư điền sẵn chỉ so tên với cả danh mục, không xét NCC. Một tên in trùng hẳn với vật tư NCC không có báo giá, trong khi vật tư tên dài hơn mới là loại NCC đang báo giá. Dòng được ghi không giá, nên không vào công nợ.
- Phiếu in đúng tên một NCC trong danh mục mà tệp chọn NCC khác: trang không báo.

## Hợp đồng

- **Kết quả:** duyệt nhanh hơn mà không ghi sai công nợ.
- **Ràng buộc:** không đổi prompt và JSON schema đọc phiếu; không migration; ngày AI còn nghi ngờ vẫn để trống và phải xác nhận từng phiếu; AI không tạo vật tư; 13 tệp đang chờ dùng được ngay, không đọc lại.
- **Ngoài phạm vi:** ghi nhớ lựa chọn từ các phiếu đã ghi (gói sau); ghi riêng từng phiếu của một ảnh; tự đổi NCC; sửa các dòng đã ghi.
- **Đạt khi:**
  1. Ảnh có 9 dòng cùng tên in, cùng NCC: chọn vật tư một lần.
  2. Ảnh in đúng tên một NCC khác với NCC đang chọn: có cảnh báo phải tick, và một nút đổi mọi phiếu đó. Server cũng kiểm.
  3. Mọi dòng có vật tư và ngày mà chưa có đơn giá đều có cảnh báo; cạnh nút ghi nêu tổng số.
  4. Phiếu đã ghi ở tệp khác được báo ngay khi mở trang, dù khác ngày.
  5. Tệp nhiều phiếu nêu đủ việc còn thiếu của từng phiếu.

## Cách làm

`HTA` = `lib/hop-tep-ai`, `UI` = `app/(app)/hop-tep-ai/[itemId]`.

| Việc | Quy tắc | Chỗ sửa |
|---|---|---|
| So tên vật tư | «1×2» = «1x2» = «1 x 2». Không gộp `*` hay `/`: danh mục có vật tư khác nhau chỉ ở các dấu đó | `HTA/delivery-draft.ts` |
| So tên NCC, công trình in | Dấu câu tính như khoảng trắng | `HTA/delivery-slip-set.ts` |
| Vật tư điền sẵn | Trùng tên đúng một vật tư, **và** NCC có báo giá cho nó hoặc không có báo giá cho vật tư tên gần giống. Không thì để trống, đưa nút chọn nhanh. "Gần giống": mọi từ của tên này nằm trong tên kia | `HTA/delivery-item-suggest.ts` (mới) |
| Chọn một lần | Người duyệt chọn vật tư cho một dòng thì các dòng **còn trống** cùng tên in, cùng NCC trong ảnh nhận theo, có ghi chú. Sửa dòng gốc thì các dòng theo nó đổi cùng. Không đè dòng người duyệt đã chọn hay dòng đã điền sẵn | `HTA/delivery-photo-edits.ts` (mới), `HTA/delivery-slip-state.ts` |
| Đổi NCC | Vật tư điền sẵn và vật tư nhận theo được xét lại theo NCC mới; vật tư người duyệt tự chọn giữ nguyên. Chỉ phiếu vừa đổi NCC nhận lựa chọn có sẵn, và chỉ khi mọi lựa chọn cho tên in đó là một vật tư | như trên |
| Sai NCC | Tên in bằng tên đúng một NCC trong danh mục, khác NCC đang chọn, phiếu không bị bỏ qua. Nối vào câu phải tick có sẵn (`targetsConfirmed`), nên payload không đổi | `HTA/delivery-slip-set.ts`, `HTA/delivery-commit-checks.ts` |
| Phiếu đã ghi | Trang nhận thêm dòng của các phiếu đã ghi cùng số ở mọi ngày, mọi NCC. Báo ở thẻ phiếu kèm nút bỏ qua. Server vẫn bắt tick lúc ghi | `HTA/delivery-review-data.ts`, `HTA/delivery-review-submit.ts` |
| Ô giá trống | Dấu gạch thay ô trống tính là trống: vẫn điền giá theo báo giá và vẫn cảnh báo chưa có giá | `HTA/delivery-draft.ts`, `HTA/delivery-quote-prefill.ts` |
| Tải lại danh mục | Báo giá áp cho dòng đã khác thì tra lại giá; giá gõ tay và ô chủ động xóa trống giữ nguyên | `HTA/delivery-slip-state.ts` |
| Việc còn thiếu | Liệt kê đủ theo từng phiếu; dòng đi theo ngày phiếu không bị kể riêng là thiếu ngày | `HTA/delivery-review-submit.ts`, `UI/delivery-review.tsx` |

## Kiểm

- Test cho từng quy tắc ở bảng trên, gồm cả trường hợp ngược: dòng ngoại lệ, hai NCC trong một ảnh, đổi NCC sau khi chọn.
- `npx tsc --noEmit`, `npm run lint`, `npm run test`, `npm run test:integration`, `npm run build`.
- Chạy lại phép thử trong bộ nhớ trên 13 tệp chờ (chỉ đọc) để so số thao tác trước và sau.
- Xem trang thật ở máy phát triển với dữ liệu tổng hợp.

## Rủi ro

- Vật tư nhận theo sai hàng loạt: chỉ điền ô trống, có ghi chú ở từng dòng, và sửa dòng gốc là sửa hết.
- Trang mở từ trước khi thay bản ứng dụng: đã có câu bảo tải lại trang.
- Dòng gốc bị bỏ, hoặc phiếu của nó đổi NCC: các dòng đã nhận theo giữ vật tư và phải sửa riêng từng dòng. Hướng dẫn có nói.
- Câu phải tick về NCC và công trình gửi lên server dưới dạng có / không. Danh mục NCC đổi đúng lúc đang duyệt thì dấu tick cũ có thể nhận cả câu mới. Chấp nhận: câu đã tick đã nêu tên in của các phiếu.
- Quay lui: phát hành lại ảnh container trước; không có thay đổi dữ liệu.

## Kết quả

- 13 tệp chờ: thao tác tối thiểu 74 → 57 (chọn vật tư 31 → 20, đổi NCC 9 → 4, ngày giữ nguyên 22). Cả 13 tệp qua mọi quy tắc của trang và schema ghi. Mỗi tên in khác nhau trong ảnh vẫn cần một lần chọn.
- Rà soát độc lập tìm ba lỗi, đã sửa và có test: ô giá in dấu gạch không được cảnh báo; đổi NCC điền theo dòng ngoại lệ; lựa chọn của NCC cũ lan sang NCC mới.
- Đã phát hành 24/12/2026 14:27 ở `fbe3856` (đợt 15 trong `plans/261201-1051-hop-tep-ai-claude-cli/reports/trien-khai-production-hop-tep-ai.md`). Còn chờ chủ duyệt tệp đầu tiên trên production.
