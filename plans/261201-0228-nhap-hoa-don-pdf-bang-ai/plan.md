---
title: "Nhập hóa đơn đầu vào từ PDF bằng AI"
description: "Người duyệt tải PDF hóa đơn đầu vào lên Sổ hóa đơn của công trình. AI đọc mỗi PDF một lần; các phép kiểm số học và bước gõ lại tổng thanh toán quyết định có được ghi hay không; dòng hóa đơn được ghi qua đúng đường nhập tay, có audit."
status: in-progress
priority: P1
effort: 33h
branch: feat/nhap-hoa-don-pdf-ai
tags: [feature, backend, frontend, database, ai]
blockedBy: []
blocks: []
created: 2026-12-01
---

# Nhập hóa đơn đầu vào từ PDF bằng AI

## Overview

Người duyệt tải PDF hóa đơn đầu vào lên Sổ hóa đơn của công trình. AI đọc mỗi PDF một lần. Các phép kiểm số học và bước gõ lại tổng thanh toán quyết định hóa đơn có được ghi hay không. Dòng hóa đơn được ghi qua đúng đường nhập tay, có audit.

- Quyết định từ brainstorm ngày 01/12/2026:
  - hóa đơn chỉ có dạng PDF;
  - được phép gửi lên cloud;
  - AI chỉ chép, code kiểm và ghi;
  - người duyệt xác nhận trước khi ghi.
- Tài liệu liên quan:
  - [Bằng chứng](./reports/debate-evidence-packet.md)
  - [Tổng hợp 3 bản kế hoạch](./reports/debate-synthesis-decisions.md)
  - Các bản gốc: [1](./reports/planner-debate-candidate-1.md), [2](./reports/planner-debate-candidate-2.md), [3](./reports/planner-debate-candidate-3.md)

## Luồng chính

1. Upload PDF (tối đa 10 MB), lưu tệp và tạo dòng `project_invoice_pdfs`.
2. Đếm token, rồi gọi AI một request. Kết quả lưu vào `extraction`; sau đó không bao giờ bị sửa.
3. Code parse số kiểu Việt Nam, tính khóa hóa đơn dạng chuẩn và chạy các phép kiểm.
4. Người duyệt làm việc ở tab mới:
   - sửa bản nháp;
   - xác nhận loại hóa đơn;
   - gõ lại tổng thanh toán nhìn trên PDF;
   - tick các mục cần xác nhận.
5. "Ghi vào sổ":
   - server so payload với kết quả AI và kiểm lại toàn bộ, dưới khóa công trình;
   - ghi các dòng `project_invoice_lines` có `sourcePdfId` và audit, dùng chung một mốc thời gian;
   - gọi `syncDerivedTransactions`.
6. "Hoàn tác": xóa mềm các dòng vừa ghi và trả PDF về trạng thái `extracted`. Không gọi lại AI.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Schema và lõi thuần](./phase-01-schema-va-loi-thuan.md) | Completed |
| 2 | [Upload và đọc bằng AI](./phase-02-upload-va-doc-ai.md) | In progress — code xong; còn đo thật bằng khóa dev |
| 3 | [Ghi sổ, hoàn tác, bỏ](./phase-03-ghi-so-va-hoan-tac.md) | Completed |
| 4 | [Giao diện](./phase-04-giao-dien.md) | In progress — code xong; còn thử tay với khóa dev |
| 5 | [Nghiệm thu, sao lưu tệp và phát hành](./phase-05-nghiem-thu-va-phat-hanh.md) | In progress — script sao lưu và tài liệu xong; còn nghiệm thu, chạy thử sao lưu, phát hành |

Thứ tự thực hiện: 1 → 2 → 3 → 4 → 5. Phase sau chỉ bắt đầu khi phase trước xong.

## Ngoài phạm vi

- Đối chiếu với danh sách Excel tải từ cổng thuế. Việc này để cho kế hoạch sau.
- AI đề xuất gán dòng hóa đơn vào dòng dự toán.
- Bảng công nợ NCC, dự toán, quyết toán.
- Chatbot, tự lấy tệp từ email hoặc Zalo, ghi vào sổ mà không qua duyệt, tạo NCC mới từ màn này.
- PDF chứa nhiều hóa đơn, hoặc một hóa đơn chia cho nhiều công trình: bị chặn, người duyệt nhập tay.
- Sửa lỗi có sẵn `safeReadBefore`: lệnh update không có ảnh trước khi sửa trong audit.

## Success Criteria

