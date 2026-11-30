---
phase: 8
title: "Kiểm toàn bộ, coverage, docs"
status: completed
priority: P1
effort: "4h"
dependencies: [1, 2, 3, 4, 5, 6, 7]
---

# Phase 8: Kiểm toàn bộ, coverage, docs

## Goal

Chứng minh mọi bảng nghiệp vụ sort đúng, ghi lại phạm vi vào coverage manifest mới và cập nhật hợp đồng sort trong docs theo quyết định 30/11.

## Files

- Create: `plans/261130-0250-sua-triet-de-sort-cot-bang/reports/sort-coverage-manifest.md`
- Modify: `docs/code-standards.md` (mục "Table Sorting Contract", dòng 5–8)
- Create: `plans/261130-0250-sua-triet-de-sort-cot-bang/reports/final-test-report.md`

## Implementation Steps

1. Dựng lại danh sách bảng bằng lệnh tái lập được: `rg -n "<DataTable|<DataGrid|<table(\s|>)|<Table(\s|>)" app components -g "*.tsx"`. Ghi mỗi bảng với cơ chế sort, kết quả PASS hoặc lý do loại trừ. Chỉ chấp nhận loại trừ cho bảng nhãn cố định hoặc phần tử không phải dữ liệu.
2. Cập nhật `docs/code-standards.md`:
   - `kind` bắt buộc. Cột hiển thị chuỗi đã format phải sort theo giá trị gốc (`sortAccessor`/`sortKind`).
   - Báo cáo nhóm: cột số di chuyển nhóm theo tổng nhóm, cột chữ giữ nhóm, cột nhãn nhóm (`groupLevel`) xếp nhóm theo tên. Nhóm theo mẫu giấy hoặc workbook (SL-DT, hạng mục Dự toán/Định mức/Cân đối vật tư) dùng `groupOrder: "fixed"`. Thay câu "group order … stay fixed" ở dòng 8.
   - Server sort: ô trống cuối, chữ sort theo collator tiếng Việt qua helper chung, whitelist dùng `Object.hasOwn`.
3. Chạy toàn bộ cổng kiểm. Integration chỉ chạy với Postgres tạm trên 127.0.0.1:5435 và truyền `DATABASE_URL` qua môi trường, không dùng `.env.test`.
4. Kiểm trình duyệt trên dev cho từng nhóm lỗi A–E, mỗi nhóm ít nhất hai bảng, ghi kết quả vào final test report.
5. Review code độc lập (code-reviewer) trên toàn bộ diff trước khi báo xong.

## Verification

- `npm test`
- `npx tsc --noEmit`
- `npm run lint`
- `npm run build`
- `npm run test:integration` với `DATABASE_URL` trỏ Postgres tạm 5435
- Manifest không còn dòng nào chưa có kết quả.
