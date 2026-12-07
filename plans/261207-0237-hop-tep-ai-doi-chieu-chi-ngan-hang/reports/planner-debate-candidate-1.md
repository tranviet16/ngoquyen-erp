# Candidate 1 — Đối chiếu chi ngân hàng trong Hộp tệp AI: thay đổi nhỏ nhất theo khuôn có sẵn

Ngày 2026-12-07. Lăng kính: thay đổi nhỏ nhất vừa với khuôn Hộp tệp AI, nhưng giao đủ phạm vi: (a) khoản chi trả NCC trên sổ ngân hàng chưa ghi nhận trong ERP, theo công trình; (b) chiều ngược "ERP có, sổ ngân hàng không có". Ghi sổ từ báo cáo không được yêu cầu, chỉ có ở phase 5 tùy chọn.

## 1. Kiến trúc chốt và lý do

**Kết luận: không bảng mới, không migration.** Báo cáo được tính lại mỗi lần chủ mở trang của tệp, từ tệp gốc đã lưu (bất biến, có `fileSha256`) và dữ liệu ERP lúc đó. Toàn bộ đường đi là hàm thuần, kiểm thử được bằng fixture TCVN3 tổng hợp. AI không tham gia, nên không tốn lượt của ghế.

| Câu hỏi | Lựa chọn | Lý do |
|---|---|---|
| Báo cáo sống ở đâu | Trang của tệp trong Hộp tệp AI (`app/(app)/hop-tep-ai/[itemId]/page.tsx`), một nhánh mới trong `OwnerBody` (page.tsx:78) đặt trước nhánh `proposed` (page.tsx:152) | Trang đã chỉ cho chủ xem (page.tsx:35, :40). Nhân viên chỉ thấy trạng thái, đúng luật "không thấy đầu ra". Không thêm route và không thêm màn import: sổ ngân hàng không phải dữ liệu để import. |
| Nhận diện | Bước "Nhận diện mẫu Excel" sẵn có. `inspectExcel` (excel-detect.ts:33) kiểm chữ ký sổ ngân hàng trên `readWorkbookHead` (excel-signature.ts:43, 61 dòng đầu) trước `matchTemplates`. Khi khớp, đề xuất `docType: "bank_ledger"` được ghi qua `writeProposal` (excel-detect.ts:53) và tệp sang "Chờ xác nhận". | Cùng một nút, cùng `zip-guard`, cùng compare-and-set. Bước này không tốn lượt AI. |
| Lưu dòng sổ ngân hàng | **Không lưu.** Mỗi lần mở trang, hệ thống đọc lại tệp (khoảng 1.150 dòng/năm) và khớp với ERP hiện tại. | Vì chỉ xem, tính lại luôn đúng: khoản vừa nhập vào ERP tự chuyển sang "Đã ghi sổ" ở lần mở sau. Bản xuất mới (kỳ chồng lấn) là một tệp mới, tự đầy đủ, nên không có đề xuất trùng nào cần chặn. "Dòng đã xử lý" được theo dõi ngay trong sổ công nợ. |
| Đóng tệp | Nút "Đã xem xong" bàn giao qua `withInboxHandoff` (handoff-tx.ts:81), loại **`summary_only` có sẵn**, giống cách `confirmItem` đóng văn bản khác (inbox-confirm.ts:172). `handoff` lưu ảnh số liệu lúc đóng. Sau khi đóng, trang vẫn tính báo cáo sống. | Không đổi CHECK `handoffKind` (migration 20261201120000_hop_tep_ai:81). Nếu người kiểm định muốn nhãn riêng, có thể thay bằng một loại `bank_reconcile`: chỉ là một migration nới CHECK theo tiền lệ 20261203120000. Đánh đổi nêu ở Câu hỏi 5. |
| Suy công trình | Bảng quy tắc từ khóa trong code (`bank-ledger-rules.ts`). Quy tắc so trên diễn giải đã bỏ dấu (`normHeader`, excel-utils.ts:56) và trỏ tới **mã dự án production** (gói bằng chứng §4). Lúc chạy, mã được đổi sang id trên bảng `projects`. Mã không còn tồn tại thì báo cáo hiện banner, và dòng đó rơi vào nhóm "Không suy được công trình". Hệ thống không bao giờ đoán sang dự án khác. | Bộ quy tắc này đã cho 79% tự khớp trên dữ liệu thật. Bảng alias do chủ sửa cần bảng mới và màn sửa. AI đọc diễn giải thì tốn lượt, kết quả không tất định, và trái luật "dự án luôn hỏi trừ khi có bằng chứng tất định". Cái giá: thêm công trình mới thì phải sửa code (Câu hỏi 1). |
| Hiện NCC | Sổ ngân hàng không có tên NCC. Dòng đã khớp hiện **tên NCC, công trình, ngày, TT/HĐ và Chủ thể của dòng ERP đã khớp**, kèm link `/vat-tu-ncc/{id}/thanh-toan`, để chủ liếc lại. Dòng chưa ghi nhận hiện diễn giải, công trình suy ra, từ khóa đã khớp, và gợi ý có cấu trúc (dòng ERP gần bằng, kèm tên NCC). | Rút từ bài học trong gói bằng chứng §3. |
| Sổ quỹ tiền mặt | Cùng bộ đọc. Tiêu đề "Sổ chi tiết TK" cho `book: "account_detail"`. Bước tìm ở trang Chi tiền Dự án so với `cashVnd` thay cho `bankVnd`; ngoài ra giống hệt. Sổ quỹ thật không có dòng 331, nên báo cáo hiện "Không có dòng chi TK 331 — không có gì để đối chiếu với NCC". | Thêm một tham số, không thêm nhánh code. Sổ chi tiết của tài khoản khác cũng an toàn: TK đối ứng 331 không xuất hiện trong sổ TK 331, nên phần NCC rỗng chứ không báo sai. |

