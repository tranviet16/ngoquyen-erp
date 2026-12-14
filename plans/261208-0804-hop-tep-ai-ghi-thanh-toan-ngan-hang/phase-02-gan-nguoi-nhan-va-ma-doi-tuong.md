---
title: "Phase 2: Bảng gán người nhận và mã đối tượng"
status: completed
effort: 1.5d
---

# Phase 2: Bảng gán người nhận và mã đối tượng

## Tổng quan

Người nhận ("Ông bà") là chữ tự do của kế toán, không phải id NCC; mã đối tượng nửa là cấp công trình, nửa là cấp NCC. Phase này thêm hai bảng gán do chủ giữ, dịch vụ đọc / ghi có audit, và khu "Gán người nhận" trên trang báo cáo. Chỉ gán đã lưu mới có hiệu lực; trùng tên NCC chỉ chọn sẵn trong ô gán. Phase 3 đưa gán vào bộ khớp.

Ngữ cảnh:
- Khuôn dịch vụ có khóa và audit: `lib/hop-tep-ai/bank-reconcile/rule-service.ts` (advisory lock `hashtext('hop-tep-ai:bank-description-rules')` :35, ghi từng dòng bằng `create` :168–177, `withUserContext` :162, zod kiểm đầu vào).
- Khuôn action: `lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions.ts` (`requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" })` → `requireAiOwner`, `runInboxAction`, `revalidatePath` trang tệp).
- Migration mẫu: `prisma/migrations/20261207120000_hop_tep_ai_bank_reconciliation/migration.sql` (rollback ghi ở đầu tệp).
- Audit tự động cho `create` / `update` một dòng, kể cả giá trị cũ → mới: `lib/prisma.ts:175–205`.
- Danh mục NCC: model `Supplier` (`name`, `taxCode` `schema.prisma:246`, `deletedAt`); dự án: `loadProjects` (`reconcile-erp-source.ts:53`, mọi trạng thái, đánh dấu xóa mềm).
- UI hiện có: `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-rule-panel.tsx`, `bank-rule-form.tsx`.

## Yêu cầu

