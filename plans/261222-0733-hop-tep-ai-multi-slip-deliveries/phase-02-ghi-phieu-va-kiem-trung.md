---
phase: 2
title: "Ghi phiếu, kiểm trùng, bàn giao"
status: done
priority: P1
effort: "10-15 phút viết"
dependencies: [1]
---

# Phase 2: Ghi phiếu, kiểm trùng, bàn giao

## Goal

Một payload chứa mọi phiếu của ảnh, một transaction ghi hết hoặc không ghi gì, mỗi phiếu vào đúng NCC, công trình và ngày của nó. Đây là phase rủi ro nhất: review riêng trước khi sang Phase 3.

**Bắt đầu khi:** bước thử ảnh thật ở Phase 1 đạt.

## Context

- Đường ghi hiện tại: `HTA/delivery-commit.ts:101-189`. Khung bàn giao `HTA/handoff-tx.ts` giữ nguyên (một bàn giao mỗi tệp, 60 giây).
- Kiểm trùng: `HTA/delivery-duplicates.ts`. Khóa `row:` hôm nay gồm **mọi nguồn**, kể cả dòng do hộp tệp ghi (`:64-85`); đây là lớp bảo vệ phải giữ cho phiếu không số. `slipKeyOf` chỉ được dùng ở `delivery-commit.ts`.
- Server chỉ so **khóa** đã tick (`delivery-commit.ts:122`), nên khóa phải nêu phiếu nào.
- `lockSuppliers` nhận nhiều id và tự sắp (`lib/vat-tu-ncc/period-lock.ts:48-54`).
- **Thứ tự ghi:** `monthsToCreate` không tạo kỳ cho ngày trước kỳ gần nhất của cặp (`lib/vat-tu-ncc/auto-monthly-period.ts:54-55`), và kỳ mới thêm tay phải liền sau kỳ gần nhất (`period-bounds.ts:174-185`). Dòng thuế cũng tạo kỳ (`lib/ledger/ledger-service.ts:105`).
- **Sổ là dữ liệu sống:** dòng phiếu ngày có thể bị xóa hoặc sửa sau khi bàn giao (`lib/vat-tu-ncc/delivery-service.ts:117-250`), còn bàn giao thì đứng yên. NCC của một dòng không đổi được (`:120`).

## Files

- **Create:** `HTA/delivery-commit-schema.ts`, `HTA/delivery-duplicate-match.ts` (phần so thuần, dùng được ở trình duyệt) và `HTA/__tests__/delivery-duplicate-match.test.ts`, `test/helpers/delivery-slip-world.ts`, `test/integration/hop-tep-ai-delivery-multi-slip.integration.test.ts`.
- **Modify:** `HTA/delivery-commit.ts`, `HTA/delivery-duplicates.ts`, `HTA/inbox-service.ts` (`commitDeliverySlip`), `HTA/delivery-review-data.ts` (chỉ đủ để dùng `readStoredDelivery`), `UI/delivery-review.tsx` (tối thiểu: gửi một phiếu trong payload mới, đọc dạng cảnh báo mới), `HTA/__tests__/delivery-commit-schema.test.ts`, `test/integration/hop-tep-ai-delivery.integration.test.ts`, `test/helpers/hop-tep-ai-world.ts` (thêm NCC thứ hai, thứ ba), `test/unit/module-release-entrypoints.test.ts`.

## Design

```ts
// delivery-commit-schema.ts — lineSchema và vatSchema chuyển sang nguyên văn
slip = { no: 1..20, supplierId, projectId, date, slipNumber, receiverName, taxCodeConfirmed: boolean,
         lines: 1..100, vat: vatSchema | null }  // strict
deliveryCommitSchema = {
  slips: slip[1..20],
  skipped: number[],
  countConfirmed: boolean,
  targetsConfirmed: boolean,
  acks: string[≤ 60 ký tự][≤ 1000],
}  // strict; tổng dòng ≤ 100; mỗi `no` xuất hiện đúng một lần trong slips ∪ skipped
export function deliveryPayloadErrorMessage(issue, manySlips): string;   // "Phiếu 3, dòng 2: Thiếu số lượng"; tệp một phiếu: "Dòng 2: …"

DeliveryCommitResult =
  | { committed: true; slips: RecordedSlip[]; skipped: SkippedSlip[] }
  | { committed: false; duplicates: DeliveryDuplicate[] }
```

