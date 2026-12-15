---
title: "Phase 6: Xem trước, ghi lô, hoàn tác"
status: completed
effort: 3d
---

# Phase 6: Xem trước, ghi lô, hoàn tác

## Tổng quan

Trên báo cáo của tệp có người nhận, chủ tick các UNC ghi được sau mốc chuyển đổi ("Chưa ghi nhận", và "Sau ngày dữ liệu ERP" có xác nhận nhóm), sửa công trình / phía TT-HĐ từng dòng nếu cần, bấm "Xem trước". Máy chủ dựng đối chiếu, trả dòng sẽ ghi, dòng bị chặn kèm lý do, cảnh báo cần xác nhận và một mã xem trước. Chủ xác nhận, bấm "Ghi". Máy chủ khóa các NCC của lô, kiểm lại từng dòng, ghi cả lô trong một transaction ngắn. Các lô của mọi tệp hiện ở một danh sách chung (trên mọi báo cáo sổ ngân hàng và trang `/hop-tep-ai`) và hoàn tác được theo số lô.

Đội vẫn được nhập tay song song (chủ chọn 09/12). Hai lớp chống trùng giữa hai kênh:
- chặn trùng ở bản xem trước (phase này);
- cờ "nghi trùng" ở chiều ngược (phase 5).

Ngữ cảnh:
- **Từ các phase trước:**
  - phase 5: `bank-payment-key.ts`, `bank-payment-links.ts`, bảng lô / liên kết, ngày cắt bỏ dòng có liên kết;
  - phase 3: `reconcile-context.ts`, mục "Trước mốc chuyển đổi".
- **Khuôn xem trước có mã do máy chủ kiểm:** `lib/hop-tep-ai/bank-reconcile/rule-service.ts` (băm sha256 kết quả đã chuẩn hóa; tính lại xem trước **trước** transaction :159, kiểm trong khung).
- **Đường ghi tay để đối chiếu hành vi** (`lib/cong-no-vt/material-ledger-service.ts`):
  - `createMaterialTransaction` :91–107, `softDeleteMaterialTransaction` :119–139;
  - `transactionSchema` (`lib/cong-no-vt/schemas.ts:47`): trường `vatPctTt` / `vatPctHd`, `entityId` bắt buộc :31, `status` mặc định `pending` :42;
  - revalidate `REVALIDATE_PATHS` :19 và `/vat-tu-ncc/<NCC>` layout :47.
- **`LedgerService`** (`lib/ledger/ledger-service.ts`):
  - `create` :197: khóa NCC, suy Chủ thể, kiểm khóa kỳ, `ensureMaterialMonth` :208 → `ensureMonthlyPeriodFor` (tạo kỳ tháng, đưa phiếu chờ vào sổ, `lib/vat-tu-ncc/auto-monthly-period.ts:81–128`);
  - `softDelete` :318 chỉ đặt `deletedAt`.
