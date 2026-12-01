---
phase: 5
title: "Phiếu giao hàng"
status: pending
priority: P2
effort: "2.5d"
dependencies: [2]
---

# Phase 5: Phiếu giao hàng

## Goal

Phiếu giao hàng hoặc phiếu nhập vật tư (PDF ≤ 10 trang, hoặc ảnh chụp) được AI đọc chi tiết sau khi chủ xác nhận dự án và NCC. Người duyệt gán từng dòng vào vật tư trong danh mục. Cả phiếu được ghi vào sổ phiếu hằng ngày của NCC trong **một transaction**, qua đúng các kiểm tra của đường nhập tay. Phiếu không bao giờ bị ghi hai lần, kể cả khi đã nhập tay trước đó.

## Context

- `SupplierDeliveryDaily` (`prisma/schema.prisma:915-944`):
  - mỗi dòng là một vật tư, `itemId` trỏ tới `Item`; `projectId` bắt buộc (CHECK);
  - không có cột số phiếu hay cột nguồn, chỉ có `importRunId` và `note`.
- `createDelivery` (`lib/vat-tu-ncc/delivery-service.ts:188-225`, file có `"use server"` ở dòng 1). Thứ tự hiện nay:
  1. `lockSuppliers` (`:195`)
  2. `assertProjectActive` (`:196`, hàm nội bộ ở `:160`)
  3. `assertPeriodOpen` (`:197`)
  4. `anyLocked`, chỉ cho admin bỏ qua khóa (`:198`)
  5. `create` (`:199-213`)
  6. `applyAdminSlipChange` hoặc `syncDeliveryLedger` (`:216-218`)
  7. `syncAutoQuote` (`:220`)
- Test đang dùng `createDelivery` và phải giữ xanh:
  - `lib/vat-tu-ncc/__tests__/delivery-actions.test.ts`
  - `test/integration/vat-tu-ncc-khoa-theo-cap.integration.test.ts` (`overrideLocked:true` ở `:498`)
  - `vat-tu-ncc-bao-gia-tu-tao`, `vat-tu-ncc-chot-ky-linh-hoat`, `vat-tu-ncc-pilot`, `vat-tu-chuyen-doi-import`
- Khung `withInboxHandoff`, bước đọc chi tiết (`detail-read.ts`) và `stored-file.ts` đều có từ phase 2.
- Parse số kiểu Việt Nam: `parse-vn-number.ts` (chế độ tiền nghiêm ngặt).

## Files to Create / Modify

- Create:
  - `lib/vat-tu-ncc/delivery-lines-tx.ts`, **không** có `"use server"`: <!-- Red Team: F2 -->
    - chuyển `assertProjectActive` sang đây;
    - `createDeliveryLineInTx(tx, data, date, {adminUserId, guard})`: phần dòng 198-221, giữ nguyên nhánh admin.
  - `lib/hop-tep-ai/extract/delivery-extract-schema.ts`, chép như in:
    - phần đầu phiếu: số phiếu, ngày, tên và MST bên giao, chữ công trình, người ký;
    - các dòng: tên vật tư, ĐVT, SL, đơn giá, thành tiền, ghi chú — đều là chuỗi.
  - `lib/hop-tep-ai/extract/delivery-extract-prompt.ts`.
  - `lib/hop-tep-ai/delivery-draft.ts` (hàm thuần): parse; gợi ý `Item` bằng `findSimilarNames`; kiểm số học.
  - `lib/hop-tep-ai/delivery-duplicates.ts`: tìm dòng trùng ở **mọi nguồn**. <!-- Red Team: F11 -->
  - `lib/hop-tep-ai/delivery-commit.ts`: không có `"use server"`.
  - `app/(app)/hop-tep-ai/[itemId]/delivery-review.tsx`.
  - Test:
    - unit `delivery-draft.test.ts`;
    - integration `test/integration/hop-tep-ai-delivery.integration.test.ts`.
- Modify:
  - `lib/vat-tu-ncc/delivery-service.ts`: `createDelivery` giữ guard, khóa và các assert, rồi gọi `createDeliveryLineInTx`. Hành vi giữ nguyên.
  - `test/unit/module-release-entrypoints.test.ts`: thêm `delivery-lines-tx.ts` vào danh sách ngoài ranh giới server action.
  - `inbox-service.ts`: action `commitDeliverySlip`.
  - `[itemId]/page.tsx`.
  - User guide `docs/user-guide/hop-tep-ai.md`, và mục phiếu ngày trong user guide kế toán.

