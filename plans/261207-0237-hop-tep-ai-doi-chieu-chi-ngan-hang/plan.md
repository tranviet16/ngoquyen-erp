---
title: "Hộp tệp AI: đối chiếu chi ngân hàng trả NCC với sổ công nợ theo công trình"
description: "Chủ tải sổ tiền gửi ngân hàng (xuất từ phần mềm kế toán, mã TCVN3) vào Hộp tệp AI; hệ thống đọc tất định, khớp các UNC trả NCC (TK 331) với thanh toán trong ERP và chỉ ra khoản chưa ghi nhận theo công trình, cùng chiều ngược ERP có mà sổ ngân hàng không có; tải được bản Excel."
status: in-progress
priority: P1
effort: 7.5d
branch: feat/hop-tep-ai-doi-chieu-ngan-hang
tags: [feature, hop-tep-ai, cong-no-vt, database, frontend]
created: 2026-12-07
---

# Hộp tệp AI: đối chiếu chi ngân hàng trả NCC

## Tổng quan

Chủ tải tệp "Sổ tiền gửi Ngân hàng" vào Hộp tệp AI. Hệ thống nhận ra tệp bằng chữ ký dòng tiêu đề, không dùng AI. Chủ bấm "Mở bảng đối chiếu" một lần. Từ đó trang của tệp hiện báo cáo sống: khoản chi UNC trả NCC nào chưa có trong sổ công nợ vật tư, nhóm theo công trình; khoản nào đã khớp (kèm tên NCC của dòng ERP để liếc lại); dòng nào chưa xếp loại; và các dòng thanh toán ERP trong kỳ mà sổ ngân hàng không có. Chủ tải được bản Excel để chuyển cho người nhập bù. Báo cáo chỉ đọc ERP; không phase nào ghi sổ công nợ.

Bằng chứng: `reports/debate-evidence-packet.md`, prototype `research/reconcile_bank_prototype.py` (đối chiếu một lần ngày 07/12 trên production: 94 khớp, 25 chưa ghi nhận, 5 sau ngày dữ liệu ERP, 9 dòng chiều ngược). Ba bản kế hoạch độc lập: `reports/planner-debate-candidate-{1,2,3}.md`. Phản biện: `reports/red-team-adjudication-261207-bank-reconcile-plan.md`.

## Quyết định kiến trúc

| Vấn đề | Chốt | Nguồn |
|---|---|---|
| Báo cáo ở đâu | Nhánh mới trên trang tệp `/hop-tep-ai/[itemId]` (chỉ chủ), không route trang mới, không màn import | Cả 3 ứng viên |
| AI | Không dùng trong lõi; sổ ngân hàng không bao giờ gửi ra ngoài, kể cả tệp chưa nhận diện có tiêu đề giống sổ kế toán | Cả 3; phản biện #3 |
| Nhận diện | Loại tài liệu `bank_ledger` (JSON, không CHECK), chỉ sinh từ chữ ký; mã hóa chọn theo ký tự chỉ TCVN3 mới có; loại sổ `bank_all` ("Sổ tiền gửi Ngân hàng") hoặc `account_detail` ("Sổ chi tiết TK", một tài khoản bất kỳ) | Cả 3; phản biện #1, #2 |
| Kênh chi từng dòng | Theo Số CT: UNC → so `bankVnd`, PC → so `cashVnd` (tiêu đề không có số tài khoản) | Phản biện #2, kiểm trên tệp thật |
| Bàn giao | Loại mới `bank_reconciliation` (không ghi dữ liệu nghiệp vụ), nới CHECK `handoffKind` | Ứng viên 2, 3 |
| Lưu dòng đã đọc | Lưu các dòng chi TK 331 vào cột `extraction` có sẵn, có trần (≤ 2.000 dòng, ≤ 2 MB), không chép vào audit; "Đọc lại tệp" khi bộ đọc đổi; bỏ tệp thì xóa bản đọc | Ứng viên 2; phản biện #4, #9 |
| Kết quả khớp | Tính lại mỗi lần mở trang với ERP hiện tại; không lưu | Cả 3 |
| Suy công trình | Bảng quy tắc trong DB, **có thứ tự, quy tắc đầu tiên khớp thắng** (cụm bất kỳ / bắt buộc thêm / loại trừ), trỏ `projects.id`, giữ dấu khi so; dự án `completed`/`paused` vẫn hợp lệ | Ứng viên 3; phản biện #5, #6; chủ chọn bảng DB |
| Khớp khác công trình | Giữ "cùng họ" của prototype (cờ `related` trên quy tắc); dòng chưa rõ công trình chỉ tự khớp khi số tiền lẻ và lệch ≤ 3 ngày | Ứng viên 1, 3 |
| Phạm vi | Cách viết trả NCC trong code; quy tắc công trình cũng đưa dòng vào phạm vi; còn lại vào nhóm "Chưa xếp loại" hiện rõ, không gộp vào "Ngoài phạm vi" | Phản biện #7 |
| Kiểm tệp | Tổng phát sinh **và** số dư (đầu + Thu − Chi = cuối, số dư từng dòng liền mạch); lệch thì từ chối bàn giao | Ứng viên 2, 3; phản biện #14 |
| Nguồn ERP | Chỉ sổ công nợ vật tư (`thanh_toan`) và trang Chi tiền Dự án | Chủ xác nhận: trả đội qua TK 331 cũng ghi ở sổ NCC |

