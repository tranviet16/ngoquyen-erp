---
phase: 4
title: "Hợp đồng"
status: pending
priority: P2
effort: "1d"
dependencies: [2]
---

# Phase 4: Hợp đồng

## Goal

Bản scan hợp đồng trong hộp tệp được gắn vào một hồ sơ hợp đồng có sẵn của dự án, hoặc vào hồ sơ mới tạo theo thông tin AI đọc được. Bấm hai lần hay thử lại sau lỗi đều không tạo hồ sơ thứ hai.

("Lưu vào hồ sơ dự án" cho văn bản khác đã chuyển sang phase 2.) <!-- Red Team: F2 -->

## Context

- Hồ sơ hợp đồng: `createContract` (`lib/du-an/contract-service.ts:124-136`). Từ phase 2, phần dựng dữ liệu nằm ở `lib/du-an/contract-fields.ts` và dùng được với `tx`. Schema chỉ bắt buộc `{projectId, docName, docType, status}`.
- `ProjectContract.docType` (`prisma/schema.prisma:526`). Màn chi tiết hợp đồng lọc theo `docType: "contract"` (`contract-detail-loader.ts:38,158`). Danh sách hợp đồng hiện mọi `docType` (`contract-service.ts:26-27`).
- Gắn tệp: `saveContractScan({projectId, contractId, uploaderId, file})` (`lib/du-an/contract-scan-service.ts:75-93`). Hàm này ghi tệp trước rồi mới ghi dòng, không nằm trong transaction.
- Phase 2 đã có sẵn `stored-file.ts` và `withInboxHandoff`. Kết quả phân loại có sẵn `counterparty`, `documentNumber`, `documentDate`; gợi ý hợp đồng không cần thêm lượt AI.

## Files to Create / Modify

- Create:
  - `lib/hop-tep-ai/handoff-contract.ts`:
    - xếp hạng hợp đồng của dự án theo đối tác khớp (NCC qua MST/tên, đội qua tên), rồi theo số và ngày;
    - bàn giao: chọn hợp đồng có sẵn, hoặc tạo mới;
    - `attachInboxScan(itemId)`: bước gắn tệp riêng, thử lại được.
  - `app/(app)/hop-tep-ai/[itemId]/contract-picker.tsx`.
  - Test: integration `test/integration/hop-tep-ai-contract.integration.test.ts`.
- Modify: `inbox-service.ts` (các action bàn giao hợp đồng), `confirm-card.tsx`, `proposal-resolve.ts`, `docs/user-guide/hop-tep-ai.md`.

## Tasks & Steps

1. Sau khi chủ xác nhận dự án, thẻ hiện tối đa 3 hợp đồng xếp hạng cao nhất, cùng "Khác…" và "Tạo hồ sơ mới".
2. **Chọn hợp đồng có sẵn** qua `withInboxHandoff`. Bên trong transaction:
   - kiểm hợp đồng thuộc dự án và chưa bị xóa;
   - ghi `handoff = {contractId}`, `handoffKind = contract_scan`.
3. **Tạo hồ sơ mới.** Form điền trước:
   - `docName`: số hợp đồng, hoặc tên tệp;
   - `docType=contract`;
   - đối tác khớp được;
   - ngày ký.

   Chủ sửa rồi bấm lưu. Action của hộp tệp chạy **trong `withInboxHandoff`**: <!-- Red Team: F1 -->
   - kiểm `contractSchema`;
   - `contractFields(tx, data, null)`;
   - `tx.projectContract.create` (có audit);
   - ghi `handoff = {contractId}`.

   Giá trị tiền (`valueVnd`, `valueTtVnd`) **không** điền từ AI. Không gọi action `createContract`, vì action đó không biết gì về hộp tệp.
4. **Gắn tệp**, chạy ngoài transaction:
   - `attachInboxScan(itemId)`: nếu `handoff.contractId` đã có mà `handoff.attachmentId` chưa có, thì gọi `saveContractScan` với `File` lấy từ `stored-file.ts`, rồi ghi `attachmentId` bằng compare-and-set;
   - lỗi thì thẻ hiện "Gắn tệp lại", gọi đúng hàm này; không bao giờ tạo hồ sơ thứ hai.
5. **Quyền:** chủ là admin nên qua guard `du-an` `edit`. Helper vẫn kiểm dự án còn hoạt động.

## Verification

- **Integration** (Postgres tạm; `UPLOAD_DIR` tạm):
  - gắn vào hợp đồng có sẵn: có `ProjectContractAttachment` và audit;
  - tạo mới có NCC rồi gắn tệp;
  - **hai lần "Tạo hồ sơ mới" song song (`Promise.all`) chỉ tạo một hồ sơ**;
  - gắn tệp lỗi rồi thử lại thì không tạo hồ sơ thứ hai;
  - hợp đồng thuộc dự án khác bị từ chối;
  - nhân viên bị từ chối;
  - test của `createContract` vẫn xanh sau khi tách `contract-fields` (phase 2).
- `tsc`, eslint, `npm test`, `risk:verify`, `next build`.
- **Nghiệm thu:** 10 bản scan hợp đồng hiện đúng ở trang chi tiết hợp đồng.

## Risk Assessment

- **Gắn nhầm hợp đồng:** chủ chọn rõ ràng trên thẻ và mở được tệp ở tab mới. Gỡ bằng xóa mềm bản scan ngay trên trang hợp đồng.
- **Rollback:** gỡ code của phase. Hồ sơ đã tạo là dữ liệu thường.
