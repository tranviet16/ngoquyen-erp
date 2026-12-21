---
phase: 3
title: "Trang duyệt báo giá, hướng dẫn, changelog"
status: completed
priority: P1
effort: "3h"
dependencies: [1, 2]
---

# Phase 3: Trang duyệt báo giá, hướng dẫn, changelog

## Goal

Người duyệt thấy ngay giá sau chiết khấu và trạng thái đối chiếu của từng dòng, bấm một lần để có thuế suất, dòng Lệch có đủ số và hai nút chọn; tài liệu nói đúng hành vi mới.

## Context

- `app/(app)/hop-tep-ai/[itemId]/price-quote-review.tsx` (274 dòng, client): state VAT 38-39 và 52-53, lỗi trang 83-92, cảnh báo tổng 101-102, submit 105-134 (`unitPrice: String(quotePriceValue(l, vat))`), fieldset VAT ~155-182, đoạn "Tổng in trên báo giá" ~190, bảng `min-w-[1180px]` ~193, tiêu đề cột ~195-205.
- `app/(app)/hop-tep-ai/[itemId]/price-quote-line-row.tsx` (131 dòng): ô Giá ghi 55-65 với nút "Theo giá tính (X)" dùng `computedQuotePrice` (62); lỗi dòng hiện ở cuối ô Vật tư (~122-127).
- Không dùng API Next.js mới (chỉ state phía client). Nếu buộc phải đụng API Next, đọc `node_modules/next/dist/docs/` trước như `AGENTS.md` yêu cầu.
- Payload ghi, schema `.strict()` và `price-quote-commit.ts` không đổi; `priceBasis` không bao giờ rời trình duyệt.

## Files

- Create `app/(app)/hop-tep-ai/[itemId]/price-quote-vat-choice.tsx` — chuyển fieldset VAT ra khỏi `price-quote-review.tsx` và thêm băng nhắc + gợi ý, để file đã 274 dòng không phình thêm.
- Modify `app/(app)/hop-tep-ai/[itemId]/price-quote-review.tsx`.
- Modify `app/(app)/hop-tep-ai/[itemId]/price-quote-line-row.tsx`.
- Modify `docs/user-guide/hop-tep-ai.md` (§4e, quanh dòng 196-225).
- Modify `docs/project-changelog.md`.

## Tasks & Steps

1. [ ] **`price-quote-vat-choice.tsx`** (client component, props: `draft`, `vatMode`, `vatRate`, `onModeChange`, `onRateChange`, `suggestion: VatSuggestion | null`):
   - Chuyển nguyên radio "Giá in đã gồm VAT" / dropdown thuế suất / radio "Giá in chưa gồm VAT" và đoạn giải thích công thức.
   - Khi `vatMode === "included" && vatRate === ""`: băng viền vàng `role="status"` "Báo giá không in thuế suất — chọn thuế suất để ra giá ghi." Dưới băng: `offer` → nút `<Button size="sm" variant="outline">` mang nhãn gợi ý, bấm thì `onRateChange(String(rate))`; `info` → một câu chữ, không nút (gồm cả trường hợp giá dòng nguồn đã sửa sau khi ghi). Chọn xong thuế suất thì băng và gợi ý biến mất. Không điền sẵn gì.
   - Phiếu in "không rõ VAT": không có băng cho tới khi người duyệt chọn "Giá in đã gồm VAT"; khi đó điều kiện trên tự đúng và băng hiện.
2. [ ] **`price-quote-review.tsx`**:
   - Thay fieldset VAT bằng `<PriceQuoteVatChoice …>`; tính `suggestion = vatSuggestion(model.lastVat, effectiveFrom, todayInVietnam())` (`todayInVietnam` đã import).
   - Thay cảnh báo tổng (101-102) và đoạn "Tổng in trên báo giá" (~190) bằng một dòng trạng thái từ `quoteTotalCheck` (`sum` đã làm tròn tới đồng, định dạng `formatPlain`): `match` chữ xám "Tổng sau chiết khấu các dòng X khớp TỔNG CỘNG in."; `mismatch` chữ vàng, giữ câu cũ "Tổng sau chiết khấu các dòng X khác tổng in Y"; `unknown` "Chưa so được với tổng in: dòng …"; `null` không hiện.
   - Thêm `<th>` "Giá sau CK (như in)" ngay sau cột %CK; `min-w-[1180px]` → `min-w-[1300px]` (khung đã cuộn ngang).
   - Submit giữ nguyên (105-134).
   - Sửa chú thích đầu file.
