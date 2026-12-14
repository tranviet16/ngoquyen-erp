# Gói bằng chứng chung — tranh luận kế hoạch "ghi thanh toán NCC thẳng từ báo cáo đối chiếu ngân hàng" (09/12/2026)

Gói này là đầu vào chung cho các phương án tranh luận. Nó nêu yêu cầu, quyết định của chủ, dữ kiện đã kiểm, code hiện có và các kiểu hỏng đã biết. Nó **không** nêu cách giải đã chọn. Repo công khai: không tên NCC, tên người nhận, mã đối tượng nhận dạng NCC hay số tiền thật — chỉ số đếm.

## 1. Yêu cầu và hợp đồng

Yêu cầu của chủ (08/12): «Làm tính năng ghi thanh toán thẳng từ báo cáo cho tôi. Báo cáo giờ sẽ gồm cả tên nhà cung cấp, công trình.» Kèm một tệp Excel kế toán xuất theo mẫu mới.

- **Kết quả:** trên báo cáo đối chiếu (trang `/hop-tep-ai/[itemId]`, chỉ chủ AI mở được), mỗi UNC chi TK 331 hiện NCC và công trình; chủ chọn các UNC chưa có trong sổ, xem trước (máy chủ kiểm), ghi → tạo dòng `ledger_transactions` (`ledgerType = material`, `transactionType = thanh_toan`) theo cặp NCC × công trình, ngày sổ = ngày UNC; mở lại báo cáo thì các UNC đó ở "Đã ghi sổ".
- **Ràng buộc:** chỉ chủ AI ghi; ghi qua `LedgerService` (Chủ thể suy từ công trình, khóa kỳ, tự tạo kỳ tháng); không ghi trùng một UNC, kể cả khi nó có ở hai tệp; mỗi lô có audit và hoàn tác được.
- **Ngoài phạm vi:** tách một UNC cho nhiều công trình (nhập tay); tạo NCC mới trên báo cáo; ghi từ sổ không có tên người nhận.
- **Nghiệm thu:** tệp mẫu mới nhận diện được, đủ 156 dòng chi TK 331 kèm người nhận; ghi một lô xong mở lại báo cáo đúng các dòng đó ở "Đã ghi sổ"; ghi lại hoặc tải tệp khác cùng UNC không tạo dòng mới; hoàn tác lô xóa mềm các dòng sổ của lô; dòng ở kỳ đã ký chỉ ghi được sau xác nhận ghi đè và kỳ được đông cứng lại.

## 2. Quyết định của chủ (ràng buộc cứng — phương án không được đảo)

| Ngày | Câu hỏi | Chủ chọn |
|---|---|---|
| 08/12 | Ghi số tiền UNC vào TT, HĐ hay cả hai? | Mặc định cả TT và HĐ (một dòng sổ mang cùng số tiền ở hai phía); sửa được từng dòng (TT / HĐ / cả hai) trước khi ghi |
| 08/12 | Người nhận chưa có trong danh mục NCC? | Trên báo cáo chỉ gán vào NCC có sẵn hoặc đánh dấu "không phải NCC"; NCC mới tạo ở danh mục NCC trước |
| 08/12 | Phát hành? | Hai đợt, mỗi đợt một PR: đợt 1 chỉ xem (đọc mẫu mới, gán người nhận/mã, bộ khớp biết NCC — chủ thấy số "Chưa ghi nhận" thật); đợt 2 ghi theo lô + hoàn tác |
| 09/12 | UNC có ngày trước mốc chuyển đổi sổ vật tư (26/10/2026)? | **Không ghi từ báo cáo**; chỉ xem + Excel, đối chiếu tay. Lý do: số dư các cặp NCC × công trình tại mốc lấy từ tổng lũy kế của đội và đã ký — ghi UNC trước mốc có thể trừ nợ hai lần và đổi số đã ký |
| 08/12 + 09/12 | Kỳ đã ký **sau** mốc? | Admin (chủ) ghi đè được sau khi xác nhận; kỳ được đông cứng lại |
| 09/12 | Tệp "Sổ chi tiết tài khoản" có phải toàn bộ TK 112? | Đúng — bật chiều ngược "ERP có, sổ ngân hàng không" cho mẫu này |
| 09/12 | Các kiểu hỏng ở mục 5 | Phải xử lý hết (cách xử lý do phương án đề xuất) |

## 3. Dữ kiện dữ liệu đã kiểm