### Luồng dữ liệu

1. Nhân viên tải `.xlsx` lên. Đường tải lên giữ nguyên: lưu tệp và `fileSha256`, không parse.
2. Chủ tick tệp rồi bấm **Nhận diện mẫu Excel**. Hệ thống chạy lần lượt `checkXlsxZip` (zip-guard.ts:111), `readWorkbookHead`, rồi `detectBankLedger(head)`.
   - Khớp: ghi `proposal = { docType: "bank_ledger", bankLedger: { book, title, encoding } }` và đổi `status` sang `proposed`.
3. Chủ mở `/hop-tep-ai/{id}`. `getBankReconcileReport(id)` chạy các bước sau:
   1. `readInboxFile` (inbox-upload.ts:103), rồi `checkXlsxZip`, rồi `XLSX.read` đọc cả workbook.
   2. `parseBankLedger` cho ra `BankRow[]` (ngày, số CT, TK, thu, chi, diễn giải đã giải mã, dòng Excel gốc).
   3. `classifyBankRows(rows, rules, projects)` cho ra phạm vi, các id dự án ứng viên, quy tắc đã khớp và ghi chú.
   4. Nạp ERP chỉ đọc:
      - `ledger_transactions` có `material` / `thanh_toan`, chưa xóa, ngày trong [đầu kỳ − 40 ngày, cuối kỳ + 40 ngày];
      - `project_cash_payments` có `bankVnd` hoặc `cashVnd` > 0, cùng cửa sổ ngày;
      - tên NCC, Chủ thể và dự án;
      - ngày cắt = ngày thanh toán vật tư mới nhất.
   5. `reconcileBankRows(...)` (hàm thuần) trả về trạng thái, lý do, các id ERP và gợi ý của từng dòng, cùng danh sách ERP-only.
   6. Dựng view model rồi render.
4. Chủ bấm **Đã xem xong**. `closeBankReconcile(id)` gồm hai bước:
   1. tính lại số đếm;
   2. gọi `withInboxHandoff({ expect: ["proposed"], kind: "summary_only", confirmed: { docType: "bank_ledger", … } })`, ghi `handoff.bankReconcile = { book, from, to, counts, missingVnd }`.
5. Bảng ERP **không** bao giờ bị ghi. Integration test kiểm số dòng trước và sau.

## 2. Các phase

Bốn phase nối tiếp trong **một PR**. Phase 1 đứng riêng chưa có ích cho chủ, nên không cần chồng PR. Không có hai phase song song nào, nên không có xung đột sở hữu tệp. Cổng chất lượng mỗi phase: `tsc`, lint, unit, integration trên Postgres tạm của riêng phiên (không dùng 5433 và 5435), `risk:verify`, `next build` ngoài OneDrive.

### Phase 1 — Giải mã TCVN3 và đọc sổ (hàm thuần) · 0,75 ngày

**Mục tiêu:** nhận diện và đọc đúng sổ ngân hàng và sổ quỹ, cả bản TCVN3 lẫn bản Unicode nếu phần mềm kế toán đổi font sau này.

**Tạo mới:**
- `lib/hop-tep-ai/bank-ledger/tcvn3.ts`: bảng 67 ký tự port từ `research/tcvn3_prototype.py`, gồm cả `U+00AD → ư`, và `decodeTcvn3(s)`.
- `lib/hop-tep-ai/bank-ledger/bank-ledger-parse.ts`:
  - `detectBankLedger(head)` trả về `{ book, title, encoding }` hoặc `null`;
  - `parseBankLedger(workbook, encoding)` trả về `{ rows, refundCount, skipped }`.
