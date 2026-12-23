---
phase: 1
title: "Đọc nhiều phiếu và thử ảnh thật"
status: done
priority: P1
effort: "10 phút viết, 8-15 phút đọc thử"
dependencies: []
---

# Phase 1: Đọc nhiều phiếu và thử ảnh thật

## Goal

Có schema và prompt v3 chép mọi phiếu trong ảnh, có bản nháp riêng cho từng phiếu, và có bằng chứng trên ảnh thật rằng AI tách phiếu đúng **trước khi** viết đường ghi và trang duyệt. Máy đọc vẫn chạy v2 cho tới Phase 5.

## Context

- Schema v2: `HTA/extract/delivery-extract-schema.ts:34-54`. Máy đọc: `HTA/extract/delivery-extract-prompt.ts`, `HTA/detail-read.ts:60-73`. Nhận kết quả: `HTA/inbox-ingest.ts:47-51`.
- Prompt nháp đã thử: [delivery-prompt-v3-draft.md](./research/delivery-prompt-v3-draft.md).
- Bẫy 1: `lineDates` lấy ngày từ ghi chú khi không dòng nào in ngày (`HTA/delivery-draft.ts:197-240`). "1/2 ca" thành 1 tháng 2. Prompt v3 đưa chi tiết ca vào ghi chú, nên phải tắt cho v3 và giữ cho v1/v2.
- Bẫy 2: năm của ngày dòng dạng `dd/mm` lấy từ ngày phiếu, không có thì lấy năm nay (`:220`). Ngày phiếu bị để trống vì nghi ngờ thì "28/12" đọc vào tháng 1 thành tháng 12 năm sau.
- Bẫy 3: ô ngày trống lấy ngày của dòng trên (`:236-237`), nên một ngày dòng đọc sai lan xuống các dòng dưới.

## Files

- **Create:** `HTA/delivery-slip-set.ts`, `HTA/delivery-slip-number.ts`, `HTA/delivery-recorded-slips.ts`; test `HTA/__tests__/delivery-slip-set.test.ts`, `delivery-slip-number.test.ts`, `delivery-recorded-slips.test.ts`.
- **Modify:** `HTA/extract/delivery-extract-schema.ts`, `HTA/extract/delivery-extract-prompt.ts`, `HTA/delivery-draft.ts` (chỉ thêm tham số thứ tư), `HTA/detail-read.ts` và `HTA/inbox-ingest.ts` (câu báo riêng khi 0 phiếu), `test/unit/module-release-entrypoints.test.ts:251-258` (thêm file mới vào danh sách).

## Design

```ts
// delivery-extract-schema.ts — v2 giữ nguyên, thêm:
export const MAX_DELIVERY_SLIPS = 20;
export const UNSURE_FIELDS = ["date", "slipNumber", "name", "qty", "unit"] as const;
// unsure: { field: enum UNSURE_FIELDS, line: số dòng từ 1 | null, note: ≤ 160 }, tối đa 8 mỗi phiếu
export const deliverySlipSchema;    // position ≤ 120 + các ô đầu phiếu như v2 + lines + subtotal, vatRate, vatAmount, totalAmount + unsure
export const deliverySlipsSchema;   // { slipsSeen: 0..200, slips: ≤ 20, warnings: ≤ 10 × 200 ký tự }, strict
export const DELIVERY_SLIPS_JSON_SCHEMA;  // sinh từ deliverySlipsSchema; không minItems, gốc là object
export const deliveryReaderSchema;  // union(v3 có ít nhất 1 phiếu, v2)
export interface StoredDelivery { slipsSeen: number | null; slips: StoredSlip[]; warnings: string[]; legacy: boolean }
export function readStoredDelivery(raw: unknown): StoredDelivery | null;   // v3, rồi v2 bọc thành 1 phiếu, không thì null

// delivery-draft.ts
buildDeliveryDraft(x, items, today, { datesFromNotes = true, lineYearFrom = null, doubtedDateLines = new Set<number>() } = {})

// delivery-slip-set.ts (hàm thuần, dùng chung cho trang và server)
export interface SlipDoubt { field: UnsureField; line: number | null; note: string }   // line null = ô đầu phiếu
export interface SlipDraft extends DeliveryDraft {
  no: number;                     // 1-based, theo thứ tự trong kết quả đọc
  position: string; printedProjectText: string | null;
  suggestedDate: string | null;   // ngày phiếu đọc được nhưng nghi ngờ; khi đó `date` là null
  suggestedLineDates: Record<number, string>;   // như trên, cho ngày của từng dòng
  doubts: SlipDoubt[];            // mọi nghi ngờ, để trang hiện dưới đúng ô
}
export interface DeliverySlipSet { slips: SlipDraft[]; slipsSeen: number | null; countWarning: string | null; warnings: string[] }
export function buildDeliverySlipSet(x: StoredDelivery, items, opts: { severalDocuments: boolean; readerCopiesAll: boolean; today?: string }): DeliverySlipSet;
export function slipCountWarning(c: { slipsSeen: number | null; copied: number; severalDocuments: boolean; readerCopiesAll: boolean }): string | null;
// Mọi phiếu của ảnh; phiếu bỏ qua mang lựa chọn mặc định đã xác nhận.
export interface SlipTarget { no: number; printedSupplierName: string | null; printedProjectText: string | null; supplierId: number | null; projectId: number | null }   // null (mặc định đã bị xóa) thì không tính
export function sharedTargetWarning(slips: readonly SlipTarget[]): string | null;

// delivery-slip-number.ts
export function compareSlipNumbers(a: string | null, b: string | null): "same" | "different" | "unknown";

// delivery-recorded-slips.ts
export type RecordedSlip = { no: number; position: string | null; supplierId: number; projectId: number; date: string;
  slipNumber: string | null; numberDoubted: boolean; deliveryIds: number[]; vatTransactionId: number | null };
export type SkippedSlip = { no: number; position: string; slipNumber: string | null; date: string | null };
export function recordedSlipsOf(handoff: unknown): { slips: RecordedSlip[]; skipped: SkippedSlip[] };  // bàn giao cũ → một phiếu no 1
```

