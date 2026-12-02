---
phase: 6
title: "Nghiệm thu"
status: in-progress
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

## Implementation notes (2026-12-02)

Code xong trên nhánh `feat/hop-tep-ai-nghiem-thu` (xếp chồng lên phase 5), PR #56. Nghiệm thu 10 biên bản thật chờ máy đọc thật (phase 1).

Lệch so với kế hoạch:

- **Thêm** `acceptance-review-data.ts` (dữ liệu trang duyệt). Hàm lõi là `commitAcceptanceItem`; `commitAcceptances` là tên server action. Phần kiểm trùng nằm luôn trong `acceptance-commit.ts`.
- **Schema đọc chi tiết** thêm `projectText`, `totalAmountCdt` (so tổng) và `warnings`; khối lượng in được giữ ở ghi chú dòng ("KL: …") vì `ProjectAcceptance` không có cột khối lượng.
- **Khóa advisory theo dự án** trong khung ghi (`hop-tep-ai:acceptance:<projectId>`): hai mục hộp tệp ghi cùng dự án chạy lần lượt, nên phép kiểm trùng không bị chen. Nhập tay (`createAcceptance`) không lấy khóa này — như trước.
- **"Lưu vào hồ sơ dự án"** (`handoff-record.ts`, `inbox-scan-attach.ts`) nhận thêm loại bàn giao `acceptances` và `estimates` (cho phase 7): hồ sơ loại `acceptance` với nghiệm thu, `other` với dự toán, và loại bàn giao được giữ nguyên. Trang của tệp hiện link hồ sơ khi đã lưu.
- **Biên bản không muốn ghi dòng** thì xác nhận là "Văn bản khác" rồi "Lưu vào hồ sơ dự án" (nút đó chỉ có sau khi bàn giao).
- **Ngày nghiệm thu** ghi vào `acceptedAt` của mọi dòng; đợt và người nghiệm thu cũng ghi cho mọi dòng.

Sau review (`plans/reports/code-reviewer-261202-0200-hop-tep-ai-phase6-acceptance-review.md`, mục Resolution):

- **Biên bản với đội** (đối tác đã xác nhận là đội thi công): giá trị in điền vào giá trị nội bộ, giá trị CĐT để trống bắt buộc gõ (review H1).
- **Kiểm trùng ở mọi hạng mục** (kế hoạch ghi cùng hạng mục): lần tải lại có thể chọn hạng mục khác.
- **SL-DT không đọc bảng nghiệm thu** (view cũ đã bị bỏ ở migration `20260506150000`): giá trị CĐT chỉ đi vào số CĐT ở trang chi tiết hợp đồng. Bước nghiệm thu "SL-DT thay đổi đúng bằng tổng" không áp dụng; thay bằng "số CĐT ở trang hợp đồng tăng đúng bằng tổng giá trị CĐT các dòng vừa ghi".
- **Thêm dòng** trên trang duyệt, và nút **"Không ghi dòng — chỉ giữ tóm tắt"** cho mọi tệp đã đọc chi tiết (phiếu, nghiệm thu) — đường "chỉ lưu vào hồ sơ dự án" của mục Risk.
- **Ghi cần module `du-an` đã mở**; ngày nghiệm thu phải là ngày có thật; tiền tối đa 2 chữ số thập phân.
- **Sửa lỗi có sẵn ở tab Nghiệm thu:** sửa nhanh trên lưới và hộp sửa làm mất ngày nghiệm thu, yêu cầu sửa và ghi chú (gồm dấu "Hộp tệp AI #id"); nay giữ nguyên.

Câu hỏi còn mở cho chủ: dòng "Không đạt" có tính vào tổng CĐT không (trang hợp đồng đang cộng mọi dòng); số in trên biên bản trước hay sau VAT; biên bản với đội có nên đi đường này.

Kiểm tra: `tsc`, eslint, unit (gồm `acceptance-draft.test.ts`); integration `du-an-acceptance-create` 3/3 (test hồi quy mới, xanh cả trước và sau khi tách) và `hop-tep-ai-acceptance` 10/10 (gồm trùng chen dưới khóa dự án, 100 dòng, biên bản với đội, chỉ giữ tóm tắt) trên Postgres tạm (5438); toàn bộ integration chạy lại trước khi commit; `risk:verify`; `next build` ngoài OneDrive.

Còn lại: nghiệm thu 10 biên bản thật.
