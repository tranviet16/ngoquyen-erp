---
phase: 3
title: "Excel theo mẫu import"
status: in-progress
priority: P2
effort: "2d"
dependencies: [2]
---

# Phase 3: Excel theo mẫu import

## Goal

Tệp `.xlsx` trong hộp tệp được nhận diện theo chữ ký sheet, không tốn lượt AI, rồi được chuyển sang màn preview của `/admin/import`. Việc parse chỉ chạy khi chủ thao tác, và chỉ sau khi tệp qua kiểm tra zip. Workbook không khớp mẫu nào chỉ được tóm tắt.

## Context

- Có 8 adapter (`lib/import/adapters/adapter-registry.ts:20-29`). `vat-tu-chuyen-doi` nhận một bộ tệp, nên vẫn làm ở `/admin/import`.
- Không adapter nào nhận dự án truyền từ ngoài:
  - `du-toan-tong-hop-vt` và `bang-can-doi-vat-tu` cố định `MNTC-GD1` (`du-toan-tong-hop-vt.adapter.ts:30`, `bang-can-doi-vat-tu.adapter.ts:41`);
  - `du-an-xay-dung` có thể tạo công trình;
  - `cong-no-nhan-cong` có thể tạo `Entity`;
  - `du-an-dt-hd-tt` chọn dự án ở bước review.
- `previewImport(fileBuffer, adapterName, fileName, createdBy)` (`lib/import/import-preview.ts:160-165`). Màn import chỉ admin dùng được (`app/(app)/admin/import/import-actions.ts:104-196`).
- Hiện nay `XLSX.read` chỉ chạy sau guard admin và không có giới hạn (`du-toan-tong-hop-vt.adapter.ts:79`, `cong-no-nhan-cong.adapter.ts:61`).
- Kiểm magic bytes coi mọi tệp zip là xlsx (`lib/task/file-signature.ts:7-9,40`).
- Container app không có `mem_limit`, và chạy cùng máy với Postgres production.
- CLI không đọc được `.xlsx`.

## Files to Create / Modify

- Create:
  - `lib/hop-tep-ai/zip-guard.ts` (hàm thuần): đọc central directory của zip. Giới hạn: tổng dung lượng giải nén ≤ 50 MB, ≤ 500 mục, tỉ lệ nén ≤ 100, có `xl/workbook.xml`. <!-- Red Team: F10 -->
  - `lib/hop-tep-ai/excel-signature.ts`: chữ ký là tên sheet cộng ô tiêu đề then chốt, cho 7 adapter một tệp. Đọc bằng `XLSX.read(buf, {bookSheets: true})` rồi `{sheetRows: 61}`.
  - `lib/hop-tep-ai/excel-to-csv.ts`: dùng `sheet_to_csv`; tối đa 10 sheet × 60 dòng × 30 cột, ≤ 200 KB.
  - `lib/hop-tep-ai/handoff-import.ts`: không có `"use server"`. Gọi `requireActiveAdmin` cùng guard `admin.import`, rồi `previewImport(bytes, adapterName, fileName, ownerId)`. <!-- Red Team: F10 -->
  - Test:
    - unit `zip-guard.test.ts` (zip bomb tổng hợp, quá nhiều mục), `excel-signature.test.ts`, `excel-to-csv.test.ts`. Fixture lấy từ `lib/import/**/__tests__`; nếu thiếu thì tự dựng workbook tối thiểu.
    - integration `test/integration/hop-tep-ai-excel.integration.test.ts`.
- Modify:
  - `inbox-service.ts`: action `detectExcelTemplate(itemId)`, chỉ chủ gọi.
  - `proposal-resolve.ts`: với tệp Excel chỉ cho `import_excel`, `other`, `summary_only`.
  - `confirm-card.tsx`.
  - `docs/user-guide/hop-tep-ai.md`.
  - `docs/operations/deploy.md`: khuyến nghị đặt `mem_limit` cho container; chủ quyết.

## Tasks & Steps

1. **Nhận diện chỉ khi chủ thao tác**, không chạy lúc nhân viên tải lên. <!-- Red Team: F10 --> Chủ mở mục, hoặc bấm "Nhận diện mẫu" cho nhiều tệp:
   1. `zip-guard`; không qua thì `unreadable` kèm lý do.
   2. Đọc tên sheet, rồi đọc tối đa 61 dòng đầu mỗi sheet.
   3. So với chữ ký của các adapter.
   - **Khớp đúng 1 mẫu:** `proposal = {docType: "import_excel", adapter}`, sang `proposed`, không tốn lượt AI.
   - **Khớp từ 2 mẫu:** câu hỏi chọn mẫu, chỉ trong các mẫu đã khớp.
   - **Không khớp:** chủ có thể "Cho AI đọc". Việc `inbox` gửi bản CSV tóm tắt; kết quả chỉ được là `other` hoặc `summary_only`. Excel không có đường đọc chi tiết. <!-- Red Team: F10 -->
