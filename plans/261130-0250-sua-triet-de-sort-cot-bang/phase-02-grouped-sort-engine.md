---
phase: 2
title: "Engine sort nhóm theo bucket"
status: completed
priority: P1
effort: "5h"
dependencies: [1]
---

# Phase 2: Engine sort nhóm theo bucket

## Goal

Một hàm thuần sort dòng theo nhóm (nhiều cấp), gom theo bucket thay vì đoạn liền nhau, và áp quyết định 30/11: cột số xếp lại nhóm theo tổng nhóm, cột chữ giữ nhóm đứng yên, bảng có cờ cố định nhóm thì không bao giờ di chuyển nhóm.

## Bằng chứng

Audit C5: `use-grouped-sortable-rows.ts:23-31` cắt bucket mỗi khi `groupKey` đổi, nên khóa `[A,B,A]` giá trị `[9,1,1]` asc trả `[9,1,1]`. `lib/table/group-sort.ts` đúng hình dạng nhưng không component nào dùng. Mẫu nhóm di chuyển đang chạy đúng: `app/(app)/cong-no-vt/tong-hop-cong-trinh/project-debt-pivot-table.tsx:49-55`.

## Files

- Modify: `lib/table/group-sort.ts` (hàm thuần mới, thay `stableSortWithinGroups`)
- Modify: `components/grouped-table/use-grouped-sortable-rows.ts`
- Modify: `lib/table/__tests__/group-sort.test.ts`

## Thiết kế

```ts
sortGroupedRows<T>(rows, {
  groupPath: (row) => string[],          // 1..n cấp, ví dụ [entityId, partyId]
  column: { accessor, kind },
  mode: SortMode,
  groupOrder: GroupOrder | GroupOrder[],  // "by-aggregate" | "fixed"; mảng = theo từng cấp; mặc định "by-aggregate"
}): T[]
```

<!-- Updated: Validation Session 1 - groupOrder theo từng cấp; cột nhãn nhóm sort nhóm theo tên -->
- `groupOrder` có thể khai báo theo từng cấp, ví dụ Cân đối vật tư `["fixed", "by-aggregate"]`: hạng mục đứng yên, khối nhóm vật tư và dòng lẻ trong hạng mục được xếp như một đơn vị.
- Cột nhãn nhóm: cột có `groupLevel: n` sort các nhóm anh em ở cấp `n` theo giá trị nhãn (chữ, collator tiếng Việt), không phụ thuộc `groupOrder`, và giữ nguyên thứ tự dòng bên trong. Dùng cho cột Chủ thể và NCC ở Chi tiết công nợ.

- Gom bucket theo từng cấp, giữ thứ tự xuất hiện đầu tiên. Không bao giờ tách một nhóm thành nhiều đoạn.
- `mode === "default"`: trả đúng thứ tự nguồn.
- Kind `number`/`currency` và `groupOrder === "by-aggregate"`: ở mỗi cấp, xếp các nhóm anh em theo tổng accessor của toàn bộ dòng lá trong nhóm. Dòng không hợp lệ hoặc trống không cộng vào tổng. Nhóm có tổng bằng nhau giữ thứ tự nguồn.
- Kind `text`/`date`/`boolean`, hoặc `groupOrder === "fixed"`: nhóm giữ thứ tự nguồn, chỉ dòng lá được sort trong nhóm cha gần nhất.
- Dòng lá trong mỗi nhóm cấp cuối luôn sort bằng `stableSemanticSort`.
- Hook `useGroupedSortableRows(rows, columns, groupPath, options?)` giữ API trả `{ sort, sortedRows, toggleSort }`. `groupKey` dạng chuỗi cũ vẫn nhận được (coi là 1 cấp) để không phải sửa mọi điểm gọi cùng lúc.
- Cột tổng nhóm do bảng hiển thị (subtotal) không phải do engine tính. Engine chỉ dùng tổng để xếp thứ tự, và phase 5 kiểm số đó khớp số subtotal đang hiển thị.

## Tests Before

1. Khóa xen kẽ `[A,B,A]` → hai dòng A được so với nhau và nằm cạnh nhau.
2. Hai cấp (chủ thể → NCC): cột tiền asc xếp NCC trong mỗi chủ thể theo tổng, xếp chủ thể theo tổng, xếp dòng lá trong NCC.
3. Cột chữ: thứ tự nhóm không đổi ở mọi cấp, dòng lá đã sort.
4. `groupOrder: "fixed"` với cột tiền: nhóm không đổi. `["fixed", "by-aggregate"]`: cấp 1 đứng yên, cấp 2 xếp theo tổng.
5. Cột `groupLevel: 1` kind `text`: nhóm cấp 1 xếp theo tên ở cả hai chiều, dòng bên trong giữ thứ tự nguồn.
6. `default` trả đúng mảng nguồn. Input không bị mutate.

## Verification

- `npx vitest run --project unit lib/table` pass.
- `npx tsc --noEmit` sạch. Các điểm gọi hiện có vẫn biên dịch được nhờ `groupKey` chuỗi.