## Tasks & Steps

1. Tách `delivery-lines-tx.ts`, rồi chạy toàn bộ test `vat-tu-ncc` liệt kê ở Context, kể cả nhánh `overrideLocked`.
2. **Đọc chi tiết** (`detail-read.ts`, phase 2):
   - chủ xác nhận dự án và NCC, rồi bấm "Xác nhận và cho AI đọc chi tiết";
   - schema của phiếu, model `opus`;
   - kết quả ghi vào `extraction`, dòng sang `extracted`.
3. **Trang duyệt:**
   - Phần đầu phiếu: ngày; NCC và dự án chỉ đọc; người ký.
   - Mỗi dòng: chọn `Item`; ĐVT; SL; đơn giá; thành tiền (parse nghiêm ngặt); kiểm số học.
   - Dòng chưa gán vật tư chặn việc ghi, kèm link tới danh mục vật tư. AI không tạo vật tư mới.
   - **Cảnh báo trùng** (F11), mỗi trường hợp phải tick xác nhận riêng:
     - dòng có sẵn ở **mọi nguồn** (nhập tay, import, hộp tệp) trùng `(supplierId, projectId, date, itemId, qty)`;
     - mục hộp tệp khác đã bàn giao phiếu cùng NCC, dự án, ngày và số phiếu.
   - Bản đang sửa chỉ nằm ở trình duyệt.
4. **`commitDeliverySlip(itemId, payload)`** (chỉ chủ):
   - kiểm zod;
   - `withInboxHandoff(itemId, ownerId, "extracted", "deliveries", fn)`, với `fn(tx)`: <!-- Red Team: F1 -->
     1. `lockSuppliers(tx, [supplierId])`;
     2. `assertProjectActive(tx, projectId)`;
     3. `assertPeriodOpen(supplierId, projectId, date, tx)`, không có guard admin;
     4. kiểm mọi `itemId` còn hoạt động;
     5. tính lại các dòng trùng và so với dấu xác nhận đã gửi lên; khác thì từ chối và yêu cầu tick lại;
     6. với mỗi dòng: `createDeliveryLineInTx(tx, line, date, {adminUserId: null})`, có `note` = "Hộp tệp AI #<id> · phiếu <số>" (F11);
     7. trả về `deliveryIds`.

   Các kiểm tra 1–5 chạy trước dòng nghiệp vụ đầu tiên. Kỳ đã ký thì báo đúng thông báo hiện có, và không có dòng nào được ghi.

## Verification

- **Unit:** bản nháp (số kiểu Việt Nam, ngày, gợi ý vật tư, sai lệch số học).
- **Integration** (Postgres tạm):
  - Phiếu nhiều dòng được ghi trong một transaction, có audit, có ledger sync khi kỳ đã chốt.
  - Kỳ đã ký thì báo lỗi và không có dòng nào.
  - Dòng chưa gán vật tư bị chặn.
  - **Hai lần ghi song song (`Promise.all`) chỉ ra một bộ dòng**; lần thứ hai bị từ chối trước khi ghi dòng nghiệp vụ.
  - Phiếu trùng với dòng nhập tay: chưa tick thì bị chặn, tick rồi thì ghi được.
  - Phiếu 50 dòng ghi xong trong giới hạn `TX_OPTIONS`.
  - Nhân viên bị từ chối.
  - Mọi test `vat-tu-ncc` cũ vẫn xanh.
- `tsc`, eslint, `npm test`, `risk:verify`, `next build`.
- **Nghiệm thu:** 10 phiếu thật, có cả ảnh chụp điện thoại, được ghi xong. Mỗi dòng truy ngược được về mục hộp tệp qua `note`.

## Risk Assessment

| Giả định | Dấu hiệu hỏng | Phản ứng |
|---|---|---|
| Ảnh phiếu tay đọc đủ tốt | Dưới 8/10 phiếu dùng được | Phiếu loại đó chỉ tóm tắt và lưu hồ sơ |
| Tên vật tư khớp được danh mục | Phần lớn dòng phải tìm tay | Giữ nguyên; chủ bổ sung danh mục |
| Tách hàm không đổi hành vi nhập tay | Test `vat-tu-ncc` đỏ | Sửa phần tách trước khi đi tiếp |

Rollback: gỡ code của phase. Phiếu đã ghi xóa bằng màn phiếu ngày hiện có; dòng nào đến từ hộp tệp thì nhận ra qua `note`.
