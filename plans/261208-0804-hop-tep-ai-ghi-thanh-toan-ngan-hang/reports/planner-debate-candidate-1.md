# Phương án 1 — TỐI GIẢN: ghi thanh toán NCC thẳng từ báo cáo đối chiếu ngân hàng

Đầu vào: `reports/debate-evidence-packet.md`. Mọi `file:line` dưới đây đã kiểm lại trên code ngày 09/12/2026. Không có tên, mã đối tượng hay số tiền thật.

## 1. Cách tiếp cận

- **Bộ khớp hiện có là nguồn sự thật duy nhất cho câu hỏi "UNC đã có trong sổ chưa".** Nó dựng lại mỗi lần mở và không lọc theo NCC. Vì vậy, sau khi ghi một lô, lần mở sau tự thấy dòng sổ mới và đưa UNC sang "Đã ghi sổ". Phương án không lưu báo cáo và không thêm bảng liên kết UNC ↔ dòng sổ.
- **Chỉ thêm ba thứ dữ liệu:**
  1. bảng gán `(mã đối tượng, người nhận) → NCC | "không phải NCC" [+ công trình]` (đợt 1);
  2. bảng lô ghi (đợt 2);
  3. hai cột trên `ledger_transactions` là `bankBatchId` và `bankUncKey`, kèm chỉ mục duy nhất một phần trên `bankUncKey` của dòng còn sống (đợt 2).
- **Chỉ mục duy nhất là chốt chống ghi trùng rẻ nhất chạy được dưới khóa.** Xóa mềm dòng sổ, dù tay hay bằng hoàn tác, tự giải phóng khóa UNC mà không cần đồng bộ thêm.
- **Ghi qua `LedgerService.create` giống hệt đường nhập tay.** Kỳ đã ký sau mốc dùng một instance ghi đè tạo cục bộ, rồi gọi `refreezeSignedPeriodsFrom`. UNC trước mốc không bao giờ được ghi.
- **Xem trước và ghi dùng cùng một hàm dựng kế hoạch.** Client chỉ gửi lại lựa chọn và mã xem trước. Mã này là sha256 của kế hoạch máy chủ tính, gồm cả danh sách dòng cần ghi đè.
- **Transaction ghi không dựng lại đối chiếu.** Nó chỉ khóa NCC, chạy một truy vấn `updatedAt` để biết có gì đổi kể từ lúc tính lại, rồi ghi.
- **Một hàm dựng đầu vào bộ khớp dùng chung** cho báo cáo, xem trước quy tắc và ghi lô, nên các màn hình không thể lệch nhau.
- **Đợt 1 đã tính sẵn cột "Ghi được / lý do không ghi"** (hàm thuần, chỉ đọc). Nhờ đó chủ thấy số thật trước khi có nút ghi, kể cả bao nhiêu trong 27 UNC sau mốc rơi vào "Sau ngày dữ liệu ERP".

## 2. Quyết định chính

