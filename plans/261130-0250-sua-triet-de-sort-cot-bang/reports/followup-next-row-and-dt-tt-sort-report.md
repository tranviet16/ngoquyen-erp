# Việc tiếp theo phase 6/7: dòng kế theo thứ tự sort và sort màn DT-TT

Ngày 30/11/2026. Nhánh `fix/sua-triet-de-sort-cot-bang`, chưa commit. Không chạy dev server, trình duyệt hay DB.

## 1. HĐ-TT, Enter xuống dòng dưới khi đang sort

- `hd-tt-screen.tsx` giữ trạng thái sort. Màn sort nhóm đang hiện một lần (`shownGroups = sortHdTtGroups(view.groups, sort)`). Cùng mảng đó được dùng để vẽ bảng và để tính dòng dưới khi bấm Enter.
- `hd-tt-screen-table.tsx` không còn giữ state. Props mới là `sort` và `onToggleSort` (bắt buộc), còn `groups` nhận nhóm đã sort.
- Hàm thuần mới `nextEditKey(groups, row, field)` nằm trong `hd-tt-screen-sort.ts`. Nó thay closure `nextKey` cũ: bỏ qua dòng không có `linkId`, và với ô S thì bỏ qua dòng không nhập được S.
  - Sửa thêm một lỗi nhỏ có từ trước. Khi dòng không nằm trong thứ tự (ví dụ ô S bị khóa), code cũ dùng `findIndex(...) + 1 = 0` nên nhảy về dòng đầu bảng. Giờ hàm trả `undefined` và con trỏ đứng yên.
- **Chốt trước khi lưu.** Ô đích được tính đồng bộ ở đầu `commit`, trước `await updateCounterpartySupplier`, từ thứ tự của lần render lúc bấm Enter. Sau khi lưu, nếu dòng vừa sửa đổi chỗ thì con trỏ vẫn tới dòng mà người dùng đã thấy ngay dưới.

## 2. Ánh xạ, "Lưu và sang dòng kế"

- `anh-xa-client.tsx` giữ trạng thái sort. Hai danh sách cùng được sort bằng `sortAnhXaRows`:
  - khóa đang hiện, đưa cho bảng vẽ;
  - `listKeys`, danh sách đã lọc và bỏ `key`, dùng cho `nextOpenKey`.
- `anh-xa-key-table.tsx` export:
  - `anhXaSortColumns(tab, board, liveDtKeys)`: bộ cột sort theo tab, chuyển nguyên từ `useMemo` cũ;
  - `sortAnhXaRows(rows, columns, sort)`.

  Bảng chỉ vẽ và nhận thêm props `sort` / `onToggleSort`. `liveDtKeys` được memo theo `board.dtLines` để memo của bộ cột có tác dụng.
- **Chốt trước khi lưu.** `AliasEditor.save` gọi `onAdvance` của chính lần render lúc bấm lưu. Vì vậy `advanceFrom` đọc `listKeys` theo thứ tự trước lần lưu. Điều này đã ghi trong comment.
- Hành vi giữ nguyên: nếu đang sort theo một cột mà tab mới không có, bảng về thứ tự mặc định.

## 3. DT-TT, sort ba bảng trên màn hình

File mới `components/du-an/dt-hd-tt/dt-tt-screen-sort.ts` gồm cột và hàm thuần. Màn `dt-tt-screen.tsx` dùng `SortableTableHead` với `TH_SORT`, mỗi bảng có trạng thái sort riêng.

| Bảng | Quy tắc |
|---|---|
| Phần I (nhóm vật tư → dòng DT) | `sortGroupedRows`. Cột tiền (Giá trị DT/TT, Chênh, Do KL, Do đơn giá): `by-aggregate`, nhóm đổi chỗ theo tổng nhóm, dòng sort trong nhóm. Vật tư, ĐVT, KL DT/TT, Đơn giá DT/TT: `fixed`, nhóm đứng yên, chỉ sort dòng trong nhóm. |
| Phần II (khối A / B / C) | Khối giữ chỗ ở mọi cột vì dòng "Cộng A/B/C" và "TỔNG A + B" nằm giữa các khối theo mẫu của đội. Đầu mối sort trong khối bằng `stableSemanticSort`. Thực tế chưa chốt (null) xếp cuối ở cả hai chiều. |
| Phần III (cấp chi phí) | `sortGroupedRows` với `groupOrder: "fixed"`. Dòng cộng (T, GT, G, Gxd) và dòng đơn (TN, VAT) là khối riêng nên không bao giờ đổi chỗ. Chỉ VL/NC/MTC đổi chỗ với nhau, và chi phí chung/nhà tạm/KL không xác định đổi chỗ với nhau. |

