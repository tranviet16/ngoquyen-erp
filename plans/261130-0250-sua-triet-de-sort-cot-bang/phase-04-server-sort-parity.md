---
phase: 4
title: "Server sort đúng tiếng Việt"
status: completed
priority: P1
effort: "6h"
dependencies: [1]
---

# Phase 4: Server sort đúng tiếng Việt

## Goal

Danh sách phân trang sort trên server cho cùng thứ tự với bảng client: chữ theo thứ tự tiếng Việt tự nhiên, ô trống cuối ở cả hai chiều, số hiển thị khớp số đem sort, và tham số sort lạ bị bỏ qua.

## Bằng chứng

- C6: `lib/table/query-params.ts:231-256` không có null policy. Trên dev, `ORDER BY` cho `Bình | DA10 | DA2 | Dung | Vũ | Zebra | an | Ánh | ânh | Đức`, và DESC đưa NULL lên đầu.
- C7: `lib/master-data/projects/table-spec.ts:58` đếm cả hạng mục đã xóa trong khi ô hiển thị chỉ đếm hạng mục còn (`app/(app)/master-data/projects/page.tsx:29`).
- C8: `query-params.ts:57,235`, `app/(app)/admin/import/page.tsx:25`, `app/(app)/vat-tu-ncc/[supplierId]/doi-chieu/[reconciliationId]/page.tsx:94` dùng tra cứu object thường, nên `?sort=constructor:asc` lọt whitelist.
- C9: `query-params.ts:312` và `lib/table/derive-spec.ts:116-125` đọc `row["relation.field"]` cho cột `fk` nên luôn là undefined.
- `lib/tai-chinh/journal-service.ts:82-86` sort `group` theo mã enum, `category`/`description` theo code-point, trong khi `source` cùng bảng (`:110-120`) sort bằng collator tiếng Việt.
- Đã có tiền lệ sort trong bộ nhớ rồi cắt trang: `app/(app)/tai-chinh/vay/page.tsx:26-46` (`_pending`, `applyDisplayOrderPage`).

## Files

- Modify: `lib/table/query-params.ts`, `lib/table/types.ts`, `lib/table/derive-spec.ts`, `lib/table/__tests__/query-params.test.ts`
- Modify: các trang dùng `DataTable` + `ResourceSpec`: `app/(app)/du-an/page.tsx`, `app/(app)/master-data/{suppliers,items,projects,entities,contractors}/page.tsx`, `app/(app)/tai-chinh/vay/page.tsx` cùng các table-spec tương ứng trong `lib/master-data/**/table-spec.ts`
- Modify: `lib/tai-chinh/journal-service.ts`
- Modify: `app/(app)/admin/import/page.tsx:25`, `app/(app)/vat-tu-ncc/[supplierId]/doi-chieu/[reconciliationId]/page.tsx:94`

## Implementation Steps

1. Whitelist dùng `Object.hasOwn` ở mọi chỗ kể trên. Test `?sort=constructor:asc` và `?sort=__proto__:desc` rơi về default sort.
2. `buildOrderBy` phát `{ sort: dir, nulls: "last" }` cho khóa nullable. Khai báo khóa nullable trong `ResourceSpec` (hoặc phát cho mọi khóa không phải id nếu Prisma chấp nhận với cột NOT NULL; kiểm trên dev trước).
3. Khóa chữ (`"string"`), khóa select và khóa tính toán sort trong bộ nhớ: tải toàn bộ dòng khớp `where` với `orderBy` mặc định ổn định, sort bằng `stableSemanticSort` với kind tương ứng, rồi cắt `skip/take`. Gom thành helper dùng chung trong `query-params.ts` (mở rộng `applyDisplayOrderPage`), không chép logic vào từng trang. `count` giữ nguyên.
4. Khóa số/ngày vẫn sort ở DB (kèm `nulls: "last"`) để giữ hiệu năng.
5. C7: sort số hạng mục trong bộ nhớ theo đúng số đang hiển thị (chỉ hạng mục `deletedAt: null`).
6. C9: sửa nhánh `fk` để đọc đúng đường dẫn quan hệ, hoặc xóa nếu không spec production nào dùng. Ghi lý do chọn trong phase report.
7. `journal-service.ts`: `group` sort theo nhãn hiển thị; `category`/`description` sort cùng cơ chế với `source`. Sổ chi phí phân trang 50 dòng; nếu tải toàn bộ để sort chữ thì đo số dòng trên dev và ghi lại. Nếu không phù hợp thì giữ sort DB với `nulls: "last"` và ghi giới hạn này vào manifest.
8. Đếm số dòng trên dev cho mỗi danh sách chuyển sang sort trong bộ nhớ và ghi vào coverage manifest (bản dev: items 135, suppliers 50, projects 13).

## Verification

- Unit: `buildOrderBy` có `nulls: "last"`; helper sort-trong-bộ-nhớ cho `an, Ánh, ânh, Bình, DA2, DA10, Dung, Đức, Vũ, Zebra` và cắt trang đúng.
- Trình duyệt dev: `/master-data/suppliers?sort=name:asc` đặt NCC bắt đầu bằng `Đ`/`Á` đúng chỗ; `/du-an?sort=endDate:desc` đặt dự án không có ngày kết thúc ở cuối; đổi trang vẫn liền mạch, không trùng hoặc mất dòng.
- `?sort=constructor:asc` trả trang bình thường.