| Vấn đề | Quyết định | Bằng chứng | Giả định chịu lực nhất | Hỏng đầu tiên ở đâu |
|---|---|---|---|---|
| Khóa gán NCC | Khóa là cặp (mã đối tượng đã giải mã TCVN3, người nhận đã chuẩn hóa), so khớp chính xác. Không gợi ý, không tự áp theo tên NCC | Gói §3: 77 cặp, 61 tên, 26 mã; nửa số mã cấp công trình, nửa cấp NCC | Sửa ô "Ông bà" hoặc TK đối ứng thường tạo ra một cặp chưa gán, chứ không trúng một cặp đã gán khác | Tệp bị sửa có chủ đích để trúng đúng một cặp đã gán. Khi đó chỉ bộ khớp (số tiền, ngày, công trình) chặn ghi trùng |
| Công trình | Lấy hợp ứng viên của quy tắc diễn giải với công trình của cặp gán. Chỉ ghi được khi hợp có đúng 1 công trình. Quy tắc `out_of_scope` và điện nước luôn thắng gán | `inferProject` description-rules.ts:77–94, ngoài phạm vi xét trước ở :80 | Quy tắc diễn giải ghi lại tri thức "ERP ghi khoản này ở công trình nào", nên không được để gán ghi đè | Chủ gán công trình khác với quy tắc: dòng không ghi được cho tới khi sửa một bên. Đây là hỏng an toàn |
| "Bộ khớp biết NCC" | Không lọc theo NCC. Chỉ phá hòa: cùng độ lệch ngày thì ưu tiên dòng sổ cùng NCC. Thêm cờ "Đã ghi sổ dưới NCC khác" (vẫn không ghi được) | Ở reconcile-match.ts:37 và :49, dòng thắng chỉ đổi khi `gap < best.gap` | Phá hòa không đổi số UNC khớp, chỉ đổi dòng ERP nào bị dùng | Lượt N:1 và 1:N giữ nguyên, nên vẫn có thể ghép nhầm NCC trong tổ hợp (chỉ hiện cờ) |
| Dòng ghi được | Trạng thái `missing` (thêm `after_cutoff` nếu chủ chọn, xem mục 6). Đồng thời: ngày > mốc, kênh ngân hàng, mẫu mới, cặp đã gán NCC còn sống, đúng 1 công trình có Chủ thể, không có gợi ý trùng, không trùng số tiền ở sổ nhân công, không bị đảo hoặc trả lại, cặp NCC × công trình không có đợt thanh toán đang mở | Gói §2 (quyết định 09/12), §5 | Chặn nhiều mà vẫn để lại đủ dòng ghi được để tính năng có ích | Nếu đợt 1 cho thấy phần lớn dòng bị chặn vì gợi ý trùng, phải bàn lại (mục 8) |
| Khóa UNC | `sha256(ngày│số tiền│diễn giải chuẩn hóa│mã│người nhận)`, cộng số thứ tự trong lớp các dòng giống hệt | Gói §3: thứ tự dòng trong ngày không cố định; 14 cặp (ngày, tiền) lặp trong một tệp | Các dòng giống nhau ở mọi trường thì hoán đổi được cho nhau | Hai tệp có số bản giống hệt khác nhau trong cùng một ngày (tệp cắt giữa ngày): khóa lệch nhưng bộ khớp vẫn chặn |
| Liên kết UNC ↔ dòng sổ | Lưu bằng cột trên dòng sổ kèm partial unique, không dùng bảng liên kết riêng | Đã có tiền lệ partial unique cho `deliveryId` / `paymentRoundItemId` (schema.prisma:1257–1259) | Dòng sổ được sửa tay vẫn giữ cột, vì `updateRow` (ledger-service.ts:283–316) chỉ ghi các trường có tên trong lệnh | Xem kiểu hỏng 5: dòng đã sửa vẫn giữ khóa, báo cáo phải gắn cờ |
| "Đã ghi sổ" | Trạng thái lấy từ bộ khớp. Khóa UNC chỉ dùng để kiểm chéo: nếu một lớp UNC có L khóa còn sống mà bộ khớp khớp ít hơn L dòng của lớp, báo "Dòng sổ ghi từ lô #B không còn khớp" và dòng đó không ghi được | Gói §5.5 | — | Dòng sổ bị sửa sang số tiền khác: UNC hiện cờ, không mở lại để ghi |
| Transaction ghi | Tính lại kế hoạch ngoài transaction, rồi so mã. Transaction (60 s / chờ 10 s) khóa mọi NCC theo id tăng dần, sau đó chạy một truy vấn `updatedAt ≥ lúc tính lại` trên `thanh_toan` (vật tư + nhân công) và Chi tiền Dự án của các công trình liên quan, rồi mới ghi. Trần 50 dòng mỗi lô | Cùng mẫu với bulk upsert: material-ledger-service.ts:284–305, `LONG_TX_OPTIONS` :26 | Ghi 50 dòng kể cả tự tạo kỳ chạy dưới 2 s | Tự tạo kỳ phải đưa nhiều phiếu chờ vào sổ, transaction dài ra. Phải đo trước khi phát hành |
| Ghi đè kỳ đã ký | Phân loại từng dòng bằng `lockedKindOf`. Dòng "signed" cần cờ xác nhận, cờ này gắn vào mã xem trước. Dòng "cutover" làm hủy cả lô. Instance ghi đè tạo cục bộ trong module ghi | locked-delivery-edit.ts:47 và :167. period-lock.ts:114: ghi đè bỏ qua cả guard mốc chuyển đổi | Danh sách kỳ đã ký không đổi giữa lúc xem trước và lúc ghi; nếu đổi thì mã đổi | Kỳ được ký chen giữa lúc tính lại và lúc khóa: guard thường ném lỗi, cả lô quay lui |
| Audit | Dùng audit tự động sẵn có. Lô lỗi thì ghi bù audit `rolled_back` cho các audit `create` của chủ kể từ lúc bắt đầu mà bản ghi không tồn tại | lib/prisma.ts:175–189 và :100–114: audit ghi trên kết nối riêng và không xét `bypassAudit` | Lô lỗi hiếm, vì kế hoạch đã kiểm đủ trước transaction | Audit `update` của dòng phiếu được hồi sinh trong lô lỗi không được ghi bù (mục 8) |
| Hoàn tác | Xóa mềm mọi dòng còn sống của lô qua `LedgerService`; kỳ đã ký thì ghi đè rồi đông cứng lại. Kỳ tháng tự tạo và phiếu chờ đã vào sổ được giữ nguyên, lô ghi lại điều này và màn hoàn tác nói rõ | auto-monthly-period.ts:81–128; `softDelete` ledger-service.ts:318 | Lần ghi kế tiếp trong tháng đó sẽ tạo lại đúng trạng thái này. Xóa tay một dòng cũng để lại trạng thái này | Chủ muốn gỡ kỳ: dùng đường gỡ kỳ hiện có |
| Danh sách lô | Đặt ở trang danh sách Hộp tệp AI (chỉ chủ thấy), không phụ thuộc bản đọc | Bỏ tệp sổ ngân hàng sẽ xóa bản đọc (inbox-store.ts:126–130) | — | — |
| Chiều ngược | Thêm `bookKind` mới cho mẫu "Sổ chi tiết tài khoản"; `reverseEnabled` bật cho loại sổ này | reconcile-erp-source.ts:110 | Chủ đã xác nhận ngày 09/12 rằng tệp này là toàn bộ TK 112 | Có người tải lên sổ một tài khoản con dùng cùng tiêu đề: chiều ngược thừa dòng (chỉ ảnh hưởng hiển thị) |