- Test: `lib/hop-tep-ai/__tests__/tcvn3.test.ts`, `lib/hop-tep-ai/__tests__/bank-ledger-parse.test.ts`.

**Sửa:** `lib/hop-tep-ai/__tests__/excel-signature.test.ts` (thêm ca loại trừ lẫn nhau).

**Các bước:**
1. Chọn mã hóa **theo tệp**, không theo từng ô, vì giải mã TCVN3 trên chữ Unicode làm hỏng chữ: thử `normHeader(decodeTcvn3(ô tiêu đề))`, rồi `normHeader(ô tiêu đề)`. Bản nào chứa `so tien gui ngan hang` (bank) hoặc bắt đầu bằng `so chi tiet tk` (account_detail) thì lấy mã hóa của bản đó.
2. Tìm dòng tiêu đề cột trong 15 dòng đầu, theo **tên cột** sau khi giải mã và bỏ dấu: `ngay`, `so ct`, `dien giai`, `tai khoan`, `thu`, `chi`. Không gắn cứng cột A..K, để một cột chèn thêm không làm hỏng.
3. Đọc dòng dữ liệu: chỉ nhận dòng có ngày `dd/mm/yyyy` hợp lệ.
   - Chuỗi có khoảng trắng đầu thì cắt bỏ; nhận cả ô kiểu `Date`. Ngày không có thật (31/02) bị bỏ và được đếm.
   - Từ đó tự bỏ được các dòng dư đầu, tổng phát sinh, dư cuối và `"   /  /  "`, cùng 3 dòng ký tên.
   - `Thu` / `Chi`: nhận số, hoặc chuỗi chỉ có chữ số và dấu chấm; làm tròn ra VND nguyên ≥ 0.
   - `Tài khoản` ép sang chuỗi (`33105` có thể là số).
   - Trần 20.000 dòng: vượt thì báo lỗi "Sổ quá dài — xuất theo từng năm".
4. Đếm riêng dòng **Thu** có TK 331 (NCC hoàn tiền) để báo cáo ghi rõ là không đối chiếu.

**Test (fixture tổng hợp):** test có hàm `encodeTcvn3` (đảo bảng) để sinh chuỗi TCVN3 từ chữ Unicode giả. Workbook được dựng bằng `XLSX.utils.aoa_to_sheet` như excel-signature.test.ts đang làm.
- Khứ hồi đủ 67 ký tự, và ký tự ngoài bảng giữ nguyên.
- Nhận diện được sổ ngân hàng TCVN3, sổ ngân hàng Unicode và sổ quỹ. Workbook lạ cho `null`.
- Chuỗi ngày có khoảng trắng; dòng `"   /  /  "`; dòng ký tên gộp ô; ngày 31/02; `Chi` dạng chuỗi; TK dạng số.
- Loại trừ lẫn nhau: fixture sổ ngân hàng cho `matchTemplates(...) == []`, và mọi fixture mẫu import hiện có cho `detectBankLedger == null`.

**Chấp nhận:**
- Mọi test xanh.
- Trên tệp thật (chủ đưa, để ngoài repo, chạy bằng script nháp trong scratchpad), số dòng chi TK 331 = 154 và diễn giải không còn ký tự TCVN3 sót, tức không còn ký tự nào thuộc bảng 67 ký tự.

**Rủi ro:**

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Ký tự TCVN3 ngoài bảng (chữ hoa .VnTimeH dùng mã riêng) | Kiểm trên tệp thật còn ký tự Latin-1 lạ | Thêm vào bảng kèm test; không đoán theo ngữ cảnh |
| SheetJS bỏ `U+00AD` | Test `ư` đỏ | Đọc ô theo `raw` thay cho `w`; nếu vẫn mất thì dừng lại và báo |

### Phase 2 — Phân loại, suy công trình, bộ khớp (hàm thuần) · 1,5 ngày

**Mục tiêu:** port bộ khớp đã chứng minh (gói bằng chứng §3, quy tắc 1–8) sang TypeScript, giữ đúng hành vi, và có lý do khớp giải thích được cho người duyệt.

**Tạo mới:**
- `lib/hop-tep-ai/bank-ledger/bank-ledger-rules.ts` (chỉ dữ liệu):
  - `SCOPE_RULES`: điện nước; NCC công trình gồm `tra tien (vat tu|ld|cuoc|thi cong|lay mau)`, `thanh toan tien vat tu`, `tam ung tien theo hd`;
  - `PROJECT_RULES`: có thứ tự, quy tắc đầu tiên khớp thì thắng; mỗi quy tắc có `{ when, unless?, codes, note? }` và một nhãn từ khóa để hiện;
  - `PROJECT_FAMILIES`: Tiên Lãng VU/SH/CDC; Mầm non GĐ1/GĐ2; Trại Chuối/TC-NDV/CDV.