`payloadErrorMessage` dùng chung (`HTA/inbox-action-support.ts:64-69`) giữ nguyên vì ba loại tài liệu khác đang dùng.

**Bàn giao (JSON):** `{ supplierId, projectId, date, slips: RecordedSlip[], skipped: SkippedSlip[] }` (khung tự thêm `kind`). Ba trường gốc là của phiếu đã ghi có `no` nhỏ nhất, để `handoffHref` (`HTA/inbox-queries.ts:67`) chạy như cũ. Bỏ `slipKey`, `slipNumber`, `deliveryIds`, `vatTransactionId` ở gốc; `recordedSlipsOf` đọc cả hai dạng. `skipped` dựng từ kết quả đọc đã lưu, không lấy từ client. Không lưu tình trạng công nợ vào bàn giao (Phase 4 đếm trực tiếp từ sổ). `confirmed` không đổi, từ nay chỉ là mặc định.

**Kiểm trùng:** `findDeliveryDuplicates(client, { fileId, slips: DuplicateSlipQuery[] })`. Nạp mọi bàn giao `handoffKind = "deliveries"` một lần (không lọc trạng thái, bỏ `take: 20`), đọc bằng `recordedSlipsOf`, nối với các dòng sổ còn sống qua `deliveryIds`, rồi so bằng code. Không đọc số phiếu từ ghi chú dòng. Tách hai phần: `delivery-duplicates.ts` nạp dữ liệu; `delivery-duplicate-match.ts` là hàm thuần nhận các phiếu đang duyệt và các dòng sổ (mỗi dòng kèm phiếu đã ghi của nó, nếu có) rồi trả danh sách cảnh báo. Trang duyệt ở Phase 3 dùng **đúng hàm này** để tính dòng so sánh, nên trang và server không thể lệch nhau.

Hai khái niệm dùng trong bảng:
- **Trùng nội dung:** có một dòng cùng ngày, vật tư và số lượng.
- **Bảng kê** (`HTA/delivery-statement.ts`): chứng từ có từ hai ngày trở lên, hoặc chứa trọn ít nhất hai chứng từ khác ở những dòng riêng (bảng kê của một ngày). Xét cả các dòng **như in** (kết quả đọc đã lưu) nên bỏ bớt dòng không làm mất dấu hiệu; lưu vào bàn giao (`statement`) cho các lần so sau; bên đã ghi còn tính theo dòng còn sống. Bảng kê liệt kê những lần giao đã có phiếu riêng, nên số của nó luôn khác số phiếu; khi một bên là bảng kê thì so theo nội dung, bất kể số.

| Khóa | Khi nào | Người duyệt |
|---|---|---|
| `slip:<no>:<fileId>:<otherNo>` | Phiếu đã ghi ở tệp khác, cùng NCC, **còn ít nhất một dòng sống**, và một trong ba: (a) số phiếu `same`, bất kể ngày và công trình; (b) số `unknown` và trùng nội dung, bất kể công trình; (c) một bên là bảng kê, cùng công trình và trùng nội dung | tick, hoặc bỏ các dòng đó, hoặc bỏ qua phiếu |
| `pair:<a>:<b>` (a < b) | Hai phiếu sẽ ghi trong cùng ảnh, cùng NCC, và một trong ba: (a) số phiếu `same`; (b) số `unknown` cùng công trình, và tập (ngày, vật tư, số lượng) của phiếu nhỏ **nằm trọn** trong phiếu lớn; (c) một bên là bảng kê, cùng công trình, **chung ít nhất một dòng** | tick, hoặc bỏ qua một phiếu |
| `row:<no>:<rowId>` | Dòng nhập tay hoặc import, cùng NCC, công trình, ngày, vật tư và số lượng | tick, hoặc bỏ dòng |
| `near:<no>:<rowId>` | Dòng sống khác cùng NCC, ngày, vật tư mà chưa cảnh báo nào của **phiếu đó** nêu (khác số lượng, khác công trình, hoặc của phiếu đã ghi) | chỉ xem, không tick |
| `vat:<no>:<txId>` | Như hiện nay, cho từng phiếu có ghi thuế | tick |
| `vatpair:<a>:<b>` (a < b) | Hai phiếu sẽ ghi trong cùng ảnh đều ghi thuế, cùng NCC, và cùng số hóa đơn hoặc cùng công trình và tháng | tick |