## 3. Mô hình dữ liệu (migration chỉ thêm)

**Đợt 1 — bảng `bank_payee_assignments`** (cần thiết: không bảng nào hiện có lưu được "người nhận này là NCC nào"):

```
id serial PK
code text NOT NULL          -- mã đối tượng sau giải mã TCVN3, viết hoa; '' khi dòng không có mã
payee text NOT NULL         -- "Ông bà" chuẩn hóa (normalizeDesc: NFC, chữ thường, gộp khoảng trắng)
supplierId int NULL  FK suppliers ON DELETE RESTRICT
projectId  int NULL  FK projects  ON DELETE RESTRICT
notSupplier boolean NOT NULL DEFAULT false
createdAt, updatedAt
UNIQUE (code, payee)
CHECK ((notSupplier AND supplierId IS NULL AND projectId IS NULL) OR (NOT notSupplier AND supplierId IS NOT NULL))
CHECK (char_length(code) <= 40 AND char_length(payee) BETWEEN 1 AND 120)
```

- **Không có `createdById` / `deletedAt`.** Nhật ký audit đã ghi ai làm gì. Đổi gán là `update` tại chỗ, giữ nguyên id để lô truy được nguồn gốc. Không có thao tác "bỏ gán", chỉ có đổi sang NCC khác hoặc sang "không phải NCC".
- **`projectId` là cột tùy chọn duy nhất cần thêm.** Không có nó, UNC có mã cấp công trình nhưng diễn giải không trúng quy tắc nào sẽ không bao giờ ghi được.

**Đợt 2 — bảng `bank_payment_batches`** (cần thiết: hoàn tác, ai/khi nào, ảnh chụp nguồn gốc phải sống lâu hơn tệp):

```
id serial PK
sourceItemId int NULL FK ai_inbox_files ON DELETE SET NULL
sourceSha256 char(64) NOT NULL
createdById text NOT NULL FK users;  createdAt timestamptz DEFAULT now()
undoneAt timestamptz NULL;  undoneById text NULL FK users
rows jsonb NOT NULL          -- [{uncKey, ledgerId, date, amount, side, supplierId, projectId, assignmentId, code, payee, override}]
sideEffects jsonb NOT NULL DEFAULT '{}'   -- id kỳ tháng tự tạo, id dòng lấy hàng của phiếu chờ đưa vào sổ
CHECK ((undoneAt IS NULL) = (undoneById IS NULL));  CHECK (jsonb_typeof(rows) = 'array')
```

**Đợt 2 — thêm vào `ledger_transactions`:**

```
+ bankBatchId int NULL FK bank_payment_batches ON DELETE RESTRICT
+ bankUncKey  text NULL
CHECK ((bankBatchId IS NULL) = (bankUncKey IS NULL))
UNIQUE INDEX ledger_tx_bank_unc_live_unique ON ledger_transactions ("bankUncKey")
  WHERE "bankUncKey" IS NOT NULL AND "deletedAt" IS NULL
INDEX ledger_tx_bank_batch_idx ON ledger_transactions ("bankBatchId") WHERE "bankBatchId" IS NOT NULL
```

- **Không thêm CHECK về loại giao dịch.** Nếu có, người khác sẽ không sửa được loại của dòng; báo cáo đã có cờ kiểm chéo cho trường hợp này.
- **`LedgerTransactionInput` (lib/ledger/ledger-types.ts:8) thêm hai trường tùy chọn**, và `createRow` (ledger-service.ts:213) ghi chúng. Hai trường này không vào `transactionSchema` (lib/cong-no-vt/schemas.ts:28), nên đường nhập tay không tự đặt được khóa UNC.

**Bản đọc `extraction` (JSON, không đổi DB):**
- `BANK_LEDGER_PARSER_VERSION` lên 2.
- `bookKind` thêm giá trị cho mẫu "Sổ chi tiết tài khoản".
- Mỗi khoản phải trả thêm `payee` và `code`.
- Thêm danh sách có trần `returns` (thu TK 331 và chi âm TK 331: ngày, số tiền, mã, người nhận, diễn giải), thay cho việc chỉ đếm.

## 4. Phases

### Đợt 1 — chỉ xem (một PR)

**A. Đọc mẫu mới (1,5 ngày)**
- **Mục tiêu:**
  - nhận diện tiêu đề "Sổ chi tiết tài khoản";
  - nhận diện cột theo bí danh: `tk doi ung` cho tài khoản, `ps no` cho thu, `ps co` cho chi, và `ong ba` (bắt buộc với loại sổ mới);
  - giải mã ô TK đối ứng trước khi tách tài khoản và mã (dấu ":" hoặc ".");
  - giữ `returns`; nâng phiên bản bản đọc.
