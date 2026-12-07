# Gói bằng chứng chung: Hộp tệp AI đối chiếu chi ngân hàng với thanh toán NCC

Ngày 2026-12-07. Repo là public: tài liệu này và mọi plan/test/fixture KHÔNG ghi tên NCC thật hay số tiền thật của một khoản cụ thể; chỉ dùng `NCC #id` và số tổng hợp.

## 1. Yêu cầu của chủ doanh nghiệp

Nguyên văn: "Tôi cần Hộp AI có thể nhận bảng kê này và xem các khoản chi từ ngân hàng nào đang chưa được ghi nhận đối với các nhà cung cấp ở các công trình/dự án."

- Phạm vi giữ nguyên (HOLD SCOPE, không có `--yagni`): Hộp tệp AI nhận bảng kê ngân hàng xuất từ phần mềm kế toán và cho chủ **xem** khoản chi trả NCC nào chưa được ghi nhận trong ERP, theo công trình.
- Ghi sổ tự động từ báo cáo là việc **chưa được yêu cầu**. Candidate có thể đề xuất như tùy chọn, nhưng phải đánh dấu rõ là ngoài yêu cầu; quyết định để cho bước kiểm định với chủ.
- Chủ đã duyệt hướng "đối chiếu một lần trước, rồi mới xây vào Hộp AI". Lần đối chiếu một lần đã chạy xong (mục 3).

## 2. Tệp đầu vào (đã kiểm trên tệp thật)

- Xuất từ phần mềm kế toán của công ty, `.xlsx`, 1 sheet có dữ liệu (`Sheet1`; `Sheet2`/`Sheet3` rỗng).
- **Mã TCVN3 (ABC, font .VnTime)**: chữ tiếng Việt phải đổi sang Unicode bằng bảng ánh xạ 1:1 ký tự (đã kiểm: 67 ký tự TCVN3 → Unicode, đọc đúng toàn bộ). Repo chưa có code TCVN3 nào.
- Bố cục (giống nhau cho sổ ngân hàng và sổ quỹ tiền mặt):
  - Dòng 1: tên công ty; dòng 2: tiêu đề — "Sổ tiền gửi Ngân hàng" (sổ ngân hàng, gộp MỌI tài khoản ngân hàng, không có cột nào cho biết tài khoản nào) hoặc "Sổ chi tiết TK" (sổ quỹ tiền mặt).
  - Dòng 3: "Số dư đầu ngày". Dòng 5: tiêu đề cột `Ngày | Số CT | Diễn giải | Tài khoản | Thu NT | Chi NT | Tỷ giá | Thu | Chi | Số dư | Số dư NT`. Dòng 6–9: dư đầu, tổng phát sinh, dư cuối, dòng trống (ngày dạng "   /  /  ").
  - Từ dòng 10: một dòng một bút toán. `Ngày` là chuỗi `dd/mm/yyyy` có khoảng trắng đầu. `Tài khoản` là TK đối ứng (chuỗi, ví dụ `33105`, `1111`, `13305`, `1121F`). `Thu`/`Chi` là số VND nguyên.
  - Cuối: 3 dòng ký tên (gộp ô A:K).
- Sổ ngân hàng thật: 1.146 dòng, 03/01–05/12/2026. Sổ quỹ tiền mặt thật: 580 dòng.
- **Khoản trả NCC = dòng Chi có TK đối ứng `331xx`** (thực tế chỉ `33105`); loại trừ `3331x` (thuế GTGT phải nộp). 154 dòng, tất cả `Số CT = "UNC"` (ủy nhiệm chi, không có số chứng từ riêng).
- Trong 154 dòng 33105 có 30 dòng không phải NCC công trình: tiền điện/nước tại dự án, dịch vụ pháp lý, tuyên truyền, bàn ghế, phần mềm kế toán… Phân loại được bằng từ khóa diễn giải.
- **Diễn giải không ghi tên NCC** (chỉ 2 dòng có tên). Diễn giải ghi công trình / gói thầu, ví dụ "Trả tiền vật tư - DA Trại Chuối (GĐ 1)", "… CT Nhà lớp học 3 tầng … Trường MN Trại Chuối", "… GT số 18 - XD đường nối ĐT.354 đến Cầu Tiên Thanh …", "… GTsố 05 … Dải cây xanh …", "… dãy nhà hiệu bộ …", "… KTX 5 tầng … Trường ĐH Hải Phòng".
- Sổ quỹ tiền mặt không có dòng 331 nào; tiền mặt đi cho đội nội bộ (TK 336/136/154/141). Nó cùng bố cục nên sẽ khớp cùng nhận diện, và báo cáo của nó sẽ rỗng ở phần NCC.

## 3. Kết quả đối chiếu một lần (script Python, so với production chỉ đọc, 07/12/2026)

