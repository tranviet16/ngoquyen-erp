---
title: "Phase 3: Migration, nhận diện, bàn giao, dịch vụ quy tắc"
status: done
effort: 2d
---

# Phase 3: Migration, nhận diện, bàn giao, dịch vụ quy tắc

## Tổng quan

Nối phase 1–2 vào Hộp tệp AI: nút "Nhận diện mẫu Excel" có sẵn nhận ra sổ ngân hàng; chủ bàn giao một lần (lưu dòng đã đọc, có giới hạn); chủ đọc lại tệp được khi bộ đọc được sửa; tầng dữ liệu dựng báo cáo; chủ quản lý quy tắc với bước xem trước được server kiểm. Mọi đường khác (AI đọc, xác nhận thành loại khác) bị chặn với tệp sổ ngân hàng.

Ngữ cảnh: `lib/hop-tep-ai/handoff-tx.ts` (`withInboxHandoff` :81, `lockInboxRow`, `HANDOFF_AUDIT_SELECT` :49–53), `lib/hop-tep-ai/handoff-import.ts:59–92` (đọc tệp ngoài khung, `checkXlsxZip` :71), `lib/hop-tep-ai/classify-queue.ts:55–78`, `lib/hop-tep-ai/inbox-store.ts:47` (claim) và :112–131 (`discardInboxItem`), `lib/hop-tep-ai/inbox-confirm.ts:29,40,132–173`, `lib/hop-tep-ai/excel-detect.ts:33,63`, `lib/hop-tep-ai/candidates.ts:3,16` (`ACTIVE_PROJECT` = `status = active`), `lib/audit-record-id.ts:14–21`, `lib/prisma.ts:16` (ghi lồng nhau bỏ qua audit), `prisma/migrations/20261203120000_hop_tep_ai_price_quotes/migration.sql`, `test/risk-manifest-lib-server-actions.ts:54`, `test/unit/module-release-entrypoints.test.ts:219–271`. Mẫu ràng buộc ghi với xem trước: PR #73 (commit `4b43960`).

## Yêu cầu

