---
phase: 7
title: "Dự toán"
status: in-progress
priority: P3
effort: "1.5d"
dependencies: [2]
---

# Phase 7: Dự toán

## Goal

Dự toán dạng PDF (≤ 10 trang, ≤ 300 dòng) hoặc ảnh scan được AI đọc chi tiết. Người duyệt gán hạng mục và mã cho từng dòng, rồi các dòng được ghi thành `ProjectEstimate` trong một transaction. Dự toán dài hơn, hoặc ở dạng Excel, đi qua đường import có sẵn.

## Context

- `ProjectEstimate` (`prisma/schema.prisma:402-433`): `itemCode` **không** có ràng buộc unique (red-team đã kiểm). Các trang Dự toán, Định mức và Dự toán điều chỉnh (`vw_project_estimate_adjusted`) đều đọc bảng này.
- `estimateSchema` (`lib/du-an/schemas.ts:37-46`):
  - bắt buộc `projectId`, `categoryId`, `itemCode`, `itemName`, `unit`, `qty > 0`, `unitPrice ≥ 0`;
  - tùy chọn `note`;
  - `totalVnd = qty × unitPrice` do server tính.
- `createEstimate` (`lib/du-an/estimate-service.ts:21-42`, file có `"use server"`); test có sẵn: `lib/du-an/__tests__/estimate-service.test.ts`.
- Đường cho dự toán dài:
  - workbook DT-HĐ-TT của đội (adapter `du-an-dt-hd-tt`, chọn dự án ở bước review);
  - adapter `du-toan-tong-hop-vt`, vốn cố định một công trình.

## Files to Create / Modify

- Create:
  - `lib/du-an/estimate-create-data.ts`, **không** có `"use server"`. <!-- Red Team: F2 -->
  - `lib/hop-tep-ai/extract/estimate-extract-schema.ts`, chép như in: mã hiệu, tên công việc/vật tư, ĐVT, khối lượng, đơn giá, thành tiền, nhóm/hạng mục.
  - `lib/hop-tep-ai/extract/estimate-extract-prompt.ts`.
  - `lib/hop-tep-ai/estimate-draft.ts` (hàm thuần): số học; gợi ý hạng mục.
  - `lib/hop-tep-ai/estimate-commit.ts`: không có `"use server"`.
  - `app/(app)/hop-tep-ai/[itemId]/estimate-review.tsx`.
  - Test:
    - unit `estimate-draft.test.ts`;
    - integration `test/integration/hop-tep-ai-estimate.integration.test.ts`.
- Modify:
  - `lib/du-an/estimate-service.ts`: dùng `estimateCreateData`. Hành vi giữ nguyên; `estimate-service.test.ts` vẫn xanh.
  - `test/unit/module-release-entrypoints.test.ts`: thêm file mới vào danh sách ngoài ranh giới server action.
  - `inbox-service.ts`, `[itemId]/page.tsx`, user guide.

## Tasks & Steps

1. Tách `estimate-create-data.ts`, rồi chạy test hiện có.
2. **Đọc chi tiết** như các phase trước. Tối đa 300 dòng. Vượt thì báo "Dự toán dài — nhập bằng workbook DT-HĐ-TT của đội ở `/admin/import`". <!-- Red Team: F10 -->
3. **Trang duyệt:**
   - Mỗi dòng chọn hạng mục và nhận hoặc gõ `itemCode` (gợi ý là mã in trên giấy).
   - Dòng sai số học bị chặn cho đến khi sửa.
4. **Cảnh báo bắt buộc:** dự án đã có dòng dự toán thì phải tick "Các dòng này sẽ được **thêm**, không thay thế". Không có đường sửa hay thay dòng có sẵn.
5. **`commitEstimates(itemId, payload)`** (chỉ chủ):
   - kiểm `estimateSchema` cho từng dòng;
   - `withInboxHandoff(itemId, ownerId, "extracted", "estimates", fn)` (timeout 60 giây, `withUserContext`), với `fn(tx)`: <!-- Red Team: F1 -->
     1. kiểm dự án và hạng mục;
     2. kiểm dấu tick cảnh báo;
     3. với mỗi dòng: `tx.projectEstimate.create({data: estimateCreateData(line)})`, có `note` thêm "Hộp tệp AI #<id>";
     4. trả về `estimateIds`.
   - **Không tự tạo hồ sơ.** Có nút "Lưu vào hồ sơ dự án" để chủ chủ động bấm (phase 2). <!-- Red Team: F12 -->

## Verification

- **Unit:** parse, số học, giới hạn 300 dòng.
- **Integration** (Postgres tạm):
  - Nhiều dòng được ghi trong một transaction, có audit.
  - **300 dòng ghi xong trong giới hạn `TX_OPTIONS`.**
  - Dự án đã có dòng mà thiếu dấu tick thì bị từ chối.
  - **Hai lần ghi song song chỉ ra một bộ dòng.**
  - Nhân viên bị từ chối.
  - `estimate-service.test.ts` xanh.
