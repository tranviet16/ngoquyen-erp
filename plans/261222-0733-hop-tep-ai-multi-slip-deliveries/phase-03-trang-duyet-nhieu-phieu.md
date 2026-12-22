---
phase: 3
title: "Trang duyệt nhiều phiếu"
status: done
priority: P1
effort: "10-15 phút viết"
dependencies: [2]
---

# Phase 3: Trang duyệt nhiều phiếu

## Goal

Chủ duyệt cả ảnh trên một trang: mỗi phiếu một thẻ, sửa được NCC, công trình, ngày và từng dòng, bỏ qua được từng phiếu, rồi bấm ghi một lần. Tệp một phiếu trông và chạy như hôm nay.

**Bắt đầu khi:** Phase 2 đã review xong.

## Context

- Trang hiện tại: `UI/delivery-review.tsx` (353 dòng, một phiếu); các quy tắc nằm ở `:74-118`. Dữ liệu: `HTA/delivery-review-data.ts`, đọc bởi `UI/page.tsx:83`.
- Mọi lần sửa đang xóa **toàn bộ** cảnh báo trùng và dấu tick (`:70-73`); với sáu phiếu thì quá phiền. Bỏ được vì khóa ở Phase 2 đã mang số thứ tự phiếu.
- `submit` không bắt lỗi (`:133-148`). Mất mạng lúc bấm ghi thì lỗi đi lên `app/global-error.tsx` (file báo lỗi duy nhất dưới `app/`) và mất cả bản duyệt.
- Giá báo giá điền sẵn: `applyQuotePrice` (`HTA/delivery-quote-prefill.ts:50-55`) giữ giá in và giá gõ tay, thay giá do hệ thống điền.
- `itemOptions` dựng từ `model.items` (`:63-67`), nên `router.refresh()` cập nhật danh mục mà giữ nguyên bản đang sửa.

## Files

- **Create:** `HTA/delivery-slip-state.ts` (hàm thuần: trạng thái, sửa, tra giá, danh sách việc còn thiếu, payload), `UI/delivery-slip-card.tsx`, `UI/delivery-lines-table.tsx`, `UI/delivery-duplicate-list.tsx`; test `HTA/__tests__/delivery-slip-state.test.ts`, `test/unit/delivery-review-slips.test.ts` (render tĩnh).
- **Modify:** `HTA/delivery-review-data.ts`, `UI/delivery-review.tsx` (còn khung và nút ghi, dưới 200 dòng), `UI/delivery-vat-section.tsx`, `UI/page.tsx:80-93`, `UI/confirm-card.tsx` (một câu), `test/unit/module-release-entrypoints.test.ts`, `test/integration/hop-tep-ai-delivery.integration.test.ts`.

## Design

```ts
export interface DeliveryReviewModel {
  itemId: number;
  set: DeliverySlipSet;
  items: CatalogItem[];
  suppliers: { id: number; name: string; taxCode: string | null }[];
  projects: { id: number; code: string; name: string }[];              // đang hoạt động, cộng công trình đã xác nhận nếu chưa xóa
  defaults: { supplierId: number | null; projectId: number | null };   // null khi đã bị xóa: người duyệt chọn lại
  quotesBySupplier: Record<number, SlipQuote[]>;
  comparisonRows: LedgerRowForMatch[];     // dòng sổ của NCC mặc định, vào các ngày đọc được, kèm phiếu đã ghi của dòng (kiểu của delivery-duplicate-match)
}
```

**Tệp một phiếu:** bố cục, nút và câu chữ như hiện nay; không tiêu đề phiếu, không nút bỏ qua, không dải tóm tắt. Thêm: nút nhỏ "Đổi" cạnh NCC và công trình, và các mục "cho mọi tệp" dưới đây khi có dấu hiệu.

**Cho mọi tệp, dù mấy phiếu:**
- **Lệch số phiếu:** câu "AI thấy 7 phiếu, chép được 4" và **một ô tick của tệp**. Tệp một phiếu mà AI thấy ba tờ cũng có ô này; thiếu nó thì server từ chối mãi.
- **`warnings` của AI** luôn hiện, kể cả khi số đếm khớp.
- **Nghi ngờ của AI** (`doubts`) hiện màu vàng ngay dưới ô của nó: số phiếu, tên hàng, SL, ĐVT. Không tick.
- **Ngày nghi ngờ:** ô ngày trống; dưới ô ghi "AI đọc là dd/mm/yyyy, chưa chắc: <lý do>" và nút "Dùng ngày này" (theo mẫu nút số hóa đơn ở `delivery-vat-section.tsx:55-58`). Ngày dòng nghi ngờ có cùng nút, áp cho dòng đó và các dòng trống ngay dưới.
- **Phiếu không in tên NCC** đang dùng mặc định: ghi rõ cạnh ô NCC. Không tick.
- **MST lệch:** ô tick hiện có, cho từng phiếu.
- **Trên 100 dòng:** hiện trong danh sách việc còn thiếu trước khi bấm.

