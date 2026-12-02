---
title: "Hộp tệp AI chạy bằng Claude Code CLI"
description: "Một chỗ cố định để tải tệp lên; AI (Claude Code CLI trên VIETPC, chủ doanh nghiệp kích hoạt) đề xuất loại tài liệu, module, dự án, chủ thể; chủ xác nhận rồi tệp sang luồng duyệt của từng module."
status: in-progress
priority: P1
effort: 16.5d
branch: feat/nhap-hoa-don-pdf-ai
tags: [feature, backend, frontend, database, infra]
blockedBy: []
blocks: []
created: 2026-12-01
---

# Hộp tệp AI chạy bằng Claude Code CLI

## Overview

ERP có một trang "Hộp tệp AI" để tải tệp lên. Chủ doanh nghiệp bấm "Cho AI đọc". Một worker trên Windows của VIETPC đọc tệp bằng Claude Code CLI, dùng đăng nhập gói Team/Enterprise của chủ, không dùng API key. AI đề xuất loại tài liệu, module đích, dự án, chủ thể, NCC hoặc đội, kèm trích dẫn. App hỏi chủ những ô chưa chắc, với lựa chọn lấy từ ERP; dự án luôn được hỏi, trừ khi có bằng chứng tất định. Sau khi chủ xác nhận, tệp sang luồng duyệt và ghi của module đó. AI không bao giờ ghi sổ hay dữ liệu nền.

Đầu vào: [chốt brainstorm](../reports/brainstorm-261201-1735-hop-tep-ai-claude-cli.md), [bằng chứng](./reports/debate-evidence-packet.md), [nghiên cứu CLI](./reports/researcher-claude-cli-headless-windows.md), [tổng hợp tranh luận](./reports/debate-synthesis-decisions.md).

## Kiến trúc chốt

- **Kênh app và worker:** thư mục spool trên một bind mount riêng (`AI_SPOOL_HOST_DIR` → `/data/ai-spool`), nằm **ngoài** `uploads` và ngoài phạm vi sao lưu. Không thêm route công khai, không secret, không bảng hàng đợi. Worker chỉ có quyền NTFS trên spool.
  - Nếu kênh thư mục hỏng, **dừng lại và lên kế hoạch kênh khác cùng chủ**. Không mở HTTP qua cổng 3001, vì cổng này được `tailscale serve` đưa ra tailnet.
- **Trạng thái việc:** nằm ở dòng gốc (`project_invoice_pdfs`, `ai_inbox_files`) và tên việc `<kind>-<rowId>-<claimedAtMs>`.
  - Xếp việc theo thứ tự `.tmp`, giành quyền, rename, có bù khi lỗi.
  - Worker publish `done/` theo cả thư mục, rồi mới xóa `queue/`.
  - App nhận kết quả bằng compare-and-set, có khóa `pg_try_advisory_lock`, và chỉ nhận trong action đồng bộ do chủ gọi.
- **Phân lớp và tạm dừng:** chỉ dựa vào trường có cấu trúc trong JSON của CLI, không bao giờ dựa vào chữ do model tạo. Worker và app dùng chung một tệp `cli-signals.json`. Tạm dừng tối đa 5 giờ.
- **Worker:** script Node không phụ thuộc gói, chạy bằng Task Scheduler mỗi phút, không chạy chồng.
  - `claude.exe` ghim bản ≥ 2.1.323, chạy với các cờ cô lập cố định cùng `--restricted` và `--max-budget-usd`.
  - Token đặt trong `CLAUDE_CODE_OAUTH_TOKEN`, lưu DPAPI. Tường lửa chỉ cho `claude.exe` ra mạng.
  - Không cài poppler: app chỉ gửi PDF ≤ 10 trang (phân loại chỉ 5 trang đầu).