- `lib/hop-tep-ai/bank-ledger/bank-ledger-classify.ts`:
  - `resolveRuleCodes(projects)`: chuẩn hóa mã bằng `normHeader`, bỏ khoảng trắng, `Đ→d`. Mã không tìm thấy thì sinh cảnh báo; một mã khớp hai dự án thì lấy cả hai làm ứng viên, kèm cảnh báo;
  - `classifyBankRows`.
- `lib/hop-tep-ai/bank-ledger/bank-reconcile-match.ts`: các bước 2–7 và cờ lệch ngày.
- `lib/hop-tep-ai/bank-ledger/bank-reconcile-hints.ts`: bước 8, danh sách ERP-only trong kỳ, cộng theo công trình × trạng thái.
- Test: `lib/hop-tep-ai/__tests__/bank-ledger-classify.test.ts`, `lib/hop-tep-ai/__tests__/bank-reconcile-match.test.ts`.

**Các bước:**
1. Viết kiểu dữ liệu bằng id, không bằng tên. Tên NCC và tên dự án do tầng dữ liệu gắn sau.
   - Đầu vào là `BankRowInput` (ngày dạng số ngày, số tiền, id dự án ứng viên hoặc null), `ErpPayment` (id, ngày, projectId, supplierId, entityId, tt, hd) và `CashPagePayment`.
   - Đầu ra là `status ∈ recorded | recorded_other_project | recorded_grouped | recorded_split | cash_page_only | missing | after_cutoff | out_of_scope`, cùng `gapDays`, `erpRefs`, `hints[]` (có cấu trúc) và `dateFlag` (lệch > 3 ngày).
2. Port đúng thứ tự của prototype:
   1. gộp các dòng chỉ có TT và chỉ có HĐ cùng NCC × dự án × ngày;
   2. khớp 1:1 với cửa sổ 0 → 3 → 10 ngày, rồi thử khác công trình (±3 ngày) với điều kiện cùng họ dự án hoặc số tiền lẻ;
   3. N:1 trong ±3 ngày, hoặc ±35 ngày khi tổng là số lẻ (tối đa 16 ứng viên, tổ hợp 2–4);
   4. 1:N cùng NCC trong ±3 ngày (thêm trần 12 dòng mỗi NCC, tổ hợp 2–5);
   5. tìm ở trang Chi tiền Dự án;
   6. chưa ghi nhận, hoặc sau ngày cắt;
   7. gợi ý ±2% / ±10 ngày, và tổng UNC cùng ngày ≈ tổng dòng sổ (±1%).
3. Tất định: sắp đầu vào theo (ngày, dòng Excel) và (ngày, id) trước khi khớp. Giữ nguyên hành vi `proj_ok(None) = true` của prototype. Dòng khớp mà công trình chưa suy được thì gắn cờ "công trình lấy từ dòng ERP — xem NCC".
4. Ngày ERP đổi sang ngày nghiệp vụ bằng `toBusinessDateUtc` (business-date.ts:37). Decimal đổi sang VND nguyên bằng `Math.round(Number(...))`.

**Test (tổng hợp, tên `NCC #1`… và số tiền giả):**
- Mỗi quy tắc 1–8 có ít nhất một ca.
- Ca chặn khớp nhầm: UNC số tròn triệu, khác họ dự án, không được khớp sang công trình khác. Số lẻ thì được.
- Mỗi dòng ERP chỉ dùng một lần.
- N:1 ±35 ngày chỉ cho số lẻ.
- Trang Chi tiền Dự án dùng `cashVnd` khi `book = account_detail`.
- Ngày cắt; ERP-only chỉ trong [đầu kỳ, cuối kỳ].
- Xáo thứ tự đầu vào cho kết quả giống hệt.
- Hiệu năng: 300 dòng ERP × 200 UNC tổng hợp xong dưới 1 giây.
- Quy tắc:
  - quy tắc đầu thắng;
  - gói 18 không nêu VU/SH cho ra hai ứng viên;
  - mã không tồn tại sinh cảnh báo và dòng thành `null`;
  - mã `MNTC-GĐ2` và `DCX - GT05` chuẩn hóa đúng.