- Migration chỉ thêm (additive); sao lưu production trước khi chạy.
- `bank_ledger` chỉ sinh ra từ chữ ký; AI không trả được và **không bao giờ đọc được** tệp trông như sổ ngân hàng, kể cả khi chưa nhận diện. [RT#3]
- Xác nhận thành loại khác bị từ chối, với mọi loại tệp. [RT#8]
- Bàn giao không ghi dòng nghiệp vụ nào; hai lần bàn giao song song chỉ một lần thành công; dữ liệu lưu có trần và không bị chép nguyên vào audit. [RT#4]
- Dự án `completed`/`paused` vẫn dùng được trong quy tắc; chỉ dự án xóa mềm bị loại. [RT#6]
- Mọi server action kiểm module đã phát hành và kiểm chủ (`requireAiOwner`).

## Tệp

**Migration** `prisma/migrations/<timestamp sau migration mới nhất>_hop_tep_ai_bank_reconciliation/migration.sql` và model trong `prisma/schema.prisma`:
1. Bỏ rồi dựng lại `ai_inbox_files_handoff_kind_check`, thêm `'bank_reconciliation'` (đúng mẫu migration 20261203120000).
2. Bảng `bank_description_rules` [RT#5]: `id`, `position int`, `anyPhrases jsonb`, `allPhrases jsonb default '[]'`, `excludePhrases jsonb default '[]'`, `outcome text`, `label text null`, `note text null`, `createdById text null`, `createdAt`, `updatedAt`, `deletedAt`.
   - CHECK: `outcome IN ('project','out_of_scope')`; ba cột cụm từ là mảng (`jsonb_typeof = 'array'`), `anyPhrases` có 1–5 phần tử, hai cột kia ≤ 3; `char_length(label) <= 60`; `char_length(note) <= 200`. Độ dài từng cụm (2–60; ≥ 4 với `out_of_scope`) kiểm bằng zod ở service.
   - Chỉ mục `(position, id) WHERE "deletedAt" IS NULL`.
3. Bảng `bank_description_rule_projects`: `ruleId` (FK → `bank_description_rules` ON DELETE CASCADE), `projectId` (FK → `projects` ON DELETE CASCADE), `related boolean default false`; khóa chính `(ruleId, projectId)`.
4. Đầu tệp ghi rollback từng bước: `DROP TABLE` hai bảng; muốn dựng lại CHECK cũ thì trước hết `UPDATE ai_inbox_files SET status = 'discarded', "handoffKind" = 'summary_only' … WHERE "handoffKind" = 'bank_reconciliation'` (đã sao lưu), rồi dựng CHECK cũ. [RT#9]

**Sửa**

| Tệp | Thay đổi |
|---|---|
| `lib/hop-tep-ai/inbox-types.ts` | `HANDOFF_KINDS` (:12) thêm `bank_reconciliation`, nhãn "Đối chiếu chi NCC"; `DOC_TYPES` (:18) thêm `bank_ledger`, nhãn "Sổ ngân hàng (phần mềm kế toán)". Sửa mọi `Record<DocType…>` / `Record<HandoffKind…>` theo `tsc`, không ép kiểu |
| `lib/hop-tep-ai/classify-schema.ts` | Enum `docType` gửi AI (:16) loại `bank_ledger`. Thêm unit test mới khẳng định enum gửi CLI không chứa `bank_ledger` |
| `lib/hop-tep-ai/proposal-resolve.ts` | `Proposal` (:47) thêm trường tùy chọn `bankLedger?: { bookKind; encoding; title }` |
| `lib/hop-tep-ai/excel-proposal.ts` | `bankLedgerProposal(layout)` dựa trên `baseProposal` (:18). Không thêm `bank_ledger` vào `EXCEL_DOC_TYPES` (:14) hay `EXCEL_AI_DOC_TYPES` (:16) |
| `lib/hop-tep-ai/excel-detect.ts` | `ExcelInspection` / `ExcelDetectResult` thêm kind `bank_ledger` (không mang `workbook`) và `bank_ledger_unreadable` (tiêu đề dòng 2 giống sổ ngân hàng hoặc sổ chi tiết TK, nhưng thiếu cột). `inspectExcel` (:33) chạy kiểm này **trước** `matchTemplates`; `detectExcelTemplate` (:63) ghi `bankLedgerProposal`, hoặc `readError` "Giống sổ kế toán nhưng thiếu cột …" [RT#3] |
| `lib/hop-tep-ai/classify-queue.ts` | Trong `classifyDocument` (:55–60), ngay sau `inspectExcel` và **trước** claim/`workbookToCsv`: `bank_ledger` hoặc `bank_ledger_unreadable` thì ném "Tệp là sổ kế toán — bấm Nhận diện mẫu, không gửi cho AI" [RT#3] |
| `lib/hop-tep-ai/inbox-confirm.ts` | `CONFIRMABLE` (:29) loại `bank_ledger`, nên zod (:40) từ chối payload `bank_ledger` cho mọi loại tệp; `confirmItem` (:132) từ chối khi `proposal.docType = bank_ledger` (đường duy nhất là action ở dưới) [RT#8] |
| `lib/hop-tep-ai/inbox-service.ts` | `DetectOutcome.result` (:130) thêm `"bank_ledger"` và `"bank_ledger_unreadable"` |
| `lib/hop-tep-ai/inbox-store.ts` | `discardInboxItem` (:112–131): tệp mang `handoffKind = bank_reconciliation` thì cùng lệnh compare-and-set đặt `extraction = NULL` (bản đọc chứa dòng tiền công ty) [RT#9] |
| `lib/audit-record-id.ts` | `NON_ID_PRIMARY_KEYS` thêm `BankDescriptionRuleProject: ["ruleId", "projectId"]`, cập nhật `lib/__tests__/audit-record-id.test.ts` [RT#11] |

Không sửa `handoffHref` (`inbox-queries.ts:58`): nhánh mặc định :69 đã trả về chính trang tệp. [RT#8]

**Tạo mới** (thư mục `lib/hop-tep-ai/bank-reconcile/`)
- `handoff-bank-ledger.ts` (`server-only`):
  - `readStoredBankLedger(row)`: ngoài transaction, đọc tệp đã lưu → `checkXlsxZip` → `detectBankLedger` → `parseBankLedger`. Lỗi khi: tổng hoặc số dư lệch (thông báo nêu số khai báo, số đọc được và tối đa 10 dòng `skipped`), `residueRows` quá 5% dòng, vượt trần, hoặc JSON bản đọc vượt 2 MB. Chưa ghi gì. [RT#1, RT#4, RT#9]
  - `handOffBankLedger(itemId, ownerId)`: `readStoredBankLedger`, rồi `withInboxHandoff({ expect: ["proposed"], kind: "bank_reconciliation", confirmed: { docType: "bank_ledger" } })`; trong khung, ghi `extraction` bằng `update` **có** `select: HANDOFF_AUDIT_SELECT` để audit không chép bản đọc; trả `{ bookKind, periodFrom, periodTo, payableCount, parserVersion }` vào `handoff`. [RT#4]
  - `rereadBankLedger(itemId, ownerId)` [RT#9]: dùng khi bộ đọc được sửa hoặc schema bản đọc đổi. `readStoredBankLedger` ngoài khung; trong transaction: `lockInboxRow`, kiểm `status = handed_off` và `handoffKind = bank_reconciliation`, thay `extraction` và các trường kỳ trong `handoff` (giữ `kind`), cùng `select` như trên; ghi audit `reread`.
- `rule-service.ts` (`server-only`):
  - `listRules()`, `listRuleProjects()` (dự án chưa xóa mềm, **mọi** `status`, kèm nhãn trạng thái; không dùng `ACTIVE_PROJECT`). [RT#6]
  - `previewRule(input)`: chạy quy tắc mới trên **mọi** tệp `bank_reconciliation` còn `handed_off`, trả số dòng và tổng tiền bị bắt theo từng tệp và nhóm trạng thái trước → sau, cùng một `previewToken` (băm của quy tắc đã chuẩn hóa và các con số). [RT#15]
  - `createRule(input, previewToken, ownerId)`: tính lại xem trước; token khác thì từ chối "Số liệu đã đổi — xem trước lại". Ghi quy tắc và các dòng dự án trong **một** `$transaction`, mỗi dòng một lệnh `create` riêng (không ghi lồng nhau, để có audit). [RT#11, RT#15]
  - `moveRule(id, direction)`: đổi `position` với quy tắc kề trong một transaction. `deleteRule(id)`: xóa mềm.
  - Kiểm: mỗi cụm đã chuẩn hóa dài 2–60 (≥ 4 với `out_of_scope`); quy tắc `project` có 1–5 dự án chưa xóa mềm, ít nhất một dự án không `related`; quy tắc `out_of_scope` không có dự án và có nhãn. Khi đọc, quy tắc `project` không còn dự án nào bị bỏ qua. [RT#11, RT#15]
- `reconcile-data.ts` (`server-only`): `getBankReconcileReport(itemId)`.
  - Chỉ nhận tệp `handed_off` có `handoffKind = bank_reconciliation`; `extraction` không qua zod hoặc khác `parserVersion` hiện tại thì trả `{ error, canReread: true }`.
  - Nạp chỉ đọc: `ledger_transactions` (`ledgerType = material`, `transactionType = thanh_toan`, `deletedAt IS NULL`, ngày trong [đầu kỳ − 40 ngày, cuối kỳ + 40 ngày]); `project_cash_payments` có `date` và (`bankVnd > 0` hoặc `cashVnd > 0`), chưa xóa, cùng cửa sổ; dự án (kể cả `completed`/`paused`), NCC và Chủ thể **kể cả đã xóa mềm** để luôn có tên (gắn nhãn "đã xóa"); quy tắc đang hoạt động. [RT#6]
  - `cutoff` = ngày thanh toán vật tư lớn nhất **≤ hôm nay** (ngày nghiệp vụ, trên toàn sổ, không chỉ trong cửa sổ); kèm ngày nhập gần nhất theo từng công trình để hiển thị. [RT#10]
  - `period` = ngày nhỏ nhất và lớn nhất của các dòng dữ liệu trong bản đọc; `reverseEnabled = bookKind === "bank_all"`. [RT#2]
  - Chạy hàm thuần của phase 2, gắn tên, trả view model, cùng thời điểm sửa quy tắc gần nhất. [RT#15]
  - Cờ "đã có tệp sổ ngân hàng mới hơn": tồn tại tệp khác `status = handed_off`, `handoffKind = bank_reconciliation`, cùng `bookKind` trong `handoff`, có `periodFrom ≤` và `periodTo >` của tệp đang xem. Đọc từ `handoff`, không đọc `extraction` của tệp khác. [RT#4, RT#9]
- `bank-reconcile-actions.ts` (`"use server"`): `openBankReconciliation(itemId)`, `rereadBankLedgerAction`, `previewBankRule`, `createBankRule`, `moveBankRule`, `deleteBankRule`. Mỗi hàm gọi đúng một `await requireReleasedModuleRequest("hop-tep-ai", …)` rồi `requireAiOwner`, trả `ActionResult`, rồi `revalidatePath` trang tệp — theo khuôn `inbox-service.ts:138–141`.
- Đăng ký hợp đồng phát hành:
  - `test/risk-manifest-lib-server-actions.ts`: thêm mục cho `lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions.ts` (mức P1, mô tả: quyền đọc module hop-tep-ai và chủ AI; chỉ ghi quy tắc diễn giải, bản đọc và bàn giao của Hộp tệp AI, không ghi sổ).
  - `test/unit/module-release-entrypoints.test.ts`: thêm các tệp lib mới không phải "use server" vào danh sách (:219–271).

## Các bước

1. Viết migration và model; chạy `prisma migrate dev` trên Postgres tạm của phiên; kiểm `migrate deploy` sạch trên DB rỗng và trên bản dev copy (5434).
2. Sửa hằng số và kiểu (`inbox-types`, `classify-schema`, `proposal-resolve`, `excel-proposal`, `inbox-confirm` `CONFIRMABLE`), sửa theo `tsc`.
3. Nối nhận diện (`excel-detect`, `inbox-service`), chặn đường AI (`classify-queue`), chặn đường xác nhận (`inbox-confirm`), xóa bản đọc khi bỏ tệp (`inbox-store`), đăng ký khóa audit.
4. Viết `handoff-bank-ledger`, `rule-service`, `reconcile-data`, rồi action và đăng ký hợp đồng phát hành.
5. Tệp sổ ngân hàng đã tải trước bản này (đang `uploaded` kèm `EXCEL_NO_TEMPLATE`): tick ở danh sách và bấm "Nhận diện mẫu Excel" lại (nút trên trang tệp bị ẩn khi có `readError`, `page.tsx:207`). Tệp đã thành "văn bản khác": bỏ và tải lại. Không viết migration dữ liệu.

## Test

`test/integration/hop-tep-ai-bank-reconcile.integration.test.ts`, dùng `test/helpers/hop-tep-ai-world.ts`, trên Postgres tạm của riêng phiên (tmpfs, ví dụ 5436; không dùng 5433 hay 5435). Fixture tổng hợp từ phase 1.
- Chặn AI [RT#3]: tệp sổ ngân hàng còn `uploaded` (chưa nhận diện, và có `EXCEL_NO_TEMPLATE`) → "Cho AI đọc" bị từ chối, không có việc trong spool, `readAttempts` không đổi; tệp chỉ khớp tiêu đề mà thiếu cột cũng bị chặn.
- Nhận diện: "Nhận diện mẫu" → `proposed` với `bank_ledger`; tệp mang `EXCEL_NO_TEMPLATE` nhận diện lại được.
- Xác nhận [RT#8]: `confirmInboxItem` từ chối tệp `bank_ledger` với mọi `docType`; một PDF xác nhận với `docType: "bank_ledger"` bị zod từ chối.
- Bàn giao: `proposed → handed_off`, `extraction` qua zod, `handoff` có kỳ; `Promise.all` hai lần → đúng một lần thành công, lần kia gặp `HANDOFF_STALE`; tệp tổng hoặc số dư lệch → giữ `proposed`, không ghi gì, thông báo có số liệu; dòng audit của lệnh ghi `extraction` không chứa `payables` [RT#4].
- Đọc lại [RT#9]: sau khi đổi `parserVersion`, báo cáo trả `canReread`; `rereadBankLedger` thay bản đọc, ghi audit `reread`; tệp không phải `bank_reconciliation` bị từ chối.
- Bỏ tệp [RT#9]: tệp `bank_reconciliation` bị bỏ có `extraction = NULL` và không còn làm hiện cờ "tệp mới hơn" ở tệp khác.
- Báo cáo: seed dòng `thanh_toan` của `NCC #1`/`NCC #2` (có cặp TT-riêng/HĐ-riêng) và một dòng Chi tiền Dự án → đủ các trạng thái và một dòng chiều ngược; tên NCC đúng; dự án `completed` vẫn khớp; NCC xóa mềm vẫn có tên [RT#6]; một dòng thanh toán ghi ngày tương lai không đổi `cutoff` [RT#10].
- Quy tắc [RT#11, RT#15]: xem trước rồi tạo; token cũ bị từ chối; gọi tạo không qua xem trước bị từ chối; cụm `out_of_scope` 3 ký tự bị từ chối; dự án xóa mềm bị từ chối, dự án `completed` được nhận; mỗi dòng `bank_description_rule_projects` có audit với `recordId` `ruleId:projectId`; lỗi giữa chừng không để lại quy tắc thiếu dự án; đổi thứ tự; xóa mềm.
- Quyền: người không phải chủ bị từ chối ở mọi action.
- Bất biến: số dòng `ledger_transactions` và `project_cash_payments` không đổi sau khi nhận diện, bàn giao, đọc lại, dựng báo cáo.

## Tiêu chí hoàn thành

- [x] `tsc`, lint, unit, integration, `risk:verify` xanh.
- [x] Migration chạy sạch trên DB rỗng và trên dev copy; enum gửi AI không chứa `bank_ledger`.

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Thêm `DocType` / `HandoffKind` làm vỡ `Record<…>` hay switch không đủ nhánh | `tsc` báo lỗi | Sửa từng chỗ theo `tsc`; không ép kiểu. Ba chỗ `tsc` không bắt (đã liệt kê: `inbox-confirm.ts:29`, `inbox-tabs.tsx:60`, `page.tsx:169`) xử lý theo bảng trên và phase 4 |
| Migration production lỗi | `migrate deploy` báo lỗi | Chỉ thêm bảng và nới CHECK; sao lưu trước; rollback theo đầu tệp migration |
| Đọc tệp chặn tiến trình Node | Mở đối chiếu quá 2 giây với tệp thật | Trần `!ref` và duyệt ô thật (phase 1); đọc tệp nằm ngoài transaction |
