---
phase: 2
title: "Nguồn gợi ý thuế suất (đọc ghi chú, tra báo giá trước)"
status: completed
priority: P1
effort: "2h"
dependencies: []
---

# Phase 2: Nguồn gợi ý thuế suất

## Goal

Trang duyệt biết thuế suất người duyệt đã chọn ở báo giá Hộp tệp AI gần nhất của cùng NCC, để Phase 3 hiện nút gợi ý một chạm. Nguồn gợi ý chỉ được tin khi dòng báo giá đó thật sự do Hộp tệp AI ghi và giá của nó chưa bị sửa. Không đổi định dạng ghi chú, không migration.

## Context

- Ghi chú do `quoteNote` (`lib/hop-tep-ai/price-quote-commit.ts:174-181`, server-only) viết: `Hộp tệp AI #<id>: <tên in, cắt 150 ký tự> — giá in <P>, CK <d>%, đã gồm VAT <N>%` hoặc `…, chưa gồm VAT`. `P` và `d` do `formatPlain` in (`Intl.NumberFormat("vi-VN")`, `delivery-draft.ts:464-466`) hoặc là chữ in gốc / "—" khi không đọc được. Ví dụ thật (tệp #4): `Hộp tệp AI #4: Ống PVC Đk 110 class 1 — giá in 95.148, CK 18%, đã gồm VAT 8%`.
- `lib/hop-tep-ai/quote-document-lines.ts` (thuần, script tsx nạp được, đã import `parseQuoteLine` từ draft lúc chạy) đọc ghi chú này: `printedNameOfQuoteNote` dùng `lastIndexOf(NOTE_NAME_END)` với `NOTE_NAME_END = " — giá in "` (dòng 24). `INBOX_NOTE_PREFIX = "Hộp tệp AI #"` ở `delivery-duplicates.ts:18`.
- Báo giá tự tạo từ phiếu ngày có ghi chú `Tự tạo từ phiếu ngày #<id>` (`lib/vat-tu-ncc/auto-quote-sync.ts:29`) nên không bao giờ khớp tiền tố.
- **Ghi chú không phải bằng chứng.** Nhân viên có quyền tạo / sửa ở trang Báo giá ghi được chữ tự do vào ghi chú (`lib/vat-tu-ncc/price-quote-service.ts:23-33`, `:41-57`; `lib/vat-tu-ncc/schemas.ts:46`). Form sửa nạp lại ghi chú cũ (`app/(app)/vat-tu-ncc/[supplierId]/bao-gia/bao-gia-client.tsx:124`), nên sửa giá 8% → 10% vẫn để lại đuôi "đã gồm VAT 8%". `updatedAt` không dùng làm dấu hiệu được vì sửa ngày hiệu lực cũng đổi nó (`lib/vat-tu-ncc/quote-document-date-actions.ts:88`). <!-- Red Team: forgeable / stale VAT source — 2026-12-21 -->
- Bằng chứng thật nằm ở tệp Hộp tệp AI: `ai_inbox_files.handoffKind` và `handoff` (`prisma/schema.prisma:903-904`). Bàn giao báo giá có hình `{ kind: "price_quotes", supplierId, quoteIds, lineIndexes? }`; `handoffSchema` ở `lib/hop-tep-ai/quote-document-backfill.ts:30-36` đã kiểm đúng hình này (chưa export).
- `supplier_price_quotes.effectiveFrom` của dòng Hộp tệp AI là ngày nghiệp vụ UTC 00:00 (`lib/ledger/business-date.ts:59-64`), nên `toISOString().slice(0, 10)` ra đúng ngày ISO.
- Test `lib/hop-tep-ai/__tests__/quote-document-lines.test.ts` đã mock `@/lib/prisma` (dòng 8) và import `quoteNote` thật (dòng 10): chỗ đặt test khứ hồi. `test/integration/hop-tep-ai-price-quote.integration.test.ts` đã ghi báo giá thật với ghi chú AI 8% và "chưa gồm VAT" (`:306`, `:343`), có ghi chú nhập tay (`:348`) và helper `reviewOf` (`:133-137`): chỗ đặt test truy vấn.
- Phase này độc lập với Phase 1 (khác file). Chỉ dùng `QUOTE_VAT_RATES` / `QuoteVatChoice` / `preVatUnitPrice` vốn đã export từ draft (sau Phase 1 `preVatUnitPrice` vẫn được draft re-export).

## Files

- Modify `lib/hop-tep-ai/quote-document-lines.ts` — thêm `quoteNoteVat`.
- Modify `lib/hop-tep-ai/__tests__/quote-document-lines.test.ts`.
- Modify `lib/hop-tep-ai/quote-document-backfill.ts` — chỉ thêm `export` cho `handoffSchema`, không đổi gì khác.
- Create `lib/hop-tep-ai/price-quote-vat-suggestion.ts` — quy tắc thuần quyết định gợi ý là nút hay chỉ là chữ. <!-- Updated: Validation Session 1 - 8% sau 31/12/2026 chỉ hiện chữ -->
- Create `lib/hop-tep-ai/__tests__/price-quote-vat-suggestion.test.ts`.
- Modify `lib/hop-tep-ai/price-quote-review-data.ts` — thêm `lastVat` vào model.
- Modify `test/integration/hop-tep-ai-price-quote.integration.test.ts` — thêm khối kiểm `lastVat`.

## Design

```ts
// quote-document-lines.ts
/** Đuôi ghi chú Hộp tệp AI: số tệp, giá in và %CK đọc lại (null khi ghi chú giữ chữ gốc / "—"), cách tính VAT. */
export interface QuoteNoteVat { inboxItemId: number; printedPrice: number | null; discount: number | null; vat: QuoteVatChoice }
export function quoteNoteVat(note: string | null): QuoteNoteVat | null;

// price-quote-vat-suggestion.ts (thuần, dùng được ở client; không import gì từ module server-only)
/** Thuế suất của báo giá Hộp tệp AI gần nhất của NCC; effectiveFrom ISO yyyy-mm-dd. */
export type LastQuoteVat = QuoteNoteVat & { effectiveFrom: string; priceChanged: boolean };
/** Giá lưu khác giá tính lại từ giá in, %CK và VAT trong ghi chú (giá in / %CK không đọc được cũng tính là khác). */
export function notedPriceChanged(noted: QuoteNoteVat, storedUnitPrice: number): boolean;
/** Mức giảm còn 8% theo NQ 204/2025/QH15 áp dụng đến hết ngày này (nguồn: thuvienphapluat, luatvietnam, PwC). */
export const VAT_8_REDUCTION_ENDS = "2026-12-31";
export type VatSuggestion = { kind: "offer"; rate: QuoteVatRate; label: string } | { kind: "info"; text: string };
/** null = không hiện gì. `effectiveFrom` là ngày hiệu lực đang chọn trên trang ("" = `today`, ngày VN). */
export function vatSuggestion(last: LastQuoteVat | null, effectiveFrom: string, today: string): VatSuggestion | null;

// price-quote-review-data.ts
PriceQuoteReviewModel.lastVat: LastQuoteVat | null;
```

## Tasks & Steps

1. [ ] Viết test trước cho `quoteNoteVat`:
   - Khứ hồi với `quoteNote(4, line, vat)` cho VAT 0 / 5 / 8 / 10 % và `{ included: false }` → trả đúng `vat`, `inboxItemId` 4, `printedPrice` và `discount` bằng số của dòng (gồm giá lẻ như 1.234,5 và CK 0).
   - Ghi chú thật của tệp #4 → `{ inboxItemId: 4, printedPrice: 95148, discount: 18, vat: { included: true, rate: 8 } }`.
   - Ghi chú có giá in "—" hoặc %CK là chữ gốc → vẫn đọc được VAT, `printedPrice` / `discount` = null.
   - Tên in 400 ký tự (bị cắt còn 150, ký tự cuối "…") vẫn đọc được.
   - Tên in tự chứa "— giá in 5, CK 0%, đã gồm VAT 10%" mà đuôi thật là 8% → 8 (chỉ đọc phần sau `NOTE_NAME_END` cuối cùng, neo cuối chuỗi).
   - Trả null: `null`, `""`, `"Tự tạo từ phiếu ngày #5"`, `"Hộp tệp AI #4"`, đuôi "đã gồm VAT 7%", đuôi có thêm "(sửa tay)", ghi chú nhập tay bất kỳ.
   - Không viết test NFD: Prisma `startsWith` so từng byte nên dòng NFD không bao giờ tới hàm này; test như vậy xanh mà không chứng minh gì. <!-- Red Team: NFD case unreachable — 2026-12-21 -->
2. [ ] Viết `quoteNoteVat`: `trimEnd()`; bắt buộc tiền tố `^Hộp tệp AI #(\d+): ` dựng từ `INBOX_NOTE_PREFIX`; lấy phần sau `lastIndexOf(NOTE_NAME_END)` (không có → null); khớp `/^(.+), CK (.+)%, (?:đã gồm VAT (\d{1,2})%|chưa gồm VAT)$/`; thuế suất phải thuộc `QUOTE_VAT_RATES`; `P` và `d` đọc bằng `parseNumberText(raw, "vn")` (khớp `formatPlain`), không đọc được → null. Không sửa `quoteNote` và `printedNameOfQuoteNote`.
3. [ ] Thêm `export` cho `handoffSchema` ở `quote-document-backfill.ts:30-36`.
4. [ ] Trong `getPriceQuoteReview` (`price-quote-review-data.ts:47-51`) thêm phần tử thứ tư vào `Promise.all`:
   ```ts
   prisma.supplierPriceQuote.findFirst({
     where: { supplierId, deletedAt: null, note: { startsWith: INBOX_NOTE_PREFIX } },
     orderBy: [{ createdAt: "desc" }, { id: "desc" }],
     select: { id: true, note: true, unitPrice: true, effectiveFrom: true },
   })
   ```
   Sắp theo `createdAt` (quyết định gần nhất của chủ), không theo `effectiveFrom` (có thể lùi ngày). Bỏ dòng đã xóa: giá bị xóa vì sai VAT không được làm nguồn gợi ý. Rồi, sau `Promise.all`: <!-- Red Team: forgeable / stale VAT source — 2026-12-21 -->
   - `quoteNoteVat(note)` null → `lastVat: null`.
   - Tra `aiInboxFile.findUnique({ where: { id: noted.inboxItemId }, select: { handoffKind: true, handoff: true } })`. Chỉ tin khi `handoffKind === "price_quotes"`, `handoffSchema.safeParse(handoff)` thành công, `handoff.supplierId === supplierId` và `handoff.quoteIds` chứa `id` của dòng báo giá. Thiếu một điều kiện → `lastVat: null` (ghi chú giả hoặc không thuộc bàn giao nào).
   - `priceChanged = notedPriceChanged(noted, Number(unitPrice))`.
   - Dòng mới nhất không đạt → `lastVat: null`, không lùi về dòng cũ hơn. Thêm `lastVat` vào interface và giá trị trả về.
5. [ ] Viết test trước rồi viết `notedPriceChanged` và `vatSuggestion` <!-- Updated: Validation Session 1 - 8% sau 31/12/2026 chỉ hiện chữ -->:
   - `notedPriceChanged`: `preVatUnitPrice(printedPrice, discount, vat)` khác giá lưu → true; `printedPrice` hoặc `discount` null → true. Test: ghi chú tệp #4 với giá lưu 72.242 → false; với 70.929 (đã sửa sang 10%) → true; giá in "—" → true.
   - `vatSuggestion`: `last` null, hoặc `last.vat.included === false` → null (phiếu in "đã gồm VAT", gợi ý "chưa gồm" sẽ trái với phiếu; không lùi về dòng cũ hơn).
   - `last.priceChanged` → `info`: "Lần trước với NCC này: 8% (tệp #4, báo giá 23/11/2026) — giá dòng đó khác giá tính từ ghi chú (sửa sau khi ghi hoặc gõ tay lúc duyệt); kiểm lại thuế suất." Không có nút.
   - `last.vat.rate === 8` và ngày hiệu lực (rỗng thì `today`) > `VAT_8_REDUCTION_ENDS` → `info`: "Lần trước 8% (tệp #4, báo giá 23/11/2026) — mức 8% chỉ áp dụng đến 31/12/2026; hỏi lại NCC thuế suất." Không có nút; 8% vẫn chọn được trong danh sách.
   - Còn lại → `offer`, nhãn "Lần trước với NCC này: 8% (tệp #4, báo giá 23/11/2026)" (ngày dạng dd/mm/yyyy qua `isoToDmy`).
   - Test: 8% + "2026-12-17" → offer; 8% + "2027-01-02" → info; 10% + "2027-01-02" → offer; 8% + "" với today "2026-12-21" → offer; `priceChanged` → info; "chưa gồm VAT" → null; `last` null → null.
6. [ ] Ghi rõ trong chú thích module: hằng `VAT_8_REDUCTION_ENDS` phải cập nhật nếu Quốc hội gia hạn mức giảm.
7. [ ] Thêm khối `lastVat` vào `test/integration/hop-tep-ai-price-quote.integration.test.ts` (dựng dữ liệu bằng các bước test đã có, kiểm qua `reviewOf`): <!-- Red Team: lastVat query untested — 2026-12-21 -->
   - Ghi một tệp báo giá 8% → tệp sau của cùng NCC có `lastVat` 8%, `inboxItemId` đúng, `effectiveFrom` dạng ISO, `priceChanged` false.
   - Một dòng AI mới hơn bị xóa mềm → vẫn trả dòng 8% cũ.
   - Một dòng báo giá tự tạo từ phiếu ngày mới hơn → bị bỏ qua.
   - Một dòng nhập tay mới hơn với ghi chú giả "Hộp tệp AI #<id>: … đã gồm VAT 0%" (không có trong `quoteIds` của tệp nào) → `lastVat: null`.
   - Sửa giá dòng nguồn qua `updatePriceQuote` mà giữ ghi chú → `priceChanged` true.

## Verification

- `npx vitest run --project unit lib/hop-tep-ai/__tests__/quote-document-lines.test.ts lib/hop-tep-ai/__tests__/price-quote-vat-suggestion.test.ts`
- `npx vitest run --project integration test/integration/hop-tep-ai-price-quote.integration.test.ts` khi có DB test; CI chạy `npm run test:integration` (`.github/workflows/test.yml:76`), nên đây là cổng trước khi merge.
- Không chạy truy vấn nào trên container DB production (`ngoquyen-bansao-pg`) khi làm. Dữ liệu thật đã kiểm lúc lập plan (2026-12-21, một giao dịch `BEGIN READ ONLY`): NCC 102 có 52 dòng ghi chú AI, đều của tệp #4, đều "đã gồm VAT 8%", và cả 52 có giá lưu bằng giá tính lại từ ghi chú. Dòng mới nhất là id 80 (giá in 5.832, CK 0%, lưu 5.400). Tệp #4 có `handoffKind = "price_quotes"`, `handoff.supplierId = 102`, `quoteIds` 29-80. Vậy tệp #11/#12/#13 sẽ được gợi ý dạng nút "8% (tệp #4)". <!-- Red Team: production DB probe — 2026-12-21 -->

## Risks

- Ghi chú bị sửa tay → mất gợi ý (không sai giá). Giá bị sửa mà ghi chú giữ nguyên → gợi ý thành chữ "kiểm lại", không có nút. Dòng ghi theo giá gõ tay hoặc theo thành tiền lúc duyệt cũng thành chữ: mất nút một chạm, không sai giá.
- Ghi chú giả của nhân viên không có trong bàn giao của tệp nào → không có gợi ý. Người giả được cả bàn giao thì đã có quyền ghi DB, nằm ngoài mô hình đe dọa của trang này.
- Chuỗi gợi ý lan truyền: sau khi ghi tệp #11, tệp #12 được gợi ý "tệp #11". Chọn sai một lần sẽ lan, nên nhãn luôn hiện tệp nguồn và ngày, và không bao giờ điền sẵn.
- Hằng ngày luật viết cứng: nếu mức 8% được gia hạn, gợi ý 8% cho báo giá 2027 chỉ còn là chữ; cái giá là một lần chọn tay cho tới khi sửa hằng.
- Thêm tối đa hai truy vấn mỗi lần mở trang duyệt (`findFirst` theo `supplierId` có chỉ mục `@@index([supplierId, itemId, effectiveFrom])`, `findUnique` theo khóa chính): không đáng kể.
