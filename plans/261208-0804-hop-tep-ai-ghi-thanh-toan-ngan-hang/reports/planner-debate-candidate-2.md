# Phương án ứng viên 2 — Toàn vẹn sổ sách trước (ghi thanh toán NCC từ báo cáo đối chiếu ngân hàng)

Ngày 09/12/2026. Góc nhìn kế toán: không khoản nào bị trừ nợ hai lần, mọi lần ghi truy được và hoàn tác được, kỳ đã ký được tôn trọng, audit đúng cả khi lỗi, ghi đồng thời an toàn. Đầu vào: `reports/debate-evidence-packet.md`. Mọi trích dẫn `file:line` đã kiểm lại trên repo hôm nay.

## 1. Cách tiếp cận

- **Một UNC = một dòng sổ = một dòng liên kết.** Dòng liên kết mang khóa UNC tính từ nội dung, ảnh chụp dòng ngân hàng và dấu vân tay của dòng sổ đã ghi. Chỉ mục duy nhất từng phần trên khóa (liên kết còn hiệu lực) biến "không ghi trùng UNC" thành bất biến của DB. Bất biến này không phụ thuộc tệp, thứ tự dòng hay giao diện.
- **Hai lưới chống trùng.** Lưới 1 là chỉ mục khóa. Lưới 2: bộ khớp vẫn coi dòng do lô ghi là dòng ERP thường khi khóa của nó không có trong tệp đang mở, và lớp "ghi được?" chặn UNC nằm gần một khoản chưa dùng, gồm dòng sinh từ đợt thanh toán, sổ nhân công và dòng lô khác.
- **Phần nặng nằm ngoài transaction.** Dựng đối chiếu, xét "ghi được?" và tính mã xem trước chạy trước. Transaction chỉ làm bốn việc: khóa NCC tăng dần, so lại "dấu ERP" rẻ, ghi qua `LedgerService`, đông cứng lại kỳ. Máy chủ không tin cờ nào từ client.
- **Ghi đè chỉ cho kỳ đã ký, không bao giờ cho mốc chuyển đổi.** `assertPeriodOpen` bỏ qua cả guard mốc khi `adminOverride` (`lib/vat-tu-ncc/period-lock.ts:114`). Vì vậy mốc được kiểm riêng và kiểm theo kiểu đóng: thiếu mốc là từ chối.
- **Audit theo transaction.** Một phạm vi audit tùy chọn đệm dòng audit tự động rồi ghi chúng trong chính transaction. Lô lỗi không để lại audit của dòng không tồn tại; lần thử lỗi được ghi riêng một dòng.
- **Hoàn tác là ảnh gương của ghi:** xem trước, mã, khóa, `LedgerService.softDelete`, đông cứng lại, và gỡ kỳ tháng / phiếu chờ khi chứng minh được là an toàn. Dòng bị sửa tay được hiện ra và phải xác nhận, không bao giờ xử lý im lặng.
- **Đợt 1 chạy "ghi được?" ở chế độ chỉ xem.** Các quy tắc sẽ chặn ghi được thử trên dữ liệu thật một đợt trước khi có nút ghi.

## 2. Quyết định chính

