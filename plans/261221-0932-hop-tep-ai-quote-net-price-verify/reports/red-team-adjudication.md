# Phân xử red-team: đối chiếu giá sau chiết khấu báo giá NCC

Ba reviewer (Security Adversary, Assumption Destroyer, Failure Mode Analyst) nộp 17 phát hiện. Gộp trùng còn 10. Không phát hiện nào bị bác hoàn toàn; hai phát hiện chỉ nhận một phần. Mọi phát hiện đều có dẫn chứng file:line, và các điểm then chốt đã được kiểm lại độc lập trong phiên chính (node, grep).

Báo cáo gốc: `red-team-security-adversary.md`, `red-team-assumption-destroyer.md`, `red-team-failure-mode-analyst.md`.

Cả ba reviewer xác nhận: số trong bảng test T1–T24 đúng (tính lại bằng BigInt), mọi dẫn chiếu dòng đúng, server không gọi các hàm đổi tên, luồng state `priceBasis` đúng, không có vòng import lúc chạy, mọi chỗ dùng bốn interface đổi đều đã được tính.

## Bảng phân xử

| # | Phát hiện | Mức | Nguồn | Quyết định |
|---|---|---|---|---|
| 1 | Số lạ trên phiếu làm sập trang duyệt | High | S2, S3, A2, F1 | Nhận |
| 2 | Gợi ý VAT tin một ghi chú có thể bị giả hoặc lỗi thời sau khi sửa giá | High | S1, A4b, F6 | Nhận |
| 3 | Phiếu chỉ in cột "Thành tiền" đã trừ CK bị trừ CK hai lần | High | A1 | Nhận |
| 4 | Truy vấn "VAT lần trước" không có test với DB thật | High | F2, A4a | Nhận |
| 5 | Bước kiểm Phase 2 chạy trên DB production và không chạy được như viết | Medium | S4, F3 | Nhận |
| 6 | T23 mong một câu chữ mà `quoteTotalCheck` không còn tạo; làm tròn tổng bị mất | Medium | A3 | Nhận |
| 7 | Tiêu chí thành công số 1 không thể sai; bước kiểm tay trên dev cần upload mà dev không đọc được | Medium | A5, F8 | Nhận |
| 8 | Lệnh kiểm dùng pnpm, trong khi CI và Docker dùng `npm ci` | Medium | F4 | Nhận |
| 9 | Nút hiện số như in cạnh ô giá trước VAT, dễ gõ nhầm giá đã gồm VAT | Medium | F5 | Nhận một phần |
| 10 | Tab trình duyệt mở từ trước khi build lại sẽ lỗi khi bấm Ghi | Medium | F7 | Nhận một phần |

## Chi tiết và cách sửa

### 1. Số lạ trên phiếu làm sập trang duyệt (Nhận)
Bộ lọc "số dùng được" chỉ nằm trong `quoteLineCheck`. Cảnh báo thành tiền gộp và nút "Theo thành tiền in ÷ SL" gọi BigInt mà không qua lọc. Đã kiểm lại bằng node: `scaled(0,0000001)` = 0 nên chia cho 0 ném `RangeError`; số ≥ 1e21 làm `BigInt("1e+21")` ném `SyntaxError`; `scaled(-0,5)` ra `+500000`. Không có `error.tsx` theo route nên `app/global-error.tsx` thay cả ứng dụng, và tệp không bao giờ duyệt được vì kết quả đọc đã lưu.
**Sửa:** đưa kiểm miền vào chính module lá: một hàm `usableCheckNumber(n)` xuất ra (hữu hạn, ≥ 0, < `MAX_CHECK_NUMBER`, và tối đa 3 chữ số thập phân với SL, khớp `QUANTITY_DECIMALS` / cột Decimal(18,3)); `quoteAmountMatches` trả `null` ngoài miền; `preVatUnitPrice` trả `null` khi `scaled(per) === 0n`. Cảnh báo gộp chỉ chạy khi SL, ĐG, G đều dùng được. Thêm test: ĐG khổng lồ khi A dùng được, G khổng lồ, G âm, SL tí hon trên dòng Lệch.