**Tệp nhiều phiếu:**
- Dải tóm tắt trên cùng, mỗi phiếu một dòng: số thứ tự, vị trí trong ảnh, số phiếu, ngày, NCC, trạng thái ("Đủ", "Thiếu ngày", "Có chỗ chưa chắc", "Bỏ qua"); bấm thì nhảy tới thẻ.
- Tiêu đề thẻ: "Phiếu 3/6 · hàng dưới, bên trái · số …", cạnh đó "Mở tệp ↗" và "Bỏ qua phiếu này" (hoàn tác được tới khi ghi), kèm câu "Phiếu bỏ qua không ghi được từ tệp này nữa sau khi bấm ghi".
- NCC và công trình là ô chọn, chữ in trên phiếu hiện ngay bên cạnh.
- **Các phiếu in NCC hoặc công trình khác nhau mà để chung một lựa chọn:** một tick cho cả tệp, gắn với đúng câu cảnh báo như `totalAck` (`UI/delivery-review.tsx:50, 114`); đổi lựa chọn làm câu đổi thì phải tick lại. Phiếu bỏ qua vẫn được tính (Phase 1).
- Một nút: "Ghi 5 phiếu (7 dòng) vào sổ phiếu ngày · bỏ qua 1". Cạnh nút là việc còn thiếu đầu tiên của từng phiếu chưa đủ.

**Quy tắc**
- Đổi NCC của một phiếu: tra lại giá mọi dòng của **phiếu đó** theo báo giá NCC mới, bỏ tick MST. Phiếu khác giữ nguyên.
- Sửa, bỏ qua hay khôi phục phiếu *i* chỉ xóa cảnh báo và dấu tick có nhắc phiếu *i*.
- **Dòng trong sổ để so sánh** (chủ chọn: chỉ hiện, không tick): mục "Sổ đã có — để so sánh", gộp theo ngày và vật tư, hiện hai tổng ("sổ: 1 dòng, tổng 12 · ảnh này: 4 + 4 = 8") và công trình, nguồn của dòng. Trang chạy hàm so thuần của Phase 2 trên `comparisonRows` để biết dòng nào thuộc loại `near:`, hiện các dòng đó và đưa khóa của các dòng **đang hiện** vào `acks`; đổi NCC, ngày hoặc vật tư sang chỗ khác có dòng thì lần bấm đầu trả danh sách, lần sau ghi.
- **Mất kết nối lúc ghi:** `submit` bắt lỗi, giữ nguyên bản sửa và hiện "Chưa nhận được kết quả, bản sửa còn nguyên — bấm ghi lại". Bấm lại an toàn: tệp đã ghi thì server trả `HANDOFF_STALE`.
- **Nút "Tải lại danh mục"** cạnh ô chọn vật tư gọi `router.refresh()`: vật tư vừa thêm ở tab khác hiện ra mà không mất bản sửa.
- Nút "Không ghi dòng — chỉ giữ tóm tắt" giữ nguyên, không hỏi lại (chủ chọn).
- Thẻ xác nhận với loại phiếu giao hàng thêm câu: "Ảnh có nhiều phiếu thì đây là lựa chọn mặc định; đổi được từng phiếu ở trang duyệt."

## Steps

1. Chuyển các quy tắc ở `delivery-review.tsx:74-118` thành hàm thuần trong `delivery-slip-state.ts`: `initialSlips`, `changeSupplier`, `changeProject`, `changeDate`, `updateLine`, `removeLine`, `useSuggestedDate`, `toggleSkip`, `slipProblems`, `fileProblems`, `forgetSlip`, `nearKeysOf`, `commitPayloadOf`.
2. Mở rộng `getDeliveryReview`: danh sách NCC và công trình, báo giá đang dùng của mọi NCC, dòng so sánh. Đo số dòng báo giá và cỡ dữ liệu trang; trên khoảng 5.000 dòng hoặc 500 KB thì chỉ nạp NCC đang dùng qua một action có guard chủ.
3. Tách thẻ, bảng dòng, danh sách trùng; `delivery-review.tsx` chỉ giữ trạng thái và nút ghi.
4. Bắt lỗi ở `submit`, thêm nút tải lại danh mục, thêm câu ở thẻ xác nhận.

## Verification