| # | Vấn đề | Quyết định | Bằng chứng | Giả định chịu lực nhất | Hỏng đầu tiên khi |
|---|---|---|---|---|---|
| 1 | Khóa UNC | `v1\|ngày\|số tiền\|sha256(diễn giải chuẩn hóa)#k`. k là thứ tự trong nhóm cùng phần đầu, sắp theo nội dung (người nhận, TK đối ứng); không dùng dòng Excel. Bộ chuẩn hóa riêng, đóng băng, có version (không dùng chung `normalizeDesc` của quy tắc) | Gói §3: 154/154 dòng khớp ngày, tiền, diễn giải giữa hai mẫu; thứ tự trong ngày không cố định; Số CT chỉ là "UNC" | Kế toán không sửa diễn giải giữa hai lần xuất | Diễn giải bị sửa → khóa mới. Lưới 2 (dòng lô chưa dùng, cùng NCC, cùng số, ±10 ngày) chặn cứng |
| 2 | Không ghi trùng | Chỉ mục duy nhất `uncKey WHERE "undoneAt" IS NULL`. Liên kết còn hiệu lực, kể cả khi lệch, nghĩa là "đã ghi"; chỉ hoàn tác lô mới mở lại UNC | Gói §1 ràng buộc "kể cả ở hai tệp" | Version khóa được nâng khi đổi chuẩn hóa | Sửa bộ chuẩn hóa mà quên version. Test chốt đầu ra |
| 3 | Liên kết và sửa tay | Không khóa dòng sổ. Mỗi lần mở báo cáo, dấu vân tay (NCC, công trình, Chủ thể, TT, HĐ, ngày, loại, `deletedAt`) được so lại; lệch thì gắn cờ; hoàn tác liệt kê dòng lệch và bắt xác nhận | Khóa dòng thì `softDelete` chặn (`lib/ledger/ledger-service.ts:336`), buộc viết đường xóa riêng (kiểu hỏng 9) | Chủ chấp nhận *phát hiện* thay vì *ngăn* | Nhân viên sửa số tiền dòng lô: báo cáo hiện "lệch", không tự sửa |
| 4 | Bộ khớp biết NCC | Không lọc theo NCC. Trong từng bước cửa sổ 0/3/10, ưu tiên dòng cùng NCC. Khớp dòng của NCC khác thì gắn cờ, vẫn "Đã ghi sổ", không ghi được | `reconcile-match.ts:23–28, :54–59` | Hai NCC trùng số tiền trong cùng cửa sổ là hiếm | Khoản thật bị dòng NCC khác che → chủ nhập tay (sai về phía an toàn) |
| 5 | Dòng ghi được | `missing`; `after_cutoff` chỉ khi bật cờ lô (mục 6); `cash_page_only` khi có xác nhận từng dòng. `recorded*`, `unclassified`, `out_of_scope` không bao giờ ghi được. Không nới cửa sổ cho dòng chưa rõ công trình | `reconcile-hints.ts:94`; `reconcile-match.ts:59` | Công trình biết *trước* lúc khớp (quy tắc / mã TK) | Chủ muốn ghi dòng chưa xếp loại → phải thêm quy tắc hoặc gán mã trước |
| 6 | Ngày cắt | `loadCutoff` bỏ các dòng có liên kết còn hiệu lực | `reconcile-erp-source.ts:61–73` | Nhân viên còn nhập tay sau ngày cắt | — |
| 7 | Khóa kỳ | Trong transaction, mỗi dòng gọi `lockedKindOf`. `cutover` → chặn cứng. Kỳ đã ký phủ ngày hoặc kỳ đã ký **sau** ngày (đúng tập mà `refreezeSignedPeriodsFrom` sẽ đông cứng lại) → chỉ ghi khi các kỳ đó có trong mã đã xác nhận, ghi bằng instance ghi đè cục bộ, rồi đông cứng lại. Mốc null → từ chối | `locked-delivery-edit.ts:47, :167, :218–233`; `period-lock.ts:114` | Ký / gỡ ký lấy khóa NCC (`period-lock.ts:8–13`) | Kỳ được ký giữa lúc xem trước và lúc ghi → từ chối, xem trước lại |
| 8 | Transaction | Ngoài transaction: dựng lại, xét, tính mã. Trong: khóa NCC tăng dần, so dấu ERP, ghi. Trần 40 UNC mỗi lô. Không thêm khóa toàn cục | `docs/code-standards.md:299–304` ("không thêm khoá toàn cục"); `material-ledger-service.ts:26` | 40 dòng chạy dưới khoảng 2 s trên VIETPC | Chưa đo: đo ở P10, hạ trần nếu vượt |
| 9 | Audit | `withTransactionalAudit`: trong phạm vi này extension đệm dòng audit thay vì ghi bằng kết nối riêng; trước commit xả bằng `tx.auditLog.createMany` trong `bypassAudit`. Lô lỗi: một dòng audit "thất bại" sau rollback | `lib/prisma.ts:175–230` và chú thích :25–35; `lib/async-context.ts:36` | Mọi ghi trong phạm vi đi qua `tx` | Một ghi dùng `prisma` toàn cục lọt vào phạm vi → mất audit khi rollback. Chặn bằng review và test |
| 10 | Xác nhận | Mã = sha256 của kế hoạch do máy chủ tính: dòng, phía, công trình, mã cảnh báo kèm giá trị, kỳ ghi đè, cờ after_cutoff, xác nhận nguồn, dấu ERP. Lúc ghi, máy chủ tính lại và so | `rule-service.ts:153–160` (tiền lệ); `code-standards.md:314` (mã ack chứa giá trị) | — | Sổ đổi liên tục → chủ phải xem trước lại nhiều lần |
| 11 | Quyền | Một cổng thật: `requireReleasedModuleRequest("hop-tep-ai")` rồi `requireAiOwner`. Không thêm kiểm ACL nghi thức. Test với admin không phải chủ, chủ bị vô hiệu, module chưa phát hành | `lib/ai-spool/ai-read-mode.ts:22–37` | — | — |
| 12 | Nguồn NCC | NCC chỉ lấy từ gán của chủ trên khóa chuẩn hóa chính xác (tên người nhận / mã TK đối ứng); không gợi ý mờ. Gán theo người nhận và theo mã cho hai NCC khác nhau → chặn. Người tải tệp không phải chủ → bắt "xác nhận nguồn" | Gói §3: 61 tên, có điện lực, cấp nước, luật | Chủ đọc cột nguồn ở xem trước | Nhân viên đổi "Ông bà" sang một tên đã gán → chỉ thấy được ở xem trước |
| 13 | Đợt thanh toán | Chặn khi có dòng đợt đang mở (draft/submitted/approved, chưa xóa) cùng cặp, cùng số; xác nhận khi khác số. Chặn khi có dòng sinh từ đợt chưa dùng, cùng NCC, cùng số, trong [−10, +45] ngày. Đóng đợt bị chặn khi trùng dòng lô | `payment-ledger-sync.ts:46, :55, :86`; `payment-service.ts:696–709` | Đợt được duyệt trước khi chi | Đợt tạo *sau* UNC cho cùng khoản → guard ở bước đóng đợt bắt |
| 14 | Ghi phụ khi hoàn tác | Lô ghi lại kỳ tháng nó tạo và phiếu chờ nó đưa vào sổ. Hoàn tác gỡ chúng khi kỳ vẫn chưa ký, là kỳ cuối của cặp và không có phát sinh nào khác; nếu không thì giữ lại và báo | `auto-monthly-period.ts:81–128`; `reconciliation-service.ts:146–167` | — | Có phát sinh khác trong tháng → kỳ giữ lại (đúng nghiệp vụ) |