**Quy tắc**

- **Ngày phiếu nghi ngờ:** `date` của v3 luôn là cách đọc tốt nhất (YYYY-MM-DD khi ghép đủ ngày, tháng, năm; không thì như in). Nghi ngờ `date` với `line: null` thì bản nháp để `date = null` và giữ `suggestedDate`; `suggestedDate` vẫn được truyền vào `lineYearFrom`.
- **Ngày dòng nghi ngờ** (`date` với `line: n`): ô ngày của dòng n để trống, giữ cách đọc trong `suggestedLineDates`, và **không** truyền xuống dòng dưới; các dòng ô ngày trống ngay dưới nó cũng để trống, không lấy ngày phiếu. `lineProblems` chặn ghi các dòng này. Dòng n không có ô ngày in, hoặc n ngoài khoảng, thì coi là nghi ngờ về ngày phiếu.
- **Mọi nghi ngờ khác** (số phiếu, tên hàng, SL, ĐVT) giữ nguyên giá trị đã đọc và nằm trong `doubts` để trang hiện.
- **"nửa ca":** ô SL sau khi bỏ dấu, chữ thường, cắt khoảng trắng mà đúng bằng "nua", "nua ca", "1/2", "1/2 ca" hoặc "½" thì thành "0,5" kèm cảnh báo "SL in «…» ở dòng n — đọc là 0,5". Ẩn ô đó khỏi phép chọn kiểu số rồi mới điền "0,5". Không sửa `parse-vn-number.ts` (hóa đơn dùng chung).
- **Số phiếu thấy:** cảnh báo khi `slipsSeen` khác số phiếu chép, hoặc khi phân loại nói nhiều chứng từ mà kết quả chỉ có một phiếu (gồm kết quả v2). Câu cho kết quả một phiếu khuyên "bỏ tệp rồi tải lại để đọc đủ" chỉ khi `readerCopiesAll` (máy đọc đang dùng bản nhiều phiếu, suy từ `DELIVERY_READER.promptVersion`); nếu không thì khuyên nhập tay các phiếu còn lại.
- **Nhiều NCC / công trình chung một lựa chọn** (`sharedTargetWarning`): có câu khi hai phiếu trong ảnh in tên NCC khác nhau mà cùng `supplierId`, hoặc in công trình khác nhau mà cùng `projectId`. So bằng `normalizeRecordName`, chữ này chứa chữ kia coi là một. Phiếu **bỏ qua vẫn được tính** với lựa chọn mặc định: bỏ qua phiếu của NCC X thì phiếu còn lại đang nằm trên X vẫn phải được hỏi. Câu nêu thêm các phiếu không in tên NCC đang dùng chung lựa chọn đó; riêng việc không in tên không tạo ra câu.
- **0 phiếu:** là đọc lỗi, vì `extraction` chỉ ghi được một lần (`HTA/inbox-store.ts:57-65`). `DetailReader` thêm `emptyResult?: { matches(output: unknown): boolean; message: string }`; ingest ghi câu "AI không chép được phiếu nào trong tệp — bấm Đọc lại, chụp lại rõ hơn, hoặc nhập tay" thay câu chung.

**So số phiếu** (`compareSlipNumbers`)