## Phases

| # | Phase | Công | Status |
|---|-------|------|--------|
| 1 | [Đọc sổ ngân hàng: TCVN3, bố cục, kiểm tổng và số dư](./phase-01-doc-so-ngan-hang.md) | 1d | Done |
| 2 | [Phân loại, quy tắc công trình, bộ khớp thuần](./phase-02-khop-thuan-va-quy-tac.md) | 1,75d | Done |
| 3 | [Migration, nhận diện, bàn giao, dịch vụ quy tắc](./phase-03-luu-tru-va-noi-hop-tep.md) | 2d | Done |
| 4 | [Trang báo cáo, bảng quy tắc, tài liệu](./phase-04-trang-bao-cao-va-quy-tac.md) | 2d | Done |
| 5 | [Xuất Excel báo cáo và phát hành](./phase-05-xuat-excel-va-phat-hanh.md) | 0,75d | Đã phát hành 08/12 (`883329c`) — chờ chủ nghiệm thu |

Phụ thuộc: 1 → 2 → 3 → 4 → 5, làm tuần tự trên một nhánh, một PR. Phase 1–2 là code thuần, không chạm DB. Không có hai phase sửa cùng một tệp, trừ `bank-reconcile-report.tsx` (tạo ở phase 4, phase 5 thêm nút) và `docs/user-guide/hop-tep-ai.md` (phase 4 viết §4f, phase 5 thêm một câu).

## Ngoài phạm vi

- **Ghi dòng thanh toán từ dòng "Chưa ghi nhận"** (2–3d, có ghi sổ): tệp không có NCC hay TT/HĐ nên người nhập vẫn phải tự chọn; cần khóa theo dòng, kỳ đã ký, chống ghi trùng.
- **Nhớ quyết định theo từng dòng** (ghim, khớp sai, bỏ qua; 1,5d, cần dấu vân tay dòng): chỉ làm khi sau 2 lần dùng thật chủ phải phân xử lại cùng các dòng.
- **AI gợi ý quy tắc**: chỉ làm khi sau 2 lần dùng thật vẫn còn ≥ 10 dòng "Chưa rõ công trình".
- Quyền xem trang cho người khác ngoài chủ (bản Excel thay thế).

## Tiêu chí thành công

- [ ] Tệp sổ ngân hàng thật (kiểm ngoài repo) đọc đủ dòng, tổng và số dư khớp, 154 dòng chi TK 331, không ký tự TCVN3 sót; sổ quỹ ra 0 dòng 331.
- [ ] Bản port cho cùng trạng thái và cùng danh sách chiều ngược như prototype trên cùng tệp và cùng bản xuất ERP production 07/12; mọi dòng khác thuộc ba loại khác biệt có chủ đích.
- [ ] Trang báo cáo mở dưới 2 giây; mọi dòng TK 331 nằm trong đúng một mục mở xem được.
- [ ] Nhân viên chỉ thấy trạng thái tệp; không lượt AI nào bị dùng và không byte sổ ngân hàng nào vào spool; số dòng `ledger_transactions` và `project_cash_payments` không đổi.
- [ ] Đội nhập một khoản còn thiếu thì lần mở sau dòng đó thành "Đã ghi sổ", không thao tác thêm.
- [ ] Excel tải về khớp tổng "Chưa ghi nhận" trên trang.

## Ràng buộc

Repo công khai: fixture và tài liệu không có tên NCC hay số tiền thật (dùng `NCC #id`). Integration test chạy trên Postgres tạm của riêng phiên, không dùng 5433 (production) hay 5435. Sao lưu DB production trước migration. Đọc `node_modules/next/dist/docs/` trước khi viết code Next.js. `next build` chạy ngoài OneDrive.

## Red Team Review

