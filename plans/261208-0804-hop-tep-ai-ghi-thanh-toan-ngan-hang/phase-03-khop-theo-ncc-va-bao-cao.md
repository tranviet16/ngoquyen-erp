---
title: "Phase 3: Khớp ưu tiên NCC, công trình từng dòng, báo cáo và Excel"
status: completed
effort: 2d
---

# Phase 3: Khớp ưu tiên NCC, công trình từng dòng, báo cáo và Excel

## Tổng quan

Đưa kết quả gán của phase 2 vào bộ khớp thuần và báo cáo. UNC đã gán NCC được khớp **ưu tiên** với dòng sổ của chính NCC đó; không có thì khớp như hiện nay và gắn cờ "khớp dòng của NCC khác", để khoản ERP đã có dưới NCC khác không bị đẩy thành "Chưa ghi nhận" (đợt 2 chỉ ghi dòng "Chưa ghi nhận"). Mỗi UNC có công trình theo thứ tự: mã đối tượng → quy tắc diễn giải → chưa rõ. Báo cáo, Excel và bản xem trước quy tắc dùng cùng một hàm nạp ngữ cảnh. Tệp không có người nhận giữ nguyên kết quả.

Ngữ cảnh:
- `lib/hop-tep-ai/bank-reconcile/reconcile-match.ts`: comment đầu tệp :11–12 (giới hạn có chủ đích: chưa rõ công trình chỉ khớp số lẻ ±3 ngày), `eligible` :23–28 (không xét NCC), `tryMatchLedger` :31, `oneToOnePass` :54–59, `cashPagePass` :83, `reconcile` :101–121.
- `reconcile-work.ts` (`Target` :39, `LedgerRow.supplierId`), `reconcile-combo-passes.ts`, `reconcile-hints.ts` (`near_amount` :30–34 xét công trình và số tiền, không xét NCC — giữ nguyên), `scope-classify.ts`, `description-rules.ts` (`inferProject`).
- `reconcile-types.ts`: `ReconcileInput` :30, `MatchReason` :58, `PayableResult` :99.
- Hai nơi dựng đầu vào bộ khớp: `reconcile-data.ts:62–65` (báo cáo) và `rule-service.ts:119–137, 157–160` (xem trước quy tắc, gọi `reconcile()` hai lần mỗi tệp). Test dựng tay: `lib/hop-tep-ai/__tests__/bank-reconcile-fixture.ts:41–46, 81–104`, `bank-reconcile-results.test.ts:98–138`, `bank-reconcile-view.test.ts:34`. [RT#8]
- `reconcile-view.ts` (`SECTION_KEYS` :13), `reconcile-report-types.ts`, `reconcile-export-sheets.ts`, `reconcile-explain.ts`.
- UI: `app/(app)/hop-tep-ai/[itemId]/bank-reconcile/bank-reconcile-tables.tsx`, `bank-reconcile-summary.tsx`, `bank-reconcile-how-to-read.tsx`.

## Yêu cầu

- **Không hồi quy:** `parties` rỗng (tệp không người nhận, hoặc chưa gán gì) cho kết quả y hệt bộ khớp hiện tại, từng dòng. Test đối chứng dùng mốc chụp trước khi sửa.
- **UNC có NCC (từ gán đã lưu)** [RT#2]:
  - Mỗi lượt dòng sổ (1:1, nhóm TT-riêng/HĐ-riêng, N:1, 1:N), ở mỗi cửa sổ: thử trước các dòng sổ có `supplierId` bằng NCC của UNC; không có thì thử như cũ với mọi NCC. Khớp ở bước sau mang cờ `otherSupplier` (hiện "khớp dòng của NCC #…").
  - Giữ nguyên mọi giới hạn hiện có: chưa rõ công trình chỉ số lẻ, lệch ≤ 3 ngày; khác công trình chỉ ±3 ngày khi số lẻ hoặc "cùng họ". Không nới.
  - Lượt Chi tiền Dự án (không có NCC) giữ nguyên. Gợi ý `near_amount` giữ nguyên (không lọc NCC).
- **Phạm vi** [RT#14]: quy tắc `out_of_scope` của chủ khớp → ngoài phạm vi như cũ (kể cả khi người nhận đã gán NCC; cờ "người nhận đã gán NCC nhưng quy tắc loại"); rồi người nhận "không phải NCC" → `out_of_scope`, nhãn "Người nhận không phải NCC"; rồi người nhận đã gán NCC → trong phạm vi (kể cả diễn giải không có cách viết trả NCC); còn lại như cũ.
- **Công trình:** mã gán `project` → ứng viên `[projectId]`; mã gán `no_project` hoặc chưa gán → quy tắc diễn giải; cả hai cho công trình mà khác nhau → ứng viên là hợp hai bên, cờ `projectConflict`, ghi nguồn từng bên. Mã chưa gán hiện cờ "mã chưa gán".
  - *Điều chỉnh khi review code (09/12):* mã đồng ý với **một trong nhiều** công trình chính của quy tắc thì ứng viên vẫn là mọi công trình chính của quy tắc. Thu hẹp về `[projectId]` đẩy các công trình kia xuống "cùng họ" (chỉ ±3 ngày) và làm dòng đã khớp ở đó thành "Chưa ghi nhận" (review tìm ra bằng probe; có test hồi quy) — trái tiêu chí "0 UNC rời Đã ghi sổ vì có gán" và mở đường ghi hai lần ở đợt 2. Phase 6 lấy công trình ghi từ mã đã gán (`PayableParty.codeProjectId`) cho các dòng này.
- **Trước mốc chuyển đổi:**
  - View tách UNC chưa khớp có ngày ≤ mốc thành mục riêng «Trước mốc chuyển đổi — chỉ xem, đối chiếu tay», thu gọn sẵn (129/156 UNC ở tệp đã kiểm).
  - Trạng thái của bộ khớp không đổi; test đối chứng giữ nguyên.
  - Mốc lấy bằng `getMaterialCutoverDate`; mốc null hoặc lỗi `cutover_invalid` thì không tách và hiện một dòng chú thích.
  - Chiều ngược chia hai nhóm trước / sau mốc, nhóm trước mốc thu gọn.
  - Số đếm thêm: "Chưa ghi nhận sau mốc", "Sau ngày dữ liệu ERP", "Trước mốc".
- **Một hàm nạp ngữ cảnh** [RT#8]: báo cáo, xem trước quy tắc và (phase 6) kế hoạch ghi dựng `ReconcileInput` qua cùng một hàm; `parties` là trường **bắt buộc** của `ReconcileInput` để `tsc` chỉ ra mọi nơi gọi.
- Kết quả vẫn tất định; mỗi dòng sổ chỉ dùng một lần.

## Tệp

**Tạo mới**
- `lib/hop-tep-ai/bank-reconcile/reconcile-context.ts` (`server-only`): `loadReconcileContext(read, now)` → `{ input: ReconcileInput; projects; cutoff; latestByProject; slice; mappings; cutover: string | null }`: nạp song song quy tắc, dự án, ngày cắt, lát ERP, gán (`mapping-service.loadMappings`), dựng `parties` bằng `resolveParties`. Phase 5 thêm `bankLinks` vào đây.

**Sửa**

| Tệp | Thay đổi |
|---|---|
| `reconcile-types.ts` | `ReconcileInput` thêm `parties: ReadonlyMap<number /* payable.row */, PayableParty>` (bắt buộc). `PayableParty` định nghĩa ở phase 2. `PayableResult` thêm `supplierId`, `payeeMappingId`, `otherSupplier: boolean`, `projectSource: "code" \| "rule" \| "both" \| null`, `projectConflict: boolean`, `scopeConflict: boolean`. |
| `reconcile-work.ts` | `Target` thêm `supplierId: number \| null`. |
| `reconcile-match.ts` | `reconcile` đọc `parties` khi dựng phạm vi và `Target`; `tryMatchLedger` và hai lượt tổ hợp chạy hai bước (cùng NCC trước, rồi như cũ) khi `t.supplierId` có. Cập nhật comment đầu tệp. |
| `reconcile-combo-passes.ts` | Hai bước như trên cho N:1 và 1:N. |
| `reconcile-data.ts` | Dùng `loadReconcileContext`; trả thêm cho view: người nhận chưa gán, mã chưa gán, NCC chọn sẵn theo tên (`exactSupplierOf`), tên NCC của mọi NCC trong `parties`. |
| `rule-service.ts` | `computePreview` dùng `loadReconcileContext` cho từng tệp (không dựng `reconcileInputOf` riêng). |
| `reconcile-erp-source.ts` | `reconcileInputOf` nhận `parties` (hoặc chuyển vào `reconcile-context.ts`). |
| `bank-reconcile-fixture.ts`, các test dựng tay `ReconcileInput` | Thêm `parties: new Map()`. |
| `reconcile-view.ts`, `reconcile-report-types.ts` | Dòng có `payee`, `objectCode`, NCC (tên), cờ `otherSupplier`, công trình (nguồn, mâu thuẫn). Mục "Chưa ghi nhận" nhóm theo công trình rồi NCC. Mục "Trước mốc chuyển đổi"; chiều ngược chia trước / sau mốc. Đếm "UNC chưa có NCC", "UNC chưa rõ công trình", "Chưa ghi nhận sau mốc", "Sau ngày dữ liệu ERP", "Trước mốc". |
| `reconcile-explain.ts` | Câu cho `otherSupplier`, `scopeConflict`, `projectConflict`. |
| `bank-reconcile-tables.tsx`, `bank-reconcile-summary.tsx` | Cột "Người nhận", "NCC" (đã gán / chưa gán), "Mã"; cờ. Chỉ hiện khi `hasPayee`. Mục "Trước mốc chuyển đổi" thu gọn sẵn. |
| `reconcile-export-sheets.ts` | Cột Người nhận, NCC, Mã ở "Chưa ghi nhận", "Chưa xếp loại", "Đã ghi sổ" (khi `hasPayee`); cột "Trước mốc"; "Cách đọc" thêm câu về gán và mốc chuyển đổi. |
| `bank-reconcile-how-to-read.tsx`, `docs/user-guide/hop-tep-ai.md` §4f | Cách gán người nhận / mã; thứ tự suy công trình; xuất "Sổ chi tiết tài khoản" toàn bộ TK 112. |

## Các bước

1. Chụp kết quả bộ khớp hiện tại trên các fixture có sẵn (dữ liệu giả) làm mốc đối chứng.
2. `parties` bắt buộc, sửa theo `tsc`; hai bước NCC trong các lượt; thứ tự phạm vi.
3. `reconcile-context.ts`; nối báo cáo và xem trước quy tắc.
4. View model, UI, Excel, hướng dẫn.
5. Kiểm trên tệp thật **ngoài repo**, trên bản dev copy (5434) với vài gán thử: in số đếm theo trạng thái, trước và sau khi có gán; đếm UNC đổi trạng thái (đặc biệt "Đã ghi sổ" → "Chưa ghi nhận" — phải bằng 0 vì bước sau vẫn khớp như cũ).

## Test

- Unit bộ khớp (`lib/hop-tep-ai/__tests__/bank-reconcile-match-supplier.test.ts`), dữ liệu giả `NCC #1`, `NCC #2`:
  - Đối chứng: `parties` rỗng → kết quả bằng mốc, từng dòng.
  - Cùng ngày, cùng số tiền, hai NCC ở cùng công trình, UNC gán `NCC #1` → khớp dòng của `NCC #1`, không lấy mất dòng của `NCC #2`.
  - UNC gán `NCC #1`, ERP chỉ có dòng của `NCC #2` cùng công trình, cùng số tiền → vẫn `recorded`, `otherSupplier = true` (không thành "Chưa ghi nhận").
  - UNC gán NCC, chưa rõ công trình, số tròn → không tự khớp (giữ giới hạn cũ).
  - Người nhận "không phải NCC" → `out_of_scope`; người nhận gán NCC mà quy tắc `out_of_scope` khớp → `out_of_scope`, `scopeConflict`.
  - Mã và quy tắc cho hai công trình khác nhau → `projectConflict`, ứng viên là hợp.
  - Đổi thứ tự đầu vào không đổi kết quả.
- Unit view: UNC chưa khớp ngày = mốc vào mục "Trước mốc"; ngày mốc + 1 ở lại "Chưa ghi nhận" / "Sau ngày"; mốc null không tách và có chú thích; chiều ngược chia đúng hai nhóm. Test đối chứng bộ khớp không đổi.
- Unit Excel: cột mới có mặt khi `hasPayee`, không có khi không.
- Integration (mở rộng `hop-tep-ai-bank-reconcile-page.integration.test.ts`): tệp tổng hợp có người nhận + gán đã lưu → báo cáo đúng NCC và số "Chưa ghi nhận" như tính tay; xem trước quy tắc cho cùng trạng thái từng dòng như báo cáo trên tệp có gán [RT#8]; chiều ngược có mặt với `wholeBook`. Bất biến số dòng `ledger_transactions`.

## Tiêu chí hoàn thành

- [x] `tsc`, lint, unit, integration, `risk:verify` xanh; test đối chứng không lệch dòng nào.
- [x] Trên dev copy với tệp thật (ngoài repo): mọi UNC 331 nằm trong đúng một mục; 0 UNC chuyển từ "Đã ghi sổ" sang "Chưa ghi nhận" vì có gán; trang mở dưới 2 giây. (09/12, bản sao dev copy: 156/156 dòng mỗi dòng một mục, cả khi gán thử mọi người nhận vào một NCC bất kỳ; 0 dòng rời "Đã ghi sổ"; nạp ngữ cảnh + khớp 264 ms. Thời gian render trang thật đo lại khi nghiệm thu ở phase 4.)

## Rủi ro

| Rủi ro | Dấu hiệu | Phản ứng định sẵn |
|---|---|---|
| Khớp "NCC khác" che một khoản thật sự chưa ghi của NCC đúng | Chủ thấy cờ `otherSupplier` ở dòng thật ra chưa ghi | Cờ luôn hiện; chủ nhập tay ở sổ công nợ. Chiều đúng an toàn: nhầm "đã ghi" chỉ bỏ sót, không ghi trùng |
| Tầng dữ liệu nạp thêm làm trang chậm | Mở trang > 2 giây | Nạp song song; NCC chỉ lấy id + tên; đo trên dev copy trước PR |
| Xem trước quy tắc chậm hơn vì nạp gán cho mỗi tệp | Xem trước quy tắc > 2 giây | Nạp gán một lần cho mọi tệp trong một lần xem trước |
