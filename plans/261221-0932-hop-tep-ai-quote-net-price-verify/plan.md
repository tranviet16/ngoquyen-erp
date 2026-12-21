---
title: "Hộp tệp AI: đối chiếu giá sau chiết khấu báo giá NCC, khớp thì điền giá"
description: "Trang duyệt báo giá tính giá sau CK từ ĐG và %CK, đối chiếu với thành tiền sau CK in, tự điền giá ghi khi khớp và gợi ý thuế suất một chạm."
status: completed
priority: P1
effort: 8h
branch: main
tags: [feature, frontend, hop-tep-ai, vat-tu-ncc]
blockedBy: []
blocks: []
created: 2026-12-21
---

# Hộp tệp AI: đối chiếu giá sau chiết khấu, khớp thì điền giá

## Overview

Phiếu báo giá Ngôi Sao Việt (tệp #11/#12/#13) in Đơn giá, %CK, Tổng tiền SCK và "đã bao gồm VAT" nhưng không in thuế suất. Công thức giá ghi đã có, nhưng thiếu thuế suất thì Giá ghi trống trên mọi dòng. Plan này thêm phần đối chiếu từng dòng (bằng số nguyên lớn), quy tắc "khớp thì mới điền", hai nút chọn cho dòng lệch, và gợi ý thuế suất một chạm lấy từ báo giá trước của NCC (chỉ tin khi dòng đó thuộc bàn giao Hộp tệp AI thật và giá chưa bị sửa). Giá lưu vẫn là giá trước VAT. Không migration, không đổi payload, không đổi định dạng ghi chú, không đổi phần trích xuất AI.

Contract: [brainstorm](../reports/brainstorm-261221-1625-hop-tep-ai-quote-net-price-verify.md) · Debate: [evidence](./reports/debate-evidence-packet.md), [candidate 1](./reports/planner-debate-candidate-1.md), [2](./reports/planner-debate-candidate-2.md), [3 (kongming)](./reports/planner-debate-candidate-3.md)

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Lõi đối chiếu chính xác](./phase-01-exact-verification-core.md) | Completed |
| 2 | [Nguồn gợi ý thuế suất](./phase-02-vat-suggestion-source.md) | Completed |
| 3 | [Trang duyệt, hướng dẫn, changelog](./phase-03-review-ui-and-docs.md) | Completed |

Phase 1 và 2 độc lập (khác file); Phase 3 cần cả hai. Cả ba lên trong **một PR**: Phase 1 một mình sẽ chặn dòng Lệch mà chưa có nút giải.

## Debate synthesis

- **Đồng thuận (3/3):** module lá mới; `priceBasis: "list" | "amount" | null` chỉ ở client; gross lệch khi không có A → Lệch; bỏ cảnh báo net; `arithmetic`/`scoreLines` không đổi; tổng ba trạng thái; parser ghi chú trong `quote-document-lines.ts` kèm test khứ hồi; một cột "Giá sau CK (như in)" kèm nhãn trạng thái; số đầu trên nút là số như in (đã chọn VAT thì ghi thêm "→ ghi" giá sẽ lưu, sửa sau red-team); `priceEdit` thắng; lỗi Lệch hiện cả khi chưa chọn VAT.
- **Chọn theo candidate 2:** so khớp và giá "theo thành tiền in" tính chính xác bằng BigInt, `preVatUnitPrice` thêm `per` (bẫy số thực đã kiểm: 2 × 1.025 × 0,82 = 1681,0000000000002); mọi hàm của module lá tự kiểm miền số và không bao giờ ném lỗi (sửa sau red-team); tách fieldset VAT ra component riêng.
- **Chọn theo candidate 1:** giữ `quotePriceText` / `quoteLineProblems` trong draft (module lá chỉ có số học), nên chỗ gọi ở submit và trang không đổi.
- **Chọn theo candidate 3 (kongming):** nút và chi tiết lệch nằm trong ô Giá ghi; cảnh báo gross dùng cùng ngưỡng với trạng thái; gợi ý thành chữ (không nút) khi là 8% mà ngày hiệu lực sau 31/12/2026 (chủ xác nhận ở Validation Session 1).
- **Không lấy (ngoài phạm vi yêu cầu):** gợi ý "nhiều dòng lệch", số đếm trạng thái trong dòng tổng, chuyển ba hàm giá sang module mới, ghi cơ sở giá vào ghi chú.

## Extension trace

Ranh giới dùng chung là trạng thái đối chiếu (`QuoteLineCheck`). Biến thể thứ hai có thật: báo giá PDF / ảnh chỉ in ĐG, %CK, Thành tiền (không cột sau CK). Prompt luôn đặt cột "Thành tiền" vào `amount` (trước CK), kể cả khi cột đó đã trừ CK. Bậc 2 vì vậy cần thêm một phép so: G khớp SL × ĐG × (1 − CK) → `match/after`. Có phép so này thì hợp đồng trạng thái và giá ghi không đổi; thiếu nó thì mọi dòng có CK bị Lệch và nút theo thành tiền trừ CK hai lần (red-team chỉ ra). Chứng minh bằng T14-T16b ở Phase 1.