**Tệp mẫu mới** (kiểm ngoài repo):
- Sheet "Sheet1", mã TCVN3. Tiêu đề dòng 2 "Sổ chi tiết tài khoản", không có số tài khoản.
- Dòng cột ở dòng 5, gồm 13 cột: Ngày, Số CT, Diễn giải, TK đối ứng, PS nợ, PS có, Ông bà, Mã KH, Tên KH, Mã vụ việc, Tên vụ việc, Mã khoản mục, Mã CT.
- Không có cột số dư.
- Dòng 6–8 ở **đầu** bảng là "Dư nợ đầu ngày", "Tổng ps", "Dư nợ cuối ngày", ô ngày "   /  /    ". Đầu + PS nợ − PS có = cuối (đã kiểm). Cuối tệp có dòng chữ ký.
- Ngày dạng chuỗi " dd/mm/yyyy" (có khoảng trắng đầu). 1.150 dòng có ngày, từ 03/01 đến 07/12/2026.
- Với sổ TK 112: PS nợ = thu, PS có = chi.

**Dòng chi TK 331 trong tệp mới:**
- 156 dòng TK đối ứng 331x, đều UNC, đều ở PS có.
- "Ông bà" có ở cả 156 dòng, 61 tên khác nhau; có cả điện lực, cấp nước, công ty luật — không chỉ NCC.
- Mã KH, Tên KH, Mã vụ việc trống ở mọi dòng 331.
- TK đối ứng dạng "33105:<MÃ>" hoặc "33105.<MÃ>": 26 mã, 77 cặp (mã, người nhận). Khoảng một nửa là mã cấp công trình, một nửa là mã cấp NCC; có mã "khách hàng khác".
- Mã công trình có chữ "Đ", lưu TCVN3 thành "§" nếu chưa giải mã.

**So với tệp cũ #9** (mẫu `bank_all` "Sổ tiền gửi ngân hàng", không có người nhận; chủ đã bỏ tệp này 08/12):
- Cả 154 dòng 331 của #9 có ở tệp mới, cùng ngày, số tiền và diễn giải sau chuẩn hóa.
- Số CT chỉ là "UNC" (không có số) ở cả hai mẫu.
- 14 cặp (ngày, số tiền) lặp trong một tệp.
- Thứ tự các dòng trong một ngày do phần mềm kế toán xuất không cố định.
- Kết quả báo cáo của #9: Chưa ghi nhận 101, Chưa xếp loại 12, chỉ ở Chi tiền Dự án 1, Sau ngày dữ liệu ERP 5, Đã ghi sổ 16 (12 khớp theo TT, 4 theo HĐ), Ngoài phạm vi 19; chiều ngược 86. Trang mở 0,73 s lần đầu, ~0,25 s các lần sau.

**Production** (08/12, chỉ đọc, số đếm):
- 129/156 UNC có ngày ≤ 26/10 (mốc chuyển đổi), 27 sau mốc.
- `thanh_toan` vật tư còn sống: 180 dòng từ lần chuyển đổi (`importRunId`), 16 nhập tay trước mốc, 9 nhập tay sau mốc. Ngày lớn nhất của 9 dòng sau mốc chưa đo.
- 95 kỳ đối chiếu đã ký, đều là kỳ mốc chuyển đổi kết thúc 26/10.
- Chưa có đợt thanh toán nào.
- Bản dev có 194 dòng `thanh_toan`: 70 chỉ TT, 68 chỉ HĐ, 32 TT = HĐ, 24 hai phía khác nhau.

## 4. Code hiện có (đã kiểm file:line)

### 4.1 Báo cáo đối chiếu (phát hành đợt 6, `lib/hop-tep-ai/bank-reconcile/`)

**Nhận diện và đọc tệp:**
- `bank-ledger-layout.ts`:
  - nhận diện cột theo tên chính xác (`COLUMN_NAMES` :24, so `===` :136);
  - `bookKindOf` :102 chỉ nhận "so tien gui ngan hang" → `bank_all` và `startsWith("so chi tiet tk")` → `account_detail`.
- `bank-ledger-parse.ts`:
  - `cellText` đọc thô TK đối ứng (:196, chưa giải mã), diễn giải được giải mã (:160);
  - dòng hoàn tiền (thu TK 331) / đảo (chi âm TK 331) chỉ đếm rồi bỏ (:203–207);
  - kiểm tổng / số dư (`ledgerCheckFailures` :278).
