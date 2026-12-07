---
title: "Hộp tệp AI: đối chiếu chi ngân hàng (TK 331) với thanh toán NCC — candidate 2 (lặp lại được, tin được)"
description: "Chủ tải sổ tiền gửi ngân hàng mỗi tháng; Hộp tệp AI đọc TCVN3, khớp UNC trả NCC với sổ công nợ theo công trình, nhớ quyết định của chủ qua các lần tải chồng kỳ."
status: pending
priority: P1
effort: 5.5d (+1d phase tùy chọn)
branch: docs/hop-tep-ai-release-5
tags: [feature, backend, frontend, database, hop-tep-ai]
created: 2026-12-07
---

# Candidate 2 — đối chiếu lặp lại được và tin được

Lăng kính: chủ tải sổ ngân hàng **mỗi tháng**, kỳ các tệp chồng lên nhau. Báo cáo phải cho cùng một kết quả khi tải lại, nhớ những gì chủ đã quyết, và giải thích được vì sao một UNC được coi là "đã ghi sổ". Bằng chứng gốc: `reports/debate-evidence-packet.md` (gọi tắt là EP) và `research/reconcile_bank_prototype.py` (gọi tắt là PT).

## 1. Kiến trúc chốt và lý do

**Báo cáo sống ở trang của chính tệp trong Hộp tệp AI.**
- Thêm loại tài liệu `bank_ledger` và loại bàn giao `bank_reconciliation`. Bàn giao không ghi dòng nghiệp vụ nào, giống `summary_only`.
- Trang `/hop-tep-ai/[itemId]` dựng báo cáo khi `handoffKind = bank_reconciliation` (thêm nhánh cạnh `app/(app)/hop-tep-ai/[itemId]/page.tsx:163`).
- Lý do: khuôn "chỉ chủ" đã có sẵn (trang kiểm `isAiOwner`, `page.tsx:40`). Cách này không mở route mới và giữ đúng vòng đời tải lên → nhận diện → xác nhận → đã chuyển. Mỗi tệp của một tháng là một mục trong hộp.
- Đã loại:
  - adapter import với màn preview: màn đó dựng để ghi dòng, báo cáo này không ghi gì, và `/admin/import` không theo khuôn chủ của Hộp tệp AI;
  - trang riêng trong `cong-no-vt`: thêm route, ACL và manifest mà chủ không yêu cầu.

**Persistence: lưu bản đọc của tệp và quyết định của chủ. Không lưu kết quả khớp.**
- Lúc bàn giao, các dòng chi TK 331 đã đọc được lưu vào `ai_inbox_files.extraction`. Cột này đã có (`prisma/schema.prisma:892`), cỡ khoảng 154 dòng mỗi năm. Kèm theo là kỳ của tệp, loại sổ và số liệu kiểm tổng.
  - Báo cáo không phải mở lại workbook mỗi lần xem.
  - Báo cáo vẫn dựng được nếu sau này chính sách lưu tệp xóa tệp gốc (câu hỏi mở của plan 261201).
- **Kết quả khớp tính lại mỗi lần mở trang**, với sổ ERP hiện tại. Đội nhập khoản còn thiếu xong thì lần mở sau dòng đó tự thành "đã ghi sổ", không có trạng thái cũ phải đồng bộ.
  - Chi phí tính rất nhỏ: khoảng 154 UNC × khoảng 200 dòng thanh toán (EP §4).
- **Không có bảng dòng sổ ngân hàng.** Tính idempotent đến từ dấu vân tay (fingerprint) của từng dòng, không đến từ việc lưu dòng.
  - Báo cáo là hàm thuần của (tệp, ERP lúc xem, quyết định của chủ).
  - Tải lại cùng tệp, hoặc tải tệp tháng sau chồng kỳ, cho cùng trạng thái ở phần chồng kỳ.
  - Không bước nào ghi sổ, nên không thể ghi trùng.

**Hai bảng mới, mỗi bảng có một nhu cầu lặp lại cụ thể trong bằng chứng:**

| Bảng | Nhu cầu lặp lại (bằng chứng) | Thiếu bảng thì sao |
|---|---|---|
| `bank_recon_rules`: cụm từ diễn giải → dự án (theo **id**), hoặc "không phải trả NCC"; 3 mức ưu tiên | Mã dự án ở production khác bản dev (EP §4), nên bảng từ khóa cứng trong code sẽ lỗi thời. Diễn giải mỗi công trình lặp lại một cách viết (EP §2). Có 30 dòng 33105 không phải NCC công trình (điện, nước, pháp lý…), tháng nào cũng có thêm dòng mới | Tháng nào chủ cũng phải gán lại công trình cho từng UNC mới |
| `bank_recon_decisions`: quyết định theo **dòng** — vân tay dòng sổ ngân hàng, hoặc id dòng sổ công nợ | Gói 18 mơ hồ `TL-VU\|TL-SH`; cặp chênh dưới 1 triệu đồng; 2 UNC cách 1 tháng bị ERP gộp (EP §3). 9 dòng "ERP có, NH không có" (đội trả tiền mặt) sẽ hiện lại ở mọi tệp chồng kỳ | Chủ phải phân xử lại cùng các dòng đó mỗi tháng. Khớp sai không có cách sửa bền |