- **Bàn giao:** mọi lần ghi đi qua `withInboxHandoff`. Khung này khóa dòng hộp tệp `FOR UPDATE`; lệnh ghi đầu tiên là đổi sang `handed_off`; transaction có timeout 60 giây và `withUserContext`. Bước gắn tệp nằm riêng và thử lại được.
- **Công tắc:** `AI_READ_MODE=off|cli|api`. Giá trị rỗng hoặc lạ thì coi là `off`, không làm hỏng khởi động. `AI_OWNER_USER_ID` được kiểm là admin và đang hoạt động. `api` là đường SDK của PR #46, chỉ cho hóa đơn.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Worker CLI và làm lại PR #46](./phase-01-worker-cli-va-pr46.md) | In progress — đã phát hành; cổng máy 1.0 đạt, AI bật (`cli`) từ 2026-12-02 14:13; chờ nghiệm thu |
| 2 | [Hộp tệp AI và định tuyến](./phase-02-hop-tep-ai-va-dinh-tuyen.md) | In progress — #52 đã merge và phát hành (AI tắt); chờ nghiệm thu với máy đọc thật |
| 3 | [Excel theo mẫu import](./phase-03-excel-theo-mau-import.md) | In progress — #53 đã merge và phát hành (AI tắt); chờ nghiệm thu với workbook thật |
| 4 | [Hợp đồng](./phase-04-hop-dong-va-ho-so-du-an.md) | In progress — #54 đã merge và phát hành (AI tắt); chờ nghiệm thu với bản scan thật |
| 5 | [Phiếu giao hàng](./phase-05-phieu-giao-hang.md) | In progress — #55 đã merge và phát hành (AI tắt); chờ nghiệm thu với phiếu thật |
| 6 | [Nghiệm thu](./phase-06-nghiem-thu.md) | In progress — #56 đã merge và phát hành (AI tắt); chờ nghiệm thu với biên bản thật |
| 7 | [Dự toán](./phase-07-du-toan.md) | In progress — #57 đã merge và phát hành (AI tắt); chờ nghiệm thu với dự toán thật |

- Phase 1 làm trên nhánh PR #46 và merge trước.
- Phase 2 dựng phần lõi dùng chung: bước đọc chi tiết, `stored-file`, khung bàn giao, "Lưu vào hồ sơ dự án".
- Phase 3–7 về nghiệp vụ chỉ phụ thuộc phase 2, làm theo thứ tự 3, 4, 5, 6, 7. Mỗi phase một nhánh và một PR, xếp chồng lên phase trước (xem trạng thái bên dưới).

### Trạng thái 2026-12-02

Code của cả 7 phase xong, mỗi phase một PR **xếp chồng** (không phải từ `main` như dự kiến, vì phase sau dùng phần lõi của phase trước): #46 → #52 (phase 2) → #53 (3) → #54 (4) → #55 (5) → #56 (6) → #57 (7). Merge theo đúng thứ tự đó, bằng **merge commit, không squash** (squash #46 làm các PR phía trên conflict). Repo không tự xóa nhánh sau khi merge nên GitHub không tự đổi base: merge xong một PR thì đổi base PR kế tiếp sang `main` (`gh pr edit <số> --base main`). Lần deploy production đầu tiên sau khi #46 vào `main` phải tạo thư mục và đặt `AI_SPOOL_HOST_DIR` trước, vì compose từ chối khởi động khi thiếu biến này, kể cả khi `AI_READ_MODE=off` (`docs/operations/deploy.md`). Mỗi phase có review độc lập (báo cáo trong `reports/`, mục Resolution) và ghi chú triển khai trong file phase.

**Đã merge và phát hành (2026-12-02).** Chủ chọn merge trước cổng máy và nghiệm thu.