3. [ ] **`price-quote-line-row.tsx`**:
   - `const check = quoteLineCheck(line)`.
   - Ô mới sau %CK: giá trị `computedQuotePrice(line, { included: false })` định dạng `formatPlain` (làm tròn tới đồng, khớp nút "Theo ĐG × CK" và giá ghi khi VAT 0), không có thì "—". Dưới giá trị một nhãn chữ (không chỉ dựa vào màu): "Khớp" (xanh), "Khớp ĐG — %CK chưa đối chiếu" (vàng), "Không đối chiếu được: <lý do>" (xám), "Lệch" (đỏ).
   - Ô Giá ghi: placeholder "chọn VAT" khi `vat` null, "chọn giá" khi Lệch chưa chọn. Với dòng Lệch: dòng chi tiết "Tính X ≠ in Y (thành tiền sau CK | thành tiền)", rồi hai nút nhỏ xếp dọc có `aria-pressed`, tắt khi dòng không tick:
     - "Theo ĐG × CK: {computedQuotePrice(line, {included:false})}".
     - `mismatch/after`: "Theo thành tiền sau CK in ÷ SL: {amountBasisPrice(line, {included:false})}"; `mismatch/gross`: "Theo thành tiền in × (1 − CK) ÷ SL: …" (nhãn ghi đúng công thức nút dùng). <!-- Red Team: gross-only after-discount column — 2026-12-21 -->
     - Số đầu trên nút là số như in (chưa trừ VAT) để so được với giấy, dùng được cả trước khi chọn VAT. Khi đã chọn thuế suất, nút ghi thêm giá sẽ lưu: "… : 77.778 → ghi 72.016" (số sau mũi tên là `quoteLinePrice` với basis đó). Không có số thứ hai thì người duyệt dễ tưởng nút không ăn rồi gõ tay 77.778, và giá đã gồm VAT bị lưu làm giá trước VAT. <!-- Red Team: button shows printed number next to pre-VAT input — 2026-12-21 -->
     - Bấm nút → `onChange({ priceBasis, priceEdit: null })`. Nút vẫn ở lại sau khi chọn để đổi.
   - Nút "Theo giá tính (X)" lấy X từ `quoteLinePrice(line, vat)` thay `computedQuotePrice` (về lại basis đã chọn, hoặc trống).
   - Lỗi "số in lệch — chọn giá" tự hiện qua `issues` hiện có.
4. [ ] **`docs/user-guide/hop-tep-ai.md` §4e**:
   - Đoạn VAT (~209): băng nhắc khi phiếu ghi đã gồm VAT mà không in thuế suất, nút "Lần trước với NCC này: N%" (chỉ khi dòng nguồn thuộc bàn giao Hộp tệp AI và giá chưa bị sửa; giá đã sửa ở trang Báo giá thì chỉ hiện chữ "kiểm lại"), quy tắc sau 31/12/2026 với 8% (chỉ hiện chữ nhắc hỏi lại NCC, không có nút; vẫn tự chọn 8% được) <!-- Updated: Validation Session 1 - 8% sau 31/12/2026 chỉ hiện chữ -->.
   - Đoạn bảng (~210): cột "Giá sau CK (như in)", bốn trạng thái, "Khớp" nghĩa là hai bên ra cùng đơn giá sau CK tới từng đồng (phiếu chỉ in cột "Thành tiền" đã trừ CK cũng được nhận ra là Khớp); dòng Lệch để trống Giá ghi kèm hai nút ghi cả số như in và giá sẽ lưu (cả hai đều quy về giá trước VAT); giá gõ tay vẫn thắng, không đổi theo VAT, và phải là giá trước VAT. Không hứa "luôn bắt được đọc sai 1 đồng" (chỉ đúng khi %CK < 50%).
   - Đoạn cảnh báo (~218): bỏ cảnh báo "SL × ĐG × (1 − CK) khác thành tiền sau CK in", thêm lỗi đỏ "số in lệch — chọn giá", tổng chuyển thành dòng trạng thái.