### 2. Nguồn gợi ý VAT có thể bị giả hoặc lỗi thời (Nhận)
Ghi chú là chữ tự do; nhân viên có quyền tạo/sửa ở trang Báo giá (`price-quote-service.ts:23-33`, `:41-57`) có thể viết ghi chú bắt đầu "Hộp tệp AI #…". Form sửa nạp lại ghi chú cũ (`bao-gia-client.tsx:124`), nên khi chủ sửa giá sang 10% thì ghi chú vẫn ghi "đã gồm VAT 8%" và lần sau vẫn gợi ý 8%. So `updatedAt` với `createdAt` không dùng được vì sửa ngày hiệu lực cũng đổi `updatedAt` (`quote-document-date-actions.ts:88`).
**Sửa:** hai điều kiện, thiếu một thì không có nút (chỉ hiện chữ hoặc không gợi ý):
- (a) Tệp `ai_inbox_files` có id lấy từ ghi chú phải có `handoffKind = "price_quotes"`, `handoff.supplierId` trùng NCC, và `handoff.quoteIds` chứa id dòng báo giá (cùng hình dạng mà `quote-document-backfill.ts:30-36` đã kiểm).
- (b) Tính lại `preVatUnitPrice(giá in, CK, VAT)` từ ghi chú và so với `unitPrice` đang lưu. Lệch thì hạ thành chữ "Lần trước với NCC này: 8% (tệp #4) — giá đã sửa sau khi ghi, kiểm lại". Dòng ghi theo giá tự gõ hoặc theo thành tiền lúc duyệt cũng rơi vào nhánh này: an toàn, chỉ mất nút một chạm.

### 3. Phiếu chỉ in cột "Thành tiền" đã trừ CK (Nhận)
Prompt luôn đặt cột "Thành tiền" vào `amount` (trước CK) (`price-quote-extract-prompt.ts:37`). Với phiếu in ĐG | %CK | Thành tiền mà Thành tiền đã trừ CK, plan đánh mọi dòng có CK là Lệch, và nút "Theo thành tiền in ÷ SL" thực ra tính G × (1 − CK) ÷ SL, tức trừ CK hai lần (ví dụ 10 × 100.000, CK 10, G 900.000 → ghi 75.000 thay vì 83.333). Hôm nay dòng đó vẫn điền đúng giá, nên đây là hồi quy.
**Sửa:** khi không có A và G ≠ SL × ĐG, thử G với SL × ĐG × (1 − CK). Khớp thì coi G là thành tiền sau CK và đánh Khớp. Không khớp cả hai thì nút ghi rõ công thức nó dùng. Thêm test cho ví dụ trên (Khớp, 83.333 ở VAT 8%) và sửa T16.

### 4. Truy vấn "VAT lần trước" không có test DB (Nhận)
Unit test chỉ phủ `quoteNoteVat` và `vatSuggestion`. Bỏ `deletedAt: null`, đảo thứ tự, hay lùi về dòng cũ hơn thì mọi test vẫn xanh. Test integration hiện có dùng `toMatchObject` nên bỏ qua `lastVat`.
**Sửa:** thêm khối `lastVat` vào `test/integration/hop-tep-ai-price-quote.integration.test.ts`: chọn dòng mới nhất, bỏ dòng đã xóa, bỏ dòng tự tạo từ phiếu ngày, ghi chú giả (không khớp bàn giao) → không có nút, giá đã sửa → chỉ chữ, ngày ra ISO. Bỏ test NFD vì Prisma `startsWith` so từng byte nên dòng NFD không bao giờ tới hàm phân tích.

