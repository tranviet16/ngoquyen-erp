---
phase: 1
title: "Lõi so sánh chặt"
status: completed
priority: P1
effort: "5h"
dependencies: []
---

# Phase 1: Lõi so sánh chặt

## Goal

Bộ so sánh dùng chung chuẩn hóa giá trị theo đúng kiểu đã khai báo và không bao giờ âm thầm chuyển sang so chuỗi, nên accessor sai sẽ lộ ra thay vì cho thứ tự trông hợp lý mà sai.

## Bằng chứng

Audit C1–C4. Ví dụ đã chạy lại: ngày `01/10/2026, 15/02/2026, 31/12/2025` (kind `date`) giữ nguyên thứ tự sai; tiền `1.234.567 < 25.000.000 < 999.000`; `[10, NaN, 5]` desc đưa `NaN` lên đầu; `Hòa/Hoa/Hóa/hoa` hòa nhau ở cả hai chiều; hai `Date` cách nhau 800 ms bị coi là bằng nhau.

## Files

- Modify: `lib/table/semantic-compare.ts`
- Modify: `lib/table/__tests__/semantic-compare.test.ts`
- Modify (lỗi biên dịch khi `kind` bắt buộc): `components/sortable-table/use-sortable-rows.ts`, `components/grouped-table/use-grouped-sortable-rows.ts` (chỉ chữ ký kiểu), `components/data-grid/apply-filter-sort.ts:136-145` (cột không tìm thấy → không sort), `app/(app)/admin/import/[runId]/cutover-review-ui.tsx:82`, mọi điểm gọi khác mà `tsc` báo.

## Tests Before (viết trước, phải fail trên code hiện tại)

1. `date`: `dd/MM/yyyy`, `dd/MM/yyyy HH:mm`, `MM/yyyy`, ISO `yyyy-MM-dd`, ISO datetime, `yyyy-MM`, đối tượng `Date` khác nhau theo mili giây, đều xếp theo thời gian.
2. `number`/`currency`: `NaN`, `Infinity`, chuỗi không parse được đều coi như không hợp lệ, đứng sau giá trị hợp lệ và trước ô trống ở cả hai chiều. Chuỗi Decimal (`"1234.50"`) và số âm vẫn đúng.
3. `text`: `Hòa/Hoa/Hóa/hoa` có thứ tự toàn phần, desc là đảo đúng của asc. `VT2 < VT10` vẫn giữ (numeric collation).
4. Property test trên mảng hỗn hợp sinh ngẫu nhiên (seed cố định) cho từng kind: phản đối xứng, bắc cầu, ô trống luôn cuối, với giá trị phân biệt thì desc là đảo của asc.

## Implementation Steps

1. Thêm `toSortValue(kind, raw)` trả `{ rank: 0 | 1 | 2, value }`. Rank 0 là hợp lệ, rank 1 là không parse được, rank 2 là trống. So sánh theo rank trước, rồi theo value. Chiều sort chỉ đảo phần value, không đảo rank.
2. `date`: nhận `Date` qua `getTime()`; parse theo pattern tường minh `^\d{4}-\d{2}(-\d{2})?([T ].*)?$`, `^\d{2}/\d{2}/\d{4}( \d{2}:\d{2}(:\d{2})?)?$`, `^\d{2}/\d{4}$`. Ngày không tồn tại (31/02) là không hợp lệ.
3. `number`/`currency`: `Number(raw)` phải hữu hạn. Không bao giờ chuyển sang collator.
4. `text`: `Intl.Collator("vi", { numeric: true, sensitivity: "variant" })`.
5. `boolean`: chỉ nhận `true/false`. Giá trị khác là không hợp lệ.
6. Bỏ `kind?`, biến `kind: SemanticKind` thành bắt buộc ở `semanticCompare`, `stableSemanticSort`, `stableSortWithinGroups`, `SortableColumn`. Sửa mọi lỗi `tsc`. Mỗi chỗ phải chọn kind đúng theo giá trị hiển thị, không chọn đại `text`.
7. Ở bản development, `stableSemanticSort` `console.warn` một lần cho mỗi lần sort khi gặp giá trị rank 1, kèm kind và giá trị mẫu. Production im lặng.

## Verification

- `npx vitest run --project unit lib/table` pass, gồm các test mới.
- `npx tsc --noEmit` sạch.
- `test/unit/sort-header.test.ts` và `lib/table/__tests__/sort-cycle.test.ts` không đổi và vẫn pass.

## Risks

- Bảng có cột ngày nhập tự do sẽ đẩy dòng đó xuống trước ô trống. Đây là hành vi mong muốn, và cảnh báo dev giúp phát hiện.
- `sensitivity: "variant"` đổi thứ tự giữa các chuỗi chỉ khác dấu hoặc hoa thường. Thứ tự mới ổn định và có thể đảo ngược.