- **Khóa kỳ (không sửa hàm nào ở đây):**
  - `lockedKindOf` (`lib/vat-tu-ncc/locked-delivery-edit.ts:47–51`): trả `"cutover" | "signed" | null`; **mốc null bị coi là "không có mốc"**.
  - `refreezeSignedPeriodsFrom` (`locked-delivery-edit.ts:218–233`): đông cứng lại **mọi** kỳ đã ký của cặp có `periodTo ≥ date`.
  - `getMaterialCutoverDate` (`pair-scope.ts:113`, ném `cutover_invalid`); `findSignedPeriodCovering` (`period-lock.ts:80`).
  - Instance ghi đè tạo cục bộ trong hàm, như `locked-delivery-edit.ts:167`. [RT#9]
- **Dự đoán kỳ tháng:** `monthsToCreate` (`auto-monthly-period.ts:45`, thuần) với `loadPeriodBoundsContext` (`period-lock.ts`).
- **Audit:** tự động cho mọi `create` / `update` một dòng, kể cả trong `bypassAudit`. Dòng audit ghi bằng kết nối riêng, **không** quay lui theo transaction (`lib/prisma.ts:16–35, 175–210`). Dòng audit bù ghi bằng `writeAuditLog` (`lib/audit.ts:14`); `withUserContext` (`lib/async-context.ts:13`). [RT#11]
- **Thứ tự khóa** (`docs/code-standards.md:297–304`): `lockSuppliers` theo id tăng dần → kiểm trên chính `tx` → ghi; **không thêm khóa toàn cục**.
- **Đợt thanh toán:** [RT#1]
  - `MATERIAL_LEDGER_CATEGORIES` (`lib/payment/payment-category.ts:26`: `vat_tu`, `nhan_cong`);
  - đóng đợt ghi `thanh_toan` ngày đóng, chỉ TT (`payment-ledger-sync.ts:30–88`);
  - đợt đã duyệt không bỏ dòng được;
  - production 09/12 chưa có đợt nào.
- **Sổ nhân công:** `lib/cong-no-nc/labor-ledger-service.ts`. Id bên nhận khác không gian với NCC, nên chỉ so được số tiền.
- **Guard:** [RT#10]
  - `requireReleasedModuleRequest` (`lib/acl/released-module-request.ts:24`), `requireAiOwner` (chủ AI luôn là admin đang hoạt động, `lib/ai-spool/ai-read-mode.ts:22–37`), `isModuleReleased` (`lib/acl/module-availability.ts:76`);
  - test `test/unit/module-release-entrypoints.test.ts:152–179` đòi mỗi hàm xuất của action trong `lib/` có `await requireReleasedModuleRequest("hop-tep-ai"`.

## Yêu cầu

**Dòng ghi được** (thiếu một điều kiện → dòng "bị chặn" kèm lý do, không ghi)
- Tệp có `hasPayee`; UNC ở trạng thái `missing` ("Chưa ghi nhận") hoặc `after_cutoff` ("Sau ngày dữ liệu ERP", cần xác nhận nhóm — cảnh báo 5); không có liên kết sống. Ghi không dời ngày cắt vì `loadCutoff` bỏ dòng có liên kết (phase 5). [RT#3; chủ chọn 09/12]
- **Ngày UNC sau mốc chuyển đổi** (`getMaterialCutoverDate`).
  - Mốc null hoặc lỗi `cutover_invalid` → không dòng nào ghi được.
  - UNC trước mốc nằm ở mục "Trước mốc chuyển đổi" của phase 3, lý do "Trước mốc chuyển đổi — số dư đã chốt theo sổ đội, đối chiếu tay". [chủ chọn 09/12]
- NCC từ gán đã lưu (không theo tên, không đổi từng dòng); không "không phải NCC"; không cờ `scopeConflict`. [RT#7, RT#15]
- **Đúng một công trình:**
  - thứ tự: chủ chọn ở dòng → mã đối tượng → quy tắc diễn giải cho đúng một công trình chính;
  - mâu thuẫn hoặc chưa rõ → "Chọn công trình";
  - công trình chưa xóa mềm và có Chủ thể.
- **Chặn cứng** (không tick cho qua; khoản thật sự khác thì nhập tay ở sổ công nợ):
  1. Cùng NCC × công trình có dòng đợt thanh toán chưa đóng (`draft` / `submitted` / `approved`, chưa xóa) thuộc `MATERIAL_LEDGER_CATEGORIES`, hoặc có dòng `thanh_toan` sinh từ đợt đã đóng (`paymentRoundItemId` khác null) trong ±35 ngày. [RT#1]
  2. Một trong hai, với điều kiện dòng đó **chưa được UNC nào khác trong tệp dùng** (khớp hoặc liên kết) — tránh chặn mãi lần trả thứ hai bằng tiền trong 10 ngày: [RT#2]
     - cùng NCC có dòng `thanh_toan` cùng số tiền ở TT hoặc HĐ trong ±10 ngày (mọi công trình; nhập tay, ghi từ ngân hàng hay sinh từ đợt);
     - cùng công trình có dòng `thanh_toan` của NCC khác cùng số tiền trong ±3 ngày.
  3. Trong tệp có dòng hoàn tiền / bút toán đảo (`counterEntries`) cùng số tiền, cùng người nhận hoặc cùng mã, trong ±35 ngày. [RT#13]
- Tối đa **25** dòng một lô: hằng số một chỗ, CHECK ở DB cho tới 50, nâng sau khi đo. [RT#6]

**Cảnh báo cần xác nhận** [RT#10]
- Giao diện gom ô tick theo nhóm cảnh báo. Dữ liệu gửi lên là `{ bankKey, warningCode }[]`, phải bằng đúng danh sách máy chủ tính lại.
- Các cảnh báo:
  1. Cặp NCC × công trình chưa có phát sinh nào (dòng sổ vật tư chưa xóa hoặc số dư ban đầu) — dấu hiệu gán sai.
  2. Ghi sẽ tạo kỳ tháng mới cho cặp, và đưa N phiếu chờ vào sổ. [RT#12]
     - Dự đoán bằng `monthsToCreate` + `loadPeriodBoundsContext`, không chép điều kiện.
     - Nêu cặp, kỳ, số phiếu. Hoàn tác lô **không** gỡ chúng.
  3. Tệp do người khác chủ tải lên — nêu người tải, giờ tải. [RT#7]
  4. Sổ nhân công có `thanh_toan` cùng số tiền (TT hoặc HĐ) trong ±10 ngày — nêu dòng.
  5. UNC "Sau ngày dữ liệu ERP": "Đội chưa nhập tới ngày này và vẫn có thể nhập tay. Báo đội các khoản đã ghi từ đây để khỏi nhập lại; khoản nhập trùng sẽ hiện cờ «nghi trùng» ở chiều ngược."

**Kỳ đã ký (sau mốc)**
- **Danh sách ghi đè.** Dòng mà `lockedKindOf` trả `"signed"` buộc phải ghi đè.
  - Danh sách ghi đè của một cặp = **mọi kỳ đã ký của cặp có `periodTo ≥` ngày ghi sớm nhất của cặp trong lô**. Đây cùng điều kiện với `refreezeSignedPeriodsFrom`, nên danh sách khớp đúng tập sẽ bị đông cứng lại, không chỉ kỳ phủ ngày.
  - `overrideLocked` gửi lên phải bằng đúng danh sách đó.
- **Cách ghi.** Các dòng đó ghi bằng instance `new LedgerService("material", { adminOverride: true })` tạo cục bộ, rồi `refreezeSignedPeriodsFrom` **một lần mỗi cặp** từ ngày sớm nhất; lý do liệt kê id các dòng. Lô ghi `adminOverride = true`.
- **Kiểm lại dưới khóa.** Mỗi dòng ghi đè gọi lại `lockedKindOf`: phải ra `"signed"`; ra `"cutover"` thì hủy cả lô. [RT#9]

**Dòng sổ được ghi** (qua `LedgerService.create`, đầu vào parse bằng `transactionSchema`)
- **Trường cố định:** `ledgerType = material`, `transactionType = thanh_toan`, `date` = ngày UNC, `partyId` = NCC, `projectId` = công trình, `vatPctTt = vatPctHd = 0`.
- **Chủ thể và trạng thái:** `entityId` = Chủ thể của công trình (kế hoạch đã nạp để hiện), truyền **trước** khi parse. Không đặt `status` (mặc định `pending`, như nhập tay).
- **Phía:** `both` (mặc định) → `amountTt = amountHd` = số tiền UNC; `tt` → chỉ `amountTt`; `hd` → chỉ `amountHd`.
- **Nội dung:** `content` = diễn giải UNC (cắt theo giới hạn cột); `note` = "Ghi từ sổ ngân hàng — lô #<id>".
- **Để trống** `importRunId`, `paymentRoundItemId`, `deliveryId`, để dòng vẫn sửa / xóa tay được. Sửa thì bước liên kết phase 5 tự bỏ liên kết.

**Toàn vẹn** [RT#6, RT#11]
- **Ngoài transaction.** `buildWritePlan`:
  - dựng ngữ cảnh (`reconcile-context.ts`), kiểm từng dòng, tính chặn / cảnh báo / kỳ khóa;
  - trả mã = sha256 của bản kế hoạch đã chuẩn hóa: mỗi dòng gồm khóa, NCC, `payeeMappingId`, công trình, phía, ngày, số tiền, mã cảnh báo, kỳ khóa; sắp theo khóa;
  - lúc "Ghi" tính lại như lúc xem trước; khác mã → "Số liệu đã đổi — xem trước lại".
- **Trong transaction.** Tùy chọn `{ timeout: 60_000, maxWait: 10_000 }`, chạy trong `withUserContext(ownerId)`, theo thứ tự:
  1. `lockSuppliers` mọi NCC của lô, id tăng dần, không khóa toàn cục.
  2. Đọc lại mốc chuyển đổi; null thì hủy.
  3. Kiểm lại **theo dòng**, không đọc lại cả đối chiếu:
     - chưa có liên kết sống cho khóa;
     - chặn 1 vẫn rỗng;
     - chặn 2: truy vấn lại, loại các id kế hoạch đã ghi nhận là đã dùng, phần còn lại phải rỗng;
     - gán người nhận / mã của dòng chưa đổi;
     - `lockedKindOf` như lúc xem trước.
  4. `releaseDeadLinks`.
  5. Tạo lô.
  6. Mỗi dòng: `create` sổ, rồi `create` liên kết.
  7. Đọc tập kỳ của các cặp trước và sau để lưu `sideEffects`.
  8. Đông cứng lại theo cặp.
- **Audit khi thành công.**
  - Kiểm hết mọi dòng trước lần ghi đầu tiên, để lô lỗi hiếm.
  - Lô, liên kết và dòng sổ đều tạo bằng `create` một dòng, nên audit tự động ghi mỗi bản ghi một dòng.
  - Ghi phụ (kỳ tháng, phiếu chờ) giữ audit tự động; đông cứng lại tự ghi audit của nó.
  - Không bọc `bypassAudit`, không tự ghi `tx.auditLog.create`.
- **Audit khi lỗi.** Transaction ném lỗi thì cả lô quay lui. Sau rollback, ghi **một** dòng `writeAuditLog`:
  - `tableName: "bank_payment_batches"`, `action: "write_rolled_back"`;
  - gồm id tệp, số dòng, giờ bắt đầu / kết thúc, id các dòng sổ đã tạo rồi quay lui, thông báo lỗi.

  Audit tự động của các bản ghi đã quay lui vẫn còn: đó là giới hạn chung, chủ chấp nhận 09/12.
- **Hai lần ghi đồng thời không tạo dòng trùng.**
  - Khóa NCC: cùng UNC thì cùng NCC.
  - Unique một phần trên liên kết: lỗi P2002 → "UNC vừa được ghi ở lô khác — xem trước lại".
- **Đo thời gian giữ khóa NCC** (từ `lockSuppliers` tới commit) trên dev copy (5434, dữ liệu cỡ production):
  - lô 25 dòng, có cả tạo kỳ tháng kèm phiếu chờ và đông cứng lại;
  - kèm một lệnh ghi tay đồng thời của một NCC trong lô (transaction mặc định 5 giây) — lệnh đó phải không hết giờ;
  - mục tiêu < 3 giây; vượt thì hạ trần lô.

**Danh sách lô và hoàn tác** [RT#4]
- **Danh sách.** Component "Các lô ghi từ sổ ngân hàng" (mọi tệp) hiện trên mọi báo cáo sổ ngân hàng **và trang `/hop-tep-ai`** (nhánh chủ), kể cả khi không còn tệp sổ ngân hàng nào. Mỗi lô: số lô, giờ, người ghi, tệp nguồn (tên; "đã bỏ" nếu tệp bị bỏ), số dòng, tổng, đã hoàn tác chưa.
- **Xem trước hoàn tác.** Theo `batchId`; `buildUndoPlan` chỉ đọc liên kết và dòng sổ, không đọc bản đọc của tệp. Xem trước liệt kê:
  - dòng sẽ xóa mềm;
  - dòng đã bị xóa ở nơi khác — chỉ nhả liên kết;
  - dòng đã sửa tay sau khi ghi (khác ảnh chụp) — phải xác nhận;
  - dòng nay rơi vào kỳ đã ký — phải ghi đè, đông cứng lại;
  - kỳ tháng trong `sideEffects` của lô — **được giữ lại**. [RT#12]
- **Xác nhận hoàn tác.** Cùng khuôn mã. Trong transaction:
  1. `SELECT … FOR UPDATE` dòng lô, phải chưa hoàn tác.
  2. `lockSuppliers` theo NCC trong ảnh chụp ∪ NCC hiện tại của dòng sổ.
  3. `softDelete` từng dòng, hoặc qua instance ghi đè cục bộ.
  4. Liên kết `update` sang `releaseReason = 'undo'`; lô ghi `undoneAt`, `undoneById`.

  Lô đã hoàn tác thì từ chối; hai lệnh hoàn tác song song → đúng một thành công.
- **Bỏ tệp còn lô sống.** Hộp xác nhận của trang nêu "tệp có N lô đã ghi; hoàn tác vẫn làm được ở danh sách lô". Không chặn bỏ.

**Quyền** [RT#10]
- Mọi action: `await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" })` → `requireAiOwner` → `isModuleReleased("cong-no-vt")` (chưa phát hành → từ chối).
- Không thêm `assertAccess` / `requireActiveAdmin`: với chủ AI chúng luôn qua.
- Mô tả mục risk manifest nói đúng điều này.

## Tệp

**Tạo mới**
- `lib/hop-tep-ai/bank-reconcile/bank-payment-plan-pure.ts` (thuần): kiểm dòng ghi được (gồm bật `after_cutoff`), thứ tự ưu tiên công trình, chọn phía, chuẩn hóa và băm kế hoạch, so danh sách xác nhận / ghi đè với danh sách tính lại.
- `lib/hop-tep-ai/bank-reconcile/bank-payment-plan.ts` (`server-only`): `buildWritePlan(itemId, selections)` và `buildUndoPlan(batchId)`; truy vấn chặn 1–3, cảnh báo 1–5, kỳ khóa và danh sách ghi đè theo cặp.
- `lib/hop-tep-ai/bank-reconcile/bank-payment-write-service.ts` (`server-only`):
  - `commitWritePlan(...)`, `commitUndoPlan(...)` theo Toàn vẹn; dòng audit bù khi lỗi;
  - sau khung revalidate: các trang sổ công nợ vật tư (cùng danh sách `REVALIDATE_PATHS` — chép hằng hoặc tách hằng ra tệp chung không "use server", không sửa hàm nào khác ở `material-ledger-service.ts`), `revalidatePath("/vat-tu-ncc/<NCC>", "layout")` cho từng NCC của lô, trang tệp, `/hop-tep-ai`.
- `lib/hop-tep-ai/bank-reconcile/bank-payment-actions.ts` (`"use server"`):
  - các action: `previewBankPaymentWrite(itemId, selections)`, `commitBankPaymentWrite(itemId, selections, token, acknowledged, overrideLocked)`, `previewBankPaymentUndo(batchId)`, `undoBankPaymentBatch(batchId, token, acknowledged, overrideLocked)`, `listBankPaymentBatches()`;
  - zod: ≤ 25 dòng; `side` enum; `acknowledged: { bankKey: string; warningCode: enum }[]`; `overrideLocked: { supplierId; projectId; periodId }[]`; id dương;
  - trả `ActionResult` qua `runInboxAction`.
- UI dưới `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/`:
  - `bank-payment-select.tsx`:
    - cột tick ở mục "Chưa ghi nhận" và "Sau ngày dữ liệu ERP" (chỉ dòng ghi được);
    - ô chọn công trình khi chưa rõ / mâu thuẫn; ô phía (Cả TT và HĐ / Chỉ TT / Chỉ HĐ);
    - thanh dưới đáy: số dòng, tổng tiền, nút "Xem trước" (tắt khi > 25 dòng).
  - `bank-payment-preview.tsx`:
    - dòng sẽ ghi (ngày, NCC, công trình, Chủ thể, TT, HĐ) và dòng bị chặn kèm lý do;
    - cảnh báo gom theo nhóm, có ô xác nhận; khu "Kỳ đã ký" có ô ghi đè từng kỳ; người tải tệp;
    - nút "Ghi N dòng". Không dùng `confirm()` của trình duyệt.
  - `bank-payment-batches.tsx`: danh sách lô chung; nút "Hoàn tác lô" mở xem trước hoàn tác. Dùng ở `bank-reconcile-report.tsx` và `app/(app)/hop-tep-ai/page.tsx`.
- **Đăng ký:**
  - `test/risk-manifest-lib-server-actions.ts`: thêm mục cho `bank-payment-actions.ts`, P0, finance. Nội dung:
    - module hop-tep-ai và chủ AI (admin đang hoạt động); `cong-no-vt` đã phát hành;
    - ghi dòng thanh toán sổ công nợ vật tư theo lô qua LedgerService, chỉ cho UNC sau mốc chuyển đổi;
    - ghi đè kỳ đã ký chỉ với danh sách kỳ do máy chủ tính.
  - `test/unit/module-release-entrypoints.test.ts:274–292`: thêm các tệp lib mới không "use server".

**Sửa**
- `bank-reconcile-report.tsx`, `bank-reconcile-tables.tsx`: gắn các thành phần trên; mục "Đã ghi sổ" hiện "lô #N".
- `app/(app)/hop-tep-ai/page.tsx`: gắn `bank-payment-batches.tsx` cho nhánh chủ.
- `app/(app)/hop-tep-ai/discard-button.tsx` (hoặc nơi xác nhận bỏ tệp): câu nhắc khi tệp còn lô sống.
- `docs/user-guide/hop-tep-ai.md` §4f:
  - cách ghi; chỉ UNC sau mốc; "Sau ngày dữ liệu ERP"; đội vẫn nhập tay song song, nên báo đội các khoản đã ghi để khỏi nhập lại;
  - các lý do chặn; cảnh báo; kỳ đã ký; hoàn tác ở danh sách lô;
  - đợt thanh toán đã duyệt thì đóng đợt chứ không ghi từ ngân hàng;
  - dòng đã ghi vẫn sửa / xóa được ở sổ công nợ; cờ "nghi trùng" ở chiều ngược.

## Các bước

1. Phần thuần của kế hoạch ghi + unit test.
2. `buildWritePlan` / `buildUndoPlan` (truy vấn chặn, cảnh báo, kỳ khóa, danh sách ghi đè).
3. Dịch vụ ghi / hoàn tác; action; đăng ký hợp đồng phát hành.
4. UI chọn, xem trước, danh sách lô (hai nơi), câu nhắc khi bỏ tệp; hướng dẫn.
5. Đo giữ khóa trên dev copy như ở Toàn vẹn; ghi số đo vào phase này.
6. Trước PR: chạy `buildWritePlan` (chỉ đọc) trên tệp thật với dev copy, **ngoài repo**.
   - Ghi vào phase này số dòng ghi được và số dòng theo từng lý do chặn / cảnh báo.
   - Nếu ≥ 1/3 dòng sau mốc bị chặn vì trùng số tiền thì dừng, xem lại với chủ.

## Test

Integration `test/integration/hop-tep-ai-bank-payment-write.integration.test.ts` (Postgres tạm 5436). Dữ liệu giả: `NCC #1`, `NCC #2`, hai công trình thuộc hai Chủ thể, mốc chuyển đổi đặt trước các UNC thử.

**Ghi cơ bản**
- Ghi lô 3 dòng (cả TT-HĐ, chỉ TT, chỉ HĐ):
  - 3 dòng sổ đúng NCC, công trình, Chủ thể, ngày, TT / HĐ, `status = pending`;
  - 3 liên kết có ảnh chụp và `payeeMappingId`; lô có `uploaderId`, `fileSha256`, `sideEffects`;
  - mở lại báo cáo → 3 UNC `recorded` / `bank_link`;
  - mỗi dòng sổ, liên kết, lô có đúng một dòng audit `create`.
- UNC `after_cutoff` sau mốc: ghi được khi có xác nhận nhóm, thiếu thì từ chối; ghi xong ngày cắt không đổi và không UNC nào khác đổi trạng thái.

**Mốc chuyển đổi và kỳ đã ký**
- UNC trước mốc → bị chặn với lý do. Client gửi `overrideLocked` cho UNC trước mốc → từ chối.
- Mốc null → không dòng nào ghi được.
- Kỳ đã ký sau mốc:
  - xem trước liệt kê mọi kỳ đã ký của cặp có ngày cuối ≥ ngày ghi;
  - `overrideLocked` thiếu một kỳ (kể cả kỳ sau ngày ghi) / sai kỳ → từ chối;
  - đúng → ghi được, kỳ đông cứng lại một lần mỗi cặp; số đầu kỳ của kỳ sau đúng như đường ghi đè tay.

**Chống ghi trùng**
- Ghi lại cùng lựa chọn → bị chặn (không còn ghi được). Mã xem trước cũ sau khi ERP đổi → từ chối, không ghi gì.
- Tệp thứ hai chứa cùng UNC → `bank_link`, không ghi được lần nữa.
- Hai lệnh ghi song song cùng dòng → đúng một lô thành công; lệnh kia báo "UNC vừa được ghi ở lô khác".
- **Chặn** — mỗi trường hợp bị chặn, xác nhận không cho qua:
  - dòng đợt thanh toán `approved` loại `nhan_cong` cùng cặp;
  - dòng sinh từ đợt đã đóng cách 20 ngày;
  - cùng NCC cùng số tiền ở công trình khác cách 7 ngày (dòng chưa dùng);
  - NCC khác cùng công trình cùng số tiền cách 2 ngày;
  - bút toán đảo cùng số tiền, cùng người nhận.
- Hai UNC cùng NCC cùng số tiền cách 5 ngày, lô trước đã ghi một → UNC còn lại vẫn ghi được.

**Lỗi giữa lô và audit** [RT#11]
- Tiêm lỗi: spy `LedgerService.prototype.create` ném ở lần gọi thứ ba.
- Kỳ vọng:
  - không còn dòng sổ, liên kết, lô;
  - có đúng một dòng audit `write_rolled_back` nêu id hai dòng sổ đã quay lui;
  - audit `create` tự động của hai dòng đó còn — giới hạn chung, ghi rõ trong test.

**Cảnh báo**
- Cặp chưa có phát sinh.
- Ghi tạo kỳ tháng mới:
  - kiểm số `supplier_reconciliations` và dòng `lay_hang` trước / sau ghi và sau hoàn tác — giữ lại như đã báo;
  - `sideEffects` của lô nêu đúng kỳ.
- Tệp do người khác tải; sổ nhân công cùng số tiền → thiếu xác nhận thì từ chối.
- Gửi `acknowledged` thiếu hoặc thừa một mục → từ chối.

**Sửa tay, hoàn tác, quyền**
- Sửa tay dòng đã ghi (số tiền) → báo cáo bỏ liên kết, `linkIssue = "edited"`.
- Xóa tay → UNC trở lại "Chưa ghi nhận", ghi lại được; liên kết cũ `ledger_deleted`.
- Hoàn tác lô sau khi **bỏ tệp nguồn**, từ trang `/hop-tep-ai` (không còn tệp sổ ngân hàng nào): [RT#4]
  - các dòng sổ xóa mềm, liên kết `undo`;
  - hoàn tác lần hai → từ chối;
  - hai lệnh hoàn tác song song → đúng một thành công;
  - dòng đã sửa tay → xem trước liệt kê, thiếu xác nhận → từ chối.
- Quyền: [RT#10]
  - không phải chủ → từ chối mọi action;
  - admin khác không phải chủ → từ chối;
  - `cong-no-vt` chưa phát hành → từ chối.
- Lô 26 dòng → zod từ chối.

**Unit:** phần thuần (ưu tiên công trình, phía, dòng ghi được kể cả `after_cutoff`, băm, so danh sách xác nhận / ghi đè).

## Số đo (15/12/2026)

Trên bản sao `pg_dump` của dev copy ở Postgres tạm (không chạm 5433 / 5434), tệp thật ngoài repo; chỉ ghi số đếm. Dev copy có
mốc chuyển đổi 26/10/2026, ngày dữ liệu ERP 24/10/2026, chưa có gán người nhận, gán mã hay quy tắc diễn giải.

- **Khóa UNC trên tệp thật:** 156 dòng chi TK 331, 156 khóa khác nhau, 0 dòng cần thứ tự > 1.
- **Chạy thử `buildWritePlan` (chỉ đọc).** 59 người nhận; 0 trùng đúng tên NCC — để có dòng ghi được, bản chạy thử gán thêm 23
  người nhận theo tên khớp mờ (chỉ trên bản sao), và chọn công trình cho dòng chưa rõ bằng công trình NCC có nhiều dòng sổ nhất.
  - Mốc thật 26/10: 23 UNC sau mốc (cả 23 «Sau ngày dữ liệu ERP»), 8 có NCC → 8 dòng ghi được, 0 bị chặn; cảnh báo
    `after_cutoff` 8, `new_periods` 5. Chặn vì trùng số tiền 0/8 — dưới ngưỡng 1/3, không phải dừng hỏi chủ.
  - Thử thêm với mốc kéo về 31/12/2025 (chỉ trên bản sao, để có mẫu lớn): 72 UNC có NCC, 65 chọn được công trình → 19 ghi
    được, 53 bị chặn (`same_supplier_amount` 45, `other_supplier_amount` 21, `choose_project` 7); 11 dòng thuộc kỳ đã ký, 5
    kỳ ghi đè. 45/45 dòng chặn «cùng NCC cùng số tiền» là số tròn, 37 có dòng sổ cùng NCC ở đúng công trình đã chọn: không
    có quy tắc / gán mã nên UNC chưa rõ công trình lúc đối chiếu, và bộ khớp chỉ khớp số lẻ cho UNC chưa rõ công trình — chặn
    cứng đang bắt đúng khoản ERP đã có. Khi có quy tắc và gán mã, các dòng đó thành «Đã ghi sổ» và không có ô tick.
  - `buildWritePlan` 57–150 ms cho 8–72 dòng chọn.
- **Giữ khóa NCC, lô 25 dòng** (21 UNC thật ghi được + 4 UNC giả cùng người nhận, số tiền lẻ khác; 9 NCC, 9 cặp, 17 dòng thuộc
  kỳ đã ký, 5 kỳ đông cứng lại, 5 dòng tạo kỳ tháng): giữ khóa **832 ms**, cả lệnh 937 ms. Lệnh ghi tay đồng thời của một NCC
  trong lô, bắt đầu khi khóa đang giữ: chờ rồi ghi xong sau 843 ms, không hết giờ. Hoàn tác lô 25 dòng (5 kỳ ghi đè): 691 ms.
  Lần đo trước trên cùng bản sao: 21 dòng 666 ms (có tạo kỳ), 25 dòng không tạo kỳ 697 ms. Đạt mục tiêu < 3 giây; giữ trần 25.

## Tiêu chí hoàn thành

- [x] `tsc`, lint, unit, integration, `risk:verify` xanh. (15/12: unit 2689, integration 444 trên Postgres tạm; `risk:verify` như phase 5.)
- [x] Test sổ công nợ vật tư hiện có xanh nguyên: không sửa `material-ledger-service.ts`, `period-lock.ts`, `locked-delivery-edit.ts` hay `lib/prisma.ts` (ngoài việc có thể tách hằng `REVALIDATE_PATHS`). (Chỉ tách hằng sang `material-ledger-paths.ts`.)
- [x] `next build` (ngoài OneDrive) xanh. (15/12: worktree ngoài OneDrive, `npm ci`, env giữ chỗ.)
- [x] Số đo giữ khóa với lô 25 dòng trên dev copy < 3 giây; lệnh ghi tay đồng thời không hết giờ. (832 ms; ghi tay 843 ms — xem Số đo.)
- [x] Số dòng ghi được / bị chặn trên tệp thật (chạy chỉ đọc) đã ghi vào phase này.

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Ghi cả TT và HĐ làm lệch công nợ HĐ của NCC chưa xuất hóa đơn | Chủ thấy số dư HĐ âm sau khi ghi | Lựa chọn của chủ; ô phía sửa được từng dòng; hoàn tác lô rồi ghi lại |
| Đội nhập tay một khoản đã ghi từ báo cáo (hai kênh cùng mở) | Chiều ngược của tệp sau có dòng "nghi trùng với lô #N" | Hướng dẫn và cảnh báo 5 nhắc báo đội; chủ xóa dòng nhập tay trùng. Cảnh báo ở lưới nhập tay là việc ngoài phạm vi |
| Chặn cứng quá rộng làm hầu hết dòng không ghi được | Bước chạy thử trên tệp thật cho nhiều dòng bị chặn "cùng NCC cùng số tiền" | Đúng chiều an toàn; chủ nhập tay ở sổ công nợ; ≥ 1/3 thì xem lại cửa sổ ±10 ngày với chủ trước PR |
| Giữ khóa quá lâu với dữ liệu thật | Đo ở bước 5 vượt 3 giây | Hạ trần lô; xem lại số truy vấn mỗi dòng |
| Ghi đè kỳ đã ký đổi số đã ký với NCC | Chủ không ngờ kỳ bị đông cứng lại | Xem trước nêu mọi kỳ sẽ đông cứng; danh sách ghi đè phải khớp từng kỳ; lý do đông cứng ghi id dòng |
| Hoàn tác không trả sổ về y như trước (kỳ tháng, phiếu chờ) | Số dư cặp khác trước khi ghi | Đã báo ở cảnh báo 2, `sideEffects` và xem trước hoàn tác; hướng dẫn ghi rõ |
| Lô lỗi để lại audit tự động của bản ghi đã quay lui | Nhật ký có `create` của bản ghi không tồn tại | Dòng audit bù `write_rolled_back` nêu khoảng thời gian và id; giới hạn chung của dự án, chủ chấp nhận |