**Suy công trình: quy tắc do chủ giữ, chạy tất định, không dùng AI.**
- Một dòng UNC khớp mọi quy tắc có cụm từ nằm trong diễn giải đã chuẩn hóa.
- Quy tắc "không phải trả NCC" luôn thắng. Sau đó lấy các quy tắc dự án có mức ưu tiên cao nhất; nhiều quy tắc cùng mức thì hợp các dự án lại thành tập ứng viên.
- Cách này tái hiện đúng thứ tự của PT dòng 18–42 (ví dụ minh họa trong §6). Gói 18 cho ra hai ứng viên khi diễn giải không nói rõ, như PT.
- Dòng không có quy tắc nào dùng bộ lọc mục đích mặc định trong code: cụm "trả tiền vật tư / LĐ / cước / thi công / lấy mẫu" (PT dòng 23). Đây là cách viết của kế toán, không phải mã dự án, nên ít lỗi thời hơn.
  - Có cụm đó: dòng vào nhóm "NCC — chưa rõ công trình".
  - Không có: dòng vào nhóm "Cần phân loại". Nhóm này luôn hiện, không bao giờ bị lặng lẽ loại ra.
- Không dùng AI vì bốn lý do: dữ liệu ngân hàng không gửi ra máy đọc; kết quả phải tất định để giải thích được; không tốn lượt; một quy tắc đã lưu nhớ tốt hơn một lần AI đoán.

**Hiển thị NCC.**
- Sổ ngân hàng không có tên NCC (EP §2). Dòng đã khớp hiện NCC, công trình, ngày, số tiền và id của dòng ERP đã khớp, kèm link sang trang NCC. Người duyệt cần thấy những thứ đó để liếc lại (EP §3, phần bài học).
- Dòng chưa khớp hiện gợi ý (số gần bằng, tổng cùng ngày) có tên NCC.

**Sổ quỹ tiền mặt** (cùng bố cục).
- Nhận diện theo dòng tiêu đề cột, không theo tiêu đề sổ. Tiêu đề chỉ quyết `bookKind = bank | cash`.
- Với sổ quỹ, phần trả NCC vẫn tính như sổ ngân hàng (hiện tại rỗng).
- Phần "ERP có, sổ không có" bị ẩn kèm câu giải thích, vì nếu hiện thì nó sẽ liệt kê mọi khoản ERP đã trả qua ngân hàng.

**Bỏ "họ dự án" cứng (PT dòng 95).**
- Thay bằng một luật dễ giải thích: **số tiền chẵn triệu chỉ tự khớp trong công trình đã suy ra.**
- Khớp sang công trình khác, và khớp dòng chưa rõ công trình, chỉ được tự động khi số tiền lẻ. Trường hợp còn lại thành gợi ý; chủ xác nhận một lần và hệ thống nhớ.
- Luật này vẫn chặn đúng ca khớp nhầm UNC số tròn triệu của gói 18 vào Trại Chuối (EP §3 mục 4).

**Luồng dữ liệu**

```
xlsx → AiInboxFile(uploaded) → chủ "Nhận diện mẫu Excel" → inspectExcel: zip-guard → readWorkbookHead
     → detectBankLedger(head) [giải TCVN3 10 dòng đầu] → proposal{docType: bank_ledger, bank:{bookKind}} → proposed
     → BankLedgerConfirm → confirmInboxItem(bank_ledger) → handOffBankLedger: đọc cả workbook, kiểm tổng
     → withInboxHandoff(kind bank_reconciliation): extraction = bản đọc; handoff = {bookKind, periodFrom, periodTo}
     → trang mục: loadReconInput (extraction + ERP + rules + decisions) → reconcile() thuần → view model → hiển thị
     → nút của chủ → bank-recon-actions → bank_recon_decisions / bank_recon_rules → revalidate → tính lại
```

## 2. Phases

Các phase làm tuần tự, mỗi phase một commit, cả bốn gộp một PR. P1 và P2 chỉ có code thuần, không chạm DB. Không có hai phase nào sửa cùng một file.

### Phase 1 — Đọc sổ: TCVN3, bố cục, vân tay dòng (0,5 ngày)

**Mục tiêu:** từ workbook ra được `BankLedgerRead { bookKind, encoding, periodFrom, periodTo, totals, payables[] }`, kiểm được tổng, nhận diện được từ 61 dòng đầu.

**Tạo mới:**
- `lib/text/tcvn3.ts`: bảng 67 ký tự (port `research/tcvn3_prototype.py`), `decodeTcvn3(s)`, và `looksTcvn3(headerCells)` để chọn mã theo dòng tiêu đề cột.
- `lib/hop-tep-ai/bank-recon/bank-ledger-layout.ts`:
  - tìm dòng tiêu đề cột trong 10 dòng đầu sau khi giải mã và `normHeader` (`lib/import/adapters/excel-utils.ts:56`);
  - ánh xạ cột theo tên (`ngay`, `so ct`, `dien giai`, `tai khoan`, `thu`, `chi`), không theo vị trí;
  - đọc tiêu đề sổ (dòng 2) ra `bank | cash | unknown`;
  - `detectBankLedger(head: WorkbookHead)`.