124 UNC trả NCC công trình:
- 94 đã ghi sổ công nợ (gồm 2 dòng "khác công trình" / "nhiều UNC gộp 1 dòng" / "lệch ngày");
- 25 chưa ghi nhận, rải ở 4 nhóm công trình;
- 5 sau khoản trả mới nhất trong ERP (30/11, có thể chưa kịp nhập);
- ngược lại, 9 dòng thanh toán trong ERP (cùng kỳ) không có UNC tương ứng: phần lớn là đội trả tiền mặt, hoặc dòng TT ghi khác ngày với dòng HĐ.

Quy tắc khớp đã chứng minh trên dữ liệu thật (theo thứ tự):
1. Suy công trình ERP từ diễn giải bằng bảng từ khóa → mã dự án (một dòng có thể ra nhiều ứng viên, ví dụ gói 18 → `TL-VU|TL-SH` khi diễn giải không nói Việt Úc hay Sông Hồng).
2. Trước khi khớp, **gộp các dòng sổ "chỉ có TT" và "chỉ có HĐ" cùng NCC × công trình × ngày** thành một khoản (một lần chuyển khoản bị ghi 2 dòng từ đợt import chuyển đổi; TT là số thực trả, có thể đã trừ phần NCC hoàn; HĐ là số theo hóa đơn — UNC bằng HĐ).
3. Khớp 1:1: cùng công trình, số tiền UNC = TT hoặc HĐ, lệch ngày 0 → 3 → 10 ngày; mỗi dòng ERP chỉ dùng một lần.
4. Khớp sang công trình khác chỉ khi cùng "họ" dự án (Tiên Lãng VU/SH/CDC; Mầm non GĐ1/GĐ2; Trại Chuối/TC-NDV/CDV) hoặc số tiền lẻ (không chia hết 1.000.000). Bỏ điều kiện này thì một UNC số tròn triệu của gói 18 khớp nhầm vào Trại Chuối.
5. Nhiều UNC cộng lại = một dòng sổ (cùng công trình): ±3 ngày; tới ±35 ngày nếu tổng là số lẻ (đã gặp: 2 UNC cách nhau 1 tháng bị ERP gộp vào một dòng).
6. Một UNC = tổng nhiều dòng sổ cùng NCC × công trình, ±3 ngày.
7. Còn lại: tìm ở trang Chi tiền Dự án (`project_cash_payments.bankVnd`).
8. Gợi ý cho dòng còn treo: số gần bằng (±2%, ±10 ngày), hoặc tổng UNC cùng ngày ≈ tổng dòng sổ (±1%) — đã gặp một cặp chênh dưới 1 triệu đồng.

Tỷ lệ tự khớp trên các UNC có ngày ≤ khoản trả mới nhất của ERP: 94/119 (79%); phần còn treo phần lớn là thiếu thật (cả công trình mà ERP chưa có dự án, ví dụ gói 01 phá dỡ của Dải cây xanh).

Bài học: sổ ngân hàng không có tên NCC, nên "đã ghi sổ" nghĩa là khớp công trình + số tiền + ngày; người duyệt cần thấy tên NCC ERP đã khớp để liếc lại.

## 4. Dữ liệu ERP liên quan (Prisma, `prisma/schema.prisma`)

- `ledger_transactions` (`LedgerTransaction`): `ledgerType` `material`, `transactionType` `thanh_toan`, `entityId` (Chủ thể), `partyId` (supplier), `projectId`, `date`, `totalTt`, `totalHd`, `content`, `note`. **Không có cột số chứng từ / tài khoản ngân hàng.** Production có 204 dòng thanh toán, 15 dự án.
- Ghi dòng thanh toán: `createMaterialTransaction(input, { overrideLocked })` trong `lib/cong-no-vt/material-ledger-service.ts:91` — kiểm module `cong-no-vt` mức `create`; ghi vào kỳ đã ký/kỳ chuyển đổi cần admin + `overrideLocked`, rồi `refreezeSignedPeriodsFrom` đông cứng lại các kỳ đã ký của cặp NCC × dự án.
- `project_cash_payments` (`ProjectCashPayment`): `projectId`, `date`, `content`, `bankVnd`, `cashVnd`, `section` I–IV, `supplierId?`, `counterpartyId?`. 118 dòng ở production.
- `projects`: mã như `TC`, `TC-NDV`, `CDV`, `MNTC-GD1`, `MNTC-GĐ2`, `TL-VU`, `TL-SH`, `TL-CDC`, `DCX - GT05`, `ĐHHP-KTX`, `LO34`, `QT`, `KHAC`, `149HBT`, `DVP-CDC`. Mã dự án ở production khác bản dev (đổi tên, thêm dự án) → bảng từ khóa cứng trong code sẽ lỗi thời.
- `ProjectItemAlias` là alias vật tư theo dự án — không có bảng alias "diễn giải → dự án" hay "tên NCC kế toán → NCC".
- `journal_entries`, `cash_accounts`, `payment_rounds`: không dùng (0 dòng).

## 5. Kiến trúc Hộp tệp AI hiện có (`lib/hop-tep-ai`, ~6.150 dòng; trang `app/(app)/hop-tep-ai`)