### 5. Bước kiểm Phase 2 trên DB production (Nhận)
`docker exec ngoquyen-bansao-pg psql` không có `-U`/`-d` nên chạy với role root và bị từ chối. Câu SQL lồng nháy kép và tiếng Việt dễ hỏng qua shell. Container đó là production.
**Sửa:** bỏ bước này. Dựa vào test integration ở mục 4. Nếu cần nhìn dữ liệu thật thì chạy trên bản dev (`ngoquyen-dev-pg`, cổng 5434) bằng tệp SQL UTF-8 đưa qua stdin, có `-U "$POSTGRES_USER" -d "$POSTGRES_DB"`.

### 6. T23 và làm tròn tổng (Nhận)
`quoteTotalCheck` trả `{status, sum, printed}`, không trả chữ, mà T23 vẫn mong câu chữ cũ. `Math.round(sum)` cũ biến mất.
**Sửa:** làm tròn `sum` tới đồng ngay trong `quoteTotalCheck`. T23 kiểm `{status: "mismatch", sum: 38_151_339, printed: 38_151_400}`.

### 7. Tiêu chí thành công không thể sai; bước kiểm tay dev không chạy được (Nhận)
"Mọi dòng Khớp có Giá ghi" vẫn đúng khi không dòng nào Khớp. Trang duyệt chỉ mở tệp còn `extracted`, nên nếu chủ ghi #11–#13 trước khi phát hành thì bước kiểm "mở tệp #11, #12, #13" mất chỗ dựa. Máy đọc trên dev không xử lý báo giá (chỉ worker `cli` trên spool production làm việc này), nên bước "upload lên dev" không ra trang duyệt.
**Sửa:** chuyển các dòng đã đọc của tệp #11 thành fixture unit (lấy từ bản dev, bỏ tên NCC) và kiểm "18/18 dòng Khớp, giá 8% = danh sách tính tay". Bước kiểm giao diện trên dev: chép `extraction` và `confirmed` của tệp #11 vào một dòng `ai_inbox_files` trạng thái `extracted` trên DB dev, thêm một dòng nữa sửa một số A để ra Lệch, và một dòng báo giá dev có ghi chú dạng AI khớp bàn giao.

### 8. Lệnh kiểm dùng pnpm (Nhận)
CI (`.github/workflows/test.yml:28,68,75-76`) và cả hai Dockerfile chạy `npm ci`. `pnpm-lock.yaml` dừng ở 2026-05-16 (next 16.2.4); `package-lock.json` cập nhật 2026-12-01 (next 16.2.10).
**Sửa:** kiểm bằng `npm ci`, `npx tsc --noEmit`, `npm run lint`, `npm run test`, `npm run test:integration`. Không commit thay đổi lockfile trong PR này.

### 9. Nút hiện số như in (Nhận một phần)
Ô có tiêu đề "Giá ghi (trước VAT)" (`price-quote-review.tsx:205`), nhưng nút hiện số như in (77.778). Bấm xong ô hiện 72.016; người duyệt có thể tưởng nút không ăn và gõ 77.778, khi đó giá đã gồm VAT bị lưu làm giá trước VAT.
**Nhận:** khi đã chọn thuế suất, nhãn nút ghi cả hai số: "Theo thành tiền in ÷ SL: 77.778 → ghi 72.016".
**Bác:** cảnh báo dò khi `priceEdit` trùng số như in. Đây là phỏng đoán thêm, chưa ai yêu cầu, nhãn hai số đã đủ để tránh nhầm.

### 10. Tab cũ sau khi build lại (Nhận một phần)
ID Server Action đổi sau mỗi build (`next.config.ts:39` không đặt `deploymentId`), nháp chỉ nằm trong trình duyệt, `submit()` không bắt lỗi.
**Nhận:** thêm một dòng vào bước triển khai: chỉ deploy khi không có trang duyệt báo giá nào đang mở, hoặc chủ tải lại tab trước.
**Bác:** thêm try/catch trong `submit()`. Lỗi này có sẵn ở mọi form của ứng dụng, không do plan này gây ra; sửa riêng một chỗ là ngoài phạm vi.

## Câu hỏi chưa giải quyết
- Mốc hết giảm VAT 8% (NQ 204/2025/QH15) vẫn chờ cổng validate.