2. **Mục Excel còn ở `uploaded` từ phase 2** hiện "Nhận diện mẫu" như mục mới. Không cần chạy lại riêng, vì phase 2 chưa ghi `proposal` cho các mục này.
3. **Thẻ xác nhận cho `import_excel`:**
   - Adapter cố định công trình: hiện tên công trình; dự án được chọn khác thì chặn, kèm "Mẫu này chỉ nhập cho một công trình cố định".
   - `du-an-xay-dung`: hiện mã công trình đọc trong tệp, kèm cảnh báo có thể tạo công trình.
   - `cong-no-nhan-cong`: cảnh báo có thể tạo chủ thể.
   - `du-an-dt-hd-tt`: dự án chọn ở bước review của import.
4. **Bàn giao** qua `withInboxHandoff`:
   - `previewImport` với **byte gốc** tạo `ImportRun` ở trạng thái `preview`;
   - `handoff = {importRunId}`, `handoffKind = import_run`;
   - mở `/admin/import/<runId>`.

## Verification

- **Unit:**
  - Zip bomb và zip quá nhiều mục bị từ chối trước khi gọi SheetJS.
  - Mỗi adapter khớp với fixture của nó; không có cặp adapter nào cùng khớp một tệp.
  - Workbook lạ không khớp mẫu nào.
  - CSV không vượt giới hạn.
  - `proposal-resolve` từ chối `delivery_slip`, `estimate`… cho tệp Excel.
- **Integration** (Postgres tạm):
  - Tệp khớp mẫu thì tạo `ImportRun` ở `preview`, chưa có dòng nghiệp vụ, và không có việc AI nào.
  - Guard công trình cố định chặn đúng.
  - Nhân viên không gọi được nhận diện hay bàn giao.
  - Hai lần bàn giao song song chỉ tạo một `ImportRun`.
- `tsc`, eslint, `npm test`, `risk:verify`, `next build`.
- **Nghiệm thu:** 10 workbook thật thuộc các mẫu, mỗi tệp tới đúng màn preview sau một lần xác nhận.

## Risk Assessment

- **Chữ ký lỏng:** chủ chọn trong các mẫu khớp; test chặn trường hợp hai mẫu cùng khớp.
- **Mẫu đổi định dạng:** tệp rơi về nhánh tóm tắt; chủ vẫn import tay ở `/admin/import`.
- **Rollback:** gỡ nhánh Excel; các run đã tạo vẫn hoàn tác được bằng màn import.

## Implementation notes (2026-12-02)

Code xong trên nhánh `feat/hop-tep-ai-excel` (xếp chồng lên `feat/hop-tep-ai`, chưa commit). Nghiệm thu 10 workbook thật qua hộp tệp chờ máy đọc thật (phase 1).

Lệch so với kế hoạch (có lý do):

- **`zip-guard` giải nén thật** từng mục với trần bằng kích thước khai báo, kiểm local header và không có dữ liệu ẩn — review chứng minh chỉ đọc central directory thì tệp khai gian (8 MB → 8 GB) chặn server hơn 150 giây. Bỏ lần đọc `bookSheets` riêng (SheetJS giải nén hết ở mọi lần đọc); chỉ còn một lần `sheetRows: 61`.
- **Chữ ký** dùng lại hàm của adapter (`findSheet`, `classifySheet`, `REQUIRED_SHEETS`, `findLabeledValue`, `PROJECT_CODE`, `PARTY_HEADERS`); quy tắc nhân công so tiêu đề nguyên văn như parser và không bao giờ đề xuất sổ nhà cung cấp. Đã chạy trên mọi tệp thật trong `SOP/` (gồm `.xls` / `.csv` đổi sang `.xlsx`): mỗi tệp khớp đúng mẫu của nó hoặc không mẫu nào.
- **Không khớp mẫu:** tệp ở lại `uploaded` với ghi chú `EXCEL_NO_TEMPLATE` (không thêm cột); "Cho AI đọc" kiểm lại chữ ký ngay lúc xếp việc, tệp khớp mẫu không bao giờ tốn lượt AI.
- **Mẫu cố định công trình:** thẻ hiện dòng "Công trình:" trong tệp, cảnh báo khi gợi ý của người tải khác, và bắt chủ tick xác nhận (`fixedProjectConfirmed`); dự án trên thẻ để trống với các mẫu chọn công trình ở màn import.
- **Bàn giao import:** `previewImport` chạy trong khung `withInboxHandoff` 330 giây (dài hơn transaction 300 giây của bước xem trước); run của lần bàn giao hỏng bị xóa trừ khi đã có dòng hộp tệp trỏ tới.
- **Excel "Văn bản khác"** chỉ giữ tóm tắt — hồ sơ dự án chỉ nhận PDF / JPG / PNG.
- Nút "Nhận diện mẫu" có ở tab "Chờ cho AI đọc" (chọn nhiều tệp) và ở trang từng tệp.

Kiểm tra: `tsc`, eslint, unit 2.336, integration hộp tệp 40/40 + import engine 16/16 trên Postgres tạm (5438), `risk:verify`, `next build` ngoài OneDrive. Review độc lập: `plans/reports/code-reviewer-261202-0010-hop-tep-ai-phase3-excel-review.md` — 1 Critical, 1 High, 4 Medium, đã sửa kèm test (mục Resolution).

Câu hỏi mở cho chủ: đặt `mem_limit` cho container (deploy.md); mẫu "Bảng cân đối vật tư" có dùng cho công trình khác MNTC-GD1 không (hiện bắt tick xác nhận).

Còn lại: nghiệm thu 10 workbook thật, commit và mở PR.
