---
title: "Phase 5: Khóa UNC, bảng lô và liên kết, bước liên kết của bộ khớp"
status: completed
effort: 1.75d
---

# Phase 5: Khóa UNC, bảng lô và liên kết, bước liên kết của bộ khớp

## Tổng quan

Nền cho đợt 2:
- một khóa cho mỗi UNC, không phụ thuộc tệp;
- hai bảng lưu lô ghi và liên kết UNC ↔ dòng sổ, kèm ảnh chụp, nguồn gốc và các kỳ tháng tự tạo;
- bước đầu của bộ khớp nhận các UNC đã ghi từ sổ ngân hàng **chỉ khi dòng sổ vẫn còn đúng như lúc ghi**;
- ngày cắt bỏ dòng ghi từ ngân hàng, nên ghi từ báo cáo không làm UNC khác đổi trạng thái;
- chiều ngược gắn cờ "nghi trùng" khi có dòng nhập tay giống một dòng đã ghi từ ngân hàng — đội vẫn được nhập tay song song.

Chưa có nút ghi (phase 6). Không sửa guard khóa kỳ hay `material-ledger-service.ts`. [RT#9]

Ngữ cảnh:
- Dữ kiện khóa: Số CT chỉ là "UNC" ở cả hai mẫu xuất; 154/154 dòng 331 của tệp #9 có ở tệp mới với cùng ngày, số tiền và diễn giải sau chuẩn hóa; 14 cặp (ngày, số tiền) lặp trong một tệp; thứ tự các dòng trong một ngày do phần mềm kế toán xuất không cố định (`bank-ledger-parse.ts:6–9`). `BANK_LEDGER_LIMITS.descChars = 300`.
- `reconcile-work.ts:53–76` (`mergeLedger` gộp dòng chỉ-TT và chỉ-HĐ cùng NCC × công trình × ngày thành một `LedgerRow` có một cờ `used`).
- `reconcile-match.ts:101` (`reconcile`), `reconcile-types.ts` (`MatchPass` :56, `MatchReason.matchedBy` bắt buộc :63).
- `reconcile-context.ts` (phase 3) — nơi duy nhất dựng `ReconcileInput`.
- Audit: `create` / `update` một dòng luôn được audit tự động, kể cả trong `bypassAudit`; dòng audit ghi bằng kết nối riêng, không quay lui theo transaction (`lib/prisma.ts:16–35, 175–210`).
- Ngày cắt: `loadCutoff` (`reconcile-erp-source.ts:61–73`) = ngày `thanh_toan` vật tư lớn nhất ≤ hôm nay, kèm `latestByProject`. Chiều ngược: `reconcile-hints.ts:67` (`reverseItems`).

## Yêu cầu

- Khóa UNC tất định, chỉ từ dữ liệu dòng, gồm cả người nhận và mã đối tượng (chỉ tệp có người nhận mới ghi được). Hai dòng giống hệt về ngày, số tiền, diễn giải **và** người nhận, mã mới phân biệt bằng thứ tự. [RT#5]
- Một UNC có tối đa một liên kết còn sống (unique một phần ở DB).
- Liên kết ghi ảnh chụp lúc ghi (NCC, công trình, ngày, phía, số tiền, người nhận, mã) và nguồn NCC (`payeeMappingId`). [RT#14]
- Bước liên kết của bộ khớp chỉ coi UNC là "Đã ghi sổ (lô #N)" khi: dòng sổ còn sống, vẫn là `thanh_toan`, cùng NCC, cùng công trình, số tiền phía đã ghi bằng số tiền UNC, và người nhận / mã của UNC trong tệp đang xem bằng ảnh chụp. Sai một điều kiện → không dùng liên kết, UNC đi qua khớp thường, gắn cờ "dòng ghi từ ngân hàng đã bị sửa" hoặc "liên kết không khớp UNC". [RT#5]
- Id dòng sổ đã liên kết bị loại khỏi `mergeLedger` (không gộp với dòng chỉ-TT / chỉ-HĐ khác cùng ngày). [RT#5]
- Lô gắn với người ghi, tệp nguồn, người tải tệp, băm tệp, nhưng **không** phụ thuộc tệp để liệt kê hay hoàn tác (phase 6). [RT#4, RT#7]
- `loadCutoff` và `latestByProject` bỏ dòng sổ có liên kết ngân hàng (mọi trạng thái liên kết), để ghi từ báo cáo — kể cả UNC "Sau ngày dữ liệu ERP" — không dời ngày cắt. [RT#3]
- **Hai nhãn cho UNC / dòng sổ dính tới lô:**
  - UNC khớp qua lượt thường với dòng sổ có liên kết sống mà khóa của liên kết không có trong tệp → "khớp dòng ghi từ sổ ngân hàng, lô #N (diễn giải hoặc người nhận trong tệp đã đổi)";
  - chiều ngược gặp dòng như vậy mà không có UNC → "ghi từ sổ ngân hàng, lô #N — tệp này không có UNC đó".
- **Cờ nghi trùng hai kênh:** chiều ngược gắn "nghi trùng với lô #N" cho dòng `thanh_toan` không có UNC, không có liên kết, mà cùng NCC, cùng số tiền (TT hoặc HĐ), lệch ≤ 10 ngày với một dòng có liên kết sống. Cờ hiện trên trang và trong Excel.
- Migration chỉ thêm.

## Tệp

**Migration** `prisma/migrations/<timestamp>_hop_tep_ai_bank_payment_batches/migration.sql` và model:
1. `bank_payment_batches`: `id`, `inboxFileId int` (FK → `ai_inbox_files`, RESTRICT — chỉ là nguồn gốc), `fileSha256 text`, `uploaderId text`, `createdById text`, `rowCount int`, `totalAmount numeric(18,2)`, `adminOverride boolean default false`, `sideEffects jsonb NOT NULL DEFAULT '{}'` (kỳ tháng đã tạo và số phiếu chờ đã vào sổ theo cặp), `createdAt`, `undoneAt timestamp null`, `undoneById text null`. CHECK `rowCount BETWEEN 1 AND 50` (trần ở code là 25, xem phase 6); `(undoneAt IS NULL) = (undoneById IS NULL)`.
2. `bank_payment_links`: `id`, `batchId int` (FK → `bank_payment_batches`, RESTRICT), `bankKey text`, `keyVersion int`, `bankDate date`, `amount numeric(18,2)`, `excelRow int`, `payeeKey text`, `objectCode text null`, `payeeMappingId int` (FK → `bank_payee_mappings`, RESTRICT), `supplierId int` (FK → `suppliers`), `projectId int` (FK → `projects`), `side text`, `ledgerTransactionId int` (FK → `ledger_transactions`, RESTRICT, UNIQUE), `releasedAt timestamp null`, `releaseReason text null`, `createdAt`.
   - CHECK `side IN ('tt','hd','both')`; `releaseReason IN ('undo','ledger_deleted')`; `(releasedAt IS NULL) = (releaseReason IS NULL)`; `amount > 0`.
   - Unique một phần `("bankKey") WHERE "releasedAt" IS NULL`; chỉ mục `(batchId)`, `("payeeMappingId")`.
   - Model Prisma: quan hệ ngược `bankPaymentLink BankPaymentLink?` trên `LedgerTransaction` (chỉ trong schema Prisma, không thêm cột vào `ledger_transactions`).
3. Đầu tệp ghi rollback: chỉ chạy khi không còn liên kết sống (đã hoàn tác mọi lô, hoặc chấp nhận để lại dòng sổ không còn liên kết); `DROP TABLE bank_payment_links, bank_payment_batches`. Dòng `ledger_transactions` đã ghi không bị xóa bởi rollback.

**Tạo mới**
- `lib/hop-tep-ai/bank-reconcile/bank-payment-key.ts` (thuần): `BANK_KEY_VERSION = 1`; tự chuẩn hóa diễn giải, người nhận và mã bằng hàm riêng trong tệp này (không gọi `payeeKeyOf` / `objectCodeOf` của phase 2 hay chuẩn hóa của quy tắc diễn giải, để sửa ở đó không làm trôi khóa); `descNormOf(desc)` (NFC, gộp khoảng trắng, chữ thường, giữ dấu); `bankKeysOf(payables) → Map<row, string>`: khóa `"<YYYY-MM-DD>|<amount>|<16 hex đầu của sha256(descNorm + "\u0000" + payeeKey + "\u0000" + objectCode)>|<thứ tự>"`, thứ tự = 1, 2, … trong các dòng giống hệt theo dòng Excel tăng dần. Dùng `node:crypto`.
- `lib/hop-tep-ai/bank-reconcile/bank-payment-links.ts` (`server-only`):
  - `loadLiveLinks(keys, ledgerIds)`: nạp liên kết sống theo khóa của tệp **và** theo id dòng sổ trong lát ERP (cho hai nhãn và cờ nghi trùng), kèm dòng sổ hiện tại (còn / đã xóa mềm, loại, NCC, công trình, ngày, TT, HĐ). "Liên kết sống" khi đọc luôn nghĩa là `releasedAt IS NULL` và dòng sổ chưa xóa mềm.
  - `linkStillValid(link, ledgerRow, payable)` (thuần) theo Yêu cầu.
  - `releaseDeadLinks(keys, tx)`: nhả từng liên kết sống mà dòng sổ đã xóa mềm bằng `update` một dòng (audit tự động), `releaseReason = 'ledger_deleted'`.

**Sửa**
- `reconcile-types.ts`: `ReconcileInput.bankLinks: ReadonlyMap<string /* bankKey */, { batchId: number; ledgerIds: number[]; side: "tt" \| "hd" \| "both" }>` (bắt buộc; chỉ gồm liên kết còn hợp lệ); `MatchPass` thêm `"bank_link"`; `PayableResult` thêm `bankKey`, `batchId: number \| null`, `linkIssue: "edited" \| "mismatch" \| null`.
- `reconcile-work.ts`: `mergeLedger(payments, excludeIds)` không gộp id thuộc `excludeIds`.
- `reconcile-match.ts`: bước trước mọi lượt: UNC có khóa trong `bankLinks` → `recorded`, `reason = { pass: "bank_link", window: 0, matchedBy: side === "hd" ? "hd" : "tt" }`, các `LedgerRow` chứa id liên kết được đánh `used`. Cập nhật comment đầu tệp.
- `reconcile-context.ts`: tính khóa, nạp liên kết sống, lọc bằng `linkStillValid`, truyền `bankLinks` và `excludeIds`; liên kết không hợp lệ chuyển thành `linkIssue` cho view.
- `reconcile-erp-source.ts`: `loadCutoff` (và `latestByProject`) thêm điều kiện `bankPaymentLink: { is: null }`.
- `reconcile-hints.ts` (`reverseItems`): hai nhãn lô và cờ "nghi trùng với lô #N" theo Yêu cầu (đầu vào từ `loadLiveLinks`).
- `reconcile-view.ts`, `reconcile-explain.ts`, bảng, `reconcile-export-sheets.ts`: "Đã ghi sổ (ghi từ sổ ngân hàng, lô #N)"; cờ `linkIssue`; hai nhãn; cờ nghi trùng.
- `test/unit/module-release-entrypoints.test.ts:274–292`: thêm `bank-payment-key.ts`, `bank-payment-links.ts`.

## Các bước

1. `bank-payment-key.ts` + test thuần; kiểm trên tệp thật **ngoài repo**: trong tệp mới không có hai dòng trùng khóa; với các nhóm dòng giống hệt về ngày, số tiền, diễn giải, đếm bao nhiêu nhóm được người nhận / mã tách ra.
2. Migration và model; `migrate dev` trên Postgres tạm; `migrate deploy` trên DB rỗng và dev copy.
3. `bank-payment-links.ts`; `mergeLedger` loại id; bước `bank_link`; `reconcile-context.ts`.

## Test

- Unit khóa: giá trị cố định cho ít nhất ba khóa mẫu (dữ liệu giả) — đổi cách chuẩn hóa thì test đỏ; cùng dòng ở hai tệp ra cùng khóa; khác khoảng trắng / hoa thường trong diễn giải ra cùng khóa; khác dấu ra khác khóa; hai dòng giống hệt diễn giải nhưng khác người nhận ra khóa khác nhau **không phụ thuộc thứ tự** [RT#5]; ba dòng giống hệt hoàn toàn ra thứ tự 1, 2, 3; thêm dòng khác ngày vào giữa không đổi khóa dòng còn lại.
- Unit bộ khớp:
  - UNC có liên kết hợp lệ → `recorded` / `bank_link`; dòng sổ đó không khớp cho UNC khác cùng số tiền.
  - Dòng sổ liên kết bị sửa số tiền / NCC / loại → liên kết bị bỏ, UNC đi khớp thường, `linkIssue = "edited"` [RT#5].
  - Dòng ghi "Chỉ TT" cùng NCC × công trình × ngày với một dòng "Chỉ HĐ" đã khớp UNC khác → UNC kia vẫn `recorded` (không bị gộp) [RT#5].
  - `bankLinks` rỗng → đối chứng y hệt phase 3.
- Unit chiều ngược: dòng nhập tay cùng NCC, cùng số tiền, lệch 4 ngày với dòng có liên kết → "nghi trùng với lô #N"; lệch 11 ngày hoặc khác NCC → không cờ; dòng có liên kết mà tệp không có UNC → nhãn "tệp này không có UNC đó".
- Unit: UNC cùng ngày, tiền, người nhận nhưng diễn giải khác (khóa trôi) → khớp lượt thường với dòng có liên kết và mang nhãn lô.
- Integration (Postgres tạm 5436): CHECK và unique một phần (hai liên kết sống cùng khóa → lỗi; nhả một cái rồi chèn → được); `releaseDeadLinks` chỉ nhả liên kết có dòng sổ đã xóa mềm; một dòng có liên kết đề ngày sau ngày cắt → nạp lại, ngày cắt không đổi.

## Tiêu chí hoàn thành

- [x] `tsc`, lint, unit, integration, `risk:verify` xanh. (15/12; `risk:verify` và test unit của nó chỉ đọc tệp đã track — trước commit báo «stale» với tệp action mới, bản kiểm tính cả tệp chưa track qua.)
- [x] Kiểm ngoài repo: tệp mới không có hai dòng trùng khóa. (156 UNC, 156 khóa — xem Số đo ở phase 6.)

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Kế toán sửa diễn giải / người nhận giữa hai lần xuất → khóa đổi | UNC đã ghi hiện "Chưa ghi nhận" ở tệp mới | Lớp hai: dòng đã ghi cùng NCC, ngày, số tiền được bộ khớp nhận ở lượt 1:1 cửa sổ 0; lớp ba: xem trước ghi chặn khi cùng NCC có `thanh_toan` cùng số tiền ±10 ngày (phase 6) |
| Bộ giải mã TCVN3 được sửa sau này → khóa đổi | Liên kết cũ không còn khớp | `keyVersion` trên liên kết; khi đổi cách tính khóa thì viết migration dữ liệu tính lại khóa của liên kết sống, không đổi im lặng |
| Rollback migration khi đã có liên kết | Không thể `DROP` mà giữ nguồn gốc dòng sổ | Ghi rõ ở đầu tệp: hoàn tác các lô trước, hoặc giữ bảng |
