---
phase: 6
title: "Nghiệm thu"
status: pending
priority: P2
effort: "1.5d"
dependencies: [2]
---

# Phase 6: Nghiệm thu

## Goal

Biên bản nghiệm thu dạng PDF (≤ 10 trang) hoặc ảnh scan được AI đọc chi tiết. Người duyệt gán hạng mục cho từng dòng, rồi các dòng được ghi thành `ProjectAcceptance` trong một transaction. Không ghi trùng, kể cả với nghiệm thu đã nhập tay trước đó.

## Context

- `ProjectAcceptance` (`prisma/schema.prisma:374-400`). Trang `/du-an/[id]/nghiem-thu`.
- Hai số tiền của nghiệm thu được dùng ở chỗ khác: SL-DT đọc SL = `amountInternalVnd` và DT = `amountCdtVnd`; trang chi tiết hợp đồng dùng các số CĐT (`contract-detail/cdt-source.ts:16-19,40`).
- `acceptanceSchema` (`lib/du-an/schemas.ts:20-35`):
  - bắt buộc `projectId`, `categoryId`, `checkItem`, `defectCount ≥ 0`, `amountCdtVnd ≥ 0`, `amountInternalVnd ≥ 0`;
  - tùy chọn: ngày, `inspector`, `result` (`pass | fail | partial`), `acceptanceBatch`, `note`.
- `createAcceptance` (`lib/du-an/acceptance-service.ts:20-46`, file có `"use server"`): guard rồi một lệnh `create`, không khóa.
  - **Chưa có test hành vi** cho hàm này; chỉ có test quét mã nguồn (`project-service-acl-contract.test.ts:6`, `admin-level-callsite-inventory.test.ts:43-44`).

## Files to Create / Modify

- Create:
  - `lib/du-an/acceptance-create-data.ts`, **không** có `"use server"`: hàm ánh xạ dùng chung, lấy từ `acceptance-service.ts:26-43`. <!-- Red Team: F2 -->
  - `lib/hop-tep-ai/extract/acceptance-extract-schema.ts`, chép như in:
    - đợt nghiệm thu, ngày, người nghiệm thu;
    - các dòng: hạng mục, khối lượng hoặc tỷ lệ, giá trị CĐT, giá trị nội bộ (nếu có), kết quả, số lỗi, ghi chú.
  - `lib/hop-tep-ai/extract/acceptance-extract-prompt.ts`.
  - `lib/hop-tep-ai/acceptance-draft.ts` (hàm thuần): parse số; gợi ý hạng mục theo tên.
  - `lib/hop-tep-ai/acceptance-commit.ts`: không có `"use server"`.
  - `app/(app)/hop-tep-ai/[itemId]/acceptance-review.tsx`.
  - Test:
    - unit `acceptance-draft.test.ts`;
    - **test hồi quy mới** `test/integration/du-an-acceptance-create.integration.test.ts` cho `createAcceptance`;
    - integration `test/integration/hop-tep-ai-acceptance.integration.test.ts`.
- Modify:
  - `lib/du-an/acceptance-service.ts`: `createAcceptance` dùng `acceptanceCreateData`. Hành vi giữ nguyên.
  - `test/unit/module-release-entrypoints.test.ts`: thêm file mới vào danh sách ngoài ranh giới server action.
  - `inbox-service.ts`, `[itemId]/page.tsx`, user guide.

## Tasks & Steps

1. Viết test hồi quy cho `createAcceptance`, rồi tách `acceptance-create-data.ts`. Test phải xanh cả trước lẫn sau khi tách.
2. **Đọc chi tiết** như phase 5: chủ xác nhận dự án, bấm "Xác nhận và cho AI đọc chi tiết", kết quả vào `extraction`.
3. **Trang duyệt:**
   - Mỗi dòng chọn hạng mục; chưa chọn thì chặn ghi.
   - Số tiền parse nghiêm ngặt. Giá trị nội bộ không có trên giấy thì người duyệt bắt buộc gõ.
   - `result` chỉ nhận ba giá trị.
   - Trên trang có cảnh báo "Số liệu nghiệm thu dùng cho SL-DT và số CĐT của hợp đồng".
   - **Cảnh báo trùng** với mọi nguồn: cùng dự án, hạng mục, `checkItem` (so sau chuẩn hóa) và cùng số tiền CĐT. Phải tick xác nhận. <!-- Red Team: F11 -->
4. **`commitAcceptances(itemId, payload)`** (chỉ chủ):
   - kiểm `acceptanceSchema` cho từng dòng;
   - `withInboxHandoff(itemId, ownerId, "extracted", "acceptances", fn)`, với `fn(tx)`: <!-- Red Team: F1 -->
     1. kiểm dự án còn hoạt động và mọi hạng mục thuộc dự án;
     2. tính lại các dòng trùng và so với dấu xác nhận đã gửi lên;
     3. với mỗi dòng: `tx.projectAcceptance.create({data: acceptanceCreateData(line)})`, có `note` thêm "Hộp tệp AI #<id>";
     4. trả về `acceptanceIds`.
   - **Không tự tạo hồ sơ dự án.** Sau khi ghi, thẻ hiện nút "Lưu vào hồ sơ dự án" (`handoff-record.ts`, phase 2) với `docType=acceptance`; chủ có bấm hay không tùy ý. <!-- Red Team: F12 -->

## Verification

- **Unit:** parse số và ngày; gợi ý hạng mục; hạng mục lạ thì chặn.
- **Integration** (Postgres tạm):
  - Nhiều dòng được ghi trong một transaction, có audit.
  - Hạng mục thuộc dự án khác bị chặn.
  - **Hai lần ghi song song chỉ ra một bộ dòng.**
  - Trùng với dòng nhập tay: chưa tick thì bị chặn.
  - Nhân viên bị từ chối.
  - Test hồi quy `createAcceptance` xanh.
- `tsc`, eslint, `npm test`, `risk:verify`, `next build`.
- **Nghiệm thu:** 10 biên bản thật được ghi; SL-DT của dự án thay đổi đúng bằng tổng các dòng vừa ghi.

## Risk Assessment

- **Biên bản không có giá trị tiền:** người duyệt gõ số tiền, hoặc chỉ "Lưu vào hồ sơ dự án" mà không ghi dòng nào.
- **Rollback:** gỡ code của phase. Dòng đã ghi xóa bằng trang nghiệm thu; nhận ra qua `note`.