- Chỉ một tài khoản chủ (`AI_OWNER_USER_ID`, admin đang hoạt động) được kích hoạt đọc, xác nhận và duyệt; nhân viên chỉ tải lên và thấy trạng thái (`UPLOADER_STATUS_LABELS`), không thấy đầu ra AI.
- `inbox-types.ts`: `DOC_TYPES` (invoice, import_excel, delivery_slip, contract, acceptance, estimate, price_quote, other, unreadable), `HANDOFF_KINDS` (invoice_pdf, import_run, contract_scan, project_record, deliveries, acceptances, estimates, price_quotes, summary_only). Giá trị khớp CHECK của bảng `ai_inbox_files` (thêm loại = migration).
- Đường Excel (`excel-detect.ts`): chỉ khi chủ thao tác → `zip-guard` → `readWorkbookHead` (61 dòng đầu mỗi sheet, `excel-signature.ts:30`) → `matchTemplates` (mỗi mẫu một quy tắc, test bảo đảm không hai mẫu cùng khớp một tệp) → khớp thì đề xuất `import_excel`, không tốn lượt AI; không khớp thì ghi chú `EXCEL_NO_TEMPLATE` và chủ có thể cho AI đọc bản tóm tắt CSV.
- Khớp mẫu import → `handoff-import.ts`: `previewImport` tạo `ImportRun` trạng thái `preview` ở `/admin/import` (adapter đọc cả workbook), chủ duyệt và ghi ở màn import. Adapter đăng ký trong `lib/import/adapters/adapter-registry.ts`.
- Mọi lần ghi sang module đích đi qua `withInboxHandoff` (`handoff-tx.ts:81`): khóa dòng `FOR UPDATE`, lệnh ghi đầu là `handed_off`, transaction 60 giây dưới `withUserContext`, audit bù khi lỗi; hai xác nhận song song chỉ ghi một lần (có test `Promise.all`).
- Luồng duyệt mới nhất (báo giá NCC, PR #71–#73): `price-quote-draft.ts` (dựng bản nháp thuần), `price-quote-review-data.ts` (dữ liệu trang duyệt), `price-quote-commit.ts` (ghi trong `withInboxHandoff`), `app/(app)/hop-tep-ai/[itemId]/price-quote-review.tsx`; trang `[itemId]/page.tsx` chọn khung theo `handoffKind`.
- Máy đọc AI: Claude Code CLI trên VIETPC qua thư mục spool, trần 1 USD / 300 giây mỗi việc, tối đa 20 tệp mỗi lần bấm; AI không bao giờ ghi sổ hay dữ liệu nền; id ngoài danh sách ứng viên bị loại; dự án luôn hỏi chủ trừ khi có bằng chứng tất định.
- Test có sẵn: `lib/hop-tep-ai/__tests__/*.test.ts` (draft, commit-schema, excel-signature, handoff-tx, proposal-resolve…).

## 6. Ràng buộc

- Next.js của repo có thay đổi phá vỡ: đọc `node_modules/next/dist/docs/` trước khi viết code (AGENTS.md).
- Cổng chất lượng mỗi phase: `tsc`, lint, unit, integration trên Postgres tạm của riêng phiên (không dùng 5433 = production, không dùng chung 5435), `risk:verify`, `next build` (build ngoài OneDrive).
- Production là `ngoquyen-bansao-pg` 5433 + `ngoquyen-prod-erp` 3001 trên VIETPC; phát hành bằng image Docker; migration có sao lưu trước.
- Không đưa tên NCC thật, số tiền thật, tệp mẫu thật vào repo; fixture test phải tổng hợp (có thể sinh chuỗi TCVN3 từ chữ Unicode giả).
- Không mở route công khai mới; quyền theo khuôn chủ của Hộp tệp AI.

## 7. Câu hỏi thiết kế để các candidate tự trả lời

1. Báo cáo sống ở đâu: trang duyệt trong Hộp tệp AI (loại tài liệu mới) / adapter import + màn preview / trang riêng trong `cong-no-vt`?
2. Có lưu dòng sổ ngân hàng đã đọc không (để tải lại kỳ chồng lấn không đề xuất trùng, theo dõi dòng đã xử lý), hay tính lại mỗi lần mở?
3. Suy công trình từ diễn giải: bảng từ khóa trong code / bảng alias do chủ xác nhận và hệ thống học / AI đọc diễn giải với danh sách dự án làm ứng viên?
4. Có cho chủ tạo dòng thanh toán từ dòng "chưa ghi nhận" (chọn NCC, qua `withInboxHandoff` + `createMaterialTransaction`) không — nhớ đây là ngoài yêu cầu.
5. Trình bày "ERP có, sổ ngân hàng không có" thế nào; xử lý sổ quỹ tiền mặt (cùng bố cục) thế nào.
6. Cách làm cho thuật toán khớp kiểm thử được (hàm thuần, fixture tổng hợp) và giải thích được cho người duyệt.