### Session — 2026-12-07
**Findings:** 15 sau khi gộp trùng từ 28 (15 accepted, 7 trong đó sửa cách khắc phục; 0 rejected cả finding, một phần bị bác ghi ở báo cáo)
**Severity breakdown:** 1 Critical, 5 High, 9 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Kiểm ký tự sót coi chữ đúng (á, ô, ê) là lỗi → từ chối mọi tệp thật; bảng 74 ký tự | Critical | Accept | Phase 1, 3 |
| 2 | Chọn mã hóa TCVN3 trước làm hỏng tệp Unicode; "Sổ chi tiết TK" không phải sổ quỹ | High | Accept (modified: kênh theo Số CT) | Phase 1, 2, 4 |
| 3 | Chặn AI đặt ở trạng thái không bao giờ xảy ra; test qua dù không có chặn | High | Accept | Phase 3 |
| 4 | Đọc cả workbook không trần CPU; bản đọc không trần kích thước, bị chép vào audit | High | Accept | Phase 1, 3 |
| 5 | Mức ưu tiên + hợp ứng viên không mã hóa được chuỗi `if`; bỏ dấu làm khớp sai | High | Accept (modified: quy tắc có thứ tự) | Phase 2, 3, 4 |
| 6 | Dự án `completed`/`paused` bị loại khỏi quy tắc | High | Accept | Phase 2, 3, 4 |
| 7 | Danh sách cách viết lỗi im lặng vào "Ngoài phạm vi"; regex bị nới | Medium | Accept (modified: nhóm "Chưa xếp loại") | Phase 2, 4 |
| 8 | `CONFIRMABLE` tự nới; bảng chữ không kiểu; link tự trỏ; sửa `handoffHref` thừa | Medium | Accept | Phase 3, 4 |
| 9 | Bỏ tệp giữ dữ liệu; cờ "tệp mới hơn" sai; không đọc lại được; lệch tổng là ngõ cụt | Medium | Accept (modified) | Phase 3, 4 |
| 10 | Ngày cắt lấy ngày lớn nhất toàn cục, một ngày gõ nhầm tương lai làm mất mục "Sau ngày" | Medium | Accept (modified: ≤ hôm nay, tham số) | Phase 2, 3, 4 |
| 11 | Bảng liên kết khóa ghép không có audit; tạo quy tắc không nguyên tử | Medium | Accept | Phase 3 |
| 12 | Kiểm song song trên dev không tái hiện được kết quả production | Medium | Accept (modified: bản xuất production 07/12) | Phase 2 |
| 13 | Chênh lệch thô theo công trình gây ồn | Medium | Accept (bỏ) | Phase 2, 4 |
| 14 | Tệp bị sửa vẫn "kiểm tổng khớp" | Medium | Accept (modified: kiểm số dư) | Phase 1, 4 |
| 15 | Xem trước quy tắc chỉ ở trình duyệt, chỉ một tệp | Medium | Accept | Phase 3, 4 |

### Whole-Plan Consistency Sweep
- Files reread: plan.md, phase-01-doc-so-ngan-hang.md, phase-02-khop-thuan-va-quy-tac.md, phase-03-luu-tru-va-noi-hop-tep.md, phase-04-trang-bao-cao-va-quy-tac.md, phase-05-xuat-excel-va-phat-hanh.md
- Decision deltas checked: 12 (bảng 67→74; `cash`→`account_detail`/`bank_all`; kênh theo Số CT; mức ưu tiên→thứ tự; bỏ dấu→giữ dấu; "đang hoạt động"→chưa xóa mềm; "Ngoài phạm vi"→thêm "Chưa xếp loại"; bỏ chênh lệch thô; kiểm số dư; ngày cắt là tham số; parity trên bản xuất production; phát hành chuyển sang phase 5)
- Reconciled stale references: 6 (tên tệp phase 4; câu phát hành ở phase 4; sửa `handoffHref`; "nút Bỏ tệp có sẵn"; "unit test so enum với main"; nhãn sổ quỹ ở trang trống)
- Unresolved contradictions: 0

## Validation Log

### Session — 2026-12-07
| Câu hỏi | Trả lời của chủ | Lan truyền |
|---|---|---|
| Áp dụng 15 phát hiện phản biện? | Áp dụng tất cả | Mọi phase |
| Quy tắc cụm từ → công trình để ở đâu? | Bảng trong DB, chủ tự sửa | Giữ phase 3, 4 |
| Trả đội thi công qua TK 331 có ghi ở sổ nhân công không? | Chỉ sổ NCC | Nguồn ERP giữ `material` + Chi tiền Dự án |
| Thêm phần nào ngoài yêu cầu? | "Đề xuất cho phù hợp với file tôi vừa gửi" | Claude chọn xuất Excel (phase 5); không chọn ghi sổ từ báo cáo và nhớ quyết định từng dòng, lý do ở phase 5 |

<!-- slug: hop-tep-ai-doi-chieu-chi-ngan-hang -->