## 3. Mô hình dữ liệu (migration chỉ thêm; sao lưu DB production trước mỗi lần)

Không thêm cột vào `ledger_transactions`, vì dòng do lô ghi vẫn là dòng `thanh_toan` thường, sửa và xóa được qua đường hiện có.

**`bank_counterparty_mappings`** (đợt 1) — gán của chủ:
- `id`; `kind` CHECK ∈ (`payee`, `account_code`); `key` text ≤ 120, đã chuẩn hóa (giải mã TCVN3, NFC, chữ thường, gộp khoảng trắng; mã TK thống nhất dấu `:` / `.`).
- `target` CHECK ∈ (`supplier`, `not_supplier`, `project`); `supplierId` FK Restrict, null được; `projectId` FK Restrict, null được.
- `createdById`, `updatedById`, `createdAt`, `updatedAt`.
- `UNIQUE (kind, key)`.
- CHECK: (`target='supplier'`) = (`supplierId` IS NOT NULL); (`target='project'`) = (`projectId` IS NOT NULL); `kind='payee'` thì `target` ≠ `project`.
- Sửa tại chỗ, bỏ gán là xóa cứng, cả hai được extension audit. Không xóa mềm rồi tạo lại (kiểu hỏng 15).

**`bank_payment_batches`** (đợt 2) — lô, đứng độc lập với tệp:
- `id`; `status` CHECK ∈ (`posted`, `undone`); CHECK (`status='undone'`) = (`undoneAt` IS NOT NULL).
- `createdById`, `createdAt`.
- Nguồn: `sourceFileId` FK SetNull, kèm ảnh chụp `sourceFilename`, `sourceFileSha256`, `sourceUploaderId`, `sourceAttested` bool.
- `parserVersion`, `uncKeyVersion`, `previewToken` char(64).
- `lineCount` CHECK > 0; `totalAmount` decimal(18,2); `includesAfterCutoff` bool.
- `overrides` Json (kỳ đã ký đã xác nhận: id, NCC, công trình).
- `sideEffects` Json (kỳ tháng đã tạo; id dòng sổ phiếu chờ đã đưa vào sổ, phân biệt tạo mới / hồi sinh).
- Hoàn tác: `undoneAt`, `undoneById`, `undoResult` Json (phần đã gỡ / giữ lại và lý do).

**`bank_payment_lines`** (đợt 2) — liên kết UNC ↔ dòng sổ:
- `id`; `batchId` FK Restrict; `uncKey` text; `ledgerTransactionId` FK Restrict **UNIQUE**.
- Ảnh chụp ngân hàng: `bankDate` date, `amount` decimal CHECK > 0, `description` ≤ 300, `payee` ≤ 120, `counterAccount` ≤ 40, `voucher`, `sourceRow` (chỉ để tham khảo).
- Dấu vân tay ghi: `partyId`, `projectId`, `entityId`, `ledgerDate`, `amountTt`, `amountHd`, `side` CHECK ∈ (`both`, `tt`, `hd`).
- CHECK phía: `both` thì TT = HĐ = amount; `tt` thì TT = amount, HĐ = 0; `hd` thì TT = 0, HĐ = amount.
- CHECK `ledgerDate = bankDate` (ngày sổ = ngày UNC).
- Nguồn gán: `supplierSourceKind` CHECK ∈ (`payee`, `account_code`), `supplierSourceKey`, `projectSource` CHECK ∈ (`rule`, `account_code`, `both`), `ruleId` null được.
- `acks` Json (mã cảnh báo đã xác nhận, kèm giá trị); `undoneAt` null được.
- Chỉ mục:
  - **`UNIQUE (uncKey) WHERE "undoneAt" IS NULL`**: bất biến chống trùng;
  - `(batchId)`;
  - `(partyId, projectId, bankDate)`: guard đóng đợt và lưới 2;
  - `(supplierSourceKind, supplierSourceKey)`: khi sửa gán, tìm lô bị ảnh hưởng.