1. Bỏ dấu và hoa thường (đ thành d); tách thành cụm chữ và cụm số; bỏ số 0 đầu của từng cụm số.
2. Bỏ chữ nhãn ở **mọi vị trí**: SO, PHIEU, NO, N, MA, QUYEN, XUAT, NHAP, KHO, GIAO, HANG, SERI, KY, HIEU.
3. Bên nào không có cụm số → `unknown`.
4. Cụm số khớp khi: hai dãy bằng nhau; hoặc cùng độ dài từ hai cụm trở lên và chỉ khác thứ tự; hoặc dãy ngắn là đầu hay đuôi của dãy dài.
5. Không khớp: ghép liền các chữ số mà bằng nhau → `unknown`; còn lại → `different`.
6. Khớp: hai bên có một chữ cái cuối khác nhau → `different`; chữ còn lại bằng nhau hoặc một bên không có → `same`; khác chữ → `unknown` (nội dung quyết định).

| Cặp | Kết quả |
|---|---|
| "Số 0071" / "0071"; "0071" / "71"; "PX-0158" / " px 0158 "; "PX-0158" / "0158" | same |
| "0071/2026" / "0071"; "Quyển 05 số 0071" / "0071"; "Quyển 05 số 0071" / "Số 0071 quyển 05" | same |
| "Quyển 05 số 0071" / "Q05-0071"; "Quyển số 05, số phiếu 0071" / "Quyển 05 số 0071"; "Quyển 05 số 0071" / "PX-0071" | same |
| "Phiếu xuất kho số 0071" / "PXK 0071"; "Số phiếu giao 0071" / "PG-0071"; "Seri AB 0071" / "AB 0071" | same |
| "PX-0158" / "PN-0158"; "No 0071234" / "No 0071 234"; "không số", rỗng, null với bất kỳ | unknown |
| "0071/2026" / "0071/2025"; "0071" / "0076"; "0071A" / "0071B"; "12/05" / "125"; "12/BBĐC-2026" / "0071" | different |

Bảng này đã chạy thử với đúng sáu bước trên, cả hai chiều. Nhận nhầm `same` tốn một tick; nhận nhầm `different` có thể ghi hai lần, nên nghiêng về `same`.

**Prompt v3** (`hop-tep-ai-delivery-v3`) là bản nháp với các sửa: ngày là cách đọc tốt nhất, nghi ngờ đưa vào `unsure`; `unsure` là đối tượng và chỉ nhận năm ô sẽ được ghi (không chữ ký, điện thoại, biển số), `line` là số dòng hoặc null cho ô đầu phiếu; phiếu in cả quyển và số thì chép một kiểu "quyển … số …"; "nửa ca" chép là `0,5`; `warnings` nêu từng tờ đếm trong `slipsSeen` mà không chép; tối đa 20 phiếu, 100 dòng cho cả tệp; PDF thì `position` ghi số trang.

## Steps

1. Thêm schema v3, `readStoredDelivery`, `deliveryReaderSchema`; `DELIVERY_READER.schema` thành union, `prompt` và `jsonSchema` giữ v2.
2. Thêm prompt v3 cạnh prompt v2 (chưa gắn vào máy đọc).
3. Thêm tham số thứ tư cho `buildDeliveryDraft`; viết `delivery-slip-set.ts`, `delivery-slip-number.ts`, `delivery-recorded-slips.ts`.
4. Thêm `emptyResult` cho `DetailReader` và nhánh báo lỗi ở ingest.
5. Chạy **bước thử ảnh thật**.

## Bước thử ảnh thật (điều kiện sang Phase 2)

Chủ đã cho chạy 21 lượt đọc, trần 1 USD mỗi lượt, bằng tài khoản Claude của chủ.

- **CLI:** một bản Claude Code riêng, đúng bản đang ghim cho máy đọc (2.1.334, kiểm checksum ở `docs/operations/ai-worker.md:42`), tải từ nguồn phát hành chính thức, đặt ngoài repo. Không cập nhật hay thay bản chủ đang dùng (2.1.143). **Không** dùng tài khoản `nq-ai-worker`, token hay hàng đợi production.
- **Đăng nhập:** chủ tự đăng nhập một lần vào thư mục cấu hình riêng của bản đó. Agent không xử lý token.
- **Cách chạy giống máy đọc:** `buildClaudeArgs` (`scripts/ai-worker/worker-core.mjs:90-98`) với `useSafeMode: true`, `useRestricted: true`, 8 lượt, 1 USD, model `opus`; môi trường từ `childEnv` (`:208-222`) với thư mục cấu hình riêng; prompt v3 qua stdin, JSON Schema v3; dừng ở 5 phút. Chạy một lượt trước để chắc đăng nhập và các cờ hoạt động.
- **Nơi để:** script, ảnh chép ra và kết quả thô nằm trong một thư mục ngoài repo (`%USERPROFILE%\.ngoquyen-doc-thu`), mỗi ảnh một thư mục con. Giữ tới Phase 5 rồi xóa. Trong mọi phase chỉ `git add` theo đường dẫn, không `git add -A`.
- **Ảnh:** năm ảnh đã đếm tay (A 2 phiếu xoay 90°, B 4 phiếu 3 NCC, C 6 phiếu ca máy, D 4 phiếu và một tờ cắt, E biên bản nhiều ngày) và **hai ảnh nhiều phiếu khác** chưa từng dùng để chỉnh prompt, đếm tay trước khi đọc. Mỗi ảnh ba lần.
- **Đạt khi, ở mọi lần đọc:**
  1. mọi phiếu nguyên vẹn được chép; chỉ tờ bị cắt hoặc che mới được thiếu, và khi đó `slipsSeen` phải khác số phiếu chép;
  2. không giá trị nào nằm nhầm sang phiếu khác;
  3. mọi ngày, số phiếu và số lượng đúng, hoặc được đánh dấu nghi ngờ;
  4. E vẫn là một phiếu 11 dòng;
  5. "nửa ca" thành số lượng dùng được;
  6. mỗi lần dưới 1 USD, 8 lượt và 5 phút.
