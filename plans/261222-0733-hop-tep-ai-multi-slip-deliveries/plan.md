---
title: "Hộp tệp AI: một ảnh nhiều phiếu giao hàng, ghi đủ từng phiếu đúng ngày"
description: "Máy đọc chép mọi phiếu trong ảnh; trang duyệt có một thẻ cho mỗi phiếu với NCC, công trình, ngày riêng; một lần bấm ghi cả ảnh, không phiếu nào mất lặng lẽ."
status: in-progress
priority: P1
effort: "khoảng 45-60 phút agent, chưa gồm build/test và thời gian chủ kiểm"
branch: main
tags: [feature, frontend, hop-tep-ai, vat-tu-ncc]
blockedBy: []
blocks: []
created: 2026-12-22
---

# Hộp tệp AI: một ảnh nhiều phiếu giao hàng

## Overview

Chủ gửi ảnh chụp nhiều phiếu nhưng hệ thống chỉ ghi một phiếu mỗi ảnh. Nguyên nhân: schema đọc chi tiết, thẻ xác nhận, trang duyệt và payload ghi đều chỉ chứa **một** phiếu cho mỗi tệp. Plan này đổi "phiếu" thành danh sách ở cả bốn chỗ, giữ nguyên khung một tệp, một lần đọc, một lần ghi. Không migration, không đổi máy đọc trên VIETPC.

**Hợp đồng với chủ** (đầy đủ trong [evidence](./reports/debate-evidence-packet.md)): đọc đủ phiếu và báo số phiếu thấy; mỗi phiếu dùng ngày của chính nó, ngày không chắc thì để trống và chặn ghi; NCC / công trình ở thẻ xác nhận là mặc định, đổi được từng phiếu; bỏ qua được từng phiếu; cùng NCC và cùng số phiếu thì cảnh báo; hai phiếu khác số thì không cảnh báo; dòng nhập tay cùng ngày cùng vật tư được hiện ra để so; phiếu ca máy ghi như phiếu thường; một lần bấm ghi cả ảnh.

**Ngoài phạm vi:** cắt ảnh bằng phần mềm; tự tạo NCC hoặc vật tư; nhiều chứng từ trong một tệp hóa đơn hay báo giá.

**Phạm vi:** HOLD SCOPE, cộng hai bước xác nhận chủ đã duyệt (Validation Log).

Quy ước trong các phase: `HTA` = `lib/hop-tep-ai`, `UI` = `app/(app)/hop-tep-ai/[itemId]`.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Đọc nhiều phiếu và thử ảnh thật](./phase-01-doc-nhieu-phieu-va-thu-anh-that.md) | Done ([kết quả đọc thử](./reports/reading-gate.md)) |
| 2 | [Ghi phiếu, kiểm trùng, bàn giao](./phase-02-ghi-phieu-va-kiem-trung.md) | Done (đã review riêng) |
| 3 | [Trang duyệt nhiều phiếu](./phase-03-trang-duyet-nhieu-phieu.md) | Done (đã review riêng cùng Phase 4) |
| 4 | [Trang sau khi ghi và tài liệu](./phase-04-sau-khi-ghi-va-tai-lieu.md) | Done |
| 5 | [Chuyển máy đọc và phát hành](./phase-05-chuyen-may-doc-va-phat-hanh.md) | Đã phát hành 23/12/2026; chờ chủ nghiệm thu ảnh thật (bước 4–8) |

Tuần tự 1 → 5, không phase nào chạy song song (2 và 3 cùng sửa `delivery-review.tsx`). Phase 2 chỉ bắt đầu khi bước thử ảnh thật ở Phase 1 đạt. Mọi phase kết thúc với typecheck, lint và test sạch. Cả năm phase lên trong một lần phát hành.

## Debate synthesis