CHECK và chỉ mục từng phần viết bằng SQL tay trong migration (theo tiền lệ `supplier_recon_pair_period_unique`, `schema.prisma:1139–1140`).

## 4. Phases

### Đợt phát hành 1 — chỉ xem (một PR, khoảng 6,5 ngày)

**P1 — Đọc mẫu "Sổ chi tiết tài khoản" (1,5 ngày).**
- Mục tiêu: nhận diện được mẫu mới, đủ 156 dòng chi TK 331 kèm người nhận.
- Sửa `bank-ledger-layout.ts`:
  - thêm loại sổ `account_detail_all` khi tiêu đề đúng "so chi tiet tai khoan" và không có số TK; không chạm `startsWith("so chi tiet tk")` ở :104;
  - tên cột theo loại sổ: "tk doi ung", "ps no" = thu, "ps co" = chi, "ong ba";
  - tách `bank-ledger-columns.ts` nếu tệp vượt 200 dòng.
- Sửa `bank-ledger-parse.ts`:
  - giải mã TK đối ứng (:196) và người nhận;
  - ngày có khoảng trắng đầu;
  - giữ dòng hoàn tiền / đảo của TK 331 thành `counterEntries` (ngày, tiền, TK, người nhận, diễn giải) thay vì chỉ đếm (:203–207).
- Sửa `bank-reconcile-types.ts`: `BANK_LEDGER_PARSER_VERSION = 2` (bản đọc cũ thành "cũ" qua `isStaleRead`); `payee` null được; `tk` ≤ 40; `counterEntries` ≤ 500; nhãn loại sổ mới.
- Test: `bank-ledger-parse.test.ts`, `bank-ledger-fixture.ts` với dữ liệu giả TCVN3 có "§", ba dòng tóm tắt ở đầu bảng, dòng chữ ký cuối, cả hai dấu phân cách mã. Mẫu cũ đọc ra như trước.

**P2 — Gán người nhận / mã TK (1,5 ngày).**
- Migration `bank_counterparty_mappings`.
- Tạo `lib/hop-tep-ai/bank-reconcile/counterparty-mapping.ts`: bộ chuẩn hóa đóng băng; danh sách / đặt / bỏ gán; ghi từng dòng trong `withUserContext`.
- Thêm action đặt / bỏ gán vào `bank-reconcile-actions.ts`, dùng guard có sẵn.
- Tạo `bank-mapping-panel.tsx`: các tên người nhận và mã của tệp, kèm số dòng và tổng tiền; chọn NCC còn sống, công trình, hoặc "không phải NCC". Không gợi ý mờ.
- Cập nhật `test/unit/module-release-entrypoints.test.ts:274–292` (danh sách lib không "use server") và mô tả mục `lib-hop-tep-ai-bank-reconcile` trong `test/risk-manifest-lib-server-actions.ts:55`.
- Test: unit cho chuẩn hóa, integration cho service.

**P3 — Một bộ dựng đầu vào, bộ khớp biết NCC (2 ngày).**
- Tạo `reconcile-input-builder.ts`, dùng chung cho `reconcile-data.ts:62–65` và `rule-service.ts:119–137`.
- `reconcile-erp-source.ts` nạp thêm: gán; `thanh_toan` sổ nhân công (chỉ cho lưới 2); dòng đợt đang mở; dòng sinh từ đợt.
- Thứ tự ưu tiên khi suy phạm vi và NCC:
  1. quy tắc `out_of_scope`;
  2. gán "không phải NCC";
  3. công trình từ quy tắc ∪ mã TK cấp công trình (dùng khi khớp);
  4. NCC từ người nhận, rồi mới tới mã TK cấp NCC.
- Sửa `reconcile-match.ts` / `reconcile-work.ts`: ưu tiên cùng NCC trong từng bước cửa sổ; cờ khớp NCC khác.
- Bật chiều ngược cho `account_detail_all` (`reconcile-erp-source.ts:110`, `reconcile-data.ts:83`).
- Test: kết quả của `bank-reconcile-results.test.ts` giữ nguyên khi không có NCC; thêm ca ưu tiên NCC; test chẵn lẻ: xem trước quy tắc và báo cáo cho cùng trạng thái trên cùng tệp.