- Hai phiếu thường có số đều rõ và `different`: không báo gì, kể cả `near:`.
- Dòng thuộc phiếu đã ghi không thành `row:`; một tờ phiếu trùng tốn một tick, không phải một tick mỗi dòng.
- Khóa mang `no` để tick của phiếu này không che phiếu khác khớp cùng một dòng sổ.
- **Số bị nghi ngờ:** server tính từ `unsure` đã lưu và payload (người duyệt chưa sửa số) → `different` hạ thành `unknown`; lưu `numberDoubted` vào bàn giao.
- `near:` nằm trong `acks` với nghĩa "đã hiện cho người duyệt xem": trang tự thêm khi hiển thị. Dòng `near:` mới xuất hiện dưới khóa làm dừng ghi như mọi khóa mới.
- Mỗi cảnh báo trả `at: { no, lineIndexes }[]`, ngày, công trình, nguồn, và với `slip:` là "còn k/m dòng trong sổ".

## Steps

Thứ tự server trong `commitDeliveryItem`:
1. Đọc `status`, `handoff`, `confirmed`, `extraction`, `proposal`. Kiểm trạng thái như hiện nay; `readStoredDelivery` null thì báo lỗi.
2. `slips ∪ skipped` phải bằng đúng 1..n của kết quả đã lưu; thiếu thì "Phiếu 3 chưa được ghi cũng chưa được bỏ qua — tải lại trang".
3. Tính lại từ kết quả đã lưu, khác null mà chưa xác nhận thì từ chối: `slipCountWarning` với `countConfirmed`; `sharedTargetWarning` với `targetsConfirmed` (phiếu bỏ qua mang NCC và công trình mặc định); `taxCodeMismatch` giữa MST in trên từng phiếu và MST của NCC được chọn, với `taxCodeConfirmed` của phiếu đó.
4. Kiểm module Vật tư – NCC, và module Công nợ vật tư nếu có phiếu ghi thuế.
5. Kiểm trùng ngoài transaction; còn khóa chưa có trong `acks` thì trả danh sách, không ghi gì.
6. Trong `withInboxHandoff`: `lockSuppliers` với mọi NCC; `confirmed` trên dòng đã khóa phải như lúc đọc; mọi NCC còn trong danh mục; mỗi công trình chưa xóa và (đang hoạt động **hoặc** là công trình đã xác nhận); công trình của phiếu có ghi thuế phải có Chủ thể (`resolveMaterialEntityId`); `assertPeriodOpen` cho từng (NCC, công trình, ngày) khác nhau, gồm ngày thuế; mọi vật tư còn; kiểm trùng lại (`DUPLICATES_CHANGED`). Mọi từ chối ở bước này xảy ra trước dòng ghi đầu tiên.
7. Gom **mọi dòng và mọi dòng thuế của mọi phiếu** vào một danh sách, sắp theo ngày tăng dần, cùng ngày thì dòng trước thuế, rồi `no`, rồi thứ tự dòng. Ghi tuần tự; trả id về từng phiếu theo thứ tự in.
8. Trả bàn giao. `commitDeliverySlip` gọi `revalidateDeliveryViews` cho mỗi NCC khác nhau, và `revalidatePath("/vat-tu-ncc/<id>", "layout")` cho mỗi NCC có ghi thuế (như `inbox-service.ts:240-241` hiện nay).

Lỗi của tệp nhiều phiếu bắt đầu bằng "Phiếu 3: …" theo `no`. Ghi chú dòng giữ `Hộp tệp AI #<id> · phiếu <số>`; phiếu không số trong tệp nhiều phiếu ghi `· phiếu thứ <no> trong ảnh`.

Sửa tối thiểu ở trang: gói bản hiện tại thành một phiếu `no: 1`, `skipped: []`, `countConfirmed: false`, `targetsConfirmed: false`, `taxCodeConfirmed` theo ô tick MST đang có; hiện các loại cảnh báo mới. Giữa Phase 2 và 3, tệp v2 bị gắn cờ nhiều chứng từ chưa ghi được; trạng thái này không được phát hành.

## Bên gọi các export đổi

| Export | Bên gọi |
|---|---|
| `deliveryCommitSchema`, `DeliveryCommitPayload` (chuyển file) | `inbox-service.ts:39, 234`; `delivery-commit.ts`; `delivery-commit-schema.test.ts:7` |
| `commitDeliveryItem`, `DeliveryCommitResult` | `inbox-service.ts:39, 229-242` |
| `commitDeliverySlip` | `UI/delivery-review.tsx:134`; `test/integration/hop-tep-ai-delivery.integration.test.ts` và file test mới |
| `findDeliveryDuplicates`, `DuplicateQuery`, `DeliveryDuplicate` | `delivery-commit.ts:33`; `UI/delivery-review.tsx:31, 59, 118` |
| `slipKeyOf` (bỏ) | `delivery-commit.ts:115` |
| `INBOX_NOTE_PREFIX`, `deliveryTargetOf` | không đổi |

