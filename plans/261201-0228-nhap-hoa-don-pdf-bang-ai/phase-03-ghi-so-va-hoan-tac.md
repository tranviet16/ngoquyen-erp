---
phase: 3
title: "Ghi sổ, hoàn tác, bỏ"
status: completed
priority: P1
effort: "8h"
dependencies: [2]
---

# Phase 3: Ghi sổ, hoàn tác, bỏ

## Goal

Phase này làm ba việc:
- ghi một hóa đơn đã duyệt vào Sổ hóa đơn qua đúng đường nhập tay, có audit;
- hoàn tác được ngay sau khi ghi mà không gọi AI;
- bỏ được một PDF chưa ghi, kể cả PDF bị kẹt lúc đang đọc.

## Context

- Tham khảo: [bằng chứng](./reports/debate-evidence-packet.md) mục 2; [quyết định](./reports/debate-synthesis-decisions.md) các dòng 3, 8, 9, 10; [Red Team Review](./plan.md#red-team-review) các mục #1, #3, #8, #9, #11, #12.
- Đường nhập tay hiện có là `createInvoiceLine` (`lib/du-an/dt-hd-tt/invoice-service.ts:108-126`). Thứ tự trong đó:
  1. khóa công trình;
  2. `assertProjectActive`;
  3. `assertNoLegacyInvoiceTransactions`;
  4. `assertInvoiceCategories`;
  5. `assertActiveSupplier`;
  6. `create`;
  7. `syncDerivedTransactions`.
- Audit được ghi **sau khi query thành công**, trên một kết nối riêng, ngoài transaction (`lib/prisma.ts:83-107`, `:158-193`). Hệ quả: query lỗi thì không có dòng audit, còn query đã thành công thì dòng audit vẫn còn dù transaction bị rollback. `createMany` và `updateMany` bị chặn nếu không có `bypassAudit` (`lib/prisma.ts:121-137`).
- `ProjectInvoiceLine.updatedAt` là `@updatedAt` (`prisma/schema.prisma:782`). Tiền lệ import dùng chung một mốc `now` cho mọi dòng (`lib/import/adapters/du-an-dt-hd-tt/apply-import.ts:32`, `:99-100`). Hoàn tác so `updatedAt` với mốc đó (`lib/import/du-an-book-rollback.ts:105`, `:116`).
- Tiền lệ sửa NCC: chỉ admin (`lib/master-data/supplier-service.ts:80-82`). Bảng NCC không có ràng buộc unique trên `taxCode` (`prisma/schema.prisma:240`).

## Files to Create / Modify

- Create `lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-commit.ts`: phần thân transaction của ghi sổ, hoàn tác và bỏ; nhận `tx`; có `import "server-only"`.
- Create `lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-queries.ts`: có `import "server-only"`. Gồm:
  - danh sách PDF và mô hình trang duyệt;
  - dữ liệu DB cho các phép kiểm: ứng viên NCC, trùng đã ghi, trùng với dòng sổ, hóa đơn gốc của hóa đơn thay thế, công trình đã có dòng sổ hay chưa;
  - kiểm công trình ở chế độ chỉ đọc.
- Modify `lib/du-an/dt-hd-tt/invoice-pdf-service.ts`: thêm `listInvoicePdfs`, `getInvoicePdfReview`, `commitInvoicePdf`, `undoInvoicePdf`, `discardInvoicePdf`.
- Modify `lib/du-an/dt-hd-tt/invoice-service.ts`: thêm `sourcePdfId` vào `InvoiceLineRow`.
- Modify `test/risk-manifest-server-actions.ts` và `test/unit/module-release-entrypoints.test.ts` (`ACTION_MODULES`) cho các action mới.
- Create `test/integration/du-an-hoa-don-pdf-commit.integration.test.ts`.

## Ma trận quyền

<!-- Updated: Validation Session 1 - chỉ admin được gắn MST vào NCC -->
Quyền kiểm bằng `requireReleasedModuleRequest("du-an", { scope: project })`. Công trình lấy từ dòng trong DB, không lấy từ client.

| Việc | Quyền |
|---|---|
| Xem danh sách, trang duyệt, mở PDF | `read` |
| Upload, đọc AI, bỏ, ghi sổ | `create`, bằng quyền thêm dòng tay |
| Hoàn tác | `edit`, bằng quyền xóa dòng |
| Lưu MST vào NCC, đổi NCC đã tự khớp | **chỉ admin đang hoạt động** (`requireActiveAdmin`) |

## Tasks & Steps

### 1. `commitInvoicePdf(pdfId, payload)`

<!-- Red Team #1, #2, #8, #9, #11, #12 -->

**Trước transaction**
- Kiểm quyền `create`.
- Parse payload bằng zod schema nháp nghiêm ngặt của phase 1. Dòng không có `projectId` hay `supplierId`; có các trường đó thì từ chối.
- Đọc dòng PDF. Dựng lại bản nháp từ `extraction` đã lưu và so với payload (`diffAgainstExtraction`).
- Server tự tính khóa dạng chuẩn bằng `invoice-key.ts`.
- Chạy các phép kiểm thuần và `invoiceLineSchema`. Có mục CHẶN, hoặc thiếu xác nhận (kể cả K18), thì trả danh sách lỗi và không ghi gì.

**Trong `prisma.$transaction(…, { timeout: 60_000, maxWait: 10_000 })`**, theo đúng thứ tự:
1. `lockProjectDtHdTt(tx, [projectId])`.
2. `SELECT … FOR UPDATE` dòng PDF. Trạng thái phải là `extracted`, đúng công trình.
3. Bốn assert, theo đúng thứ tự `invoice-service.ts:114-118`.
4. `SELECT … FOR UPDATE` NCC đã chọn. Kiểm lại K10 và K13. Nếu có yêu cầu lưu MST:
   - kiểm quyền admin;
   - `pg_advisory_xact_lock(hashtext('supplier-mst:' || mst))`;
   - NCC đó chưa có MST;
   - đọc các NCC đang hoạt động có MST, chuẩn hóa bằng `normalizeMst` và không thấy NCC nào khác giữ MST này.
5. Kiểm lại K11, K12, K15, K19 với dữ liệu đọc dưới khóa và với các mã xác nhận đã gửi.
6. **Chỉ đến đây mới bắt đầu ghi**, với một mốc `const now = new Date()`:
   1. Cập nhật dòng PDF thành `committed`. Ghi khóa chuẩn, `supplierId`, `confirmedKind`, `reviewOverrides`, `committedAt: now`, `committedById`. Đây là lần ghi đầu tiên: nếu vi phạm unique thì chưa có audit nào bị ghi. Lỗi unique được đổi thành câu báo của K11 qua `withUniqueMessage` (`entry-write-guards.ts:87`).
   2. Nếu có lưu MST: `tx.supplier.update`, có audit, và ghi `taxCodeAttachedSupplierId` lên dòng PDF.
   3. Mỗi dòng sổ một lệnh `tx.projectInvoiceLine.create`, với `projectId := pdf.projectId`, `supplierId :=` NCC đã khóa, `sourcePdfId`, `createdAt: now`, `updatedAt: now`. Dữ liệu dòng lấy từ `lineData`.
   4. `syncDerivedTransactions(tx, projectId, ids)`, gọi một lần.

**Sau transaction**
- `revalidateEntryBook(projectId, "hoa-don")`.
- Nếu transaction thất bại **sau** lần ghi đầu (timeout, mất kết nối, lỗi khi dẫn xuất), thì trong nhánh catch ghi một dòng audit bù qua `writeAuditLog`: `action: "commit_failed"`, `recordId = pdfId`, kèm lý do. Dòng này để audit không bị hiểu là hóa đơn đã vào sổ.

### 2. `undoInvoicePdf(pdfId)`

Kiểm quyền `edit`, rồi trong một transaction:
1. Khóa công trình. `SELECT … FOR UPDATE` dòng PDF; trạng thái phải là `committed`.
2. Nếu có dòng sổ còn hiệu lực với `updatedAt > committedAt`, từ chối với câu báo "Có dòng đã sửa sau khi ghi — sửa tiếp trên sổ hoặc xóa tay từng dòng". Dòng đã bị xóa tay thì không tính.
3. Nếu không, xóa mềm từng dòng còn hiệu lực bằng `update` có audit, rồi gọi `syncDerivedTransactions` cho các id đó.
4. Đặt dòng PDF về `extracted`, với `committedAt` và `committedById` là null.

Không gọi AI. MST đã gắn vào NCC được giữ lại, như import workbook. Hộp xác nhận hoàn tác nêu rõ NCC nào vừa được gắn MST, để admin gỡ ở Dữ liệu nền tảng nếu gắn nhầm.

### 3. `discardInvoicePdf(pdfId)`

<!-- Red Team #3, #4 -->
Kiểm quyền `create`. Trong một transaction có khóa công trình và `SELECT … FOR UPDATE` dòng PDF:
- Chỉ bỏ được khi dòng đang `pending`, `extracted`, hoặc `extracting` với `extractStartedAt` cũ hơn 10 phút.
- Đặt `discarded` và `discardedAt`. Tệp được giữ lại.
- CHECK `discarded ⇒ committedAt IS NULL` chặn thêm ở mức DB.

### 4. `getInvoicePdfReview`

- Dựng bản nháp từ `extraction` đã lưu.
- Tính lại việc khớp NCC theo MST mỗi lần mở trang, nên MST admin vừa thêm được nhận ngay mà không gọi lại AI.
- Trả kèm kết quả kiểm công trình ở chế độ chỉ đọc, và cho biết người xem có phải admin không.

## Verification

Test tích hợp chạy trên 127.0.0.1:5435, từ PowerShell, với AI được mock. File test tự từ chối chạy nếu `DATABASE_URL` không trỏ tới cổng 5435.

**Ghi thành công**
- Có N dòng, mỗi dòng có `sourcePdfId`, `itemKey` và số tiền đúng. Tổng VAT lưu bằng đúng số in.
- Có N giao dịch dẫn xuất và N dòng audit `create`.
- Dòng PDF ở trạng thái `committed`, có khóa chuẩn và `reviewOverrides`.

**Hoàn tác** <!-- Red Team #1 -->
- Hoàn tác **ngay sau khi ghi** thành công.
- Dòng và giao dịch dẫn xuất bị xóa mềm, khóa hóa đơn được giải phóng, ghi lại được.
- Bị từ chối khi có dòng đã sửa sau khi ghi.

**Ghi bị từ chối**
- Phép kiểm số học chặn: không có dòng sổ nào, **không có dòng audit nào**.
- Cùng một hóa đơn, một lần có chữ số mẫu số và một lần không, hoặc MST có dấu gạch: K11 chặn, ở cả công trình khác.
- Hai lần ghi đồng thời cùng một khóa: chỉ một lần thành công.
- Thiếu xác nhận K12, K16 hoặc K18. Gõ lại tổng thanh toán bị lệch.
- Payload bị sửa tay có `projectId` hoặc `supplierId` trong dòng: bị từ chối hoặc bị bỏ qua, và không có dòng audit.
- Mỗi assert trong bốn assert đều từ chối được.
- Hóa đơn thay thế khi hóa đơn gốc còn trong sổ: bị chặn.

**MST**
- Chỉ admin lưu được MST. Không ghi đè MST đã có.
- Hai lần ghi đồng thời, ở hai công trình, cùng gắn một MST mới cho hai NCC khác nhau: chỉ một lần thành công.
- MST chi nhánh: phải xác nhận.

**Quyền**
- `read` không ghi được.
- `create` ghi được, không hoàn tác được.
- `edit` hoàn tác được.
- `pdfId` thuộc công trình khác: báo không tìm thấy.

**Trạng thái** <!-- Red Team #3, #4 -->
- Ghi và bỏ chạy đua nhau: dòng đã `committed` không bao giờ thành `discarded`.
- Dòng kẹt `extracting` quá 10 phút thì bỏ được.

**Audit bù** <!-- Red Team #12 -->
- Ép một lỗi xảy ra sau lần ghi đầu: sổ trống, có dòng audit `commit_failed`.

**Không gọi AI**
- Một spy khẳng định các bước ghi, hoàn tác và bỏ không gọi AI.

**Lệnh**
- `npm run test:integration -- du-an-hoa-don-pdf du-an-dt-hd-tt-entry du-an-contract-scan`
- `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run risk:verify`

## Risk Assessment

- **Lỗi sau lần ghi đầu.** Thấp × vừa. Dòng audit của các lần ghi đã chạy vẫn còn, nhưng có dòng `commit_failed` đi kèm để không hiểu nhầm. Đổi cơ chế audit sang ghi trong cùng transaction là ngoài phạm vi.
- **Audit không có ảnh trước khi sửa.** Đây là lỗi có sẵn. `safeReadBefore` tìm delegate theo tên model PascalCase (`lib/prisma.ts:37`, `:67-73`), nên `beforeJson` của mọi lệnh `update` đều null. Dòng audit hoàn tác vì vậy không có ảnh trước khi sửa. Sửa lỗi này nằm ngoài kế hoạch.
- **Hóa đơn dài ghi quá 60 s.** Thấp × vừa. `MAX_LINES` lấy từ số đo, và có test đo thời gian ghi ở mức tối đa.
- **Người duyệt tick K12 mà không xem.** Vừa × cao. Câu xác nhận nêu rõ dòng nào trùng, kèm link tới sổ đã lọc.
- **Rollback.** Hoàn tác từng hóa đơn. Revert code thì các dòng đã ghi vẫn là dòng sổ bình thường. Sau khi hoàn tác PDF, hoàn tác import workbook lại làm được, vì guard chỉ đếm dòng còn hiệu lực.
