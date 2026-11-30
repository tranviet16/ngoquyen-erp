---
title: "Sửa triệt để sort theo cột trên mọi bảng"
description: "Làm cho mọi cột dữ liệu sort đúng theo giá trị đang hiển thị bằng lõi so sánh chặt, sort nhóm theo bucket, server sort đúng tiếng Việt và test chặn tái phát."
status: completed
priority: P1
effort: 40h
branch: fix/sua-triet-de-sort-cot-bang
tags: [bugfix, frontend, tables, sorting, tdd]
blockedBy: []
blocks: []
created: 2026-11-30
---

# Sửa triệt để sort theo cột trên mọi bảng

## Overview

Làm cho mọi cột dữ liệu sort đúng theo giá trị đang hiển thị bằng lõi so sánh chặt, sort nhóm theo bucket, server sort đúng tiếng Việt và test chặn tái phát. Chu kỳ `mặc định → tăng → giảm → mặc định` và các header hiện có được giữ nguyên vì đã được kiểm là đúng.

Thiết kế và quyết định đã duyệt: [brainstorm](../reports/brainstorm-261130-0947-sua-triet-de-sort-cot-bang.md). Bằng chứng theo file:line: [audit kongming](../reports/kongming-261130-0937-table-sort-defect-audit.md).

## Quyết định đã chốt (30/11/2026)

- Báo cáo nhóm: sort cột tiền hoặc số xếp lại các nhóm theo tổng nhóm, đồng thời sort dòng trong nhóm. Sort cột chữ giữ nhóm đứng yên. Module SL-DT giữ thứ tự nhóm theo mẫu giấy.
- Sửa toàn bộ, không có màn ưu tiên.
- Dự toán, Dự toán điều chỉnh, Cân đối vật tư, Định mức: hạng mục giữ thứ tự workbook. Chỉ dòng vật tư (và khối nhóm vật tư) bên trong hạng mục được sort.
- Chi tiết công nợ: cột Chủ thể và NCC sort được, xếp nhóm theo tên.

## Validation Log

### Session 1 — 2026-11-30

- Hỏi 2 câu. Hạng mục theo workbook → giữ thứ tự (fixed). Cột nhãn nhóm Chi tiết công nợ → sort theo tên.
- Đã cập nhật phase 2 (`groupOrder` theo từng cấp, cột `groupLevel`) và phase 5 (bảng chế độ nhóm, bước 4).
- Kiểm chứng claim: các file:line chính của nhóm A, B, D đã được đọc lại trực tiếp trong code (`delivery-grid.tsx:161`, `giao-dich-client.tsx:178,228`, `query-params.ts:231-256`, `can-doi-vat-tu-client.tsx:605-645`). Ba cột ngày DT-HĐ-TT dùng `isoToDmy` hoặc ngày ghi tự do. Failed: 0.

## Phases

| # | Phase | Effort | Depends | Status |
|---|-------|-------:|---------|--------|
| 1 | [Lõi so sánh chặt](./phase-01-core-comparator-strict.md) | 5h | — | Completed |
| 2 | [Engine sort nhóm theo bucket](./phase-02-grouped-sort-engine.md) | 5h | 1 | Completed |
| 3 | [Cột ngày trong DataGrid](./phase-03-data-grid-date-sort.md) | 4h | 1 | Completed |
| 4 | [Server sort đúng tiếng Việt](./phase-04-server-sort-parity.md) | 6h | 1 | Completed |
| 5 | [Gắn engine nhóm vào báo cáo](./phase-05-grouped-report-call-sites.md) | 6h | 2 | Completed |
| 6 | [Bảng phẳng module Dự án](./phase-06-du-an-flat-lists.md) | 5h | 1 | Completed |
| 7 | [Màn báo cáo DT-HĐ-TT](./phase-07-dt-hd-tt-report-screens.md) | 5h | 2 | Completed |
| 8 | [Kiểm toàn bộ, coverage, docs](./phase-08-verification-coverage-docs.md) | 4h | 1–7 | Completed |

## Ràng buộc

- Không migration schema, không đổi dữ liệu. Kiểm thử trên dev (`ngoquyen-dev-pg` 127.0.0.1:5434, dev server 3002/3003). Production (5433/3001) không được đụng. Release là việc riêng, cần chủ đầu tư duyệt.
- Không sort nhiều cột, không lưu sort của bảng client vào URL, không viết lại renderer, không đổi cấu trúc dòng tổng/footer/cột ma trận.
- Làm trên nhánh `fix/sua-triet-de-sort-cot-bang` cắt từ `main`. Chỉ commit hoặc push khi chủ đầu tư yêu cầu.

## Tiêu chí nghiệm thu

- [x] Test bộ so sánh dạng property pass: bắc cầu trên đầu vào hỗn hợp, ô trống luôn cuối, desc là đảo đúng của asc. Có ca `dd/MM/yyyy`, `MM/yyyy`, tiền đã format, `NaN`, chữ có dấu.
- [x] Sort nhóm theo bucket pass với khóa xen kẽ (A,B,A). Cột tiền xếp lại nhóm theo tổng, cột chữ giữ nhóm, SL-DT giữ nhóm.
- [x] Test quét mã nguồn fail khi cột lưới gán từ `formatDate(`/`isoToDmy(` mà không có `sortKind: "date"` hoặc `sortAccessor`.
- [x] Server sort để ô trống ở cuối cả hai chiều, xếp chữ theo thứ tự tiếng Việt tự nhiên, bỏ qua `?sort=constructor:asc` mà không lỗi.
- [x] Mọi bảng trong [coverage manifest](./reports/sort-coverage-manifest.md) có kết quả PASS hoặc lý do loại trừ (chỉ bảng nhãn cố định).
- [x] `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build` xanh. Kiểm trình duyệt trên dev cho từng nhóm lỗi A–E.

## Dependencies

- Ngữ cảnh: plan đã đóng `260820-2159-bidirectional-sort-all-tables`. Plan này thay quy tắc "nhóm đứng yên" của plan đó cho cột tiền và số.
- Phase 3, 4, 6 chỉ phụ thuộc phase 1 và không chạm file của nhau. Phase 5 và 7 cần phase 2.