**Chấp nhận (song song với prototype, chạy tại máy, không vào CI):** script nháp ở scratchpad nạp cùng bộ CSV ERP mà prototype dùng (rút từ DB dev 5434, chỉ đọc) cùng tệp thật vào hàm thuần. Trạng thái của cả 154 dòng phải trùng prototype. Mọi khác biệt được sửa, hoặc ghi lý do trong PR.

**Rủi ro:**

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Port lệch hành vi | So song song còn khác ≠ 0 | Sửa đến khi bằng 0; không "cải tiến" thuật toán trong PR này |
| Bùng tổ hợp | Test hiệu năng > 1 giây | Giữ trần 16 / 12; vượt trần thì bỏ bước tổ hợp cho dòng đó và gợi ý "xem tay" |
| Câu diễn giải mới làm khoản trả NCC rơi vào "Ngoài phạm vi" | Chủ thấy khoản NCC trong mục "Ngoài phạm vi" | Mục này luôn hiện số đếm và mở xem được; thêm mẫu câu vào `SCOPE_RULES` ở bản sau |

### Phase 3 — Nối vào Hộp tệp AI (server) · 1 ngày

**Mục tiêu:** nút nhận diện sẵn có nhận ra sổ ngân hàng; báo cáo có tầng dữ liệu; chủ đóng được tệp; mọi đường khác đều bị chặn.

**Sửa:**

| Tệp | Thay đổi |
|---|---|
| `lib/hop-tep-ai/inbox-types.ts` | Thêm `"bank_ledger"` vào `DOC_TYPES` (:18) và nhãn "Sổ ngân hàng / sổ quỹ — đối chiếu chi NCC" vào `DOC_TYPE_LABELS` (:36). `docType` nằm trong JSON nên không có CHECK nào phải đổi. |
| `lib/hop-tep-ai/classify-schema.ts` | `docType: z.enum(...)` (:16) bỏ `bank_ledger`, để JSON Schema gửi CLI (:41) không đổi |
| `lib/hop-tep-ai/proposal-resolve.ts` | `Proposal` (:47) thêm trường tùy chọn `bankLedger?: { book; title; encoding }` |
| `lib/hop-tep-ai/excel-proposal.ts` | Thêm `bankLedgerProposal(...)` dựa trên `baseProposal` (:18) |
| `lib/hop-tep-ai/excel-detect.ts` | `ExcelInspection` và `ExcelDetectResult` thêm kind `bank_ledger`. `inspectExcel` (:33) kiểm `detectBankLedger` trước `matchTemplates`. `detectExcelTemplate` (:63) ghi `bankLedgerProposal` qua `writeProposal`. |
| `lib/hop-tep-ai/classify-queue.ts` | `classifyDocument` (:55) từ chối `bank_ledger` với lời nhắn "Tệp là sổ ngân hàng — bấm Nhận diện mẫu, không cần AI" |
| `lib/hop-tep-ai/inbox-confirm.ts` | `CONFIRMABLE` (:29) bỏ `bank_ledger`. `confirmItem` (:132) từ chối khi `proposal.docType === "bank_ledger"`, chặn payload tự dựng gửi sổ ngân hàng sang đọc chi tiết hay "văn bản khác". |
| `lib/hop-tep-ai/inbox-service.ts` | `DetectOutcome.result` (:130) thêm `"bank_ledger"`. Action mới `closeBankReconcile(itemId)` theo đúng khuôn `keepAsSummary` (:315): một `await requireReleasedModuleRequest("hop-tep-ai", …)`, rồi `requireAiOwner`, rồi `revalidateInbox`. Bài test hợp đồng ở module-release-entrypoints.test.ts:91-100 quét mọi tệp "use server" trong `lib/`. |

**Tạo mới:** `lib/hop-tep-ai/bank-ledger/bank-reconcile-data.ts` (`server-only`, không phải "use server").
- `getBankReconcileReport(itemId)`:
  - chỉ nhận tệp có `status ∈ {proposed, handed_off}` và `proposal.docType === "bank_ledger"`;
  - lỗi đọc tệp được trả về `{ error }` để trang hiện banner;
  - sau khi khớp, gắn tên NCC, tên dự án và tên Chủ thể.
- `closeBankReconcileItem(itemId, ownerId)`: tính lại số đếm, rồi gọi `withInboxHandoff` với kind `summary_only`.

**Test:** `test/integration/hop-tep-ai-bank-ledger.integration.test.ts` dùng `test/helpers/hop-tep-ai-world.ts` và Postgres tmpfs riêng của phiên.
- Luồng nhận diện:
  - tải lên xlsx TCVN3 tổng hợp, chạy `detectExcelTemplates`, tệp ở `proposed` với `bank_ledger`;
  - không có việc AI nào trong spool;
  - `requestInboxRead` bị từ chối;
  - `confirmInboxItem` bị từ chối với mọi `docType`.