## Verification

Test integration mới (Postgres tạm; test tự từ chối cổng 5433 và 5434):

Unit test cho `delivery-duplicate-match.ts`: mỗi dòng của bảng khóa ở trên có ít nhất một ca khớp và một ca không khớp.

*Ghi đúng chỗ*
- 4 phiếu, 3 NCC, 2 công trình, 3 ngày: mỗi dòng đúng NCC, công trình, ngày, số phiếu; một bàn giao.
- Một phiếu rơi vào kỳ đã ký: không dòng nào được ghi, câu lỗi nêu đúng phiếu.
- Phiếu bỏ qua có trong `skipped`; thiếu một `no`, lặp `no`, bỏ qua hết, lệch số phiếu mà chưa xác nhận: đều bị từ chối.
- Hai phiếu in khác NCC mà chung một `supplierId`: từ chối khi chưa `targetsConfirmed`. Bỏ qua phiếu X, ghi phiếu Y vẫn trên NCC mặc định X: cũng từ chối.
- MST in khác MST của NCC được chọn: từ chối khi chưa `taxCodeConfirmed`, nêu phiếu.
- Công trình đã đóng: từ chối khi chọn riêng cho phiếu, chấp nhận khi là công trình đã xác nhận. NCC đã xóa: từ chối, nêu phiếu. Phiếu 4 có thuế ở công trình chưa gán Chủ thể: từ chối, nêu phiếu 4, chưa ghi dòng nào.

*Trùng*
- Cùng số ở tệp khác, khác ngày và khác công trình: một `slip:`, không kèm `row:`; khớp cả phiếu thứ hai của tệp kia; bàn giao cũ ghi thẳng bằng JSON vẫn khớp.
- Phiếu đã ghi mà mọi dòng đã bị xóa khỏi sổ: không cảnh báo. Còn 1/2 dòng: cảnh báo và nêu "còn 1/2 dòng".
- Khác số, cùng ngày, vật tư, số lượng: không cảnh báo; số bị nghi ngờ: có cảnh báo.
- Phiếu không số lặp ở ảnh khác: có, cả khi cùng công trình và khi khác công trình. Khác số lượng: chỉ `near:`.
- Bảng kê có số in, sau khi đã ghi phiếu lẻ của tháng: mỗi phiếu lẻ trùng cho một `slip:`. Thứ tự ngược lại cũng vậy.
- Trong một ảnh: bảng kê cùng hai phiếu lẻ của nó cho hai `pair:`; hai phiếu ca máy không số khác công trình thì không; cùng công trình, giống hệt thì có.
- **Tick không lan:** tick `row:` cho phiếu 1, sửa phiếu 2 sang trùng đúng dòng sổ đó, gửi lại: `committed: false` với khóa của phiếu 2. Làm tương tự với `vat:`.
- Dòng nhập tay khác số lượng: trả `near:`, gửi lại kèm khóa thì ghi được; `near:` không bao giờ chặn lần thứ hai.

*Kỳ và sửa lại*
- Cặp mới, phiếu tháng 12 là `no` 1 và tháng 11 là `no` 2: cả hai tháng có kỳ, mọi dòng có giá đều vào công nợ. Biến thể: phiếu tháng 12 có dòng thuế; và một biên bản có dòng in lộn thứ tự ngày.
- **Sửa phiếu nằm ngoài kỳ:** cặp đã có kỳ từ tháng 12, ghi phiếu tháng 11 có giá (ghi được, chưa vào công nợ); xóa kỳ tháng 12 chưa ký, lưu lại một dòng tháng 11, rồi **thêm lại kỳ tháng 12 bằng nút "Tạo kỳ đối chiếu"**: cả hai tháng có kỳ và mọi dòng vào công nợ, không dòng nào ghi hai lần. *Đổi khi làm:* cách dự kiến ban đầu (lưu lại một dòng tháng 12) không tạo lại kỳ, vì tiền của dòng đó vẫn còn trong công nợ nên lần lưu không ghi gì; test giữ cả hai bước để chứng minh.
- **Sửa phiếu ghi nhầm NCC:** xóa dòng, xóa dòng thuế, xóa kỳ tự tạo còn trống, ghi một phiếu cũ hơn cho cặp đó: phiếu có kỳ và vào công nợ.