- **Đồng thuận (3/3):** schema v3 riêng, kết quả v2 đã lưu được bọc thành một phiếu khi mở; NCC, công trình, ngày, tổng, VAT theo từng phiếu; một transaction; server từ chối payload không nêu đủ mọi phiếu; so số phiếu thô bằng code; nghi ngờ về ngày tách khỏi giá trị ngày; tắt việc lấy ngày từ ghi chú dòng với v3.
- **Nền là candidate 1:** đọc ra 0 phiếu là đọc lỗi (đọc lại được); tìm phiếu đã ghi bằng code thay vì `array_contains`; công trình chọn theo phiếu phải đang hoạt động; ghi theo thứ tự ngày; số thứ tự phiếu `no` tường minh trong payload.
- **Từ candidate 2:** thử ảnh thật ở cuối Phase 1; sửa phiếu nào chỉ xóa dấu tick của phiếu đó; file test integration riêng cho nhiều phiếu.
- **Từ candidate 3:** dòng nhập tay khác số lượng chỉ hiện ra, không bắt tick; chuyển máy đọc sang v3 là commit cuối, hoàn tác được riêng; server tự tính "số phiếu bị nghi ngờ".
- **Kongming thêm, cả ba bản bỏ sót:** phiếu đã ghi chỉ tính khi còn dòng sống trong sổ; báo dòng chưa vào công nợ; thứ tự ghi gồm cả dòng thuế; năm của ngày dòng lấy từ ngày phiếu dù ngày đó còn nghi ngờ.
- **Đổi so với phân xử của kongming:** bước thử ảnh không dùng tài khoản hay token của máy đọc production; tình trạng công nợ đếm trực tiếp từ sổ thay vì lưu vào bàn giao; khóa `row:` và `vat:` mang số thứ tự phiếu; "PX" / "PN" cùng số là `unknown`. Ba điểm sau đến từ red-team.

Phân xử đầy đủ: [kongming-arbitration.md](./reports/kongming-arbitration.md). Bản nháp: [1](./reports/planner-debate-candidate-1.md), [2](./reports/planner-debate-candidate-2.md), [3](./reports/planner-debate-candidate-3.md).

## Extension trace

Ranh giới dùng chung là "danh sách phiếu trong một bàn giao". Biến thể kế tiếp có thật là nhiều hóa đơn trong một tệp (phân loại đã gắn cờ `containsSeveralDocuments` cho mọi loại). Phần giữ nguyên: `withInboxHandoff` với một bàn giao cho mỗi tệp, danh sách nằm bên trong. Phần phải làm riêng: schema đọc, bản nháp, quy tắc trùng và đường ghi của loại đó. Không tạo lớp chung nào lúc này; Phase 2 chứng minh khung giữ nguyên bằng việc không sửa `handoff-tx.ts`.

## Success Criteria

- [x] Ảnh 4 phiếu, 3 NCC, 3 ngày: một lần bấm ghi, mỗi dòng nằm đúng NCC, công trình, ngày và số phiếu.
- [x] Không phiếu nào mất lặng lẽ: thiếu một phiếu trong payload thì server từ chối; số phiếu thấy khác số phiếu chép thì phải xác nhận, kể cả tệp một phiếu.
- [x] Ngày không chắc (của phiếu hay của một dòng) thì để trống và chặn ghi; mọi ô AI không chắc đều hiện cho người duyệt; không phiếu nào mượn ngày của phiếu khác; ghi chú "1/2 ca" không thành ngày.
- [x] Cùng NCC và cùng số ở ảnh khác, khác ngày hay khác công trình: một cảnh báo. Hai phiếu khác số, cùng ngày và cùng số lượng: không cảnh báo.
- [x] Không giảm bảo vệ hiện có: phiếu không số bị lặp, và bảng kê liệt kê phiếu đã ghi, đều có cảnh báo.
- [x] Ảnh 5 phiếu có số, sổ sạch, một NCC, một công trình: 0 tick, một lần bấm.
- [x] Trong một ảnh, phiếu tháng 11 và tháng 12 của một cặp mới đều có kỳ và vào công nợ. Giữa hai ảnh thì có thứ tự duyệt và cách sửa đã được test.
- [x] Tệp một phiếu, biên bản nhiều ngày, kết quả v2 đã lưu và bàn giao cũ chạy như trước.
- [x] Bảy ảnh thử, mỗi ảnh ba lần đọc, đạt đủ điều kiện ở Phase 1.

## Risks

Xem từng phase. Rủi ro còn lại đã chấp nhận:
- AI đọc sai một chữ số của số phiếu mà không báo nghi ngờ thì hai ảnh của cùng một phiếu mang hai số khác nhau và không có cảnh báo. Bước thử ở Phase 1 đếm việc này; Phase 5 có lượt kiểm chỉ đọc sau khi ghi xong loạt ảnh.
- Bảng kê của một ngày được ghi trước, phiếu lẻ của nó tới sau ở từng ảnh riêng: không cảnh báo (Phase 2, Review riêng).
- "Chỉ giữ tóm tắt" vẫn chạy ngay khi bấm, kể cả với ảnh nhiều phiếu (chủ chọn). Lấy lại bằng Bỏ tệp rồi tải lên lại.

Hoàn tác: revert commit chuyển máy đọc, hoặc quay về bản trước (không phải sửa dữ liệu) theo các điều kiện ở Phase 5.

## Red Team Review