- `lib/hop-tep-ai/bank-recon/bank-ledger-parse.ts`: `parseBankLedger(buf)` đọc cả workbook bằng SheetJS.
  - Ngày nhận cả chuỗi `dd/mm/yyyy` có khoảng trắng đầu lẫn ô ngày thật. Bỏ dòng ngày rỗng `"   /  /  "` và các dòng ký tên.
  - Kiểm tổng Thu và tổng Chi của dòng bút toán so với dòng "tổng phát sinh"; lệch thì ném lỗi tiếng Việt.
  - Lấy dòng `Chi > 0` có TK bắt đầu `331` và không bắt đầu `3331`.
  - Vân tay của dòng là `sha256("v1|" + isoDate + "|" + tk + "|" + chi + "|" + normDesc + "|" + k)`:
    - `normDesc` là diễn giải đã giải mã, NFC, chữ thường, gộp khoảng trắng;
    - `k` là thứ tự của dòng trong các dòng trùng hệt nhau của cùng tệp.
- `lib/hop-tep-ai/bank-recon/bank-recon-types.ts`: kiểu dùng chung, cùng zod `bankLedgerExtractionSchema` (`version`, `parserVersion`, `bookKind`, `periodFrom`, `periodTo`, `rowCount`, `totals`, `payables[{fp,row,date,tk,amount,desc}]`).

**Test:** `lib/hop-tep-ai/__tests__/tcvn3.test.ts`, `bank-ledger-parse.test.ts`.
- Fixture tổng hợp dựng trong test: chữ Unicode giả → mã hóa TCVN3 bằng bảng ngược → `XLSX.utils.aoa_to_sheet` → buffer. Tên NCC dùng "NCC #id"; số tiền là số giả.
- Các ca cần có: giải mã đủ 67 ký tự, và tệp đã là Unicode thì không bị giải mã hai lần; dòng tiêu đề lệch 1 dòng; loại `33311`; bỏ ba dòng ký tên; tổng lệch thì ném lỗi.
- Thêm: hai dòng trùng hệt cho `k = 0, 1`; đổi tên tệp hoặc thứ tự sheet không đổi vân tay; tiêu đề "Sổ chi tiết TK" cho ra `cash`.

**Chấp nhận:**
- Mọi test xanh.
- Kiểm trên tệp thật **chỉ trên máy chủ, không commit**: chạy script tạm trong scratchpad với `parseBankLedger`. Kết quả phải là 1.146 dòng, 154 dòng chi TK 331, tổng khớp, đúng kỳ 03/01–05/12/2026.

**Rủi ro:**

| Rủi ro | Khả năng × tác động | Tín hiệu | Phản ứng đã định |
|---|---|---|---|
| Bảng ánh xạ thiếu ký tự | Thấp × Vừa | `payables` còn ký tự trong dải U+00A0–U+00FF sau giải mã (đếm trong `totals.oddChars`) | Hiện cảnh báo số dòng lạ trên báo cáo, rồi bổ sung bảng ánh xạ |
| Phần mềm kế toán đổi bố cục hoặc sang Unicode | Thấp × Cao | Nhận diện trả "không khớp mẫu", hoặc kiểm tổng lệch | Bàn giao bị từ chối và nói rõ lý do; sửa tên cột trong `bank-ledger-layout.ts`. `looksTcvn3` đã lo trường hợp đổi sang Unicode |

### Phase 2 — Bộ khớp thuần và giải thích (1,5 ngày)

**Mục tiêu:** `reconcile(input) → ReconResult` tất định, port PT, có thêm quyết định của chủ và mã giải thích cho từng kết quả.

**Tạo mới:**
- `lib/hop-tep-ai/bank-recon/bank-recon-rules.ts`: `inferProject(desc, rules, purposeFallback)` trả `{ kind: project|not_supplier|unclassified|supplier_unknown_project, candidates[], ruleIds[] }`. Quy tắc trỏ tới dự án đã xóa thì bị bỏ qua và được đánh cờ.
- `lib/hop-tep-ai/bank-recon/bank-recon-match.ts`: điều phối các lượt khớp, theo đúng thứ tự (PT dòng 103–254 trừ các chỗ ghi "đổi"):
  0. Áp quyết định của chủ.
     - `excluded`: dòng ra khỏi phạm vi.
     - `projectId`: thay tập ứng viên.
     - `matchLedgerIds` / `matchCashPaymentIds`: ghim khớp và dùng hết các dòng ERP đó. Nếu id đã xóa, hoặc tổng ERP khác `erpAmountSnapshot`, quyết định thành **"khớp tay đã cũ"** và dòng quay về khớp tự động.
     - `rejectLedgerIds`: cấm cặp UNC × dòng sổ đó.
  1. Gộp dòng "chỉ TT" với dòng "chỉ HĐ" cùng NCC × công trình × ngày (PT dòng 67–84).
  2. Khớp 1:1 trong công trình ứng viên, lệch 0 → 3 → 10 ngày, theo cột TT hoặc HĐ. Sau đó khớp khác công trình ±3 ngày. **Đổi:** khớp khác công trình, hoặc khớp dòng chưa rõ công trình, chỉ khi số tiền lẻ.
  3. Nhiều UNC = một dòng sổ: 2–4 UNC, ±3 ngày, tới ±35 ngày nếu tổng lẻ. Bỏ qua khi có quá 16 ứng viên.
  4. Một UNC = 2–5 dòng sổ cùng NCC × công trình, ±3 ngày.
  5. Trang Chi tiền Dự án: `bankVnd` bằng số tiền, lệch 0 → 3 → 10 ngày. Trạng thái riêng: **"Có ở Chi tiền Dự án, chưa có ở sổ công nợ NCC"**.
  6. Phần còn lại là "Chưa ghi nhận" hoặc "Sau ngày dữ liệu ERP", với mốc là ngày thanh toán mới nhất trong toàn sổ.
  7. Gợi ý: gần bằng ±2% trong ±10 ngày; tổng UNC cùng ngày ≈ tổng dòng sổ ±1%. Tìm trong các công trình ứng viên, cộng mọi công trình nếu số tiền lẻ.
  8. "ERP có, sổ không có": dòng sổ (đã gộp) chưa dùng, nằm trong `[periodFrom, periodTo]`, trừ dòng chủ đã đánh dấu `noBank`. Chỉ tính khi `bookKind = bank`.