- **Tệp:**
  - sửa `bank-reconcile-types.ts`, `bank-ledger-layout.ts`, `bank-ledger-parse.ts`;
  - tách `readBankLedgerBuffer` và `ledgerCheckFailures` sang tệp mới `bank-ledger-read.ts`, vì tệp parse đã 293 dòng;
  - sửa `handoff-bank-ledger.ts` (import);
  - sửa `__tests__/bank-ledger-fixture.ts` và `bank-ledger-parse.test.ts`.
- **Test** (fixture giả, mã TCVN3 có "§"): dòng nhãn đầu sổ có ô ngày "   /  /    "; ngày có khoảng trắng đầu; hai kiểu dấu tách mã; không có cột số dư; dòng chữ ký cuối sổ; hai mẫu cũ vẫn đọc như trước; bản đọc v1 bị coi là cũ.

**B. Bảng gán và khu gán (1,5 ngày; chạy song song với A)**
- **Mục tiêu:**
  - migration `bank_payee_assignments`;
  - `payee-assignment-service.ts` (không "use server"): kiểm NCC và công trình chưa xóa, tạo bằng `create` hoặc đổi bằng `update` (có audit tự động), bắt P2002 thành câu tiếng Việt;
  - action `assignBankPayee` trong `bank-reconcile-actions.ts`, theo đúng mẫu guard đang dùng;
  - component `bank-payee-panel.tsx`: liệt kê các cặp có trong tệp, cặp chưa gán lên đầu, kèm số dòng và tổng tiền; chọn NCC từ danh sách hoặc chọn "Không phải NCC"; công trình tùy chọn; không gợi ý.
- **Tệp:**
  - `prisma/schema.prisma`, migration mới;
  - `lib/hop-tep-ai/bank-reconcile/payee-assignment-service.ts`, `bank-reconcile-actions.ts`;
  - `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-payee-panel.tsx`;
  - `test/unit/module-release-entrypoints.test.ts`: thêm tệp lib mới vào danh sách không "use server" ở :273–293;
  - `test/risk-manifest-lib-server-actions.ts:55`: mô tả thêm "ghi bảng gán người nhận".
- **Test integration** (Postgres tạm cổng 5436):
  - tạo và đổi gán đều có audit;
  - CHECK chặn trạng thái lai;
  - admin đang hoạt động nhưng không phải chủ AI bị từ chối.

**C. Bộ khớp biết NCC, hàm dựng chung, cột "Ghi được" (2,5 ngày; sau A và B)**
- **Mục tiêu:**
  - hàm thuần `payee-scope.ts` xếp thứ tự ưu tiên: quy tắc ngoài phạm vi, rồi điện nước, rồi "không phải NCC", rồi hợp công trình (quy tắc + gán), rồi cách viết trả NCC hoặc NCC đã gán, cuối cùng là chưa xếp loại;
  - phá hòa theo NCC trong `tryMatchLedger`;
  - gợi ý mới `labor_same_amount`: lấy `thanh_toan` sổ nhân công trong cùng cửa sổ, cùng số TT hoặc HĐ, lệch ≤ 10 ngày, cùng công trình nếu biết. Gợi ý này chỉ chặn ghi, không dùng hết dòng ERP;
  - cờ `returned`, `otherSupplier`, `roundOpen`;
  - hàm thuần `write-eligibility.ts` trả về "ghi được" hoặc lý do;
  - `reconcile-erp-source.ts` có `loadSharedContext(now)` (quy tắc, dự án, ngày cắt, mốc chuyển đổi, bảng gán, các cặp có đợt thanh toán ở trạng thái draft / submitted / approved và chưa xóa) và `inputForRead(read, shared)`. Báo cáo (`reconcile-data.ts`) và xem trước quy tắc (`rule-service.ts`) đều chỉ gọi hai hàm này;
  - bảng, tóm tắt, cách đọc và xuất Excel thêm cột người nhận, mã, NCC, lý do không ghi.
- **Tệp:**
  - sửa `reconcile-types.ts`, `reconcile-match.ts`, `reconcile-work.ts`, `reconcile-hints.ts`, `reconcile-erp-source.ts`, `reconcile-data.ts`, `rule-service.ts`, `reconcile-report-types.ts`, `reconcile-view.ts`, `reconcile-export-sheets.ts`;
  - tệp mới `payee-scope.ts`, `write-eligibility.ts`;
  - UI: `bank-reconcile-report.tsx` (gắn panel), `-tables.tsx`, `-summary.tsx`, `-how-to-read.tsx`;
  - đăng ký tệp lib mới vào danh sách không "use server".