**P4 — "Ghi được?" chạy thử, giao diện, Excel (1,5 ngày).**
- Tạo `write-eligibility.ts` (thuần). Mỗi UNC trả một trong ba: `writable`, `needs_ack(mã kèm giá trị)`, `blocked(lý do)`.
- Hiện cột và bộ đếm trên `bank-reconcile-tables.tsx`, `-summary.tsx`, `-how-to-read.tsx`, gồm "Trước mốc chuyển đổi" và tách "Sau ngày dữ liệu ERP" thành trước / sau mốc.
- Thêm cột NCC, nguồn gán, lý do vào `reconcile-export-sheets.ts`.
- Test: `bank-write-eligibility.test.ts` dạng bảng, mỗi mã một ca; cập nhật test view / export.

### Đợt phát hành 2 — ghi theo lô và hoàn tác (một PR, khoảng 10,5 ngày)

**P5 — Audit theo transaction (1 ngày).**
- Sửa `lib/async-context.ts`: thêm `withTransactionalAudit` (ALS ghim vào `globalThis` như `bypassAudit`).
- Sửa `lib/prisma.ts`: hook create / update / delete đệm dòng audit khi đang trong phạm vi; ngoài phạm vi hành vi không đổi.
- Cập nhật ghi chú audit ở `docs/code-standards.md:213–215`.
- Test: unit (trong phạm vi không ghi qua `base`); integration (rollback thì 0 dòng audit, commit thì đúng một dòng mỗi lần ghi, đúng `userId`).

**P6 — Bảng lô, khóa UNC, ưu tiên liên kết (1,5 ngày).**
- Migration hai bảng, kèm chỉ mục từng phần và CHECK.
- Tạo `unc-key.ts`.
- Bộ dựng nạp liên kết còn hiệu lực:
  - khóa có trong tệp → UNC "Đã ghi sổ" (`pass: "bank_link"`), dòng sổ bị lấy ra **trước** `mergeLedger`, kèm cờ lệch;
  - khóa không có trong tệp → dòng sổ ở lại kho khớp.
- Ngày cắt bỏ dòng có liên kết.
- Lưới 2 trong `write-eligibility.ts`: dòng lô chưa dùng ở gần; cùng khóa nhưng người nhận / TK khác lô cũ → chặn "mâu thuẫn với lô #N".
- Test: đảo thứ tự dòng, dòng giống hệt, tệp không có người nhận, lệch, khóa vắng mặt.

**P7 — Ghi (2,5 ngày).**
- Tạo `bank-payment-plan.ts`: kế hoạch, mã, `paymentDataStamp`. Dấu gồm `thanh_toan` cả hai sổ trong cửa sổ (id, `updatedAt`, `deletedAt`), Chi tiền Dự án trong cửa sổ, dòng đợt đang mở, ngày cắt.
- Tạo `bank-payment-commit.ts`, chạy theo thứ tự:
  1. Ngoài transaction: tính lại kế hoạch, mã phải khớp.
  2. Trong `withUserContext` + `withTransactionalAudit` + `$transaction`: `lockSuppliers(tất cả NCC)`, so dấu, đọc mốc (null → từ chối).
  3. Tạo lô.
  4. Với từng dòng, sắp theo NCC, công trình, ngày: kiểm ngày sau mốc; kỳ đã ký phải bằng tập đã xác nhận; ghi bằng `new LedgerService("material")` hoặc instance ghi đè cục bộ; chụp ảnh kỳ của cặp trước và sau; tạo dòng liên kết. Vi phạm chỉ mục duy nhất → "UNC đã ghi ở lô khác".
  5. Đông cứng lại theo cặp từ ngày sớm nhất; lưu `sideEffects`; xả audit.
  6. Lỗi ở bất kỳ bước nào → ném ngay, không try/catch từng dòng (`code-standards.md:310`). Sau rollback ghi một dòng audit "thất bại".
- Tạo `bank-payment-actions.ts` ("use server", mỗi hàm một guard).
- Guard đóng đợt trong `lib/payment/payment-ledger-sync.ts`, trước :79: có dòng lô còn hiệu lực cùng cặp, `amount = soDuyet`, ngày trong [lúc tạo đợt − 10 ngày, ngày đóng] → `MaterialScopeError` nêu tên lô.
- Thêm mục risk-manifest mới, mức P0.