- `bank-reconcile-types.ts`: `BANK_LEDGER_PARSER_VERSION` :12, `bankPayableSchema` (strict) :43, nhãn loại sổ :30–33.
- Bản đọc lưu ở `ai_inbox_files.extraction` có version. Bản đọc cũ được coi là "cũ" (`handoff-bank-ledger.ts` `isStaleRead` :120) và người dùng bấm "Đọc lại tệp".
- Báo cáo dựng lại mỗi lần mở, không lưu.

**Bộ khớp thuần:**
- `reconcile-match.ts`: `eligible` :23–28 không xét NCC; lượt 1:1 :54–59; `reconcile` :101–121.
- Cửa sổ 1:1:
  - cùng công trình 0 / 3 / 10 ngày;
  - khác công trình ±3 ngày chỉ khi số tiền lẻ hoặc công trình "cùng họ";
  - chưa rõ công trình chỉ khi số lẻ, ±3 ngày (giới hạn có chủ đích, comment :11–12).
- `reconcile-combo-passes.ts` (N:1, 1:N); `reconcile-hints.ts` (`near_amount` :30–34 không xét NCC; chiều ngược :67–68 chỉ bật khi `reverseEnabled` và chỉ trong kỳ của tệp).
- `reconcile-work.ts:53–76` `mergeLedger` gộp dòng chỉ-TT và chỉ-HĐ cùng NCC × công trình × ngày thành một dòng khớp.
- `scope-classify.ts`, `description-rules.ts` (`inferProject`: suy công trình từ diễn giải; quy tắc diễn giải của chủ, có loại `out_of_scope`).

**Tầng dữ liệu:**
- `reconcile-erp-source.ts`:
  - `loadProjects` :53, `loadErpSlice`, `reconcileInputOf` :103;
  - `loadCutoff` = ngày `thanh_toan` vật tư mới nhất ≤ hôm nay;
  - `reverseEnabled: read.bookKind === "bank_all"` :110;
  - loader dùng `prisma` toàn cục.
- `reconcile-data.ts:62–65, 83` dựng báo cáo.

**Trạng thái UNC:**
- `recorded` (Đã ghi sổ), `missing` (Chưa ghi nhận: chưa khớp, ngày ≤ ngày cắt), `after_cutoff` (Sau ngày dữ liệu ERP: chưa khớp, ngày > ngày cắt), `unclassified`, chỉ Chi tiền Dự án, `out_of_scope`.

**Quy tắc diễn giải** (`rule-service.ts`):
- advisory lock `hashtext('hop-tep-ai:bank-description-rules')` :35;
- xem trước có mã sha256 do máy chủ kiểm;
- ghi từng dòng bằng `create` để có audit; `withUserContext` :162.
- Xem trước quy tắc cũng dựng đầu vào bộ khớp và gọi `reconcile()` hai lần (:119–137, :157–160).

**Action, trang, test, xuất Excel:**
- Action: `bank-reconcile-actions.ts`, guard `requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" })` → `requireAiOwner`, `runInboxAction`.
- Trang: `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/` (`bank-reconcile-report.tsx`, `-tables.tsx`, `-summary.tsx`, `bank-rule-panel.tsx`, `-how-to-read.tsx`).
- Xuất Excel: `reconcile-export-sheets.ts`.
- Test dựng tay `ReconcileInput`: `lib/hop-tep-ai/__tests__/bank-reconcile-fixture.ts`, `bank-reconcile-results.test.ts`, `bank-reconcile-view.test.ts`.

### 4.2 Đường ghi sổ công nợ vật tư

**`LedgerService`** (`lib/ledger/ledger-service.ts`):
- `create(input, client)` :197 chạy `inMaterialTx` rồi theo thứ tự:
  1. `lockParties` → `lockSuppliers` (khóa hàng NCC);
  2. `scopeMaterialInput` (Chủ thể suy từ công trình qua `resolveMaterialEntityId`, `lib/vat-tu-ncc/pair-scope.ts:51`; công trình không có Chủ thể thì lỗi);
  3. `assertMaterialPeriodOpen` → `assertMaterialTypeWritable`;
  4. `ensureMaterialMonth` :208 → `ensureMonthlyPeriodFor` (tạo kỳ tháng và đưa phiếu chờ (`lay_hang`) vào sổ, `lib/vat-tu-ncc/auto-monthly-period.ts:81–128`);
  5. `createRow`.
- `softDelete` :318 chỉ đặt `deletedAt`, chặn dòng tự sinh (`paymentRoundItemId` / `deliveryId`).