- Báo cáo trên dữ liệu ERP gieo sẵn:
  - các dòng `thanh_toan` của NCC #1/#2 (có cặp TT-riêng/HĐ-riêng) và một dòng Chi tiền Dự án;
  - kỳ vọng đủ các trạng thái: đã ghi, gộp, chỉ có ở trang chi tiền, chưa ghi nhận, sau ngày cắt, và một dòng ERP-only;
  - tên NCC hiện đúng.
- `closeBankReconcile`:
  - đổi trạng thái sang `handed_off` / `summary_only`, `handoff.bankReconcile` có số đếm;
  - `Promise.all` hai lần đóng: đúng một lần thành công, lần kia gặp `HANDOFF_STALE`;
  - nhân viên gọi thì bị từ chối.
- Số dòng `ledger_transactions` và `project_cash_payments` không đổi sau khi mở báo cáo và đóng tệp.

**Chấp nhận:** test xanh; `risk:verify` xanh; JSON Schema phân loại không đổi so với `main` (unit test so enum `docType`).

**Rủi ro:**

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Thêm `DocType` làm vỡ một `Record<DocType, …>` | `tsc` báo lỗi | Đã liệt kê hai chỗ có kiểu `Record` (`DOC_TYPE_LABELS`, `DETAIL_READERS` là `Partial`). Sửa theo `tsc`, không ép kiểu. |
| Sổ đã tải và đã nhận diện trước khi bản này phát hành, nên đang ở `uploaded` kèm `EXCEL_NO_TEMPLATE` (hoặc đã cho AI đọc thành "văn bản khác") | Trên trang tệp, nút nhận diện ẩn (page.tsx:207). Tuy vậy, danh sách vẫn cho tick tệp `uploaded` (inbox-tabs.tsx:50), và `detectExcelTemplate` không xét `readError` (excel-detect.ts:67). | Tệp đang `uploaded`: tick ở danh sách rồi bấm "Nhận diện mẫu Excel" lại. Tệp đã `proposed` thành văn bản khác: bỏ tệp rồi tải lại. Không viết migration dữ liệu. Integration test có một ca nhận diện lại tệp mang `EXCEL_NO_TEMPLATE`. |

### Phase 4 — Trang báo cáo và tài liệu · 1 ngày

**Mục tiêu:** chủ thấy ngay khoản chi chưa ghi nhận theo công trình, lý do của từng khớp, và chiều ngược lại.

Trước khi viết, đọc hướng dẫn liên quan trong `node_modules/next/dist/docs/` (theo AGENTS.md).

**Tạo mới:**
- `app/(app)/hop-tep-ai/[itemId]/bank-reconcile-report.tsx`: server component, không có state phía client. Mục thu gọn dùng `<details>`.
- `app/(app)/hop-tep-ai/[itemId]/bank-reconcile-tables.tsx`: các bảng dòng.

**Sửa:**
- `app/(app)/hop-tep-ai/[itemId]/page.tsx`: nhánh `bank_ledger` cho `proposed` và `handed_off`, đặt trước nhánh :152 và :163.
- `app/(app)/hop-tep-ai/[itemId]/item-actions.tsx`: thêm `CloseBankReconcileButton` theo khuôn `KeepSummaryButton` (:44).
- `app/(app)/hop-tep-ai/[itemId]/confirm-card.tsx`: `CONFIRMABLE` (:24) bỏ `bank_ledger`.
- `app/(app)/hop-tep-ai/inbox-tabs.tsx`: thêm câu `bank_ledger` vào bảng chữ (:60).
- `docs/user-guide/hop-tep-ai.md`: thêm dòng vào bảng §4a và mục mới "4f. Sổ ngân hàng — đối chiếu chi NCC".
- `docs/system-architecture.md`: đoạn Hộp tệp AI.
- `docs/project-changelog.md`.

**Bố cục trang, từ trên xuống:**
1. Đầu trang:
   - loại sổ và tiêu đề nguyên văn, kỳ từ–đến, số dòng chi TK 331, ngày cắt của ERP;
   - cảnh báo quy tắc (mã không tồn tại); số dòng thu 331 không đối chiếu.