- Không đổi: dòng nhóm, dòng cộng, dòng tổng, neo `#dm-{id}`, mọi `data-*`, trạng thái mở nhóm (khóa theo `groupCodeId`). `ReportTable` và bản in không sort; snapshot bản in pass mà không chạy `-u`.

## Kiểm tra

- Test mới:
  - `test/unit/dt-hd-tt-sorted-navigation.test.ts` (11 test):
    - HĐ-TT: Enter đi theo thứ tự bảng vẽ ra (đọc từ markup), sort tiền và sort chữ, ô S, dòng ngoài thứ tự, ca "dòng đổi chỗ sau khi lưu";
    - Ánh xạ: khóa kế theo sort, khớp thứ tự nút trong markup, bỏ khóa không mở được, cột bị ẩn, ca trạng thái đổi sau khi lưu.
  - `test/unit/dt-tt-screen-sort.test.ts` (15 test): quy tắc từng phần, ô trống xếp cuối, tổng không đổi, nhóm rỗng không bị mất, 21 đầu cột sort ở màn, bản in không có nút sort.
- Test cũ đã sửa:
  - `hd-tt-screen-table.test.ts` và `dt-hd-tt-screen-sort.test.ts`: truyền thêm `sort` và `onToggleSort`. Thêm 1 test vẽ bảng ở trạng thái đã sort.
  - 2 assertion về `title` công thức đã fail sẵn trước lượt này. Nguyên nhân là `SortableTableHead` dùng chung đã chuyển `title` từ `<th>` lên nút. Assertion mới kiểm `title` trên nút, dạng "công thức\nThứ tự mặc định".
- `npx vitest run --project unit` cho các test của module (rg `dt-hd|hd-tt|anh-xa|dt-tt`, bỏ integration) cộng 2 file mới: 37 file pass, 1 skip (`real-file.smoke`, skip từ trước); 477 test pass.
- Toàn bộ `npx vitest run --project unit`: 194 file pass, 1 skip; 2004 test pass.
- `npx tsc --noEmit -p .`: exit 0. `npx eslint` trên 7 file nguồn và 4 file test: sạch.

## Cần lưu ý

1. **Phần I, cột KL và đơn giá giữ nhóm đứng yên.** Quy tắc của chủ đầu tư nói "cột tiền/số xếp nhóm theo tổng". Ở đây tôi chọn `fixed`, giống cách phase 7 xử lý cột tỷ lệ L ở HĐ-TT, vì hai lý do:
   - cộng đơn giá không có nghĩa;
   - KL trong một nhóm có thể khác ĐVT (dòng "↳ chỉ gán tới nhóm"), và dòng nhóm cũng không hiện tổng KL.

   Nếu chủ đầu tư muốn theo tổng thì chỉ cần đổi 4 giá trị `groupOrder` trong `PHAN_I_COLUMNS`.
2. **Tác dụng của sort ở Phần III bị giới hạn có chủ ý.** Bảng chỉ có 2 khối chi tiết, mỗi khối 3 dòng; các dòng còn lại đứng yên để giữ chuỗi cộng T → G → Gxd.
3. Đoạn gom lại nhóm sau `sortGroupedRows` bị lặp giữa `sortHdTtGroups` và `sortPhanIGroups`, khoảng 10 dòng. Chỗ hợp lý để gom là `lib/table/group-sort.ts`, nhưng đó là file dùng chung nên lượt này không sửa.
4. Chưa kiểm trên trình duyệt:
   - Enter khi đang sort ở HĐ-TT, kể cả lúc dòng vừa lưu đổi chỗ;
   - "Lưu và sang dòng kế" khi đang sort;
   - sort ba bảng DT-TT với nhóm Phần I đang mở.