**Đường ghi tay** (`lib/cong-no-vt/material-ledger-service.ts`, "use server"):
- `createMaterialTransaction` :91–107: ACL `cong-no-vt` create; `transactionSchema` (`lib/cong-no-vt/schemas.ts:47`, trường `vatPctTt` / `vatPctHd`); ghi đè khóa kỳ bằng `adminOverrideService` :23 sau `requireActiveAdmin`, rồi `refreezeTouchedPairs` :72.
- `LONG_TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 }` :26; `REVALIDATE_PATHS` :19.
- Mỗi lần gọi là một transaction và một lần revalidate.
- Instance ghi đè tạo cục bộ: `lib/vat-tu-ncc/locked-delivery-edit.ts:167`.

**Khóa kỳ:**
- `period-lock.ts`: `findSignedPeriodCovering` :80 (không ném); `assertPeriodOpen` :105, bỏ qua mọi kiểm khi `adminOverride` (:114), kể cả mốc chuyển đổi.
- `lockedKindOf(tx, supplierId, projectId, date)` (`locked-delivery-edit.ts:47`) trả `"cutover" | "signed" | null`, không ném.
- `refreezeSignedPeriodsFrom` (`locked-delivery-edit.ts:218`); `getMaterialCutoverDate` (`pair-scope.ts:113`, ném `cutover_invalid`).
- `importRunId` mang nghĩa chuyển đổi (`period-lock.ts:169`).

**Đợt thanh toán:**
- `MATERIAL_LEDGER_CATEGORIES` (`lib/payment/payment-category.ts:26`: `vat_tu`, `nhan_cong`).
- Đóng đợt ghi `thanh_toan` ngày đóng, chỉ TT (`payment-ledger-sync.ts`). Dòng tự sinh không sửa / xóa tay được.
- Đợt đã duyệt không bỏ dòng được, chỉ đóng.

**Đường tạo phiếu từ hộp tệp AI đã có tiền lệ:** `lib/hop-tep-ai/delivery-commit.ts:172–180` gọi `new LedgerService("material").create(data, tx)`.

### 4.3 Audit
- `lib/prisma.ts:175–205`: extension tự ghi audit cho `create` / `update` một dòng, **bằng kết nối riêng** — không quay lui theo transaction.
- Tránh bằng `bypassAudit` (`lib/async-context.ts:36`) và `tx.auditLog.create` trong transaction: `freezeReconciliationSnapshot` (`lib/vat-tu-ncc/reconciliation-compute.ts:272–289`), `alias-service.ts:268–276`.
- `withUserContext` (`lib/async-context.ts:13`).

### 4.4 Quyền và hợp đồng phát hành
- `requireAiOwner` (`lib/ai-spool/ai-read-mode.ts:22–37`): chủ AI luôn là admin đang hoạt động, nên mọi kiểm `requireActiveAdmin` / `assertAccess` với chủ AI luôn qua.
- `isModuleReleased` (`lib/acl/module-availability.ts:76`).
- `test/unit/module-release-entrypoints.test.ts`:
  - :152–179: mỗi hàm xuất của action trong `lib/` phải có `await requireReleasedModuleRequest("hop-tep-ai"`;
  - :274–292: danh sách tệp lib không "use server".
- `test/risk-manifest-lib-server-actions.ts:55`: mục `lib-hop-tep-ai-bank-reconcile` (P1).

### 4.5 Danh mục
- `Supplier` (`name`, `taxCode`, `deletedAt`).
- Dự án có trạng thái và xóa mềm; dự án có Chủ thể.

## 5. Kiểu hỏng đã biết (phải xử lý — cách xử lý tùy phương án)

Từ phản biện bốn góc nhìn (08/12) và kiểm production. Mỗi mục là một cách thiết kế ngây thơ hỏng, không phải lời giải.

0. Ghi UNC trước mốc chuyển đổi có thể trừ nợ hai lần (đã chốt: không ghi).
1. Đợt thanh toán đóng sau đó tự ghi thêm một dòng `thanh_toan` cho cùng khoản (ngày đóng, chỉ TT, không sửa được); đợt đã duyệt không bỏ dòng được.
2. **Lọc chặt bộ khớp theo NCC làm hỏng phát hiện trùng.** Khoản ERP đã ghi dưới NCC khác, hoặc ở sổ nhân công, biến thành "Chưa ghi nhận", rồi bị ghi lần hai. Nới cửa sổ khớp khi chưa rõ công trình là thêm phạm vi.
3. **Hai lỗi về dòng ghi được và chiều ngược:**
   - Cho ghi cả "Sau ngày dữ liệu ERP" làm ngày cắt dời theo dòng đã ghi.
   - Chiều ngược tắt với mẫu mới, nên khoản nhập tay trùng sau đó không bao giờ hiện.