- **Test:**
  - mọi test khớp hiện có chạy không sửa và cho cùng kết quả khi chưa có gán;
  - quy tắc ngoài phạm vi thắng gán;
  - công trình mâu thuẫn thì không ghi được;
  - phá hòa chỉ đổi dòng bị dùng, không đổi số đếm;
  - mỗi lý do chặn có một ca;
  - xem trước quy tắc và báo cáo cho cùng trạng thái trên cùng dữ liệu (test giữ chúng không lệch).

**D. Kiểm số thật (0,5 ngày, chỉ đọc, ngoài repo)**
- Chạy trên tệp thật và bản sao production khôi phục vào Postgres tạm.
- Phải đạt:
  - 156 khoản chi TK 331 đều có người nhận;
  - 26 mã đã giải mã, không còn "§";
  - tách 27 UNC sau mốc thành `missing`, `after_cutoff` và đã ghi sổ;
  - đếm số dòng ghi được theo từng lý do.
- Số này là đầu vào cho câu hỏi ở mục 6.

### Đợt 2 — ghi theo lô và hoàn tác (một PR)

**E. Migration và nguồn ERP biết dòng ghi từ ngân hàng (1 ngày)**
- **Mục tiêu:**
  - thêm bảng lô và hai cột trên dòng sổ;
  - `loadCutoff` bỏ qua dòng có `bankBatchId`;
  - `loadErpSlice` lấy thêm `bankBatchId` và `bankUncKey`;
  - `mergeLedger` không gộp dòng ghi từ ngân hàng;
  - `unc-key.ts` (thuần) và cờ kiểm chéo khóa ↔ bộ khớp theo lớp UNC giống hệt.
- **Tệp:**
  - schema, migration;
  - `lib/ledger/ledger-types.ts`, `lib/ledger/ledger-service.ts` (chỉ `createRow`);
  - `reconcile-erp-source.ts`, `reconcile-work.ts`, `reconcile-hints.ts`, `reconcile-view.ts`;
  - tệp mới `unc-key.ts`.
- **Test:**
  - đảo thứ tự dòng trong ngày cho ra cùng tập khóa;
  - ngày cắt không dời sau khi ghi;
  - dòng chỉ-TT ghi từ ngân hàng không gộp với dòng chỉ-HĐ cùng ngày;
  - test sổ cái hiện có không đổi.

**F. Ghi lô (2,5 ngày)**
- **Mục tiêu:** `bank-payment-plan.ts` dựng kế hoạch từ báo cáo và lựa chọn `{uncKey, side}`.
  - Kế hoạch gồm: dòng ghi được; với các dòng giống hệt, gán số thứ tự thấp nhất chưa dùng; phía TT, HĐ hoặc cả hai (mặc định cả hai).
  - Mỗi dòng được phân loại `lockedKindOf`, tính trước bằng `prisma` ngoài transaction.
  - Mã xem trước là sha256 của: id tệp, sha của tệp, phiên bản bản đọc, danh sách ghi và danh sách cần ghi đè.
- **Mục tiêu (tiếp):** `bank-payment-commit.ts`.
  - Tính lại kế hoạch, so mã, rồi bắt buộc `confirmOverride` nếu có dòng cần ghi đè.
  - Mở transaction với `LONG_TX_OPTIONS` và theo thứ tự:
    1. `lockSuppliers` cho mọi NCC;
    2. kiểm `updatedAt`;
    3. `create` lô;
    4. với mỗi dòng ghi đè, gọi `lockedKindOf` lần nữa: phải ra "signed", ra "cutover" thì hủy;
    5. gọi `service.create` hoặc `overrideService.create` với `bankBatchId` và `bankUncKey`. Trạng thái dòng theo mặc định của đường nhập tay; nội dung ghi "UNC dd/mm/yyyy — diễn giải"; ghi chú ghi "Hộp tệp AI #id · lô #B";
    6. gom kỳ tháng tự tạo và phiếu chờ đã đưa vào sổ, so theo dấu thời gian của transaction, rồi lưu vào `sideEffects`;
    7. đông cứng lại theo cặp, từ ngày sớm nhất, bằng `refreezeSignedPeriodsFrom`.
  - Lỗi P2002 trên khóa UNC đổi thành "UNC vừa được ghi ở lô khác — xem trước lại".
  - Nếu lô lỗi: ghi bù audit `rolled_back`.
  - Action `previewBankPayments` và `commitBankPayments` nằm trong tệp "use server" mới `bank-payment-actions.ts`, mỗi hàm có guard phát hành module rồi `requireAiOwner`.
- **Tệp:**
  - tệp mới `bank-payment-plan.ts`, `bank-payment-commit.ts`, `bank-payment-actions.ts`;
  - `test/risk-manifest-lib-server-actions.ts` (thêm mục mới; mục cũ bỏ câu "never supplier ledger rows");
  - `module-release-entrypoints.test.ts`.
- **Test:** xem ma trận ở G.