**P8 — Hoàn tác (2 ngày).**
- Tạo `bank-payment-undo.ts`.
- Xem trước liệt kê: dòng sẽ xóa; dòng lệch (trước / sau); dòng đã bị xóa tay; kỳ đã ký bị ảnh hưởng (cần ghi đè); kỳ tháng / phiếu chờ gỡ được hay giữ lại.
- Commit:
  1. Tính lại và so mã.
  2. Khóa NCC (theo dấu vân tay ∪ NCC hiện tại của dòng).
  3. `SELECT … FOR UPDATE` dòng lô; trạng thái phải là `posted`.
  4. `softDelete` bằng service thường, hoặc instance ghi đè với kỳ đã xác nhận; đông cứng lại.
  5. Gỡ ghi phụ khi đủ điều kiện (mục 2 dòng 14): phiếu chờ gỡ như `locked-delivery-edit.ts:208–211`, kỳ gỡ theo điều kiện của `reconciliation-service.ts:156–166`.
  6. Đặt `undoneAt` cho lô và các dòng.
- Hoàn tác chỉ cần `batchId`, không cần tệp.

**P9 — Giao diện (2 ngày).**
- Trên bảng báo cáo:
  - chọn UNC `writable` / `needs_ack`;
  - chọn phía TT / HĐ / cả hai (mặc định cả hai);
  - chọn công trình, chỉ trong tập ứng viên;
  - ô xác nhận từng cảnh báo.
- Hộp xem trước: tổng tiền theo cặp, kỳ đã ký cần ghi đè, cờ after_cutoff, xác nhận nguồn.
- Danh sách lô và hộp hoàn tác (`bank-payment-batches.tsx`) hiện ở trang `/hop-tep-ai` (chỉ chủ AI) và ở trang báo cáo.
- Revalidate các trang `cong-no-vt` và `vat-tu-ncc` như `material-ledger-service.ts:19, :44–48`.

**P10 — Kiểm, đo, phát hành (1,5 ngày).**
- Ma trận integration trên Postgres tạm của phiên (cổng 5436).
- Đo một lô 40 dòng có kỳ tháng tự tạo và đông cứng lại. Vượt 2 s thì hạ trần.
- Chạy thử trên bản dev (5434) trước production.
- Cập nhật `docs/system-architecture.md`, `docs/project-changelog.md`.

**Ma trận test:**

| Tầng | Ca |
|---|---|
| Unit (thuần) | Đọc mẫu mới / cũ; khóa UNC (bất biến khi đảo thứ tự, nhóm giống hệt, có version); chuẩn hóa gán; thứ tự ưu tiên; ưu tiên NCC; liên kết lấy dòng ra trước khi gộp; từng mã "ghi được?"; mã đổi khi phía / công trình / xác nhận / dấu đổi |
| Integration | Ghi thành công (dòng, liên kết, audit đúng một lần, ghi phụ được chụp); lỗi ở dòng cuối thì rollback sạch, kể cả audit; mã cũ; hai lô đồng thời; tệp thứ hai cùng UNC; trước mốc kể cả khi ghi đè; mốc null; kỳ ký phủ ngày / kỳ ký sau ngày / ký giữa chừng; hoàn tác (gỡ ghi phụ, giữ ghi phụ, dòng lệch, hoàn tác hai lần, sau khi bỏ tệp, kỳ đã ký); đợt mở chặn ghi; đóng đợt bị chặn; quyền (không phải chủ, chủ bị vô hiệu, module tắt) |
| Thủ công / E2E | Chủ mở tệp thật (ngoài repo): 156 dòng; đợt 2 ghi thử trên bản dev, mở lại thấy "Đã ghi sổ", hoàn tác |

**Rollback:**
- Đợt 1: revert PR. Bảng gán vô hại, giữ lại được; bản đọc version 2 hóa "cũ" với code cũ, bấm "Đọc lại tệp".
- Đợt 2:
  - Lô sai: hoàn tác trên giao diện.
  - Revert code: dòng sổ đã ghi vẫn là dòng `thanh_toan` hợp lệ; bộ khớp của đợt 1 khớp chúng như dòng thường; bảng lô nằm yên.
  - Migration chỉ thêm, nên không cần migration ngược.

**Phân việc chạy song song:**
- P1 ∥ P2: không chung tệp; chỉ P2 chạm `schema.prisma` ở đợt 1.
- P5 ∥ P6: P5 sở hữu `lib/prisma.ts` và `lib/async-context.ts`; P6 sở hữu `schema.prisma`.
- P7 → P8 → P9 chạy tuần tự.

## 5. Xử lý kiểu hỏng 0–15