- `tsc`, eslint, `npm test`, `risk:verify`, `next build`.
- **Nghiệm thu:** 5 dự toán PDF thật được ghi; trang Dự toán và Định mức hiện đúng các dòng mới.

## Risk Assessment

- **Dự toán dài, đọc sai nhiều:** giới hạn 10 trang và 300 dòng; dự toán lớn dùng workbook.
- **Thêm trùng với dự toán đã nhập:** bắt buộc tick; gỡ bằng trang Dự toán, nhận ra dòng qua `note`.
- **Rollback:** gỡ code của phase.

## Implementation notes (2026-12-02)

Code xong trên nhánh `feat/hop-tep-ai-du-toan` (xếp chồng lên phase 6), PR #57. Nghiệm thu 5 dự toán PDF thật chờ máy đọc thật (phase 1).

Áp dụng sẵn từ review phase 5–6: kiểm dự án trên dòng đã khóa, kiểm module `du-an` đã mở, giới hạn chữ số thập phân (KL 4, ĐG 2), câu báo lỗi có số dòng, thêm / bỏ dòng, nút "Không ghi dòng — chỉ giữ tóm tắt".

Lệch so với kế hoạch:

- **Thêm** `estimate-review-data.ts` (dữ liệu trang duyệt, gồm số dòng dự toán đang có). Hàm lõi là `commitEstimateItem`; `commitEstimates` là tên server action.
- **Schema đọc chi tiết** thêm cờ `truncated` (bảng dài hơn 300 dòng): trang duyệt chặn ghi và chỉ sang workbook import, thay vì để máy đọc báo lỗi.
- **Dấu "thêm, không thay thế"** kiểm trước ngoài transaction (chưa tick thì trả số dòng đang có, không mở khung bàn giao), rồi đếm lại dưới khóa advisory theo dự án (`hop-tep-ai:estimate:<projectId>`).
- **Thành tiền in** không gửi lên server: thành tiền luôn là KL × ĐG do `estimateCreateData` tính bằng Decimal. Lệch quá 1 đồng chỉ chặn trên trang (sửa số hoặc xóa ô).
- **Trần chi phí và thời gian:** máy đọc giới hạn mỗi lần đọc 1 USD và 300 giây (`scripts/ai-worker/`, quyết định an toàn của phase 1) — không đổi. Review ước lượng dự toán 300 dòng với opus có thể vượt cả hai. Đã làm: kết quả gom dòng theo nhóm (ngắn hơn); đọc hết giờ / chạm trần / PDF quá 10 trang đều báo "Dự toán dài — nhập bằng workbook". **Chủ quyết sau một lần đọc thật trên VIETPC:** giữ 300 dòng hay hạ `MAX_ESTIMATE_LINES`.

Sau review (`plans/reports/code-reviewer-261202-0225-hop-tep-ai-phase7-estimate-review.md`, mục Resolution):

- **Trùng (hạng mục, mã)** — trong lô hoặc với dòng đang có — phải tick từng trường hợp (Định mức, Dự toán điều chỉnh, Cân đối VT nối theo khóa này nên dòng trùng bị cộng hai lần); tính lại dưới khóa, đổi thì rollback và trả lại trang để tick (kế hoạch chỉ có dấu "thêm, không thay thế").
- **Bảng tách VL / NC / MTC:** mỗi phần có giá thành một dòng riêng (`costKind`); gợi ý hạng mục theo phần khi dự án chỉ có một hạng mục của phần đó.
- **Dung sai số học theo mức làm tròn của số in** (kế hoạch: chặn khi sai số học): 1 đồng + nửa đơn vị làm tròn của KL (KL nguyên coi là đúng) × ĐG + nửa đơn vị làm tròn của ĐG × KL.
- **Phân loại (prompt v2):** báo giá của NCC / đội là "văn bản khác", không phải dự toán.
- Server từ chối dự toán bị cắt; trang duyệt không mở cho dự án đã xóa; hiện công trình in và số KL đã đọc; giới hạn cột kiểm cả trên trang.
- Test tranh chấp (phiếu, nghiệm thu, dự toán) chờ phiên đợi khóa thật (`pg_locks`) thay cho ngủ 1,5 giây.

Kiểm tra: `tsc`, eslint, unit (gồm `estimate-draft.test.ts`, `estimate-service.test.ts`); integration `hop-tep-ai-estimate` 11/11 và cả 7 tệp hộp tệp (80 test) trên Postgres tạm (5438), gồm 300 dòng trong một transaction, dòng dự toán chen dưới khóa dự án, trùng (hạng mục, mã), dự toán bị cắt, `createEstimate` vẫn tính thành tiền như cũ; toàn bộ integration chạy lại trước khi commit; `risk:verify`; `next build` ngoài OneDrive.

Còn lại: nghiệm thu 5 dự toán PDF thật (và đo một lần đọc 300 dòng).