**G. Hoàn tác và danh sách lô (1,5 ngày; sau F)**
- **Mục tiêu:** `bank-payment-undo.ts` có xem trước và thực hiện.
  - Mã xem trước gồm trạng thái hiện tại của từng dòng, cờ "đã sửa sau khi ghi" và danh sách cần ghi đè.
  - Transaction khóa mọi `partyId` hiện tại theo thứ tự tăng dần, rồi xóa mềm từng dòng còn sống qua service thường hoặc service ghi đè cục bộ (sau `lockedKindOf`), đông cứng lại, và `update` lô với `undoneAt`.
  - Từ chối khi lô đã hoàn tác rồi.
- **Mục tiêu (tiếp):** `bank-payment-batches.ts` liệt kê lô. Component `bank-payment-batch-list.tsx` hiện ở `app/(app)/hop-tep-ai/page.tsx` khi người xem là chủ. Khu gán hiện số dòng sổ đã ghi theo từng gán, lấy từ `rows` của các lô còn hiệu lực.
- **Tệp:**
  - tệp mới `bank-payment-undo.ts`, `bank-payment-batches.ts`;
  - `bank-payment-actions.ts` (thêm 2 action);
  - trang danh sách và component mới.

**H. Giao diện ghi trên báo cáo (1 ngày)**
- Cột chọn chỉ hiện ở dòng ghi được, kèm ô chọn TT+HĐ / TT / HĐ.
- Hộp xem trước gồm: NCC, công trình, Chủ thể, ngày, tiền, phía ghi, kỳ (mở / sẽ tự tạo / đã ký và cần ghi đè), và người tải tệp nếu không phải chủ.
- Có ô xác nhận ghi đè kèm số dòng.
- Tệp mới `bank-payment-write-panel.tsx`; sửa `-tables.tsx`.

**I. Test, đo khóa, tài liệu (2 ngày)**
- **Integration**:
  - ghi xong mở lại thì các dòng ở "Đã ghi sổ";
  - gửi lại cùng mã không tạo dòng mới;
  - hai lần ghi song song thì đúng một lần thành công;
  - tệp khác có cùng UNC thì không ghi được;
  - client sửa `side` hay danh sách thì bị từ chối;
  - dòng trước mốc không ghi được, kể cả khi client giả cờ ghi đè;
  - kỳ đã ký ghi được sau xác nhận và ảnh chụp kỳ được đông cứng lại;
  - hoàn tác xong thì dòng xóa mềm và UNC ghi được lại;
  - hoàn tác hai lần bị từ chối;
  - đợt thanh toán mở, khoản trùng ở sổ nhân công, UNC bị đảo đều chặn ghi;
  - lô lỗi có audit `rolled_back`;
  - admin không phải chủ AI bị từ chối.
- **Đo khóa:** một lô 50 dòng có tự tạo kỳ, cùng lúc một lần ghi phiếu dùng transaction mặc định 5 s. Đo trên Postgres tạm và trên bản sao production.
- **Tài liệu:** cập nhật tài liệu module.

**Công sức và thứ tự:** đợt 1 ≈ 6 ngày, đợt 2 ≈ 9 ngày. A ∥ B → C → D; E → F → G; H sau F; I cuối. Không hai phase song song nào cùng sửa một tệp.

**Quay lui:**
- **Đợt 1:** revert PR là xong; bảng gán để lại được vì vô hại. Bản đọc v2 bị bộ đọc cũ coi là cũ; với mẫu mới, "Đọc lại tệp" báo không nhận diện được — đúng trạng thái của bộ đọc cũ.
- **Đợt 2:** hoàn tác các lô trước nếu muốn, rồi revert code. Cột và bảng mới cho phép NULL nên để lại được. Dòng đã ghi là `thanh_toan` hợp lệ, sửa hoặc xóa tay được.

## 5. Xử lý kiểu hỏng 0–15