| # | Cách xử lý | Ở đâu |
|---|---|---|
| 0 | "Ghi được?" chặn `before_cutover`. Trong transaction, ngày ≤ mốc bị từ chối cứng trước khi chọn service; mốc null cũng từ chối. Không bao giờ dùng instance ghi đè cho kind `cutover` | P4 `write-eligibility.ts`; P7 `bank-payment-commit.ts` |
| 1 | Chặn khi có dòng đợt mở cùng cặp, cùng số; xác nhận khi khác số. Chặn khi có dòng sinh từ đợt chưa dùng trong [−10, +45] ngày, vì ngày đóng đợt nằm ngoài cửa sổ khớp. Guard ở bước đóng đợt | P3, P4; P7 `payment-ledger-sync.ts` |
| 2 | Không lọc theo NCC, chỉ ưu tiên. Khớp NCC khác vẫn "Đã ghi sổ" và không ghi được. Sổ nhân công cùng số trong ±10 ngày → xác nhận. Không nới cửa sổ cho dòng chưa rõ công trình | P3, P4 |
| 3 | Ngày cắt bỏ dòng có liên kết. `after_cutoff` chỉ ghi được khi bật cờ lô có trong mã. Chiều ngược bật cho `account_detail_all` | P3; P6; P9 |
| 4 | Lô là bảng riêng, chụp sẵn dữ liệu UNC, FK tới tệp là SetNull. Danh sách lô ở `/hop-tep-ai`. Hoàn tác chỉ cần `batchId` | P6, P8, P9 |
| 5 | Khóa theo nội dung, không theo dòng Excel. Dấu vân tay so mỗi lần mở. Dòng có liên kết bị lấy ra trước `mergeLedger` | P6 `unc-key.ts`, `reconcile-input-builder.ts` |
| 6 | Phần nặng ngoài transaction. Trong transaction chỉ so dấu và ghi. Trần 40 dòng; đo trên bản dev; chỉ khóa NCC | P7, P10 |
| 7 | Chỉ dùng gán chính xác của chủ. Mâu thuẫn người nhận ↔ mã → chặn. Tổng / số dư lệch → không ghi được. Người tải không phải chủ → xác nhận nguồn trong mã. Mâu thuẫn với lô cũ → chặn | P2, P4, P6, P7 |
| 8 | Một `reconcile-input-builder.ts` dùng chung cho báo cáo, xem trước quy tắc và kế hoạch ghi; có test chẵn lẻ | P3 |
| 9 | Không sửa `period-lock.ts` hay guard của `LedgerService`. Dùng `lockedKindOf`, instance ghi đè tạo cục bộ, `refreezeSignedPeriodsFrom` | P7, P8 |
| 10 | Một cổng thật (`requireAiOwner`), test được bằng người không phải chủ. Mọi xác nhận nằm trong mã của kế hoạch do máy chủ tính lại | P7, P8, P10 |
| 11 | Phạm vi audit theo transaction giữ cả audit của ghi phụ (kỳ tháng, phiếu chờ); đông cứng lại vốn ghi audit trong `tx`. Lần thử lỗi được ghi riêng | P5, P7 |
| 12 | `sideEffects` ghi lại kỳ và phiếu chờ. Hoàn tác gỡ khi chứng minh được an toàn, ngược lại giữ và báo trong `undoResult` | P7, P8 |
| 13 | Đọc giữ `counterEntries`. Bút toán đảo / trả lại cùng số, cùng người nhận hoặc mã, trong 35 ngày sau UNC → chặn. Lô đã ghi mà sau đó gặp bút toán đảo → cờ trên danh sách lô | P1, P4, P6 |
| 14 | Thứ tự ưu tiên: quy tắc `out_of_scope` > "không phải NCC" > gán NCC. Dòng liên kết lưu nguồn gán (loại + khóa). Sửa gán thì hiện các lô bị ảnh hưởng; báo cáo gắn cờ khi gán hiện tại khác lúc ghi | P3, P2, P6 |
| 15 | Giải mã TK trước khi chuẩn hóa. Không gợi ý mờ. Sửa gán tại chỗ, có audit | P1, P2 |

## 6. "Sau ngày dữ liệu ERP"

**Đề xuất:**
- Đợt 2 cho ghi `after_cutoff` (chỉ UNC sau mốc), nhưng chỉ khi chủ bật một cờ ở cấp lô. Cờ nằm trong mã xem trước và được lưu ở `includesAfterCutoff`.
- Cờ này có ba chốt an toàn:
  - ngày cắt bỏ dòng do lô ghi, nên ghi một dòng không làm dòng khác đổi trạng thái;
  - chiều ngược bật cho mẫu mới, nên khoản nhân viên nhập tay trùng về sau sẽ hiện ra;
  - lưới 2 và cờ "dòng lô không thấy trong tệp" trên danh sách lô.
- Lý do: nếu chỉ cho ghi "Chưa ghi nhận", tính năng chỉ ghi được khoản mà nhân viên *chưa kịp* nhập nhưng đã nhập khoản sau nó. Các UNC mới nhất, đúng phần chủ cần, sẽ bị khóa vĩnh viễn cho tới khi có người nhập tay, và lúc đó tính năng không còn cần nữa.