### Session — 2026-12-22
**Findings:** 15 sau khi gộp từ 27 (15 accepted, trong đó 3 nhận một phần; 0 rejected)
**Severity breakdown:** 0 Critical, 8 High, 7 Medium
**Chủ duyệt:** áp dụng hết. Lý do từng mục: [red-team-adjudication.md](./reports/red-team-adjudication.md)

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Quy tắc trùng mới làm mất cảnh báo đang có của phiếu không số | High | Accept | plan.md, Phase 2 |
| 2 | Bảng kê có số, hoặc chung ảnh với phiếu của nó, bị ghi chồng | High | Accept | Phase 2 |
| 3 | Nghi ngờ của AI không hiện; ngày dòng nghi ngờ vẫn được ghi | High | Accept | Phase 1, 3 |
| 4 | Tick cho phiếu này làm im cảnh báo của phiếu khác | High | Accept | Phase 2, 3 |
| 5 | Cảnh báo sai NCC im khi bỏ qua một phiếu; MST chỉ kiểm ở trình duyệt | High | Accept (một phần) | Phase 1, 2, 3 |
| 6 | Tệp một phiếu mà lệch số đếm thì không ghi được | High | Accept | Phase 3 |
| 7 | Bước thử ảnh cho qua đúng lỗi ban đầu; chạy có thể thiếu cách ly | High | Accept | Phase 1, 5 |
| 8 | So số phiếu ra "khác" cho cùng một phiếu viết hai kiểu | Medium | Accept | Phase 1 |
| 9 | "Ảnh cũ trước" không bảo vệ được kỳ khi một ảnh có nhiều NCC | High | Accept (một phần) | plan.md, Phase 2, 4, 5 |
| 10 | Cách sửa khi ghi nhầm NCC là sai | Medium | Accept | Phase 2, 4, 5 |
| 11 | Số dòng "chưa vào công nợ" bị đóng băng; lỗi Chủ thể đến muộn | Medium | Accept | Phase 2, 4 |
| 12 | Mất mạng lúc bấm ghi thì mất cả bản duyệt | Medium | Accept | Phase 3 |
| 13 | Khóa nhiều NCC lâu hơn thời gian chờ của nhập tay | Medium | Accept (một phần) | Phase 2 |
| 14 | Lượt kiểm cuối loạt không thấy phiếu bỏ qua nhầm hoặc ghi vào hai NCC | Medium | Accept | Phase 5 |
| 15 | Hướng dẫn hoàn tác bỏ sót ảnh đang đọc dở | Medium | Accept | Phase 1, 5 |

## Validation Log

### Session 1 — 2026-12-22

| Câu hỏi | Chủ chọn | Áp dụng |
|---|---|---|
| Thêm bước xác nhận nào | **Khác NCC / công trình** (một tick mỗi ảnh); **phiếu không số bị trùng** (khác công trình, hoặc trong cùng ảnh). Không chọn: hỏi lại trước "chỉ giữ tóm tắt" | Phase 1, 2, 3 |
| Dòng nhập tay cùng ngày, cùng vật tư, khác số lượng | Chỉ hiện để so, không tick | Phase 2, 3 |
| Đọc thử 7 ảnh × 3 lần bằng tài khoản Claude của chủ, bản CLI riêng | Cho chạy; vượt 21 lượt thì hỏi lại | Phase 1 |

### Session 2 — 2026-12-22 (sau vòng đọc thử 1)

| Câu hỏi | Chủ chọn | Áp dụng |
|---|---|---|
| Một số lượng đọc sai mà không báo (phép nhân số kiện): sửa prompt và đọc lại, hay chấp nhận | Sửa prompt, đọc lại thêm 21 lượt. Vòng 2 đạt | Phase 1, 5 |

### Verification Results
- **Tier:** Full (kết quả của ba reviewer, đã đối chiếu lại các chỗ quyết định trong code)
- **Claims checked:** 157 lượt kiểm, có trùng giữa các reviewer; mọi điểm sai đã sửa trong các phase
- **Unverified:** quy trình sửa phiếu nằm ngoài kỳ và phiếu ghi nhầm NCC (Phase 2 có test chứng minh trước khi viết hướng dẫn); đăng nhập bằng thư mục cấu hình riêng với các cờ cách ly (Phase 1 chạy một lượt trước)

### Whole-Plan Consistency Sweep
- Files reread: plan.md và năm phase
- Decision deltas checked: 18 (15 phát hiện, 3 quyết định của chủ)
- Reconciled stale references: 3 (dòng so sánh dùng chung một hàm giữa trang và server; mục tiêu NCC / công trình có thể trống; nhãn mục B cũ)
- Unresolved contradictions: 0

<!-- slug: hop-tep-ai-multi-slip-deliveries -->