Unit test:
- Một phiếu: danh sách việc còn thiếu và phần dòng của payload giống trang cũ; render không có tiêu đề phiếu, nút bỏ qua, dải tóm tắt.
- Một phiếu với `slipsSeen: 3`: có câu và ô tick; tick xong thì ghi được.
- Ba phiếu: render "Phiếu 1/3" tới "Phiếu 3/3"; payload giữ đúng `no` khi phiếu 2 bị bỏ qua.
- Nghi ngờ của từng loại ô hiện trong thẻ đã render; ngày dòng nghi ngờ chặn ghi, "Dùng ngày này" điền cả các dòng trống ngay dưới.
- Đổi NCC phiếu 2: chỉ phiếu 2 tra lại giá; giá in và giá gõ tay giữ nguyên; không còn giá của NCC cũ; tick MST mất.
- Đổi ngày phiếu 2 chỉ đổi các dòng đi theo ngày của phiếu 2.
- Phiếu bỏ qua không chặn ghi; phiếu thiếu ngày mà chưa bỏ qua thì chặn; bỏ qua hết thì không ghi được; bỏ qua rồi khôi phục giữ bản sửa.
- Sửa phiếu 2 giữ nguyên dấu tick chỉ thuộc phiếu 1; cảnh báo `pair:1:2` mất.
- Tick NCC / công trình hiện khi hai tên in khác nhau trỏ cùng một lựa chọn, mất khi đổi; bỏ qua phiếu X thì tick vẫn đòi cho phiếu Y còn trên X.
- `nearKeysOf` chỉ gồm dòng đang hiện, và cho cùng khóa với hàm server trên cùng dữ liệu.

Integration: trang duyệt mở được kết quả v2 đã lưu, v3 bốn phiếu; NCC mặc định đã xóa vẫn mở, ô NCC trống (thay kỳ vọng cũ ở `:361`); ảnh có dòng nhập tay khác số lượng ghi được ngay lần bấm đầu vì trang đã hiện dòng đó. Các chỗ đọc model cũ (`draft`, `supplier`, `project`, `quotes`) ở `:175-180`, `:194-200`, `:366-370` chuyển sang `set.slips[0]`, `defaults`, `quotesBySupplier`.

Kiểm tay trên database dev với phiếu dựng sẵn (tên bịa): 1 phiếu và 6 phiếu, màn hình rộng và khổ điện thoại; tắt máy chủ dev rồi bấm ghi, bản sửa phải còn.

Lệnh: `npx tsc --noEmit`, `npm run lint`, `npm run test`, `npm run test:integration`.

## Risks

| Rủi ro | Dấu hiệu | Xử lý |
|---|---|---|
| Quá nhiều tick, chủ tick mà không đọc | Ảnh thường cần hơn 2 tick trong tuần đầu | Hỏi chủ về việc bỏ phần công trình của tick chung (chữ viết tay hay khác nhau) |
| Đóng tab hoặc tải lại trang làm mất bản sửa của sáu phiếu | Chủ báo mất công sửa | Lưu nháp là việc riêng nếu chủ cần |
| Trang nặng vì nạp mọi báo giá | Số đo ở bước 2 | Nạp theo NCC đang dùng |

Hoàn tác: revert phase; đường ghi của Phase 2 vẫn nhận tệp một phiếu.

## Kết quả — 2026-12-22

- **Kiểm tay** chạy trên một database tạm dựng riêng với phiếu bịa, không phải database dev như ghi ở trên: bước này bấm ghi thật, nên không đụng dữ liệu dev.
- Đã thử: sáu phiếu (đổi NCC thì giá tra lại, "Dùng ngày này", tick tổng, gợi ý số hóa đơn, bỏ qua, cảnh báo phiếu đã ghi, ghi năm phiếu một lần), một phiếu ở khổ 375 px, tắt máy chủ rồi bấm ghi (bản sửa còn), một yêu cầu hỏng rồi bấm lại (ghi đúng một lần). Sáu phiếu ở khổ 375 px và nền sáng: chỉ xem bố cục, không bấm ghi.
- **Sửa sau khi xem trang:** chữ cảnh báo khó đọc ở nền tối; nút ghi tràn khỏi màn hình điện thoại khi chữ dài; mục so sánh nay nói rõ là không tính phiếu đã ghi mang số khác hẳn.
- **Cỡ dữ liệu trang** (đếm trên database dev, chỉ đọc): 4 báo giá, 50 NCC, 135 vật tư, xa ngưỡng 5.000 dòng / 500 KB nên nạp hết cùng trang. Chưa đếm trên production.
- Phiếu bỏ qua vẫn được tính trong cảnh báo dùng chung NCC / công trình, để trang và server ra cùng một câu.

### Review riêng (Phase 3 và 4)

Không có lỗi mức cao; 7 mức vừa và 7 mức nhẹ, đã sửa hết và có test. Phần của trang duyệt:
- Dấu tick "dùng chung NCC / công trình" mất khi đổi NCC hoặc công trình của phiếu, vì câu báo không nêu tên lựa chọn.
- Sửa năm của phiếu thì các dòng in "dd/mm" theo năm mới, trừ dòng đã sửa tay.
- Nghi ngờ ghi ở dòng trống của bảng kê được đưa về ngày in gần nhất phía trên, không phải ngày phiếu.
- "Tải lại danh mục" gọi server rồi thay dữ liệu tại chỗ, không tải lại trang; ĐVT hay MST đã đổi thì phải tick lại.
- Trang mở từ trước khi thay bản ứng dụng báo phải tải lại trang, không khuyên bấm lại mãi.
- Sửa số hóa đơn chỉ xóa dấu tick về thuế. Mục so sánh cộng cả dòng trùng hệt vào tổng của sổ.