- [ ] Một PDF hóa đơn điện tử dạng số đi trọn từ upload đến khi ghi vào sổ. Mỗi dòng sổ có `sourcePdfId` và một dòng audit `create`. (Đã chứng minh với AI giả lập ở test tích hợp; còn chạy với PDF thật và khóa dev.)
- [x] Mỗi lần đọc chỉ gửi đúng một request tạo nội dung (`maxRetries: 0`), và mỗi PDF đọc tối đa 3 lần. Có test chứng minh các bước ghi, hoàn tác và bỏ không gọi AI.
- [x] Khi một phép kiểm từ chối, không có dòng sổ nào và không có dòng audit nào được ghi. Nếu lỗi xảy ra sau lần ghi đầu, có dòng audit bù `commit_failed`.
- [x] Cùng MST, ký hiệu và số thì không ghi được lần thứ hai. Điều này đúng cả khi khác công trình, khác cách viết ký hiệu (có hoặc không có chữ số mẫu số), MST có dấu gạch, hoặc hai lần ghi đồng thời.
- [x] Hoàn tác **ngay sau khi ghi** thành công: xóa mềm các dòng và giao dịch dẫn xuất. Ghi lại sau đó không gọi AI.
- [x] ERP vẫn khởi động khi chưa có `ANTHROPIC_API_KEY`. Khi đó nút upload bị tắt và có câu báo rõ ràng. (Test parse env, test upload bị từ chối khi thiếu khóa, `next build` không có khóa; trạng thái nút tắt chưa xem trên trình duyệt.)
- [ ] Nghiệm thu trên bản sao dev với PDF thật và một PDF giả có chủ đích: không có ca nào số tiền sai mà vẫn qua hết các phép kiểm chặn.
- [ ] Thư mục tệp nằm trong sao lưu hằng đêm.
- [x] Các lệnh sau đều xanh: `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run risk:verify`, và test tích hợp trên 5435. (Integration chạy trên Postgres tạm riêng ở 5436 vì phiên khác đang dùng 5435; lint xanh khi bỏ các bản sao worktree cục bộ trong `.claude/`; `next build` ngoài OneDrive cũng xanh.)

## Rủi ro chính

- **AI đọc sai nhưng các số vẫn khớp nhau**, ví dụ SL và đơn giá sai mà tích vẫn đúng. Khi đó tiền đúng nhưng khối lượng sai. Giảm thiểu: SL và đơn giá hiện ngay cạnh thành tiền; người duyệt tick xác nhận.
- **PDF có lớp chữ ẩn hoặc bị dựng có chủ đích.** Bước gõ lại tổng thanh toán chặn được sai lệch ở tổng tiền. Sai lệch ở từng dòng vẫn phụ thuộc vào người duyệt.
- **Mất đường import workbook.** Lần ghi PDF đầu tiên ở một công trình chưa có dòng sổ nào sẽ đóng đường import workbook của công trình đó. K19 bắt người duyệt xác nhận việc này.

## Red Team Review

### Session — 2026-12-01

**Findings:** 14 (14 chấp nhận, 0 bác bỏ). Gộp từ 28 phát hiện của 3 người duyệt: Security Adversary, Assumption Destroyer, Failure Mode Analyst.

**Mức:** 1 Critical, 8 High, 5 Medium.

| # | Phát hiện | Mức | Xét | Áp vào |
|---|---|---|---|---|
| 1 | Hoàn tác luôn bị từ chối vì `committedAt` ghi trước khi tạo dòng | Critical | Chấp nhận | P3 |
| 2 | Khóa chống trùng phụ thuộc cách định dạng (mẫu số, MST chưa chuẩn hóa); K12 bỏ sót dòng tạo từ PDF | High | Chấp nhận | P1, P3 |
| 3 | Đổi trạng thái không có compare-and-set; "Bỏ" đè được lên PDF đã ghi | High | Chấp nhận | P1–P3 |
| 4 | PDF kẹt ở `extracting` không có lối ra; trùng SHA bị chặn toàn công ty và lộ link | High | Chấp nhận | P1–P3 |
| 5 | Hạn mức AI (token, timeout, retry) mâu thuẫn với giới hạn 200 dòng | High | Chấp nhận | P1, P2 |
| 6 | PDF có lớp chữ ẩn qua được các phép kiểm số học | High | Chấp nhận, đổi cách sửa: gõ lại tổng; không làm parser "số tiền bằng chữ" | P1, P4, P5 |
| 7 | Nhãn AI quyết định dấu và việc bỏ dòng | High | Chấp nhận, đổi cách sửa: người duyệt xác nhận loại hóa đơn, có nguyên văn tiêu đề bên cạnh | P1, P4 |
| 8 | Server chỉ kiểm tính tự khớp, không so với kết quả AI | High | Chấp nhận | P1, P3 |
| 9 | Gắn MST: có race, so chuỗi thô, K13 chặn cứng MST chi nhánh | High | Chấp nhận | P1, P3 |
| 10 | Rollback bằng bản dump xóa dữ liệu toàn ERP; tệp PDF chưa được sao lưu | High | Chấp nhận | P5 |
| 11 | Lệnh ghi tin `projectId`/`supplierId` gửi từ trình duyệt | Medium | Chấp nhận | P1, P3 |
| 12 | Lỗi sau lần ghi đầu để lại audit mồ côi | Medium | Chấp nhận, đổi cách sửa: dòng audit bù thay vì đổi cơ chế audit | P3 |
| 13 | Server action chạy lần lượt cho mỗi client | Medium | Chấp nhận, đổi cách sửa: trang duyệt mở tab mới; spike kiểm lại | P2, P4 |
| 14 | Chi phí AI không có trần; module nội bộ chưa ghim `server-only`; đường import workbook bị đóng | Medium | Chấp nhận | P2–P5 |