| # | Cách xử lý | Ở đâu |
|---|---|---|
| 0 | `write-eligibility` loại mọi ngày ≤ mốc (lấy bằng `getMaterialCutoverDate`, không dùng hằng số). Đường thường thì guard mốc của `LedgerService` vẫn chặn. Dòng ghi đè thì `lockedKindOf` trong transaction phải ra "signed"; ra "cutover" thì hủy cả lô, vì ghi đè bỏ qua cả guard mốc (period-lock.ts:114) | C, F |
| 1 | Cặp NCC × công trình có dòng đợt (vat_tu hoặc nhan_cong) ở đợt draft / submitted / approved chưa xóa thì không ghi được ("đóng đợt sẽ tự ghi"). Dòng của đợt đã đóng là `thanh_toan` thường nên bộ khớp thấy (reconcile-erp-source.ts:30). Đợt lập sau khi ghi đọc công nợ đã giảm | C, F |
| 2 | Không lọc theo NCC: khoản đã ghi dưới NCC khác vẫn là "Đã ghi sổ", kèm cờ. Thanh toán sổ nhân công được nạp làm gợi ý chặn ghi, không làm thay đổi kết quả khớp. Không nới cửa sổ nào | C |
| 3 | `loadCutoff` bỏ dòng có `bankBatchId`, nên ghi không dời ngày cắt. Chiều ngược bật cho loại sổ mới, nên khoản nhập tay trùng về sau hiện ở chiều ngược | E, A/C |
| 4 | Lô không đọc bản đọc. `sourceItemId` đặt SET NULL; ảnh chụp nằm trong `rows`; danh sách và nút hoàn tác ở trang Hộp tệp AI, nên vẫn còn khi tệp bị bỏ hoặc bản đọc đã cũ | G |
| 5 | Khóa UNC = băm nội dung + số thứ tự trong lớp giống hệt; kiểm chéo theo lớp và không tin liên kết khi bộ khớp không xác nhận. `mergeLedger` bỏ qua dòng ghi từ ngân hàng | E |
| 6 | Không dựng lại đối chiếu trong transaction. Trong transaction chỉ có khóa NCC theo id tăng dần, một truy vấn `updatedAt`, các guard sẵn có và chỉ mục duy nhất. Trần 50 dòng mỗi lô. Phải đo khi có ghi phiếu song song trước khi phát hành (mục 8) | F, I |
| 7 | Không tự áp NCC theo tên; mỗi cặp phải được chủ gán rõ, và khóa là cặp mã + người nhận. Xem trước hiện ô gốc và người tải lên. Lô lưu sha của tệp cùng người nhận và mã gốc. Chống trùng dựa trên tiền, ngày, công trình, không dựa trên chữ | B, F, H |
| 8 | Một cặp hàm `loadSharedContext` / `inputForRead` dùng cho báo cáo, xem trước quy tắc và kế hoạch ghi. Có test giữ báo cáo và xem trước quy tắc cho cùng trạng thái | C |
| 9 | Không sửa `period-lock.ts` hay `material-ledger-service.ts`. Dùng `lockedKindOf`, `refreezeSignedPeriodsFrom` và instance ghi đè tạo cục bộ (theo tiền lệ locked-delivery-edit.ts:167) | F, G |
| 10 | Cổng quyền thật là `requireAiOwner` (ai-read-mode.ts:35). Test dùng một admin đang hoạt động nhưng không phải chủ: test này phải đỏ nếu ai đó bỏ guard. Không thêm `requireActiveAdmin` làm cổng giả. Cờ ghi đè chỉ có nghĩa đi cùng mã băm danh sách ghi đè do máy chủ tính; client không gửi danh sách dòng nào được ghi đè | B, F, I |
| 11 | Xác minh: `bypassAudit` không chặn audit của `create`/`update` (lib/prisma.ts:175–210 không gọi `isAuditBypassed`), nên bọc nó vừa vô ích vừa không làm mất audit phụ. Kế hoạch được kiểm đủ trước transaction nên hiếm khi quay lui. Khi quay lui, ghi bù `rolled_back` cho audit `create` của chủ (LedgerTransaction, SupplierReconciliation, BankPaymentBatch) kể từ lúc bắt đầu mà bản ghi không tồn tại | F |
| 12 | Giữ có chủ đích và có ghi lại: `sideEffects` của lô lưu id kỳ tháng và dòng phiếu chờ; màn hoàn tác nói rõ chúng được giữ. Lý do: lần ghi kế tiếp trong tháng tạo lại đúng trạng thái này, và đường xóa tay hiện có cũng giữ chúng. Gỡ đi sẽ tạo một trạng thái không bền | F, G |
| 13 | Bản đọc giữ `returns`. Khoản phải trả bị chặn khi có dòng đảo hoặc trả lại cùng số tiền, cùng người nhận (hoặc cùng diễn giải), ngày ≥ ngày UNC | A, C |
| 14 | Ngoài phạm vi theo quy tắc và điện nước thắng gán (`payee-scope.ts`). Ảnh chụp lô có `assignmentId` và `supplierId`; dòng đã ghi có NCC khác gán hiện tại bị cờ "gán đã đổi sau khi ghi". Khu gán hiện các lô đã dùng gán đó | C, F, G |
| 15 | Giải mã ô TK đối ứng bằng `ledgerText` trước khi tách mã (hiện tại đọc thô ở bank-ledger-parse.ts:196). Khu gán không gợi ý, đổi gán bằng `update` tại chỗ, không có xóa mềm rồi tạo lại | A, B |

## 6. Câu hỏi "Sau ngày dữ liệu ERP"

**Khuyến nghị:** cho ghi cả `after_cutoff`, với điều kiện ngày > mốc và qua đủ các chặn như `missing`.

- **Điều kiện an toàn đã có.** Kiểu hỏng 3 xảy ra khi ghi làm dời ngày cắt. Phương án loại dòng ghi từ ngân hàng khỏi ngày cắt (phase E), nên ghi không làm dòng nào đổi nhãn.
- **Khác biệt duy nhất là quy trình.** Một UNC `after_cutoff` là khoản đội chưa nhập tới. Nếu chủ ghi rồi đội cũng nhập tay, khoản trùng sẽ hiện ở chiều ngược (đã bật cho mẫu mới) và xử lý bằng xóa một dòng.
- **Cách hiện trên báo cáo.** Dòng `after_cutoff` mang nhãn "Đội chưa nhập tới ngày này — ghi từ đây thì đội không nhập tay khoản này".
- **Cách cài.** Chỉ một điều kiện trong `write-eligibility.ts`. Nếu chủ nói "không", dòng này chờ đội nhập và không cần đổi thiết kế.