5. [ ] **`docs/project-changelog.md`**: một đoạn văn dưới `[Unreleased]` nêu hành vi mới, không migration, không đổi payload, không đổi định dạng ghi chú.

## Verification

- Dùng npm như CI và Docker (không `pnpm`, không commit lockfile): `npx tsc --noEmit` (repo không có script typecheck riêng), `npm run lint`, `npm run test` (cả project unit, vì kiểu `QuoteDraftLine` dùng chung đã đổi; gồm `test/unit/module-release-entrypoints.test.ts` — không có route / action / file "use server" mới nên không cần khai báo thêm). <!-- Red Team: npm vs pnpm — 2026-12-21 -->
- `npm run test:integration` khi có DB test; CI chạy bước này trước khi merge.
- Thủ công trên dev. DB dev (`ngoquyen-dev-pg`, cổng 5434) là bản cũ, chưa có bảng `ai_inbox_files`, và máy đọc trên dev không xử lý báo giá (chỉ worker `cli` trên spool production làm việc này, `docs/operations/ai-worker.md:8-11`), nên không tải tệp lên được. Làm theo thứ tự: <!-- Red Team: dev manual check cannot run as written — 2026-12-21 -->
  1. Sao lưu DB dev (`pg_dump` qua `docker exec -i ngoquyen-dev-pg sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > <tệp sao lưu>`), rồi `npx prisma migrate deploy` với `DATABASE_URL` trỏ cổng 5434.
  2. Chèn vào DB dev: một NCC, một tệp `ai_inbox_files` trạng thái `extracted` dựng từ `reports/fixture-inbox-file-11-quote-lines.json` (hình `confirmed` / `extraction` theo cách test integration dựng); tệp thứ hai giống vậy nhưng A của dòng 3 đổi thành 3.400.000; một tệp đã bàn giao kèm một dòng báo giá ghi chú dạng AI 8% có trong `quoteIds`.
  3. Mở tệp thứ nhất (không bấm Ghi): thấy băng và nút "8%"; bấm một lần thì 18 dòng Khớp có Giá ghi đúng mảng giá kỳ vọng trong fixture; dòng 15/16 "Đai ốc 48" vẫn bị chặn trùng như cũ; dòng tổng báo khớp.
  4. Mở tệp thứ hai: dòng 3 Giá ghi trống, hiện đủ hai số và hai nút; chọn nút theo thành tiền rồi đổi 8% ↔ 10% thì giá đổi theo và nhãn nút ghi "→ ghi …" đúng giá lưu.
- Trước khi build lại container production: không có trang duyệt báo giá nào đang mở, hoặc chủ tải lại các tab đó trước khi bấm Ghi. ID Server Action đổi sau mỗi build (`next.config.ts:39` không đặt `deploymentId`), nháp duyệt chỉ nằm trong trình duyệt, nên tab cũ bấm Ghi sẽ lỗi và mất phần đã chọn. <!-- Red Team: stale tabs after rebuild — 2026-12-21 -->
- Sau khi triển khai production: nếu tệp #11, #12, #13 còn chưa ghi thì mở (chỉ xem) và xác nhận tiêu chí nghiệm thu đầu tiên; ghi là việc của chủ. Cổng tự động cho tiêu chí này là T26 (fixture tệp #11), không phụ thuộc trạng thái production.

## Risks

- Dòng trước đây tự điền nay để trống (NCC làm tròn tới trăm / nghìn): đúng ý "khớp mới ghi"; một chạm mỗi dòng.
- PDF / ảnh quét đọc sai nhiều số làm nhiều dòng Lệch, duyệt chậm hơn hôm nay: đo trên các báo giá PDF thật đầu tiên.
- Nút "theo thành tiền in" quên quy về trước VAT thì tính thuế hai lần khi tự điền phiếu ngày: chặn ở Phase 1 (T12 khẳng định 72.016, không phải 77.778). Người duyệt tự gõ số như in vào ô: giảm bằng nhãn nút ghi cả hai số; không thêm cảnh báo dò (chưa ai yêu cầu).
- Ghi chú không ghi lại cơ sở giá: dòng ghi theo thành tiền in vẫn mang ghi chú "giá in P, CK d%". Đã đúng như vậy với giá gõ tay hôm nay; giữ nguyên định dạng ghi chú theo contract.