- `lib/hop-tep-ai/bank-recon/bank-recon-explain.ts`: đổi mã kết quả thành câu tiếng Việt cụ thể. Có các mã `exact_d0`, `exact_d3`, `exact_d10`, `cross_project_odd`, `merged_tt_hd`, `many_unc_one_line`, `one_unc_many_lines`, `cash_page`, `owner_pinned`, `stale_pin`. Ví dụ: "Số tiền bằng cột HĐ của dòng sổ #123 (NCC #45, TL-SH, 12/11), lệch 2 ngày; công trình suy từ quy tắc «sông hồng»".
- Tất định: sắp đầu vào theo (ngày, dòng tệp) và (ngày, id). Không phụ thuộc thứ tự truy vấn.

**Test:** `lib/hop-tep-ai/__tests__/bank-recon-rules.test.ts`, `bank-recon-match.test.ts`. Dữ liệu tổng hợp, mỗi luật một kịch bản:
- Quy tắc: ưu tiên, hòa thì thành tập ứng viên, `not_supplier` thắng, quy tắc trỏ dự án đã xóa.
- Khớp: 1:1 theo TT và theo HĐ, gộp TT/HĐ, N:1 ±35 ngày với tổng lẻ, 1:N, trang Chi tiền Dự án, mốc dữ liệu ERP; **UNC số tròn triệu của gói 18 không khớp vào dòng của công trình khác**.
- Quyết định: ghim tay dùng hết dòng ERP; ghim cũ quay về tự động; `rejectLedgerIds` chặn cặp nhưng dòng đúng xuất hiện sau vẫn tự khớp; `noBank` ẩn dòng ở mục "ERP có…".
- Ổn định: **xáo thứ tự đầu vào cho ra cùng kết quả**; hai tệp chồng kỳ cho cùng trạng thái ở phần chồng.

**Chấp nhận:**
- Mọi test xanh. File nào quá 200 dòng thì tách theo lượt khớp.
- Trên máy chủ (script tạm, dữ liệu dev copy cổng 5434, chỉ đọc, sau khi P4 có quy tắc; hoặc nhập quy tắc vào script): số dòng tự khớp trên UNC trước mốc ERP phải ≥ 90/119. Mọi chênh lệch so với PT (94/119) phải hiện thành gợi ý, và có 0 ca tự khớp khác công trình với số chẵn triệu.

**Rủi ro:**

| Rủi ro | Khả năng × tác động | Tín hiệu | Phản ứng đã định |
|---|---|---|---|
| Khớp nhầm che mất một khoản thiếu thật. Đây là lỗi hại lòng tin nhất | Vừa × Cao | Chủ bấm "Khớp sai" (có ghi `rejectLedgerIds`); audit đếm được | Luật chẵn triệu; mỗi dòng ERP chỉ dùng một lần; khớp có cờ (lệch > 3 ngày, khác công trình, gộp/tách) xếp đầu nhóm "Đã ghi sổ". Nếu một tháng có > 2 lần "Khớp sai" thì xét siết cửa sổ 10 ngày |
| Tổ hợp nổ khi ERP dày | Thấp × Thấp | Đếm số lần chạm trần 16 ứng viên | Giữ trần; phần bị bỏ thành gợi ý |

### Phase 3 — Lưu trữ, bàn giao, dịch vụ quyết định (1,5 ngày)

**Mục tiêu:** có migration, bàn giao `bank_reconciliation` lưu bản đọc, dịch vụ ghi quyết định và quy tắc, server action chỉ cho chủ.

**Sửa:**
- `prisma/schema.prisma`: hai model mới (mục 3).
- `lib/hop-tep-ai/inbox-types.ts`:
  - thêm `bank_ledger` vào `DOC_TYPES` (`:18`) cùng nhãn "Sổ ngân hàng / sổ quỹ (phần mềm kế toán)";
  - thêm `bank_reconciliation` vào `HANDOFF_KINDS` (`:12`) cùng nhãn "Đối chiếu chi trả NCC".
  - `DocType` không có CHECK ở DB (chỉ `handoffKind` có, xem `prisma/migrations/20261201120000_hop_tep_ai/migration.sql:81`).
- `lib/hop-tep-ai/classify-schema.ts:16`: enum của AI loại `bank_ledger`, để AI không bao giờ trả loại này.
- `lib/hop-tep-ai/proposal-resolve.ts:47`: thêm trường tùy chọn `bank?: { bookKind; title }` vào `Proposal`.
- `lib/hop-tep-ai/excel-proposal.ts`: hàm `bankLedgerProposal()`; thêm `bank_ledger` vào `EXCEL_DOC_TYPES` (`:14`). `EXCEL_AI_DOC_TYPES` (`:16`) giữ nguyên.
- `lib/hop-tep-ai/inbox-confirm.ts:137–143`:
  - `bank_ledger` chỉ hợp lệ với Excel có `proposal.bank`, không chọn dự án hay đối tác;
  - định tuyến sang `handOffBankLedger`, và thêm `{ kind: "bank_reconciliation" }` vào `ConfirmOutcome`.