**Điểm hỏi chủ:** sau phase D (số thật đã có), trước khi gộp đợt 2. Câu hỏi: "Từ nay thanh toán chuyển khoản cho NCC ghi từ báo cáo ngân hàng và đội ngừng nhập tay — đúng không? Có X/27 UNC sau mốc đang ở 'Sau ngày dữ liệu ERP'."

## 7. Chỗ một phương án khác dễ làm quá tay

- **Bảng liên kết UNC ↔ dòng sổ riêng**, có ảnh chụp, khóa duy nhất riêng và đồng bộ khi dòng sổ bị xóa tay. Cột trên dòng sổ cộng partial unique `WHERE deletedAt IS NULL` đã làm điều đó một cách tự nhiên.
- **Dựng lại đối chiếu hoặc kiểm trùng từng dòng dưới khóa NCC.** Mã xem trước cộng một truy vấn `updatedAt` cộng chỉ mục duy nhất đủ chặn, và giữ khóa ngắn.
- **Hoàn tác "trả nguyên trạng"**, gỡ cả kỳ tháng tự tạo và phiếu chờ. Trạng thái sau khi gỡ không bền: lần ghi kế tiếp trong tháng tạo lại y nguyên.
- **Làm audit hiểu transaction** (sửa extension dùng chung) hoặc bọc `bypassAudit`. Cách thứ nhất là sửa hạ tầng của mọi module; cách thứ hai không có tác dụng với `create`. Ghi bù `rolled_back` là đủ.
- **Hai bảng gán** (mã → NCC, người nhận → NCC) cùng luật ưu tiên, gợi ý theo tên, hoặc ô chọn công trình theo từng dòng khi xem trước. Một khóa cặp với công trình tùy chọn thay được cả ba và bền qua các tệp.
- **Lọc bộ khớp theo NCC hoặc thêm lượt khớp "theo liên kết"** chạy trước các lượt khác. Phá hòa theo NCC cộng kiểm chéo là đủ, và không đổi số đếm hiện có.

## 8. Rủi ro còn lại và câu hỏi chưa giải

**Rủi ro:**
- **Thời gian giữ khóa chưa đo** (gói §6). Phương án đặt cổng phát hành: một lô 50 dòng có tự tạo kỳ phải xong ≤ 2 s trên bản sao production, và lần ghi phiếu song song với transaction 5 s không hết giờ. Nếu không đạt, hạ trần lô. Cách dự phòng là chia lô theo NCC, mỗi nhóm một transaction, nhưng như vậy lô không còn nguyên tử.
- **Chặn quá nhiều.** Gợi ý trùng (`near_amount`, `same_day_sum`, sổ nhân công) chặn ghi hẳn. Nếu phase D cho thấy phần lớn UNC sau mốc bị chặn vì lý do này, cần thêm "xác nhận đã xem" theo từng dòng, gắn vào mã xem trước. Phương án này chưa làm.
- **Audit `update` không được ghi bù.** Trong lô lỗi, audit `update` của dòng lấy hàng được hồi sinh bởi `upsertFromDelivery` vẫn còn. Trường hợp này hiếm: chỉ xảy ra khi phiếu chờ có dòng sự kiện từng bị xóa mềm.
- **Tệp bị sửa có chủ đích** sang đúng một cặp đã gán khác thì không bị khóa cặp bắt. Chỉ người chủ xem trước và bộ khớp chặn được.
- **Đợt thanh toán lập sau khi ghi** cho cùng khoản: chỉ quy trình lập đợt theo công nợ đã giảm ngăn được. Nếu vẫn xảy ra, khoản trùng hiện ở chiều ngược.

**Câu hỏi chưa giải:**
1. **Cột "Mã CT" của mẫu mới là gì?** Có thể là mã công trình hoặc mã chứng từ. Gói không nói nó trống hay không. Nếu là mã công trình đã điền, công trình của cặp gán có thể lấy thẳng từ đây.
2. **UNC "Chỉ ở Chi tiền Dự án"** có được ghi vào sổ NCC không? Phương án mặc định là không, vì khoản đã có ở một nơi.
3. **Có chỉ cho ghi từ tệp do chính chủ tải lên không?** Phương án mặc định không giới hạn và hiện người tải lên trong xem trước.
4. **Trạng thái dòng sổ ghi từ ngân hàng** để `pending` (mặc định của nhập tay, schemas.ts:42) hay `approved` (như đợt thanh toán, payment-ledger-sync.ts:75)?
5. **Mức của mục quản lý rủi ro cho action ghi sổ ở đợt 2**: giữ P1 hay nâng P0? Nâng P0 kéo theo bộ test cho phép / từ chối / khôi phục bắt buộc.
6. **Câu "Sau ngày dữ liệu ERP"**: xem mục 6.