## Success Criteria

- [x] Fixture tệp #11 (18 dòng thật): 18/18 dòng Khớp, giá ghi VAT 8% đúng bằng mảng giá tính tay, tổng khớp 27.278.818 (T26). Gợi ý thuế suất cho NCC 102 là nút "8% (tệp #4)" (nguồn đã kiểm trên dữ liệu thật). Bấm một lần là mọi dòng Khớp có Giá ghi, không gõ tay.
- [x] Dòng 70 × 59.292, CK 18%, thành tiền sau CK in 3.403.361 → Khớp; giá ghi VAT 8% = 45.018.
- [x] 95.148 × 0,82 ÷ 1,08 vẫn ra 72.242.
- [x] Dòng cố ý lệch: Giá ghi trống, hiện đủ hai số và hai nút; chọn xong đổi thuế suất thì giá đổi theo (theo thành tiền in: 72.016 ở 8%, 70.707 ở 10%).
- [x] Phiếu chỉ in cột "Thành tiền" đã trừ CK: dòng Khớp, giá ghi đúng (10 × 100.000, CK 10, Thành tiền 900.000 → 83.333 ở VAT 8%).
- [x] Không số nào do AI chép (SL tí hon, số 22 chữ số, số âm) làm trang duyệt ném lỗi.
- [x] Ghi chú giả hoặc dòng nguồn đã sửa giá không tạo nút gợi ý (test integration).
- [x] Test thuần cho đối chiếu, parser ghi chú, quy tắc gợi ý; test cũ cập nhật; `npx tsc --noEmit`, `npm run lint`, `npm run test`, `npm run test:integration` sạch.

## Risks

Xem từng phase. Rollback: revert PR; không migration, không đổi dữ liệu đã lưu (giá ghi trong lúc tính năng chạy vẫn là giá trước VAT). Triển khai: chỉ build lại container khi không có trang duyệt báo giá nào đang mở, hoặc tải lại các tab đó trước khi bấm Ghi (ID Server Action đổi sau mỗi build).

## Red Team Review

Ngày 2026-12-21, ba reviewer (Security Adversary, Assumption Destroyer, Failure Mode Analyst) soi plan với code thật. 17 phát hiện, gộp trùng còn 10. Chủ chọn "Áp tất cả". Không phát hiện nào đụng quyết định của chủ (gợi ý VAT một chạm, lưu giá trước VAT). Phân xử đầy đủ: [red-team-adjudication.md](./reports/red-team-adjudication.md).

| # | Phát hiện | Mức | Quyết định | Áp vào |
|---|---|---|---|---|
| 1 | Số lạ trên phiếu làm sập trang duyệt (BigInt ngoài bộ lọc) | High | Nhận | Phase 1: Design, bước 2-4, T21, T25 |
| 2 | Gợi ý VAT tin ghi chú có thể giả hoặc lỗi thời sau khi sửa giá | High | Nhận | Phase 2: Context, Design, bước 3-5, Risks; Phase 3 bước 1, 4 |
| 3 | Phiếu chỉ in cột "Thành tiền" đã trừ CK bị trừ CK hai lần | High | Nhận | Phase 1: bậc thang, T16, T16b; Phase 3 bước 3; Extension trace |
| 4 | Truy vấn "VAT lần trước" không có test DB | High | Nhận | Phase 2 bước 7, Verification; bỏ test NFD |
| 5 | Bước kiểm trên DB production không chạy được | Medium | Nhận | Phase 2 Verification |
| 6 | T23 và làm tròn tổng | Medium | Nhận | Phase 1 bước 4, T23; Phase 3 bước 2 |
| 7 | Tiêu chí số 1 không thể sai; bước kiểm tay dev không chạy được | Medium | Nhận | Success Criteria, T26 + fixture, Phase 3 Verification |
| 8 | Lệnh kiểm dùng pnpm, CI và Docker dùng `npm ci` | Medium | Nhận | Phase 1, Phase 3 Verification |
| 9 | Nút hiện số như in cạnh ô trước VAT | Medium | Nhận một phần (nhãn hai số; bỏ cảnh báo dò) | Phase 3 bước 3, Risks |
| 10 | Tab cũ sau khi build lại | Medium | Nhận một phần (ghi chú triển khai; bỏ try/catch) | Risks, Phase 3 Verification |

## Validation Log

### Session 1 — 2026-12-21
**Trigger:** cổng validate của `/ak-plan --debate`, sau khi áp red-team.
**Questions asked:** 1