- **Không đạt:** điều kiện 1, 2, 4, 5 hoặc 6 hỏng thì sửa prompt và chạy lại; hai ảnh giữ riêng chỉ chạy lại ở vòng cuối. Điều kiện 3 hỏng (đọc sai mà không báo nghi ngờ) thì đếm số lần và hỏi chủ trước khi sang Phase 2, vì kiểm trùng dựa vào số phiếu. Ảnh xoay (A) vẫn hỏng thì dừng và hỏi chủ. Vượt 21 lượt thì hỏi lại chủ.
- **Ghi lại:** số đếm, loại lỗi, chi phí, lượt, thời gian vào `reports/reading-gate.md`, kèm mã băm của prompt và schema. Không ghi tên, số phiếu, số tiền.

## Verification

Unit test:
- v2 đã lưu mở thành một phiếu, bản nháp bằng đúng `buildDeliveryDraft(v2)`; v1 vẫn lấy ngày từ ghi chú.
- Phiếu v3 có ghi chú "sáng 1/2 ca" giữ ngày của phiếu.
- Phiếu 2 không có ngày để trống khi phiếu 1 và 3 có ngày; ngày phiếu nghi ngờ cho `date: null` và có `suggestedDate`.
- Bảng kê có ngày dòng 3 nghi ngờ: dòng 3 và các dòng trống ngay dưới để trống và bị `lineProblems` chặn; ngày phiếu giữ nguyên. Phiếu thường mà nghi ngờ ghi `line: 1`: tính là ngày phiếu.
- Nghi ngờ về SL, tên hàng, ĐVT, số phiếu nằm đủ trong `doubts`, giá trị giữ nguyên.
- Biên bản nhiều ngày ở dạng v3 là một phiếu, ngày dòng như v2; "28/12" đọc vào tháng 1 lấy năm của `suggestedDate`.
- "nửa", "nửa ca", "½" thành "0,5", cả khi phiếu dùng kiểu số Anh; hai phiếu khác kiểu số đọc đúng riêng từng phiếu.
- `slipCountWarning`: 4/4 không, 7/4 có, 3/1 có, v2 kèm cờ nhiều chứng từ có, v2 thường không; câu khuyên đổi theo `readerCopiesAll`.
- `sharedTargetWarning`: hai tên khác nhau chung NCC có; phiếu X bỏ qua, phiếu Y còn trên X có; đổi NCC của Y không; tên chứa nhau không; chỉ thiếu tên không.
- Schema máy đọc nhận v2 và v3, từ chối 0 phiếu, 21 phiếu và `field` lạ; JSON Schema không có `anyOf` ở gốc và không có `minItems`.
- Kết quả 0 phiếu cho câu báo riêng, tệp về `proposed`, bấm Đọc lại được.
- Mọi cặp trong bảng so số phiếu, cả hai chiều; `recordedSlipsOf` với bàn giao cũ, mới và JSON hỏng.

Lệnh: `npx tsc --noEmit`, `npm run lint`, `npm run test`, `npm run test:integration`. `delivery-draft.test.ts` phải qua mà không sửa.

## Risks

| Rủi ro | Dấu hiệu | Xử lý |
|---|---|---|
| Phiếu bị sót mà `slipsSeen` sai cùng số | Bước thử thấy thiếu phiếu, số đếm vẫn khớp | Không sang Phase 2; sửa prompt, thử lại |
| Tài khoản khác máy đọc production | Ảnh đầu tiên sau phát hành đọc khác bước thử | Phase 5 giám sát ảnh đầu; revert commit chuyển máy đọc |
| Một ô quá dài làm hỏng cả ảnh | `readError` ở tệp nhiều phiếu | Còn ba lượt đọc; nới đúng giới hạn bị vượt |

Hoàn tác: revert phase; máy đọc chưa đổi nên không ảnh hưởng tệp nào.