**Điểm quyết định cho chủ (sau khi đợt 1 chạy trên tệp thật):**
- Bộ đếm sẽ tách 27 UNC sau mốc thành "Chưa ghi nhận" và "Sau ngày dữ liệu ERP".
- Nếu nhóm sau gần bằng 0: giữ cờ tắt, không cần quyết gì thêm.
- Nếu đáng kể, chủ trả lời một câu: «Từ ngày bật ghi từ báo cáo, còn ai nhập tay thanh toán ngân hàng cho NCC không?»
  - "Không": dùng cờ.
  - "Có": chỉ ghi "Chưa ghi nhận", vì cảnh báo ở lưới nhập tay đã bị bác.

## 7. Chỗ một phương án tối giản sẽ để hở

- Tin liên kết mà không so dấu vân tay: dòng sổ bị sửa số tiền hay NCC vẫn hiện "Đã ghi sổ"; nếu ngược lại coi lệch là "chưa ghi" thì UNC bị ghi lần hai. Ở đây, lệch chỉ gắn cờ và liên kết vẫn chặn ghi lại.
- Dùng `adminOverride` cho "kỳ đã ký" mà không kiểm mốc riêng: `period-lock.ts:114` bỏ qua cả guard mốc, nên UNC trước 26/10 lọt vào sổ, đúng kiểu trừ nợ hai lần mà chủ đã cấm.
- Chỉ xét kỳ đã ký *phủ* ngày ghi: ghi vào kỳ chưa ký vẫn đổi số đầu kỳ của kỳ đã ký *sau* nó. Ở đây tập cần xác nhận chính là tập `refreezeSignedPeriodsFrom` sẽ đông cứng lại.
- Chỉ chống trùng bằng khóa: kế toán sửa diễn giải giữa hai lần xuất là đủ sinh khóa mới; dòng đợt thanh toán ghi theo ngày đóng nằm ngoài cửa sổ 10 ngày. Cả hai cần lưới 2.
- Để audit tự động như hiện tại: mỗi lô lỗi để lại audit "create" của dòng sổ, kỳ tháng và phiếu chờ không tồn tại; còn bọc `bypassAudit` thì mất audit của ghi phụ.
- Hoàn tác chỉ xóa dòng lô: phiếu chờ đã bị đưa vào sổ, nên số dư cặp sau hoàn tác khác trước lô, dù sổ trông như "đã hoàn tác".

## 8. Rủi ro còn lại và câu hỏi chưa giải

**Rủi ro:**
- **Thời gian giữ khóa** trên VIETPC chưa đo (gói §6). Giảm bằng trần 40 dòng và phép đo ở P10. Nếu một lô có nhiều kỳ đã ký phải đông cứng lại, lô có thể vượt 2 s: hạ trần, hoặc tách lô theo NCC (vẫn mỗi lô một transaction).
- **Sửa `lib/prisma.ts`** chạm hợp đồng toàn cục. Phạm vi là tùy chọn, ngoài phạm vi hành vi không đổi, nhưng cần review riêng và cập nhật `code-standards.md`.
- **Khe tranh chấp còn lại:** dòng nhập tay cùng lúc dưới NCC *không* bị khóa (khác NCC của lô) có thể chen giữa lúc so dấu và lúc commit. Không có khóa toàn cục (theo chuẩn), nên phát hiện sau, qua chiều ngược và lưới 2.
- **Dấu ERP chặt:** mọi thay đổi `thanh_toan` trong cửa sổ đều bắt xem trước lại. An toàn, nhưng có thể phiền khi nhân viên đang nhập.
- **Guard đóng đợt** có thể chặn nhầm khi một khoản trả riêng trùng số với dòng đợt. Lối ra là hoàn tác lô; đợt đã duyệt không bỏ dòng được.

**Câu hỏi cho chủ / người duyệt:**
1. Quyết định ở mục 6: có bật được cờ `after_cutoff` không?
2. Chủ chấp nhận *phát hiện* sửa tay trên dòng lô (cờ "lệch", xác nhận khi hoàn tác) hay muốn *khóa* dòng lô như dòng sinh từ đợt? Khóa thì phải sửa `LedgerService` và `AUTO_GENERATED_GUARD`.
3. Dòng "chỉ ở Chi tiền Dự án" có nên ghi được (có xác nhận), hay luôn để nhập tay?
4. Khi người tải tệp không phải chủ, một ô "xác nhận nguồn" có đủ, hay chỉ cho ghi từ tệp do chủ tự tải?
5. Trần 40 UNC mỗi lô có hợp với nhịp làm việc không (hiện có 27 UNC sau mốc)?
6. `status` của dòng ghi: theo mặc định của `transactionSchema` (`pending`, `lib/cong-no-vt/schemas.ts:42`) hay `paid`? Tổng hợp công nợ không đọc trường này.