4. Lô gắn với tệp nguồn: bỏ tệp, hoặc bản đọc cũ đi, làm mất danh sách lô và nút hoàn tác.
5. **Khóa UNC và liên kết không vững:**
   - Khóa UNC dựa thứ tự giữa các dòng giống hệt không ổn định.
   - Liên kết UNC ↔ dòng sổ được tin mù quáng: dòng sổ đã bị sửa số tiền, NCC hay loại mà vẫn hiện "Đã ghi sổ".
   - `mergeLedger` gộp dòng ghi "chỉ TT" với dòng "chỉ HĐ" cùng ngày, làm UNC khác mở lại.
6. **Transaction quá dài:** dựng lại cả đối chiếu trong lúc giữ khóa NCC. Người khác ghi phiếu với transaction mặc định 5 giây sẽ hết giờ.
7. **Nguồn ghi không đáng tin:** tệp có thể do nhân viên tải lên và đã sửa cột "Ông bà" / TK đối ứng mà tổng vẫn khớp. Tự áp NCC theo tên trùng biến chữ tự do thành nguồn ghi sổ.
8. Xem trước quy tắc diễn giải (`rule-service.ts`) cũng dựng đầu vào bộ khớp; sửa một nơi mà quên nơi kia thì hai màn hình lệch nhau.
9. Viết lại guard khóa kỳ P0 hay xuất instance ghi đè dùng chung là rủi ro thừa (`lockedKindOf` đã có).
10. **Kiểm quyền và cờ xác nhận không có tác dụng:**
    - Kiểm quyền luôn qua với chủ AI, nên test không đỏ được.
    - Cờ "đã xem cảnh báo" / "ghi đè" từ client không gắn với danh sách máy chủ tính lại.
11. Audit tự động không quay lui theo transaction: lô lỗi để lại audit của dòng không tồn tại. Bọc `bypassAudit` cũng làm mất audit tự động của các ghi phụ (kỳ tháng, phiếu chờ, đông cứng lại).
12. Hoàn tác không gỡ kỳ tháng và phiếu chờ đã đưa vào sổ khi ghi.
13. UNC đã bị đảo hoặc trả lại (bút toán ngược TK 331) vẫn ghi được.
14. **Gán người nhận và nguồn gốc NCC:**
    - Gán người nhận thắng quy tắc "ngoài phạm vi" của chủ.
    - Liên kết không ghi NCC lấy từ đâu, nên sửa gán thì không tìm được lô bị ảnh hưởng.
15. Mã đối tượng lấy từ ô TCVN3 chưa giải mã. Khu gán làm quá tay: gợi ý mờ, xóa mềm rồi tạo lại.

Phản biện đã bác: gắn cảnh báo vào lưới nhập tay của sổ công nợ; thêm số tài khoản vào khóa UNC (không có bằng chứng).

## 6. Câu hỏi còn mở

- **UNC "Sau ngày dữ liệu ERP".** UNC sau mốc nhưng sau khoản `thanh_toan` mới nhất trong ERP có trạng thái này. Nếu chỉ ghi "Chưa ghi nhận", các UNC gần đây nhất có thể không ghi được. Chưa đo bao nhiêu trong 27 UNC sau mốc rơi vào nhóm này. Phương án nên nêu cách xử lý và điểm hỏi chủ.
- **Thời gian giữ khóa** với một lô thật trên máy production (VIETPC, Docker Desktop) chưa đo.

## 7. Ràng buộc kỹ thuật và quy trình

- **Stack:** Next.js 16.2 (đọc `node_modules/next/dist/docs/` trước khi viết code Next.js), Prisma 7.8, Postgres, zod 4, SheetJS, vitest.
- **Repo công khai:** fixture, test, tài liệu, PR không có dữ liệu thật; tệp thật chỉ kiểm ngoài repo.
- **Test integration** chạy trên Postgres tạm của phiên (ví dụ cổng 5436), không dùng 5433 (production), 5434 (dev), 5435.
- **Production và migration:** sao lưu DB production trước mỗi migration; migration chỉ thêm. Production là một máy Windows chạy Docker Desktop (app cổng 3001, DB 5433); phát hành bằng một script build + migrate + đổi container.
- **Quy ước code:** không đưa mã kế hoạch, số phase, mã phát hiện vào comment code, tên test, commit. Tệp code > 200 dòng thì cân nhắc tách; tên tệp kebab-case.
- **Lịch:** hai đợt phát hành; đợt 1 phải cho chủ thấy số thật trước khi có nút ghi.