**Tạo mới:**
- `lib/hop-tep-ai/bank-recon/handoff-bank-ledger.ts`, theo mẫu `handoff-import.ts:59–92`:
  - ngoài khung bàn giao: `storedFileAsFile` → `checkXlsxZip` → `parseBankLedger`. Lỗi đọc hay lệch tổng ở bước này thì chưa ghi gì;
  - trong khung `withInboxHandoff` (`handoff-tx.ts:81`), `expect: ["proposed"]`: ghi `extraction`, và trả về `{ bookKind, periodFrom, periodTo, payableCount }` để vào `handoff`.
- `lib/hop-tep-ai/bank-recon/bank-recon-decisions.ts` (không phải "use server"):
  - `setBankRowDecision(bankKey, patch, sourceItemId)`: trong một transaction, thu hồi bản đang hiệu lực (`revokedAt`), chép các trường cũ rồi áp `patch`, tạo bản mới. Trùng chỉ mục unique một phần thì báo "vừa có quyết định khác — tải lại".
  - `setLedgerNoBank(ledgerIds, note)`.
  - `revokeDecision(id)`.
  - `createRule`, `deleteRule`: kiểm dự án còn hoạt động; cụm từ đã chuẩn hóa, dài 2–100 ký tự, không trùng quy tắc đang dùng.
  - Kiểm khớp tay: id phải là dòng `material`/`thanh_toan` chưa xóa, hoặc dòng `project_cash_payments` có `bankVnd > 0`. Lưu `erpAmountSnapshot`.
  - Mọi lệnh ghi là `create`/`update` một dòng, nên có audit tự động (`lib/prisma.ts:47`: chỉ 4 model bỏ audit).
- `lib/hop-tep-ai/bank-recon/bank-recon-report-data.ts`: dữ liệu cho báo cáo.
  - Đọc: `extraction` (zod), dòng thanh toán vật tư trong cửa sổ kỳ ±40 ngày, mốc ERP (ngày thanh toán lớn nhất), `project_cash_payments` có `bankVnd > 0`, tên NCC, mã dự án, quy tắc, quyết định đang hiệu lực.
  - Ngày ERP đổi qua `toBusinessDateUtc` (`lib/ledger/business-date.ts:37`).
  - Tính thêm: quyết định "mồ côi" (ngày trong snapshot nằm trong kỳ tệp nhưng vân tay không còn trong tệp) và tệp sổ ngân hàng mới hơn (`handoff.periodTo` lớn hơn tệp đang xem).
- `lib/hop-tep-ai/bank-recon/bank-recon-actions.ts` ("use server"):
  - mỗi hàm export gọi đúng một `await requireReleasedModuleRequest("hop-tep-ai", …)` rồi `requireAiOwner`, như `inbox-service.ts:138–141`;
  - trả `ActionResult` qua `runInboxAction`;
  - gọi `revalidatePath("/hop-tep-ai/[itemId]")` cho mọi mục `bank_reconciliation`.
- Migration `prisma/migrations/20261208120000_hop_tep_ai_bank_reconciliation/migration.sql` (mục 3).
- `test/risk-manifest-lib-server-actions.ts`: thêm `action("lib-hop-tep-ai-bank-recon", "lib/hop-tep-ai/bank-recon/bank-recon-actions.ts", "P1", "finance", defined("hop-tep-ai module read access plus the AI owner; writes only reconciliation rules and decisions, never ledger rows"))`.
- `test/unit/module-release-entrypoints.test.ts:219–271`: thêm các file lib mới không phải "use server" vào danh sách. Test `:151` tự phát hiện file action mới.

**Test tích hợp:** `test/integration/hop-tep-ai-bank-recon.integration.test.ts`, chạy trên Postgres tạm của riêng phiên (ví dụ tmpfs cổng 5436; không dùng 5433, không dùng 5435).
- Bàn giao: `proposed → handed_off` có `extraction` và `handoff`; hai lần xác nhận song song (`Promise.all`) chỉ bàn giao một lần; lệch tổng thì không đổi trạng thái.
- Quyết định có phiên bản: bản cũ bị thu hồi; hai lần ghi song song thì một lần bị từ chối nhờ chỉ mục unique một phần. Xóa cứng dòng sổ (như `deleteImportRun`) làm quyết định `noBank` bị cascade; xóa dự án làm `projectId` về NULL.
- Người không phải chủ bị từ chối ở mọi action. Đầu–cuối: seed dòng sổ tổng hợp cộng tệp tổng hợp thì ra đúng trạng thái mong đợi.

**Chấp nhận:** `tsc`, lint, unit, integration và `risk:verify` đều xanh. Migration chạy sạch trên DB rỗng và trên bản dev copy.

**Rủi ro:**

