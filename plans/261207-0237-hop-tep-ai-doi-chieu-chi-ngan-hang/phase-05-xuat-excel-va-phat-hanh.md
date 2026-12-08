---
title: "Phase 5: Xuất Excel báo cáo và phát hành"
status: in-progress
effort: 0.75d
---

# Phase 5: Xuất Excel báo cáo và phát hành

## Tổng quan

Chủ tải báo cáo đối chiếu thành tệp Excel để chuyển danh sách "Chưa ghi nhận" cho người nhập bù (kế toán hoặc đội công trình), vì chỉ chủ xem được trang của Hộp tệp AI. Sau đó phát hành toàn bộ tính năng lên production cùng chủ.

Lý do có phase này: chủ giao cho Claude chọn phần bổ sung "phù hợp với tệp vừa gửi". Tệp là sổ ngân hàng cả năm, không ghi tên NCC, và kết quả phải đến tay người nhập liệu; bản xuất Excel là đường rẻ nhất. Hai phần bổ sung khác không chọn: ghi thanh toán từ báo cáo (tệp không có NCC hay TT/HĐ, người nhập vẫn phải tự chọn) và nhớ quyết định từng dòng (chỉ làm khi sau 2 lần dùng thật chủ phải phân xử lại cùng các dòng).

Ngữ cảnh: `app/api/hop-tep-ai/[itemId]/file/route.ts` (khuôn route của Hộp tệp AI: parse id → guard module → kiểm chủ → audit → trả tệp), `lib/export/excel-exporter.ts` (`createWorkbook`, `addSheet`, `workbookToBuffer`), `test/risk-manifest.ts:100–107` (mục route `api-hop-tep-ai-file`), `test/unit/module-release-entrypoints.test.ts:36`, prototype sheet "Tổng hợp", "Chi tiết UNC", "ERP có, NH không có", "Cách đọc".

## Yêu cầu

- Chỉ chủ AI tải được; người khác nhận 404 như route tệp. Mỗi lượt tải ghi một dòng audit `export`.
- Số liệu lấy từ đúng `getBankReconcileReport` của trang, nên Excel luôn khớp màn hình.
- Excel không chứa gì ngoài những gì trang đã hiện (không thêm dòng ngân hàng ngoài TK 331).

## Tệp

**Tạo mới**
- `app/api/hop-tep-ai/[itemId]/bank-reconcile-export/route.ts`: `GET`, `runtime = "nodejs"`, `dynamic = "force-dynamic"`. Thứ tự: parse id → `requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read" })` → `isAiOwner` (không phải chủ: 404) → `getBankReconcileReport` (lỗi hoặc không phải `bank_reconciliation`: 404) → dựng workbook → audit `export` → trả `attachment`, tên tệp `doi-chieu-chi-ncc-<periodTo>.xlsx`.
- `lib/hop-tep-ai/bank-reconcile/reconcile-export-sheets.ts`: hàm thuần từ view model ra các sheet, dùng `addSheet`:
  1. "Tổng hợp": theo công trình × trạng thái (số UNC, tổng tiền), kèm kỳ, ngày cắt ERP, thời điểm tính;
  2. "Chưa ghi nhận": nhóm theo công trình; ngày, số tiền, diễn giải, quy tắc, ghi chú, gợi ý — gồm cả nhóm "Có ở Chi tiền Dự án" và "Sau ngày dữ liệu ERP" với cột trạng thái;
  3. "Chưa xếp loại";
  4. "Đã ghi sổ": NCC, công trình, ngày, TT/HĐ, Chủ thể, lý do, cờ;
  5. "ERP có, NH không có" (chỉ `bank_all`);
  6. "Cách đọc".
- Test: `lib/hop-tep-ai/__tests__/bank-reconcile-export.test.ts`.

**Sửa**
- `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-reconcile-report.tsx`: nút "Tải Excel" ở đầu trang.
- `test/risk-manifest.ts`: thêm mục route `api-hop-tep-ai-bank-reconcile-export` theo mẫu `api-hop-tep-ai-file` (chỉ chủ AI, có audit, chỉ đọc).
- `test/unit/module-release-entrypoints.test.ts`: thêm route mới vào bản đồ module (:36).
- `docs/user-guide/hop-tep-ai.md` §4f: một câu về "Tải Excel".

## Các bước

1. Viết `reconcile-export-sheets` (hàm thuần) và test.
2. Viết route theo khuôn route tệp; đăng ký risk manifest và bản đồ module.
3. Thêm nút trên trang báo cáo.
4. **Phát hành:**
   1. sao lưu `ngoquyen-bansao-pg` theo `docs/operations/deploy.md` trước migration;
   2. dựng image, chạy `migrate deploy`, khởi động lại app production;
   3. nghiệm thu với chủ trên tệp thật: nhận diện, mở đối chiếu, chủ nhập khoảng 10 quy tắc ban đầu theo danh sách cụm từ trong ghi chú phát hành (cụm từ là tên công trình, không phải dữ liệu nhạy cảm), tải Excel;
   4. ghi số liệu nghiệm thu (chỉ số đếm) vào báo cáo phát hành trong `plans/`.

## Test

- Unit: sheet "Chưa ghi nhận" có đúng số dòng và tổng tiền như view model; không có sheet chiều ngược khi `account_detail`; dữ liệu tổng hợp với `NCC #1`, số tiền giả.
- Integration: chủ tải được tệp `.xlsx` mở lại bằng SheetJS ra đủ sheet; người tải lên và người khác nhận 404; tệp không phải `bank_reconciliation` nhận 404; có dòng audit `export`.
- `risk:verify` xanh.

## Tiêu chí hoàn thành

- [x] Tổng tiền "Chưa ghi nhận" trong Excel bằng tổng trên trang của cùng tệp, cùng thời điểm.
- [ ] Production (đã phát hành 08/12 lúc 08:55, `883329c`; migration chạy sau sao lưu `erp-prod-20261208-0844.dump`; biên bản ở "Đợt 6" của `plans/261201-1051-hop-tep-ai-claude-cli/reports/trien-khai-production-hop-tep-ai.md`. Còn chờ chủ nghiệm thu): chủ nghiệm thu trên tệp thật; danh sách "Chưa ghi nhận" theo công trình khớp hiểu biết của chủ (số liệu có thể khác lần chạy 07/12 vì ERP đã nhập thêm).

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Tệp Excel chứa dòng tiền công ty bị chuyển tiếp rộng | Chủ hỏi về phạm vi chia sẻ | Excel chỉ có dòng TK 331 và dòng ERP; ghi rõ trong hướng dẫn rằng tệp chứa số tiền thật, chỉ gửi cho người nhập liệu |
| Migration production lỗi | `migrate deploy` báo lỗi | Khôi phục theo sao lưu; rollback theo đầu tệp migration (phase 3) |