#### Verification Results
- Tier: Standard (3 phase). Mục Red Team Review đã có bằng chứng kiểm của ba reviewer (34-46 khẳng định mỗi người); phiên này chỉ kiểm các khẳng định thêm sau red-team.
- Claims checked: 14 · Verified: 14 · Failed: 0 · Unverified: 0 (ngoài mốc pháp lý dưới đây, đã đưa thành câu hỏi).
- Đã kiểm: `schemas.ts:46`, `next.config.ts` không có `deploymentId`, `docs/operations/ai-worker.md:8-11`, test integration `:133`, `:306`, `:343`, `:348`, `formatPlain` in "1.234,5" / "95.148", `handoffSchema` ở `quote-document-backfill.ts:30-36`, `schema.prisma:903-904`, `quote-document-date-actions.ts:88`, `.github/workflows/test.yml:28,68,76`, giá T16b 83.333, mảng giá 8% của fixture tệp #11 (BigInt), dữ liệu thật NCC 102 (52 dòng tệp #4 đều 8% và giá khớp giá tính lại; `handoffKind = "price_quotes"`; dòng mới nhất id 80 nằm trong `quoteIds`).
- Còn để ngỏ: văn bản gốc NQ 204/2025/QH15 chưa đọc được; mốc 31/12/2026 lấy từ thuvienphapluat, luatvietnam, PwC.

#### Questions & Answers

1. **[Business rule]** Báo giá có ngày hiệu lực sau 31/12/2026 mà lần trước với NCC đó là VAT 8%: hộp tệp AI nên gợi ý thế nào?
   - Options: Chỉ hiện chữ (Recommended) | Vẫn là nút một chạm
   - **Answer:** Chỉ hiện chữ
   - **Rationale:** sau mốc hết giảm, 8% nhiều khả năng sai; một chạm sẽ lưu giá thấp đi khoảng 1,85% và lan sang phiếu ngày tự điền.

#### Confirmed Decisions
- Gợi ý 8% cho ngày hiệu lực sau `VAT_8_REDUCTION_ENDS` (2026-12-31): chỉ hiện chữ nhắc hỏi lại NCC, không có nút; 8% vẫn tự chọn được trong danh sách.

#### Action Items
- [x] Gỡ nhãn "Chờ validate" ở Phase 2 (Files, bước 5) và Phase 3 (bước 4), thay bằng ghi chú Validation Session 1.

#### Impact on Phases
- Phase 2: quy tắc `vatSuggestion` giữ nguyên như đã viết (nhánh `info` cho 8% sau mốc); hết trạng thái chờ.
- Phase 3: đoạn hướng dẫn §4e nói rõ "chỉ hiện chữ, vẫn tự chọn 8% được".

#### Whole-Plan Consistency Sweep
- Không còn nhãn "Chờ validate", không còn lệnh `pnpm` trong bước kiểm, không còn bước truy vấn DB production, không còn test NFD; nhãn nút ở Phase 3 khớp bậc thang Phase 1 (`mismatch/after` và `mismatch/gross` có nhãn riêng); tiêu chí thành công khớp T16b, T21, T25, T26 và khối test integration Phase 2; effort phase 3h + 2h + 3h = 8h khớp `plan.md`.

## Implementation Notes (2026-12-21)

Đã làm đủ ba phase, chưa commit. Khác với plan sau khi review độc lập:
- Fixture tệp #11 đặt ở `lib/hop-tep-ai/__tests__/quote-lines-file-11-fixture.ts` (quy ước `*-fixture.ts` của repo), không ở `fixtures/`.
- `quoteNoteVat` bỏ qua ghi chú dài hơn 400 ký tự: `NOTE_TAIL` có hai nhóm `.+` dò ngược theo bình phương, ghi chú gõ tay vài MB làm treo server mỗi lần mở trang duyệt.
- Nguồn gợi ý thêm `edited` (`updatedAt` khác `createdAt`): sửa ghi chú dòng nguồn thật cho khớp giá lưu (vd. đổi sang VAT 0 %) qua được kiểm tra giá, nên dòng đã sửa sau khi ghi chỉ hiện chữ. Đổi ngày chứng từ cũng mất nút (an toàn).
- SL dùng để đối chiếu tối đa 6 chữ số thập phân (đúng độ chính xác 10^6), không phải 3: SL "1,2345" trước đây mất cảnh báo và tự điền giá.
- Tổng cộng số in của dòng Khớp qua cột "Thành tiền" đã trừ CK, để dòng tổng không báo khác khi các dòng đều Khớp; trạng thái "chưa so được" kể tối đa 10 dòng.
- `preVatUnitPrice` trả null với thuế suất không dùng được (NaN, > 100), giữ đúng cam kết không ném lỗi.
- Không làm: memo hoá `quoteLineCheck` mỗi dòng (300 dòng Lệch ≈ 84 ms logic mỗi lần gõ; báo giá thật vài chục dòng).

## Unresolved

- Không còn quyết định mở. Nếu Quốc hội gia hạn mức giảm 8%, sửa hằng `VAT_8_REDUCTION_ENDS`.

<!-- slug: hop-tep-ai-quote-net-price-verify -->