- Chồng PR được gộp từ trên xuống (#57 → … → #52) vào nhánh #46. #46 vào `main` sau một vòng CI xanh, thay cho việc đổi base từng PR.
- Production chạy `c954258` từ 08:53, có cả #59: sửa `.dockerignore`, vì không có nó image không build được.
- AI tắt; module `hop-tep-ai` ở `development`; nút "Nhập từ PDF" hiện với nhân viên có quyền `create` ở Dự án.
- Chi tiết: [báo cáo triển khai](./reports/trien-khai-production-hop-tep-ai.md).

**Cổng máy 1.0 đạt, AI bật (2026-12-02 14:13).** Máy đọc chạy mỗi phút dưới `nq-ai-worker`, và production đặt `AI_READ_MODE=cli` cùng `AI_OWNER_USER_ID`. Chi tiết: [probe máy VIETPC](./reports/probe-may-vietpc.md).

Còn lại — việc của chủ:

- đọc thử một PDF thật (smoke test);
- nghiệm thu với tài liệu thật của từng phase (hóa đơn, Excel, hợp đồng, phiếu giao hàng, biên bản nghiệm thu, dự toán), đo một lần đọc dự toán 300 dòng (trần 1 USD / 300 giây của máy đọc) rồi quyết giữ hay hạ giới hạn 300 dòng;
- các câu hỏi mở ghi trong từng file phase (giới hạn bộ nhớ container, chính sách lưu tệp, dòng "Không đạt" có tính vào tổng CĐT, số in trước hay sau VAT, dung sai số học của dự toán).

## Dependencies

- Phase 1 sửa PR #46, vẫn đang mở trên `feat/nhap-hoa-don-pdf-ai`. Nhánh đã merge `main`; ngày 2026-12-02 `main` không có commit nào mà nhánh chưa có.
- Hành vi audit theo PR #47 (đã merge): dòng audit của `create`/`update`/`delete` được ghi trên kết nối riêng, nằm ngoài transaction.
- Phụ thuộc mới: `pdf-lib`, ghim bản phát hành đã ≥ 2 tuần.
- **Việc chủ doanh nghiệp làm trên máy** (bước 1.0):
  - tạo tài khoản Windows cho worker và thư mục `AI_SPOOL_HOST_DIR`;
  - chạy `claude setup-token`;
  - cài Node LTS và `claude.exe` theo hash ghi trong runbook;
  - thêm quy tắc tường lửa;
  - duyệt chạy probe (tốn vài lượt của ghế).

## Success Criteria

- [ ] Với mỗi loại tài liệu đã làm, 10 tệp mẫu đều có đề xuất kèm trích dẫn. Mỗi việc ≤ 5 phút; 10 tệp ≤ 30 phút, tính từ lúc chủ bấm.
- [ ] Không có dòng sổ hay dữ liệu nền nào trước khi người duyệt xác nhận. Mỗi lần ghi, xếp việc, nhận kết quả hay hoàn lượt đều có audit.
- [ ] Hai lần xác nhận hoặc ghi chạy song song chỉ ghi một lần (có test `Promise.all` ở mọi luồng bàn giao).
- [ ] Đăng xuất CLI hoặc chạm giới hạn: trang báo "AI tạm dừng", lượt đọc không bị trừ. Chữ do tài liệu điều khiển không làm dừng được hàng đợi.
- [ ] Câu dụ AI không gây thao tác nào ngoài Read, và không tự chọn được dự án khi không có bằng chứng tất định. Id ngoài danh sách ứng viên bị loại.
- [ ] Nhân viên không kích hoạt, không xác nhận được, và không thấy đầu ra của AI (có test).
- [ ] `tsc`, lint, unit, integration trên Postgres tạm, `risk:verify` và `next build` đều xanh ở mỗi phase.

## Risks

Chi tiết trong từng phase.

| Rủi ro | Phản ứng định sẵn |
|---|---|
| Mount Docker Desktop không chuyển file hoặc rename đúng (A1) | Dừng lại và lên kế hoạch kênh khác cùng chủ (loopback, không qua tailnet) |
| Điều khoản: Anthropic không chấp nhận cách dùng (A8) | `AI_READ_MODE=api` cho hóa đơn; dừng các phase mới |
| Chất lượng đọc bản scan tiếng Việt thấp (A6) | Loại tài liệu đó chỉ tóm tắt và lưu hồ sơ |
| Giới hạn của ghế (A7) | 10 trang, 20 tệp mỗi lần bấm, `--max-budget-usd 1`; chủ cân nhắc thêm ghế |

## Validation Log

### Session 1 — 2026-12-01

**Trigger:** kiểm định sau red-team, với 6 câu hỏi còn mở trong kế hoạch.
**Questions asked:** 6

#### Questions & Answers

1. **[Architecture]** Ai là "chủ" được kích hoạt AI đọc và xác nhận?
   - Options: Một tài khoản (`AI_OWNER_USER_ID`) | Mọi admin
   - **Answer:** Một tài khoản
   - **Rationale:** điều khoản cấm nhiều người dùng chung một ghế; khớp với "chỉ tôi bấm".
2. **[Scope]** Thứ tự các luồng sau phase 1–2?
   - Options: Excel, hợp đồng, phiếu, nghiệm thu, dự toán | Phiếu giao hàng trước | Nghiệm thu trước
   - **Answer:** Excel, hợp đồng, phiếu, nghiệm thu, dự toán
   - **Rationale:** Excel và hợp đồng tái dùng nhiều nhất; phiếu là lượng tài liệu hằng ngày.
3. **[Scope]** Kết quả cho "văn bản khác"?
   - Options: Tóm tắt + nút lưu | Luôn lưu vào hồ sơ | Chỉ phân loại
   - **Answer:** Tóm tắt + nút "Lưu vào hồ sơ dự án"
   - **Rationale:** không tự sinh hồ sơ; chủ quyết định có lưu hay không.
4. **[Tradeoffs]** Thông báo khi nhân viên tải lên?
   - Options: Mỗi đợt tải | Không thông báo
   - **Answer:** Mỗi đợt tải
   - **Rationale:** chủ biết có tệp chờ đọc mà không bị làm phiền theo từng tệp.
5. **[Tradeoffs]** Model cho worker?
   - Options: Sonnet + Opus | Opus cho tất cả | Sonnet cho tất cả
   - **Answer:** Sonnet để phân loại, Opus để đọc chi tiết
   - **Rationale:** cân bằng giữa giới hạn ghế và độ chính xác của số liệu.
6. **[Architecture]** Kênh giữa ERP và worker?
   - Options: Thư mục spool | HTTP qua cổng riêng
   - **Answer:** Thư mục spool
   - **Rationale:** route qua cổng 3001 sẽ lộ ra tailnet; mount hỏng thì dừng và lên kế hoạch lại.

#### Confirmed Decisions

- Chủ: một tài khoản `AI_OWNER_USER_ID`, phải là admin đang hoạt động.
- Thứ tự: phase 3 → 4 → 5 → 6 → 7.
- Văn bản khác: tóm tắt cộng nút lưu do chủ chủ động bấm (phase 2).
- Thông báo `hop_tep_ai_upload`: mỗi đợt tải một thông báo.
- Model: `sonnet` để phân loại, `opus` để đọc chi tiết.
- Kênh: thư mục spool trên mount riêng.

#### Action Items

- [x] Phase 2: bỏ điều kiện "nếu chủ đồng ý" ở phần thông báo.

#### Impact on Phases

- Phase 2: thông báo theo đợt tải được xác nhận. Các phase khác đã viết đúng các lựa chọn này.

### Verification Results

- **Tier:** Full (7 phase); red-team đã kiểm, xem bảng Fact Checker / Flow Tracer / Scope Auditor / Contract Verifier trong 4 báo cáo.
- **Claims checked:** khoảng 60.
- **Verified:** tất cả các khẳng định còn lại trong kế hoạch.
- **Failed:** 0 sau khi áp red-team. Các mục thất bại trước đó: chữ ký `previewImport`, các chỗ gọi `createDelivery` / `createAcceptance` / `createEstimate` / `ai-config`, `--max-budget-usd` bị bỏ sót. Tất cả đã sửa.
- **Unverified:** 0 thẻ `[UNVERIFIED]`. Các giả định về máy (A1–A5) được kiểm bằng probe ở bước 1.0.

### Whole-Plan Consistency Sweep (Validation)

- **File đã đọc lại:** `plan.md`, phase 02.
- **Thay đổi quyết định:** 1 (thông báo).
- **Tham chiếu cũ đã sửa:** 1.
- **Mâu thuẫn chưa giải:** 0.

## Red Team Review

### Session — 2026-12-01

**Findings:** 15, gộp từ 39 của 4 người duyệt (15 nhận, 0 bỏ)
**Severity breakdown:** 1 Critical, 11 High, 3 Medium
**Quyết định của chủ:** áp dụng cả 15.

| # | Phát hiện | Mức | Xử lý | Áp vào |
|---|---|---|---|---|
| F1 | Đổi `handed_off` sau transaction nên có thể ghi trùng | Critical | Nhận: `withInboxHandoff` | 2, 4–7 |
| F2 | Helper nằm trong file `"use server"`; phần lõi chung rải ở các phase riêng | High | Nhận: file riêng, lõi chung dời về phase 2 | 2, 4–7 |
| F3 | Ngưỡng 10 phút, thứ tự publish, nhận kết quả lúc dựng trang, nhịp tim | High | Nhận | 1 |
| F4 | Tạm dừng dựa vào chữ trong stdout, hai bộ phân loại lệch nhau | High | Nhận | 1 |
| F5 | Giành quyền trước khi ghi thư mục việc; việc bị từ chối kẹt mãi | High | Nhận | 1 |
| F6 | Biến môi trường làm hỏng khởi động; thiếu chỗ gọi `ai-config` | High | Nhận | 1 |
| F7 | Token đặt cạnh poppler; thiếu tường lửa và hash; cạn ghế | High | Nhận | 1–2 |
| F8 | Phương án HTTP lộ ra tailnet; nghiệm thu không qua mount thật | High | Nhận | 1 |
| F9 | Câu dụ AI chọn được dự án hợp lệ; "Xác nhận nhanh" | High | Nhận | 2 |
| F10 | Parse xlsx lúc nhân viên tải (zip bomb); Excel bị kẹt; nhánh CSV cụt | High | Nhận | 2–3, 7 |
| F11 | Cảnh báo trùng không thấy dữ liệu nhập tay | High | Nhận | 5–6 |
| F12 | Tự tạo hồ sơ, mục PR #46, tra trạng thái trên 8 bảng (không được yêu cầu) | High | Nhận: bỏ | 2, 6–7 |
| F13 | Spool nằm trong `uploads`, gây lỗi sao lưu và rủi ro junction; rollback xóa bảng | Medium | Nhận | 1–2 |
| F14 | Thiếu audit cho kích hoạt, hoàn lượt, nhận kết quả | Medium | Nhận | 1–2 |
| F15 | Nhân viên thấy đầu ra AI; chống trùng toàn công ty | Medium | Nhận | 2 |

Báo cáo gốc của 4 người duyệt nằm trong transcript của phiên; các chỗ sửa trong phase có marker `<!-- Red Team: F# -->`.

### Whole-Plan Consistency Sweep

- **File đã đọc lại:** `plan.md`, phase 01–07, `reports/debate-synthesis-decisions.md`.
- **Thay đổi quyết định đã kiểm (11):**
  - vị trí spool;
  - dự phòng HTTP;
  - poppler;
  - "Xác nhận nhanh";
  - mục PR #46 trên trang hộp tệp;
  - tra trạng thái sống;
  - thứ tự phụ thuộc phase 3–7;
  - "Lưu vào hồ sơ dự án" dời về phase 2;
  - ngưỡng "kẹt";
  - nhịp tim;
  - giao thức publish.
- **Tham chiếu cũ đã sửa:** 1 (đã thêm ghi chú thay thế vào báo cáo tổng hợp; các bản ứng viên giữ nguyên làm lịch sử).
- **Mâu thuẫn chưa giải:** 0.

<!-- slug: hop-tep-ai-claude-cli -->