| Rủi ro | Khả năng × tác động | Tín hiệu | Phản ứng đã định |
|---|---|---|---|
| Migration production | Thấp × Cao | Lệnh `migrate deploy` lỗi | Chỉ thêm bảng và nới CHECK; sao lưu trước; rollback theo mục 3 |
| Vân tay trôi do kế toán sửa diễn giải cũ | Vừa × Vừa | Đếm được quyết định "mồ côi" trên báo cáo | Liệt kê kèm snapshot để chủ áp lại hoặc bỏ. Dòng đó hiện lại là "chưa quyết", không bị giấu |

### Phase 4 — Nối vào Hộp tệp AI và giao diện báo cáo (2 ngày)

**Mục tiêu:** chủ nhận diện được tệp, xác nhận, xem báo cáo theo công trình, ghi quyết định, quản lý quy tắc. Trước khi viết code, đọc `node_modules/next/dist/docs/` phần server actions và revalidate (AGENTS.md).

**Sửa:**
- `lib/hop-tep-ai/excel-detect.ts:27–45`: thêm `{ kind: "bank_ledger", bookKind }` vào `ExcelInspection`/`ExcelDetectResult`. `detectBankLedger` chạy **trước** `matchTemplates`; khi khớp thì ghi `bankLedgerProposal`.
- `lib/hop-tep-ai/classify-queue.ts:57–58`: gặp `bank_ledger` thì từ chối với câu "Tệp là sổ ngân hàng — bấm Nhận diện mẫu, không gửi cho AI".
- `lib/hop-tep-ai/inbox-service.ts:130`: thêm `"bank_ledger"` vào `DetectOutcome.result`.
- `app/(app)/hop-tep-ai/inbox-tabs.tsx:60`: thêm chữ "sổ ngân hàng — chờ xác nhận".
- `app/(app)/hop-tep-ai/[itemId]/confirm-card.tsx:51–53`: loại `bank_ledger` khỏi lựa chọn của tệp không phải Excel.
- `app/(app)/hop-tep-ai/[itemId]/page.tsx`:
  - `proposed` có `proposal.bank` thì dựng `BankLedgerConfirm` thay cho `ConfirmCard` (`:152`);
  - `handed_off` có `bank_reconciliation` thì dựng `BankReconReport` (`:163`).

**Tạo mới,** trong `app/(app)/hop-tep-ai/[itemId]/bank-recon/`:
- `bank-ledger-confirm.tsx`: client, hai nút "Mở đối chiếu" và "Giữ như văn bản khác".
- `bank-recon-report.tsx`: server component.
  - Đầu trang: loại sổ, kỳ, số dòng, "kiểm tổng khớp", mốc ERP, thời điểm tính, banner tệp mới hơn, quyết định mồ côi.
  - Tám mục theo thứ tự: (1) **Chưa ghi nhận theo công trình**, nhóm theo dự án, tập ứng viên hoặc "chưa rõ", có tổng tiền, mỗi dòng có lý do và gợi ý; (2) Có ở Chi tiền Dự án, chưa có ở sổ công nợ NCC; (3) Sau ngày dữ liệu ERP; (4) Cần phân loại.
  - Tiếp theo: (5) Đã ghi sổ, thu gọn, khớp có cờ xếp đầu, có NCC ERP và lời giải thích; (6) ERP có, sổ ngân hàng không có, chỉ với sổ ngân hàng; (7) Đã loại và quyết định; (8) Cách đọc.
- `bank-recon-row-actions.tsx`: client, các nút "Không phải trả NCC", "Chọn công trình", "Khớp tay…", "Khớp sai", "Ghim", "Bỏ quyết định", "Không qua ngân hàng".
  - Khớp tay chọn trong tối đa 8 dòng ERP ứng viên (±40 ngày, theo độ lệch số tiền) do server tính, và hiện "chênh X".
- `bank-recon-rules-panel.tsx`: client. Danh sách quy tắc với số dòng khớp trong tệp này; form thêm (cụm từ, dự án hoặc "không phải trả NCC", ưu tiên Thường/Cao/Rất cao); xóa. Nút "Tạo quy tắc từ cụm từ…" trên dòng chưa rõ công trình điền sẵn cụm từ được bôi chọn.

**Tài liệu:**
- `docs/user-guide/hop-tep-ai.md`: thêm §4f "Sổ ngân hàng — đối chiếu chi trả NCC". Nội dung: quy trình hằng tháng, ý nghĩa từng trạng thái, cách tạo quy tắc lần đầu, quyết định được nhớ qua các tệp. Sửa bảng §4a và câu ở §5 (bỏ tệp không xóa quyết định).
- `docs/system-architecture.md`: một đoạn ngắn.
- `docs/project-changelog.md`.

**Test:**
- Unit: `excel-signature.test.ts` thêm hai chiều độc quyền. Fixture sổ ngân hàng thì `matchTemplates` trả `[]`; fixture các mẫu import thì `detectBankLedger` trả null.
- Unit: `excel-proposal`/confirm schema nhận `bank_ledger` chỉ khi có `proposal.bank`.
- Integration: `hop-tep-ai-excel.integration.test.ts` thêm ca nhận diện ra `proposed` với `bank_ledger`; "Cho AI đọc" bị từ chối.
- Kiểm tay trên VIETPC dev 3003 với dev copy 5434:
  - tạo khoảng 10 quy tắc, mất ≤ 15 phút;
  - so số liệu với lần chạy một lần;
  - tải lại tệp đổi tên và tải tệp chồng kỳ: 0 dòng đã quyết hiện lại;
  - tài khoản nhân viên chỉ thấy trạng thái;
  - `next build` ngoài OneDrive.