2. Bảng tổng hợp theo công trình × trạng thái (số UNC, số tiền).
3. **Chưa ghi nhận**, mở sẵn, nhóm theo công trình suy ra ("TL-VU hoặc TL-SH", "Không suy được công trình"). Cột: ngày, số tiền, diễn giải, từ khóa đã khớp hoặc ghi chú, gợi ý (dòng ERP gần bằng: tên NCC, ngày, chênh lệch).
4. **Sau ngày dữ liệu ERP.**
5. **Đã ghi sổ**, thu gọn. Cột: NCC (link trang thanh toán), công trình ERP, ngày ERP, TT/HĐ, Chủ thể, lý do (ví dụ "bằng HĐ, lệch 2 ngày", "3 UNC gộp 1 dòng", "khác công trình cùng họ"). Cờ vàng khi lệch ngày > 3 hoặc khác công trình.
6. **Ngoài phạm vi** (điện nước, chi phí công ty), thu gọn, có số đếm.
7. **ERP có, sổ ngân hàng không có**: theo công trình; cột NCC, ngày, TT, HĐ, Chủ thể, nội dung. Ghi chú: "thường là đội trả tiền mặt hoặc ghi khác ngày".
8. "Cách đọc": các câu ghi chú của prototype, viết lại cho người dùng.
9. Nút **Đã xem xong**, chỉ hiện khi `proposed`.

**Test:**
- Unit cho hàm dựng nhãn lý do và nhóm công trình, nếu tách được.
- Kiểm tay trên bản build ngoài OneDrive (cổng 3003) với tệp tổng hợp.
- `next build` xanh.

**Chấp nhận:**
- Trang tệp 1.150 dòng render dưới 2 giây trên VIETPC.
- Nhân viên mở URL chỉ thấy trạng thái (test page có sẵn).
- Sau phát hành, chủ nghiệm thu bằng tệp thật: danh sách "Chưa ghi nhận" khớp hiểu biết của chủ. Số liệu sẽ khác lần chạy 07/12 (94/25/5/9), vì ERP đã nhập thêm.

**Rủi ro:**

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Trang chậm | Render > 2 giây | Lúc nhận diện, ghi các dòng đã parse vào cột `extraction` có sẵn (chỉ ghi khi NULL), không parse lại mỗi lần mở. Không ghi vào `proposal`, vì danh sách nạp `proposal` của mọi tệp (inbox-queries.ts:99-103) nên sẽ bị phình. |
| Bảng quá dài | Chủ phải cuộn nhiều | Mục đã khớp và ngoài phạm vi thu gọn sẵn; không làm phân trang |

### Phase 5 — TÙY CHỌN, NGOÀI YÊU CẦU: ghi thanh toán từ dòng "Chưa ghi nhận" · khoảng 2 ngày

Chủ chưa yêu cầu phase này. Chỉ làm khi chủ chọn ở bước kiểm định.

Mỗi dòng chưa ghi nhận có form: chủ chọn NCC; công trình điền sẵn khi chỉ có một ứng viên; Chủ thể lấy theo dự án.

**Không gọi `createMaterialTransaction`.** Hàm này nằm trong file "use server" và tự mở transaction riêng (material-ledger-service.ts:91, :100), nên không lồng được vào khung bàn giao. Thay vào đó, ghi bằng `LedgerService("material").create(data, tx)` trong một transaction gồm:
- `lockSuppliers` và `assertMaterialTypeWritable`;
- kỳ đã ký thì cần admin, `overrideLocked` và `refreezeSignedPeriodsFrom`;
- khóa advisory theo `(itemId, dòng Excel)`;
- chạy lại bộ khớp cho dòng đó ngay trong transaction, để chặn ghi trùng;
- ghi chú `Hộp tệp AI #id dòng N`.

Không dùng `withInboxHandoff`, vì mỗi tệp chỉ bàn giao một lần mà ở đây nhiều dòng được ghi dần. Integration test cần thêm ca ghi song song cùng một dòng và ca kỳ đã ký.

## 3. Dữ liệu và migration

- **Không có migration, không bảng mới, không cột mới.** Đề xuất (`proposal`) và bàn giao (`handoff`) là JSON trên `ai_inbox_files` (schema.prisma:890, :893). `docType` không có CHECK. `summary_only` đã có trong CHECK.
- Sao lưu: không cần bước sao lưu riêng cho bản này. Sao lưu thường lệ trước khi phát hành vẫn theo `docs/operations/deploy.md`.
- Nếu người kiểm định chọn loại bàn giao riêng `bank_reconcile`: một migration nới CHECK theo mẫu 20261203120000 (bỏ rồi dựng lại `ai_inbox_files_handoff_kind_check`), có sao lưu trước. Rollback chỉ làm được khi chưa có dòng nào mang giá trị mới.
- Tương thích ngược:
  - các mẫu import hiện có không đổi (có test loại trừ lẫn nhau);
  - JSON Schema phân loại của AI không đổi (có test);
  - tệp đã đóng hiện là "Chỉ tóm tắt" ở cột bàn giao, còn cột loại tài liệu ghi "Sổ ngân hàng".