- Migration chỉ thêm; sao lưu production trước khi chạy (phase 4).
- Một người nhận (sau chuẩn hóa) có tối đa một gán còn sống; một mã có tối đa một gán còn sống.
- Gán người nhận chỉ trỏ tới NCC đã có (chưa xóa mềm) hoặc "không phải NCC". Không tạo NCC trên báo cáo.
- **Không tự áp theo tên.** Người nhận trùng tên NCC chính xác (sau chuẩn hóa, và duy nhất) chỉ được **chọn sẵn** trong ô gán; có hiệu lực khi chủ bấm lưu. Tệp có thể do nhân viên tải lên và đã bị sửa cột "Ông bà", nên NCC chỉ đến từ gán chủ đã lưu. [RT#7]
- Ô chọn NCC có tìm kiếm theo tên; không có gợi ý mờ. [RT#15]
- Sửa gán là `update` tại chỗ (audit ghi cũ → mới); xóa là xóa mềm. Sửa gán không đụng dòng sổ đã ghi. [RT#15]
- Chỉ chủ AI dùng được action; người khác bị từ chối.

## Tệp

**Migration** `prisma/migrations/<timestamp sau 20261207120000>_hop_tep_ai_bank_payee_mappings/migration.sql` và model trong `prisma/schema.prisma`:
1. Bảng `bank_payee_mappings`: `id`, `payeeKey text` (tên đã chuẩn hóa), `payeeLabel text` (cách viết lần đầu gặp, để hiện), `outcome text`, `supplierId int null` (FK → `suppliers`, ON DELETE RESTRICT), `note text null`, `createdById text null`, `createdAt`, `updatedAt`, `deletedAt`.
   - CHECK: `outcome IN ('supplier','not_supplier')`; `(outcome = 'supplier') = ("supplierId" IS NOT NULL)`; `char_length("payeeKey") BETWEEN 1 AND 120`; `char_length(note) <= 200`.
   - Unique một phần `("payeeKey") WHERE "deletedAt" IS NULL`.
2. Bảng `bank_object_code_mappings`: `id`, `code text` (mã đã chuẩn hóa), `outcome text`, `projectId int null` (FK → `projects`, ON DELETE RESTRICT), `note`, `createdById`, `createdAt`, `updatedAt`, `deletedAt`.
   - CHECK: `outcome IN ('project','no_project')`; `(outcome = 'project') = ("projectId" IS NOT NULL)`; `char_length(code) BETWEEN 1 AND 60`.
   - Unique một phần `(code) WHERE "deletedAt" IS NULL`.
3. Đầu tệp ghi rollback: `DROP TABLE` hai bảng (ở đợt 1 không bảng nào tham chiếu tới chúng; sau đợt 2, `bank_payment_links.payeeMappingId` tham chiếu `bank_payee_mappings` — xem phase 5).

**Tạo mới** (thư mục `lib/hop-tep-ai/bank-reconcile/`)
- `payee-normalize.ts` (thuần): `payeeKeyOf(text)` = NFC, gộp khoảng trắng, bỏ dấu câu ở hai đầu, chữ thường, **giữ dấu tiếng Việt** (cùng cách quy tắc diễn giải giữ dấu). `objectCodeOf(text)` = bỏ khoảng trắng, chữ hoa. `exactSupplierOf(payeeKey, suppliers)` → id NCC khi đúng một NCC chưa xóa có tên chuẩn hóa trùng, ngược lại null. Khóa UNC (phase 5) không gọi các hàm này; đổi cách chuẩn hóa ở đây không được làm đổi khóa.
- `mapping-service.ts` (`server-only`):
  - `loadMappings()`: hai bảng còn sống, kèm tên NCC / dự án (kể cả đã xóa mềm, gắn nhãn).
  - `resolveParties(read, mappings) → Map<row, PayableParty>` (thuần, nhận dữ liệu đã nạp): `supplierId` + `payeeMappingId` (từ gán đã lưu), `notSupplier`, `codeProjectId`, `codeNoProject`, `codeMapped`. Dùng chung cho báo cáo, xem trước quy tắc, kế hoạch ghi (phase 3).
  - `savePayeeMappings(entries, ownerId)` và `saveObjectCodeMappings(entries, ownerId)`: nhận nhiều dòng một lần (≤ 100); zod kiểm; `withUserContext(ownerId)`; một `$transaction` giữ advisory lock `hashtext('hop-tep-ai:bank-mappings')`; gán đã có thì `update` tại chỗ, chưa có thì `create` (mỗi lệnh một dòng để có audit); NCC / dự án phải chưa xóa mềm; trả số dòng đã lưu.
  - `deletePayeeMapping(id)`, `deleteObjectCodeMapping(id)`: xóa mềm.
- Action trong `bank-reconcile-actions.ts`: `saveBankPayeeMappings(itemId, entries)`, `saveBankObjectCodeMappings(itemId, entries)`, `deleteBankPayeeMapping(itemId, id)`, `deleteBankObjectCodeMapping(itemId, id)`; cùng guard như các action hiện có; `revalidatePath` trang tệp.
- UI `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-mapping-panel.tsx` (client): hai bảng trong một khu gập được, đặt trên các mục báo cáo, chỉ hiện khi bản đọc `hasPayee`:
  1. "Người nhận chưa gán" (số UNC, tổng tiền mỗi người nhận, sắp theo tổng tiền giảm dần): ô chọn NCC có tìm kiếm, NCC trùng tên chọn sẵn kèm nhãn "trùng tên — kiểm rồi lưu"; nút "Không phải NCC"; nút "Lưu các dòng đã chọn".
  2. "Mã đối tượng chưa gán": ô chọn công trình (mọi trạng thái, chưa xóa) hoặc "Không mang công trình".
  3. "Xem các gán đã lưu": danh sách đầy đủ, sửa / xóa được.
  Không dùng `confirm()` của trình duyệt cho thao tác chính.

**Sửa**
- `test/risk-manifest-lib-server-actions.ts:55`: cập nhật mô tả mục `lib-hop-tep-ai-bank-reconcile` (ghi thêm bảng gán người nhận / mã đối tượng, vẫn không ghi sổ).
- `test/unit/module-release-entrypoints.test.ts:274–292`: thêm `payee-normalize.ts`, `mapping-service.ts` vào danh sách tệp không "use server".

## Các bước

1. Viết migration và model; `prisma migrate dev` trên Postgres tạm của phiên; `migrate deploy` sạch trên DB rỗng và trên bản dev copy (5434).
2. `payee-normalize.ts` và test thuần.
3. `mapping-service.ts`, action, đăng ký hợp đồng phát hành.
4. `bank-mapping-panel.tsx`; nối vào `bank-reconcile-report.tsx` (dữ liệu từ `getBankReconcileReport`, phase 3 bổ sung trường).

## Test

- Unit `payee-normalize`: hai cách viết khác khoảng trắng / hoa thường ra cùng khóa; khác dấu ra khác khóa; `exactSupplierOf` trả null khi hai NCC trùng tên. Dữ liệu giả (`Cong ty A`, `NCC #1`).
- Integration (`test/integration/hop-tep-ai-bank-mapping.integration.test.ts`, Postgres tạm 5436):
  - Lưu gán người nhận → NCC; lưu lại sang NCC khác → cùng dòng được `update`, audit có giá trị cũ → mới.
  - Hai lần lưu song song cùng người nhận → đúng một gán còn sống (khóa + unique một phần).
  - NCC xóa mềm / dự án xóa mềm bị từ chối; dự án `completed` được nhận.
  - `not_supplier` không mang `supplierId`; CHECK từ chối dòng sai khi ghi thẳng SQL.
  - Người nhận trùng tên NCC nhưng chưa lưu gán → `resolveParties` cho `supplierId = null`.
  - Không phải chủ: mọi action bị từ chối.
  - Bất biến: số dòng `ledger_transactions` không đổi.

## Tiêu chí hoàn thành

- [x] `tsc`, lint, unit, integration, `risk:verify` xanh.
- [x] Migration chạy sạch trên DB rỗng và trên dev copy; rollback ở đầu tệp chạy được trên DB tạm. (09/12: dev copy kiểm trên bản sao `pg_dump` của nó ở Postgres tạm, không chạm 5434.)

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Chủ lưu nhầm NCC chọn sẵn theo tên | Chủ thấy NCC lạ ở báo cáo | Nhãn "trùng tên — kiểm rồi lưu"; xem trước ghi (phase 6) cảnh báo cặp NCC × công trình chưa từng có phát sinh |
| Một người nhận thật ra là nhiều NCC (ví dụ cá nhân nhận hộ) | Chủ không gán được một-một | Gán theo người nhận vẫn là mặc định; dòng ngoại lệ không ghi từ báo cáo mà nhập tay. Không thêm khóa (mã, người nhận) hay đổi NCC từng dòng khi chưa có ca thật [RT#15] |
| 61 người nhận làm khu gán quá dài | Trang khó dùng lần đầu | Chỉ hiện người nhận chưa gán, sắp theo tổng tiền; lưu nhiều dòng một lần |