**Chấp nhận:**
- Có đủ 8 mục báo cáo.
- Trang mở dưới 2 giây với tệp 1.500 dòng.
- Mọi nút quyết định có hiệu lực ngay lần tải sau và có dòng audit.
- Không có lệnh ghi nào vào `ledger_transactions`.

**Rủi ro:**

| Rủi ro | Khả năng × tác động | Tín hiệu | Phản ứng đã định |
|---|---|---|---|
| Nhân viên thấy báo cáo | Thấp × Cao | Test trang theo vai trò | Nhánh báo cáo chỉ nằm trong `OwnerBody`; action kiểm `requireAiOwner` |
| Trang quá dày | Vừa × Thấp | Chủ phàn nàn | Các mục 4, 5, 7, 8 thu gọn mặc định |

### Phase 5 (TÙY CHỌN, NGOÀI YÊU CẦU) — Ghi dòng thanh toán từ dòng "Chưa ghi nhận" (1 ngày)

Chỉ làm khi chủ đồng ý ở bước kiểm định.
- Trên dòng chưa ghi nhận, chủ chọn NCC. Công trình lấy theo suy luận hoặc chủ chọn; chủ thể lấy theo dự án.
- Server dùng cùng các kiểm tra của `createMaterialTransaction` (`lib/cong-no-vt/material-ledger-service.ts:91`): quyền `cong-no-vt` mức `create`, khóa kỳ, `overrideLocked` cho admin, `refreezeSignedPeriodsFrom`.
- **Trong cùng transaction**, ghi quyết định `matchLedgerIds = [id mới]` cho vân tay đó. Chỉ mục unique một phần làm thao tác idempotent: bấm hai lần chỉ tạo một dòng.
- Ghi chú dòng sổ: "UNC dd/mm — Hộp tệp AI #id".
- Không chạy trong `withInboxHandoff`, vì mục đã `handed_off`.
- Manifest nâng lên P0 nếu cho ghi hàng loạt.

## 3. Thay đổi dữ liệu và migration

Migration `20261208120000_hop_tep_ai_bank_reconciliation`, chỉ có thay đổi thêm (additive):

1. `ai_inbox_files_handoff_kind_check`: bỏ rồi dựng lại, thêm `'bank_reconciliation'`. Mẫu theo `20261203120000_hop_tep_ai_price_quotes`.
2. `bank_recon_rules`
   - Cột: `id`, `phrase text`, `outcome text`, `projectIds jsonb default '[]'`, `priority int default 1`, `note text`, `createdAt`, `updatedAt`, `deletedAt`.
   - CHECK: `outcome IN ('project','not_supplier')`; `char_length(phrase) BETWEEN 2 AND 100`; `priority BETWEEN 1 AND 3`; `jsonb_typeof(projectIds) = 'array'`; `outcome = 'project'` tương đương với độ dài mảng từ 1 đến 5.
   - Unique `(phrase) WHERE "deletedAt" IS NULL`.
3. `bank_recon_decisions`
   - Khóa dòng: `id`, `bankKey char(64) NULL`, `ledgerTransactionId int NULL` (FK `ledger_transactions` ON DELETE CASCADE).
   - Quyết định: `excluded bool default false`, `projectId int NULL` (FK `projects` ON DELETE SET NULL), `matchLedgerIds jsonb`, `matchCashPaymentIds jsonb`, `rejectLedgerIds jsonb`, `noBank bool default false`.
   - Snapshot, nguồn, thời điểm: `erpAmountSnapshot numeric(18,2)`, `bankSnapshot jsonb` (ngày, TK, số tiền, diễn giải), `note text`, `sourceItemId int NULL` (FK `ai_inbox_files` ON DELETE SET NULL), `createdAt`, `revokedAt`.
   - CHECK: `num_nonnulls("bankKey","ledgerTransactionId") = 1`; `bankKey ~ '^[0-9a-f]{64}$'`; `noBank` chỉ đi với `ledgerTransactionId`; ba cột json là mảng; `note` ≤ 200 ký tự.
   - Hai unique một phần: `("bankKey") WHERE "revokedAt" IS NULL AND "bankKey" IS NOT NULL` và `("ledgerTransactionId") WHERE "revokedAt" IS NULL AND "ledgerTransactionId" IS NOT NULL`.
   - Dùng jsonb chứ không dùng `Int[]` vì schema hiện chưa dùng mảng Postgres ở đâu; phần ghi kiểm bằng zod.

**Sao lưu và rollback:**
- Trước khi deploy, `pg_dump` `ngoquyen-bansao-pg` theo quy trình phát hành có sao lưu.
- Rollback code: image trước vẫn chạy được, vì CHECK đã nới và bảng thừa đều vô hại.
- Rollback DB (ghi ở đầu migration): `DROP TABLE` hai bảng mới. Dựng lại CHECK cũ chỉ khi chưa có dòng nào mang `bank_reconciliation`; nếu có thì bỏ các mục đó trước, hoặc để CHECK nới như cũ.
- `bankSnapshot` cho phép tính lại vân tay nếu sau này phải đổi cách chuẩn hóa (`v2`), nên không mất quyết định.

**Tương thích ngược:**
- Không đổi luồng hiện có.
- AI không thể trả `bank_ledger`.
- Mẫu import cũ có test độc quyền hai chiều.
- Tệp đã bàn giao trước đây không bị ảnh hưởng.