Các đề xuất con không áp dụng:
- Parser số tiền bằng chữ: bước gõ lại tổng đã che phần rủi ro này.
- Ghi audit trong cùng transaction: đổi cơ chế audit chung là ngoài phạm vi.
- Quota đọc AI theo ngày cho mỗi công trình: giới hạn chi tiêu trên Console đã đặt trần cứng.

Sửa dẫn chứng:
- `vndFormatter` nằm ở `hoa-don-client.tsx:20`.
- Index của `project_cdt_invoices` là theo từng công trình.

### Whole-Plan Consistency Sweep

- **Files đọc lại:** plan.md, phase-01 đến phase-05, reports/debate-synthesis-decisions.md.
- **Thay đổi quyết định đã đối chiếu:** 9.
  1. Khóa dạng chuẩn.
  2. Mốc `now` dùng chung khi ghi.
  3. Compare-and-set khi đổi trạng thái.
  4. SHA xét theo từng công trình.
  5. Streaming, `maxRetries: 0`, `MAX_LINES`.
  6. K16 gồm gõ lại tổng thanh toán và xác nhận loại hóa đơn.
  7. K13 thành XÁC NHẬN; thêm K17–K20.
  8. Chỉ admin được gắn MST.
  9. Thêm sao lưu thư mục tệp; rollback bằng image.
- **Chỗ cũ đã sửa:** 6.
  1. K14 đã gộp vào K16.
  2. Giới hạn 200 dòng chuyển thành `MAX_LINES`.
  3. "Đề xuất chỉ admin" chuyển thành quyết định đã chốt.
  4. Dòng "khôi phục từ bản dump" đã bỏ.
  5. Tiền lệ `project_cdt_invoices` ở bản tổng hợp đã sửa.
  6. Đánh số bước ghi ở phase 3 đã sửa.
- **Mâu thuẫn chưa giải quyết:** 0.

## Validation Log

### Session 1 — 2026-12-01

**Trigger:** cổng kiểm định sau red-team.

**Số câu hỏi:** 3. Hỏi cùng lượt với câu hỏi áp dụng red-team.

#### Questions & Answers

1. **[Architecture]** Khi duyệt hóa đơn PDF có MST chưa gắn NCC nào, ai được lưu MST đó vào NCC?
   - Lựa chọn: Chỉ admin | Người có quyền thêm dòng, chỉ khi NCC chưa có MST
   - **Trả lời:** Chỉ admin.
   - **Lý do:** khớp quy định hiện nay là chỉ admin sửa NCC. Nếu gắn nhầm, các hóa đơn sau sẽ tự chọn sai NCC ở mọi công trình.
2. **[Risks]** Khi nhập hóa đơn thay thế mà hóa đơn gốc vẫn còn trong Sổ hóa đơn thì xử lý thế nào?
   - Lựa chọn: Chặn đến khi xóa bản gốc | Chỉ yêu cầu xác nhận
   - **Trả lời:** Chặn đến khi xóa bản gốc. Nếu không tìm thấy hóa đơn gốc thì chỉ yêu cầu xác nhận.
   - **Lý do:** tránh tính tiền hai lần.
3. **[Scope]** Thư mục tệp trên production chưa được sao lưu hằng đêm. Xử lý thế nào?
   - Lựa chọn: Thêm vào script sao lưu | Chấp nhận không sao lưu
   - **Trả lời:** Thêm vào script sao lưu.
   - **Lý do:** PDF là bằng chứng cho dòng sổ. Việc này bịt luôn lỗ hổng sao lưu đang có với scan hợp đồng và đính kèm công việc.

#### Impact on Phases

- Phase 1: khớp NCC và K15 theo câu trả lời 1 và 2.
- Phase 3: ma trận quyền và các bước kiểm lúc ghi.
- Phase 4: ô "Lưu MST" chỉ admin thấy.
- Phase 5: sửa `scripts/backup-erp-vietpc.ps1`.

## Câu hỏi còn mở

1. Mỗi tháng có khoảng bao nhiêu hóa đơn đầu vào, và PDF chủ yếu là bản gốc dạng số hay bản scan? Câu trả lời ảnh hưởng tới nghiệm thu ở phase 5, không đổi thiết kế.
2. Có bao nhiêu NCC xuất hóa đơn từ MST chi nhánh? K13 đã là XÁC NHẬN nên câu trả lời không chặn việc triển khai.