**Rollback:** chỉ có code, nên quay về image trước là xong. Trên build cũ, tệp mang `bank_ledger` hiện thẻ xác nhận với loại tài liệu để trống: chủ bấm "Bỏ", hoặc xác nhận "Văn bản khác". Cả hai đều vô hại; không dữ liệu nghiệp vụ nào bị ảnh hưởng.

## 4. Giả định chịu lực và khi nào thiết kế ngừng đúng

| # | Giả định | Ngừng đúng khi | Dấu hiệu quan sát được |
|---|---|---|---|
| A1 | Bố cục xuất của phần mềm kế toán giữ nguyên: tiêu đề có "Sổ tiền gửi Ngân hàng" / "Sổ chi tiết TK", dòng tiêu đề cột có đủ 6 tên cột, ngày dạng chữ `dd/mm/yyyy`. Mã hóa là TCVN3 hoặc Unicode. | Phần mềm đổi tên cột, đổi tiêu đề, hoặc dùng mã hóa khác (VNI) | "Nhận diện mẫu" báo không khớp với một sổ ngân hàng thật |
| A2 | Trả NCC luôn là dòng Chi có TK đối ứng `331xx` | Kế toán hạch toán trả NCC qua TK khác (141, 336…) | Chủ biết có khoản trả mà báo cáo không có dòng nào |
| A3 | Diễn giải nêu công trình bằng các cụm đã thấy, và mã dự án production đúng như gói bằng chứng §4 | Mã dự án bị đổi tên, hoặc có công trình mới | Banner "quy tắc trỏ tới mã không có"; nhóm "Không suy được công trình" phình ra |
| A4 | Đội ghi sổ mỗi lần trả một dòng (hoặc cặp TT/HĐ), lệch ≤ 10 ngày | Đội chuyển sang ghi gộp theo tháng | Tỷ lệ tự khớp của các UNC trước ngày cắt dưới 70% (mốc hiện tại 79%) |
| A5 | Mỗi tệp dưới 20.000 dòng, đọc trong vài trăm ms | Xuất nhiều năm vào một tệp | Lỗi trần dòng; trang chậm quá 2 giây |
| A6 | Chỉ chủ (`AI_OWNER_USER_ID`) cần xem báo cáo | Kế toán cũng cần xem | Chủ yêu cầu; lúc đó cần một trang có quyền riêng, ngoài phạm vi bản này |

## 5. Ước lượng

| Phase | Công |
|---|---|
| 1. TCVN3 và đọc sổ | 0,75 ngày |
| 2. Phân loại và bộ khớp (kèm so song song với prototype) | 1,5 ngày |
| 3. Nối Hộp tệp AI và integration test | 1 ngày |
| 4. Trang báo cáo và tài liệu | 1 ngày |
| **Tổng phạm vi yêu cầu** | **4,25 ngày** |
| 5. Tùy chọn, ngoài yêu cầu: ghi thanh toán | khoảng 2 ngày |

## 6. Câu hỏi cho chủ (tối đa 5)

1. **Công trình mới xuất hiện bao lâu một lần?** Mỗi công trình hay gói thầu mới cần thêm một quy tắc từ khóa: sửa một dòng code và phát hành lại. Từ giờ đến lúc đó, các dòng của nó vẫn hiện ở nhóm "Không suy được công trình". Nếu nhiều hơn khoảng một lần mỗi tháng, nên làm thêm bảng từ khóa → dự án do chủ tự sửa (cần một bảng mới).
2. **Chiều "ERP có, sổ ngân hàng không có"**: chỉ tính dòng thanh toán của Chủ thể sở hữu tài khoản ngân hàng này, hay mọi Chủ thể (hiện thêm cột Chủ thể để chủ tự lọc bằng mắt)?
3. **Khoản không bao giờ ghi vào ERP** (ví dụ gói thầu chưa có dự án trong ERP): để mãi trong "Chưa ghi nhận" kèm ghi chú, hay xếp vào nhóm riêng "Ngoài ERP" bằng quy tắc? Muốn chủ tự tick "bỏ qua" từng dòng thì phải lưu trạng thái, tức một bảng mới.
4. **Sổ quỹ tiền mặt**: nhận và hiện "không có dòng 331" như trên, hay từ chối với lời nhắn "chỉ nhận sổ tiền gửi ngân hàng"?
5. **Hai điểm chọn kèm**:
   - Đóng tệp: dùng loại bàn giao có sẵn "Chỉ tóm tắt" (không migration), hay thêm loại riêng "Đối chiếu chi NCC" (một migration nới CHECK, có sao lưu)?
   - Có làm phase 5 (ghi thanh toán từ báo cáo) không?