## 4. Giả định chịu lực và khi nào thiết kế hết đúng

1. **Khoản trả NCC = dòng Chi có TK đối ứng `331xx`, trừ `3331x`.**
   - Hết đúng khi kế toán trả NCC qua tài khoản khác.
   - Tín hiệu: đầu báo cáo hiện số dòng 331 theo tháng; tháng nào tụt hẳn thì chủ nhận ra.
   - Khoản NCC hoàn (Thu 331) nằm ngoài phạm vi.
2. **Diễn giải nhắc tên công trình theo cách viết ổn định.**
   - Hết đúng khi kế toán thôi ghi công trình.
   - Khi đó dòng dồn vào "chưa rõ công trình", hiện ra chứ không bị giấu; số chẵn triệu không còn tự khớp, nên việc tay tăng.
3. **Danh tính một dòng (ngày, TK, số tiền, diễn giải) ổn định giữa các lần xuất.**
   - Kế toán sửa dòng cũ thì quyết định thành mồ côi; tín hiệu và phản ứng như P3.
   - Xuất cắt giữa ngày vẫn ổn, vì có thứ tự `k`.
4. **Bố cục cột có tên và dòng "tổng phát sinh" để kiểm tổng.**
   - Đổi bố cục thì bàn giao bị từ chối, không bao giờ ra báo cáo sai im lặng.
5. **Sổ công nợ vật tư (`thanh_toan`) là nơi ghi khoản trả NCC.**
   - Đổi tên mã dự án ở production không ảnh hưởng, vì quy tắc và quyết định giữ `projectId`.
   - Dự án bị xóa thì quy tắc được đánh cờ và bị bỏ qua.
6. **Mốc "Sau ngày dữ liệu ERP" tính chung toàn sổ** (như PT). Nếu một đội nhập trễ hàng tháng, UNC của công trình đó vẫn hiện là "Chưa ghi nhận". Đó là đúng sự thật, dù gây ồn.
7. **Khối lượng:** ≤ khoảng 5.000 dòng mỗi tệp và ≤ khoảng 2.000 dòng thanh toán trong cửa sổ. Vượt mức đó thì trần tổ hợp làm giảm tự khớp; phần bị giảm hiện thành gợi ý.
8. **Một chủ duy nhất ra quyết định.** Ghi song song đã được chặn bằng unique một phần, nhưng không có quy trình duyệt nhiều người.

## 5. Ước lượng

| Phase | Công |
|---|---|
| P1 Đọc sổ TCVN3, bố cục, vân tay | 0,5 ngày |
| P2 Bộ khớp thuần và giải thích | 1,5 ngày |
| P3 Migration, bàn giao, dịch vụ quyết định, action | 1,5 ngày |
| P4 Nối Hộp tệp AI, giao diện, tài liệu, kiểm tay | 2 ngày |
| **Tổng phạm vi yêu cầu** | **5,5 ngày** |
| P5 tùy chọn: ghi dòng thanh toán | +1 ngày |

**Thành công đo được:**
- Tệp thật đọc đủ 1.146 dòng và kiểm tổng khớp.
- Tự khớp ≥ 90/119, với 0 ca khớp chẵn triệu khác công trình.
- Tải lại hoặc tải chồng kỳ: 0 dòng đã quyết phải phân xử lại.
- Đội nhập một khoản còn thiếu thì lần mở sau dòng đó thành "Đã ghi sổ" mà không ai phải làm gì thêm.
- Không có lệnh ghi nào vào sổ công nợ trong phạm vi yêu cầu.

## 6. Câu hỏi mở cho chủ

1. Mỗi tháng anh xuất sổ **từ đầu năm** (chồng kỳ) hay **chỉ tháng đó**? Thiết kế chạy được cả hai; câu trả lời chỉ đổi cách đọc mục "ERP có, sổ không có".
2. UNC chỉ có ở trang **Chi tiền Dự án**, chưa vào sổ công nợ NCC: tính là "chưa ghi nhận" (đề xuất hiện màu vàng riêng) hay "đã ghi nhận"?
3. Gói thầu chưa có dự án trong ERP (ví dụ gói 01 phá dỡ): để ở "chưa rõ công trình", hay anh sẽ tạo dự án để theo dõi công nợ?
4. Ngoài anh, có ai (ví dụ kế toán) cần xem báo cáo này không? Hiện chỉ tài khoản chủ của Hộp tệp AI thấy.
5. Anh có muốn làm Phase 5 (ghi dòng thanh toán từ dòng chưa ghi nhận, sau khi chọn NCC) không? Phase này ngoài yêu cầu ban đầu.

Ví dụ thứ tự ưu tiên quy tắc (chỉ minh họa, chủ tự tạo trên giao diện): "trại chuối" → TC (Thường); "nhà lớp học" → MNTC-GD1 (Cao); "hiệu bộ" → MNTC-GĐ2 (Rất cao). "tiên thanh" → TL-VU + TL-SH (Thường); "sông hồng" → TL-SH (Cao); "việt úc" → TL-VU (Cao). "tiền điện" → không phải trả NCC. Diễn giải có cả "hiệu bộ" lẫn "trường MN Trại Chuối" ra MNTC-GĐ2; diễn giải gói 18 có cả "sông hồng" lẫn "việt úc" ra hai ứng viên, đúng như PT.