*Song song và thời gian*
- Hai ảnh có NCC chồng nhau ghi song song: cả hai xong, không khóa chết.
- 6 phiếu, 10 dòng, 3 NCC, trong lúc một `createDelivery` tay chạy cho một NCC đang khóa: cả hai thành công. In thời gian giữ khóa.
- 20 phiếu × 5 dòng, 3 NCC: dưới 60 giây, in thời gian; 101 dòng: từ chối.

Test cũ: giữ mọi ca, gói payload thành một phiếu. Kỳ vọng đổi có chủ đích, không khôi phục trường gốc để test qua:

| Dòng | Đổi thành |
|---|---|
| `:215`, `:375` | `supplierId`, `projectId` đọc từ `slips[0]` |
| `:390`, `:473`, `:487`, `:490` | `vatTransactionId` đọc từ `slips[0]` (kết quả và bàn giao) |
| `:231`, `:393` | dạng bàn giao mới |
| `:271`, `:279`, `:421`, `:433`, `:462-468` | khóa có `no`, `at` thay cho `lineIndexes`; kiểm lại với `near:` |
| `:288-301` | `slip:` không còn kèm `row:` của cùng phiếu |
| `:346`, `:349` | dạng khóa `slip:`; câu lỗi NCC bị xóa |

Lệnh: `npx tsc --noEmit`, `npm run lint`, `npm run test`, `npm run test:integration`.

## Risks

| Rủi ro | Dấu hiệu | Xử lý |
|---|---|---|
| Ghi phiếu vào sai công trình | Đối soát cuối tháng lệch | Sửa công trình của dòng ở trang phiếu ngày |
| Ghi phiếu vào sai NCC (không đổi được trên dòng) | Đối soát cuối tháng lệch | Xóa các dòng, xóa dòng thuế, xóa kỳ tự tạo còn trống, rồi nhập lại; `deliveryIds` và `vatTransactionId` cho biết đúng dòng |
| Nhập tay phải chờ khóa quá 5 giây | Test song song hỏng, hoặc kế toán báo lỗi lúc chủ đang ghi ảnh | Đưa việc nạp bàn giao ra trước khi khóa; nhập tay thất bại không mất dữ liệu, bấm lại được |
| Nạp mọi bàn giao chậm dần | Trên khoảng 2.000 bàn giao phiếu | Thêm bộ lọc NCC vào truy vấn |

## Review riêng — 2026-12-22

Phần đứng vững: transaction, khóa NCC, "mọi phiếu được ghi hoặc bỏ qua", dữ liệu cũ. Reviewer chạy thêm 13 tình huống và 23 đột biến; quy tắc trùng có lỗ hổng, đã sửa và có test:

| Phát hiện | Xử lý |
|---|---|
| Bỏ bớt dòng thì bảng kê thôi là bảng kê, dòng còn lại bị ghi hai lần không cảnh báo (cả hai chiều) | Xét dòng như in; lưu `statement` vào bàn giao |
| Hai phiếu trong một ảnh ghi cùng một khoản thuế, không cảnh báo | Khóa mới `vatpair:` |
| Bảng kê và phiếu lẻ trong một ảnh: lệch một dòng là hết cảnh báo | Chung một dòng là báo |
| Bảng kê của **một ngày** không cảnh báo gì (bản đang chạy có) | Chứa trọn hai chứng từ khác thì là bảng kê. Phiếu thường khác số vẫn không cảnh báo |
| "Quyển 05 số 0071" với "0071/2026" ra "khác" | `unknown`; số nằm giữa ("Quyển 05 số 0071/2026") là `same` |
| Thiếu test: công trình đã xóa; thuế ở ngày muộn hơn trong tháng | Đã thêm |

Còn lại, chấp nhận: bảng kê của **một ngày** được ghi trước, rồi phiếu lẻ của nó tới lần lượt ở các ảnh sau thì không có cảnh báo, vì một phiếu khác số trùng vài dòng là chuyện thường (chủ chọn không cảnh báo). Server nhận ngày AI còn nghi ngờ nếu trang gửi lên; trang chặn việc này (Phase 3).

Hoàn tác: revert phase. Bàn giao dạng mới vẫn mở được link; bản cũ không thấy số phiếu của bàn giao mới nhưng vẫn báo dòng trùng.
