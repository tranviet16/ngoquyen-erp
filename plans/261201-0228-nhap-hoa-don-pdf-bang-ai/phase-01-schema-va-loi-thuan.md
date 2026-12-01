---
phase: 1
title: "Schema và lõi thuần"
status: completed
priority: P1
effort: "6h"
dependencies: []
---

# Phase 1: Schema và lõi thuần

## Goal

Phase này gồm ba việc:
- thêm bảng `project_invoice_pdfs` và cột `sourcePdfId`;
- chuyển `lineData` ra một module thường;
- viết toàn bộ logic thuần: parse số kiểu Việt Nam, khóa hóa đơn dạng chuẩn, dựng bản nháp, các phép kiểm, khớp NCC theo MST.

## Context

- Tham khảo: [bằng chứng](./reports/debate-evidence-packet.md) mục 2 và 5; [quyết định](./reports/debate-synthesis-decisions.md) các dòng 1, 2, 5, 6, 7, 11; [Red Team Review](./plan.md#red-team-review).
- `lineData` hiện là hàm riêng trong một file `"use server"` (`lib/du-an/dt-hd-tt/invoice-service.ts:73-87`). File `"use server"` chỉ được export hàm async, nên phải chuyển hàm này ra file khác.
- `parseNumberCell` không đọc được `1.234.567` (`lib/du-an/dt-hd-tt/entry-cell-parse.ts:41-46`). `amount-text.ts` chỉ đọc dạng `1,234,567` (`lib/import/adapters/vat-tu-chuyen-doi/amount-text.ts:8`). Vì vậy cần một bộ parse riêng cho số kiểu Việt Nam.
- `normalizeMst` (`lib/import/adapters/du-an-dt-hd-tt/read-mapping-sheets.ts:16-20`) bỏ ký tự không phải số rồi đệm số 0 thành 10 hoặc 13 chữ số. Vì vậy phải kiểm số chữ số gốc trước khi chuẩn hóa.
- Sổ hiện tại lưu số HĐ giữ số 0 đầu: trên bản sao dev, 30 trong 56 số khác nhau bắt đầu bằng 0. Dòng sổ lưu số HĐ đúng như in; chỉ khóa chống trùng mới bỏ số 0 đầu.
- `entry-schemas.ts:4` chỉ cho client `import type`, vì file kéo theo `@prisma/client`. Do đó phần kiểm bằng `invoiceLineSchema` chỉ chạy ở server.

## Files to Create / Modify

**Migration và schema**
- Create `prisma/migrations/<YYYYMMDDHHMMSS>_du_an_hoa_don_pdf/migration.sql`, có dòng `-- Rollback:` ở đầu như `prisma/migrations/20261126090000_supplier_kind/migration.sql`.
- Modify `prisma/schema.prisma`: thêm model `ProjectInvoicePdf` và `ProjectInvoiceLine.sourcePdfId`; thêm quan hệ ngược trên `Project`, `User`, `Supplier`.

**Chuyển `lineData`**
- Create `lib/du-an/dt-hd-tt/invoice-line-data.ts`: chứa `lineData`, chuyển sang nguyên trạng.
- Modify `lib/du-an/dt-hd-tt/invoice-service.ts`: import `lineData` từ file mới, không đổi hành vi.

**Logic thuần**, create trong `lib/du-an/dt-hd-tt/invoice-pdf/`:
- `extraction-schema.ts`: zod cho kết quả AI.
- `parse-vn-number.ts`: parse số và ngày.
- `invoice-key.ts`: khóa hóa đơn dạng chuẩn.
- `draft-from-extraction.ts`: kiểu nháp; zod cho payload ghi sổ; dấu theo loại hóa đơn; phân bổ VAT; chuyển nháp thành dữ liệu dòng (server tự gắn `projectId`, `supplierId`); hàm so payload với kết quả AI.
- `invoice-pdf-checks.ts`: các phép kiểm thuần, không import Prisma, không import runtime từ `entry-schemas.ts`.
- `supplier-match.ts`: khớp NCC theo MST.
- `__tests__/`: test cho từng file trên.

## Schema

<!-- Red Team #2, #3, #4, #8, #9: khóa dạng chuẩn, CHECK trạng thái, SHA theo công trình, reviewOverrides, ghi nhận gắn MST -->
Bảng `project_invoice_pdfs` (model `ProjectInvoicePdf`). Mỗi dòng là một tệp PDF chứa đúng một hóa đơn.

| Nhóm | Cột |
|---|---|
| Định danh | `id` serial PK; `projectId` → projects RESTRICT; `uploaderId` → users |
| Tệp | `filename`; `storedPath` unique; `sizeBytes` CHECK 1..10485760; `fileSha256` char(64) |
| Trạng thái | `status` text CHECK in (`pending`, `extracting`, `extracted`, `committed`, `discarded`), mặc định `pending` |
| Đọc AI | `extractAttempts` int mặc định 0; `extractStartedAt`; `extractedAt`; `extractError`; `aiModel`; `aiPromptVersion`; `aiRequestId`; `aiStopReason`; `aiUsage` jsonb; `extraction` jsonb (chỉ ghi một lần) |
| Khóa hóa đơn (dạng chuẩn) | `supplierId` → suppliers RESTRICT; `sellerTaxCode` (đầu ra `normalizeMst`); `invoiceSymbol` (dãy 6 ký tự, bỏ chữ số mẫu số ở đầu); `invoiceNoKey` (chỉ chữ số, bỏ số 0 đầu) |
| Lúc ghi | `confirmedKind` (`goc`, `dieu_chinh_tang`, `dieu_chinh_giam`, `thay_the`); `reviewOverrides` jsonb (chỗ người duyệt sửa so với kết quả AI); `taxCodeAttachedSupplierId` int? (NCC được gắn MST ở lần ghi này); `committedAt`; `committedById` → users |
| Bỏ và thời gian | `discardedAt`; `createdAt`; `updatedAt` |

Ràng buộc viết bằng SQL thô, theo tiền lệ `prisma/migrations/20261118120000_du_an_danh_muc_hop_dong/migration.sql:98-110`:
- `CHECK (status NOT IN ('extracted','committed') OR extraction IS NOT NULL)`.
- `CHECK (status <> 'committed' OR (…))`: khi `committed` thì `supplierId`, `sellerTaxCode`, `invoiceSymbol`, `invoiceNoKey`, `confirmedKind`, `committedAt` đều phải `IS NOT NULL`. Viết thành từng điều kiện riêng.
- `CHECK (status <> 'discarded' OR "committedAt" IS NULL)`.
- CHECK hình dạng khóa. Pattern ký hiệu là `[UNVERIFIED]` so với văn bản chính thức; phase 5 đối chiếu với hóa đơn thật.
  - `"sellerTaxCode" ~ '^([0-9]{10}|[0-9]{13})$'`
  - `"invoiceSymbol" ~ '^[CK][0-9]{2}[A-Z][A-Z0-9]{2}$'`
  - `"invoiceNoKey" ~ '^[1-9][0-9]{0,7}$'`
- `CREATE UNIQUE INDEX project_invoice_pdfs_invoice_committed_unique ON project_invoice_pdfs ("sellerTaxCode","invoiceSymbol","invoiceNoKey") WHERE status = 'committed'`. Khóa này áp cho toàn công ty. Hình dạng của nó theo `project_cdt_invoices`, nhưng index kia là theo từng công trình.
- `CREATE UNIQUE INDEX project_invoice_pdfs_project_sha_live_unique ON project_invoice_pdfs ("projectId","fileSha256") WHERE status <> 'discarded'`. Index này chỉ xét trong một công trình; trùng hóa đơn giữa các công trình do K11 chặn lúc ghi.
- Index `(projectId, status, createdAt)`.

Bảng `project_invoice_lines`:
- thêm `sourcePdfId int NULL` → `project_invoice_pdfs` RESTRICT, kèm một index;
- thêm `CHECK (NOT ("importRunId" IS NOT NULL AND "sourcePdfId" IS NOT NULL))`.

Câu INSERT của import workbook liệt kê cột tường minh (`lib/import/adapters/du-an-dt-hd-tt/apply-import.ts:99`), nên không bị ảnh hưởng. Không dùng trigger: việc chỉ ghi `extraction` một lần do code bảo đảm (phase 2).

## Logic thuần

### Kết quả AI (`extraction-schema.ts`)

Mọi số và ngày là **chuỗi đúng như in**; AI không chuyển đổi số. Schema không đặt ràng buộc độ dài hay khoảng giá trị; giới hạn nằm ở phần kiểm.

- **Tài liệu:**
  - `isInvoice`, `invoiceCount`, `currency`.
  - `titleText`: nguyên văn dòng tiêu đề hóa đơn.
  - `invoiceNature` (`goc|dieu_chinh|thay_the`), `adjustDirection` (`tang|giam|thong_tin|null`).
  - `referencedInvoice` (`{formNo, symbol, number, dateText} | null`).
- **Các bên:** `sellerName`, `sellerTaxCode`, `buyerName`, `buyerTaxCode`.
- **Định danh:** `formNo` (mẫu số), `symbol`, `number`, `dateText`.
- **`lines[]`:** `{itemName, unit, qtyText, unitPriceText, amountText, vatRateText, vatAmountText, lineKind}`, với `lineKind` là `hang_hoa|chiet_khau|khuyen_mai|ghi_chu`.
- **Tổng:** `subtotalText`, `vatTotalText`, `grandTotalText`, `otherChargesText`, `amountInWords`, `vatBreakdown[] {rateText, taxableText, vatText}`.
- **`uncertain[]`:** chỗ AI không đọc chắc, kể cả chữ có vẻ ẩn hoặc mâu thuẫn với phần nhìn thấy.

### Parse số (`parse-vn-number.ts`)

- Mặc định: `.` ngăn nghìn, `,` là dấu thập phân. Dấu `-` hoặc ngoặc đơn là số âm.
- Nếu cách đọc mặc định trượt phép kiểm số học mà cách đọc ngược lại qua hết, thì dùng cách ngược lại cho cả tài liệu và cảnh báo. Nếu không, giữ cách mặc định và để phép kiểm chặn.
- Ngày nhận dạng `dd/mm/yyyy` và "Ngày dd tháng mm năm yyyy", trả về ISO.

### Khóa hóa đơn dạng chuẩn (`invoice-key.ts`)

<!-- Red Team #2 -->
Cùng một hóa đơn luôn cho ra cùng một khóa, dù AI có đọc được mẫu số hay không, và dù MST có dấu gạch hay không.

- **MST:** số chữ số gốc phải là 10, 12 hoặc 13 (12 là MST cá nhân theo CCCD, `[UNVERIFIED]`). Lưu kết quả của `normalizeMst`.
- **Ký hiệu:** viết hoa, bỏ khoảng trắng. Nếu có 7 ký tự và khớp `^[1-9][CK]…`, bỏ chữ số đầu. Nếu dãy còn lại không khớp pattern 6 ký tự thì K4 chặn. Ký hiệu đầy đủ như in chỉ dùng để hiển thị, lấy từ `extraction`.
- **Số:** chỉ giữ chữ số, bỏ số 0 đầu.
- **Hạn chế đã biết:** một bên bán có hai mẫu số cùng dãy, cùng số. Câu báo của K11 sẽ hướng dẫn nhập tay trường hợp này.

### Bản nháp (`draft-from-extraction.ts`)

<!-- Red Team #7, #8, #11 -->
- Payload ghi sổ gồm phần đầu (NCC đã chọn, loại hóa đơn đã xác nhận, các trường định danh, các tổng in) và các dòng. **Dòng không có `projectId`/`supplierId`**: server tự gắn hai giá trị này từ dòng PDF và từ NCC đã khóa.
- Bỏ dòng `ghi_chu`. Dòng `chiet_khau` in số dương thì đổi thành âm.
- Dấu do **loại hóa đơn người duyệt xác nhận** quyết định (`confirmedKind`), không do nhãn của AI. Với `dieu_chinh_giam`: đổi dấu SL, thành tiền và VAT; đơn giá giữ dương. Dòng ghi chú nêu hóa đơn gốc.
- **VAT từng dòng:**
  - Dùng số in trên dòng nếu có; nếu không thì `round_half_up(thành tiền × thuế suất)`.
  - Phần chênh của mỗi nhóm thuế suất dồn vào dòng có |thành tiền| lớn nhất, để tổng VAT bằng đúng số in.
  - `vatPct` = thuế suất/100, hoặc `null` với KCT/KKKNT.
  - `amountVnd` và `vatVnd` luôn được truyền tường minh.
- `diffAgainstExtraction(payload, extraction)` trả về các trường người duyệt đã sửa. Server dùng hàm này cho K18 và lưu kết quả vào `reviewOverrides`.

### Các phép kiểm (`invoice-pdf-checks.ts`)

<!-- Red Team #2, #5, #6, #7, #8, #9, #14; Updated: Validation Session 1 - K15 chặn khi bản gốc còn trong sổ -->
Mã xác nhận gắn với giá trị được xác nhận; giá trị đổi thì phải xác nhận lại. Các phép kiểm cần DB nhận dữ liệu do server đưa vào.

| Mã | Phép kiểm | Dung sai | Mức |
|---|---|---|---|
| K1 | `isInvoice` và `invoiceCount = 1` | — | CHẶN ("Tách mỗi hóa đơn một tệp PDF") |
| K2 | Tiền tệ VND; không có "chi phí khác" | — | CHẶN. `currency` null tính là VND nhưng phải XÁC NHẬN |
| K3 | Mọi số và ngày parse được; ngày có thật và không ở tương lai (Asia/Bangkok) | — | CHẶN |
| K4 | MST gốc có 10, 12 hoặc 13 chữ số; ký hiệu sau chuẩn hóa khớp pattern 6 ký tự; số có 1–8 chữ số | — | CHẶN. Năm trong ký hiệu lệch với ngày: CẢNH BÁO |
| K5 | Từ 1 dòng đến `MAX_LINES` dòng (lấy từ số đo ở spike phase 2, mặc định 100); dòng nào cũng có tên và thành tiền. Riêng `invoiceLineSchema` chỉ chạy ở server | — | CHẶN |
| K6 | Dòng có SL và đơn giá: \|SL×ĐG − thành tiền\| | ≤ max(1 đ, 0,5×\|SL\| đ) | CHẶN |
| K7 | \|Σ thành tiền − Cộng tiền hàng\|. Thiếu "Cộng tiền hàng" thì người duyệt gõ tay, và việc đó tính là sửa ở K18 | ≤ 1 đ | CHẶN |
| K8 | Từng nhóm thuế suất: \|Σ thành tiền × thuế suất − VAT in\|; tổng bảng thuế suất = Tiền thuế | ≤ max(1, 0,5×số dòng) đ; ±1 đ | CHẶN |
| K9 | \|Cộng tiền hàng + Tiền thuế − Tổng thanh toán\| | ≤ 1 đ | CHẶN |
| K10 | Đã chọn NCC (xem `supplier-match`) | — | CHẶN |
| K11 | Đã có hóa đơn `committed` cùng khóa dạng chuẩn, ở bất kỳ công trình nào. Chỉ có link khi người dùng có quyền `read` công trình kia; không thì báo chung "đã có ở một công trình khác" | — | CHẶN |
| K12 | Có dòng sổ còn hiệu lực, **từ bất kỳ nguồn nào**, cùng NCC và cùng số (dạng chuẩn); hoặc có hóa đơn `committed` cùng MST và cùng số nhưng khác ký hiệu | — | XÁC NHẬN |
| K13 | NCC đã chọn có MST khác MST trên hóa đơn (hiện cả hai MST) | — | XÁC NHẬN |
| K15 | Hóa đơn thay thế: tìm thấy hóa đơn gốc (theo khóa chuẩn của `referencedInvoice`, hoặc dòng sổ cùng NCC và cùng số) còn trong sổ thì CHẶN; không tìm thấy thì XÁC NHẬN | — | CHẶN / XÁC NHẬN |
| K16 | Người duyệt **gõ lại "Tổng thanh toán"** nhìn trên PDF, phải bằng đúng số trong bản nháp; và tick "đã so số HĐ, ký hiệu, MST, ngày, loại hóa đơn với PDF" | 0 đ | CHẶN nếu lệch; tick luôn bắt buộc |
| K17 | Có dòng ghi chú bị bỏ; AI báo `uncertain` | — | XÁC NHẬN |
| K18 | Tổng in trên hóa đơn (Cộng tiền hàng, Tiền thuế, Tổng thanh toán) trong payload khác kết quả AI. Mã xác nhận gắn cả giá trị cũ và mới | — | XÁC NHẬN |
| K19 | Lần ghi PDF đầu tiên ở một công trình chưa có dòng sổ nào. Câu báo: "sau khi ghi, công trình này không import workbook được nữa" | — | XÁC NHẬN |
| K20 | Có dòng chiết khấu bị đổi dấu; đã dùng cách đọc số ngược; ngày cũ hơn 12 tháng | — | CẢNH BÁO |

Mã K14 cũ, xác nhận hóa đơn điều chỉnh, đã gộp vào K16: loại hóa đơn luôn phải xác nhận.

### Khớp NCC (`supplier-match.ts`)

<!-- Red Team #9; Updated: Validation Session 1 - chỉ admin được gắn MST -->
- Hai phía đều so bằng `normalizeMst`.
- **Đúng một NCC đang hoạt động khớp chính xác:** tự chọn và khóa lựa chọn. Admin vẫn đổi được, kèm K13.
- **Nhiều NCC khớp chính xác:** người duyệt chọn một trong số đó.
- **MST chi nhánh** (13 chữ số, mà 10 chữ số đầu bằng MST của một NCC, hoặc ngược lại): NCC đó là ứng viên, kèm XÁC NHẬN.
- **Không NCC nào khớp:** người duyệt chọn một NCC đang hoạt động bất kỳ (kèm K13 nếu NCC đó đã có MST khác). **Chỉ admin** được tick lưu MST vào NCC, và chỉ khi NCC đó chưa có MST.

## Tasks & Steps

1. Viết migration, cập nhật Prisma, chạy `npx prisma validate`.
2. Chuyển `lineData` sang `invoice-line-data.ts` và sửa import trong `invoice-service.ts`.
3. Viết sáu module thuần ở trên, mỗi file dưới 200 dòng.
4. Viết test dạng bảng:
   - Định dạng số: kiểu Việt Nam, kiểu Anh, số âm, số trong ngoặc.
   - Biên dung sai của từng phép kiểm: đúng biên thì qua, vượt 0,01 thì trượt.
   - VAT: nhiều thuế suất có và không có bảng tổng hợp; KCT; tổng VAT sau phân bổ khớp đúng.
   - Chiết khấu và điều chỉnh giảm.
   - Khóa chuẩn: cùng một hóa đơn có và không có chữ số mẫu số cho cùng khóa; MST có dấu gạch cho cùng khóa.
   - Khớp NCC: MST 10, 12, 13 chữ số; chi nhánh; một, nhiều, không có ứng viên.
   - K18: payload sửa tổng thì phát sinh mã xác nhận.
5. Test chỉ dùng số tổng hợp, không dùng dữ liệu hóa đơn thật.

## Verification

- `npx prisma validate`
- `DATABASE_URL=<url 127.0.0.1:5435> npx prisma migrate deploy` (chỉ chạy trên 5435; không bao giờ 5433 hay 5434)
- `npx vitest run --project unit lib/du-an/dt-hd-tt/invoice-pdf`
- `npx tsc --noEmit`, `npm run lint`
- `test/integration/du-an-dt-hd-tt-entry.integration.test.ts` trên 5435, chạy từ PowerShell: chứng minh việc chuyển `lineData` không đổi hành vi nhập tay.

## Risk Assessment

- **Chuyển `lineData` làm đổi hành vi nhập tay.** Thấp × cao. Đây là chuyển nguyên trạng, có bộ test tích hợp nhập tay bảo vệ.
- **Dung sai hoặc pattern ký hiệu chặn oan hóa đơn thật.** Tín hiệu: ở phase 5, hơn 1/5 số hóa đơn bị chặn oan, hoặc có ký hiệu thật không khớp pattern. Xử lý: nới theo mẫu thật.
- **Hai mẫu số cùng dãy, cùng số, cùng bên bán.** Rất hiếm; K11 chặn và hướng dẫn nhập tay.
- **Rollback:** revert code. SQL rollback (drop cột, drop bảng) chỉ an toàn khi chưa có dòng `committed`.
