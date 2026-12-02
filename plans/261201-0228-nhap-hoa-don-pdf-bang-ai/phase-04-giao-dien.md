---
phase: 4
title: "Giao diện"
status: in-progress
priority: P1
effort: "7h"
dependencies: [3]
---

# Phase 4: Giao diện

## Goal

Người duyệt có thể:
- tải một hoặc nhiều PDF lên và theo dõi trạng thái đọc;
- mở từng hóa đơn ở tab mới, đặt cạnh PDF gốc để duyệt;
- sửa nhanh chỗ AI đọc sai, gõ lại tổng thanh toán, xác nhận loại hóa đơn;
- ghi vào sổ hoặc hoàn tác.

Trong Sổ hóa đơn, mỗi dòng ghi từ PDF có link về PDF gốc.

## Context

- **Sổ hóa đơn hiện có:**
  - `app/(app)/du-an/[id]/dt-hd-tt/hoa-don/page.tsx`
  - `hoa-don-client.tsx`: 191 dòng; nút thêm ở `:177`; cột ở `:118-133`; `vndFormatter` import ở `:20`
  - `hoa-don-add-form.tsx`: `Input`, `DateInput`, `SearchableSelect` ở `:13-15`
- **Không nhúng PDF vào trang.** App gửi `X-Frame-Options: DENY` cho mọi trang (`next.config.ts:16`), nên PDF luôn mở ở tab mới.
- <!-- Red Team #13 --> **Server action chạy lần lượt cho mỗi client.** Next 16 xử lý server action của một client theo thứ tự (`node_modules/next/dist/docs/01-app/02-guides/server-actions.md:28`). Vì vậy trang duyệt mở ở **tab mới**, để thao tác duyệt không phải xếp hàng sau lần đọc AI ở tab upload.
- **Quy tắc cho mọi trang công trình:** gọi `await requireModuleAccess("du-an", { … scope: { kind: "project", projectId } })` trước khi tải dữ liệu, và có tên trong `PROJECT_PAGE_FILES` (`test/unit/module-release-entrypoints.test.ts:42-67`).
- **Thanh menu con** giữ mục "hoa-don" sáng nhờ `useSelectedLayoutSegment` (`components/du-an/dt-hd-tt/dt-hd-tt-sub-nav.tsx:92`). Với route lồng nhau trên Next 16 điều này `[UNVERIFIED]`; cần kiểm trên trình duyệt.

## Files to Create / Modify

**Sửa trang Sổ hóa đơn**
- `hoa-don/page.tsx`: thêm số PDF đang chờ duyệt và cờ "đã cấu hình AI".
- `hoa-don-client.tsx`:
  - link "Nhập từ PDF (n chờ duyệt)" cạnh form thêm dòng, chỉ hiện khi `canCreate`;
  - cột "Nguồn" hiện `PDF #<id>`, link tới trang duyệt, cho các dòng có `sourcePdfId`.

**Trang danh sách và upload**
- `hoa-don/nhap-pdf/page.tsx`: danh sách PDF.
  - Cột: Tệp, Trạng thái (Chờ đọc / Đang đọc / Lỗi đọc / Chờ duyệt / Đã ghi / Đã bỏ), Ngày, Lượt đọc đã dùng.
  - Hành động: "Đọc" hoặc "Đọc lại" (ẩn khi đã hết lượt), "Duyệt" (mở tab mới), "Bỏ" (cũng áp cho dòng kẹt quá 10 phút).
  - Mặc định lọc "Còn chờ".
- `hoa-don/nhap-pdf/upload-panel.tsx`:
  - chọn nhiều tệp, tải lên và đọc **lần lượt** từng tệp;
  - hiện trạng thái từng tệp;
  - nhắc "Đừng rời trang khi còn tệp đang đọc; tệp đã tải lên vẫn đọc lại được từ danh sách";
  - tắt kèm câu báo khi chưa cấu hình AI, hoặc khi kiểm công trình ở chế độ chỉ đọc bị trượt.

**Trang duyệt**
- `hoa-don/nhap-pdf/[pdfId]/page.tsx`: trang duyệt.
- `hoa-don/nhap-pdf/[pdfId]/invoice-pdf-review.tsx`, phần đầu trang:
  - NCC: khóa khi khớp duy nhất theo MST; chỉ admin đổi được.
  - MST, ký hiệu, số, ngày.
  - <!-- Red Team #7 --> **Loại hóa đơn:** ô chọn gốc / điều chỉnh tăng / điều chỉnh giảm / thay thế, điền sẵn theo AI, hiện cạnh **nguyên văn dòng tiêu đề** (`titleText`).
  - Hóa đơn được tham chiếu.
  - <!-- Red Team #6 --> Ô **"Gõ lại Tổng thanh toán trên PDF"**.
  - Ô "Lưu MST này vào NCC": chỉ admin thấy.
  - Nút: "Mở PDF" (tab mới), "Ghi vào sổ", "Bỏ PDF này", "Hoàn tác" (chỉ khi có quyền `edit`).
- `hoa-don/nhap-pdf/[pdfId]/invoice-pdf-review-lines.tsx`: lưới dòng sửa được ngay, thêm và xóa dòng. Ô nào khác giá trị AI thì được đánh dấu. SL và đơn giá luôn hiện cạnh thành tiền.
- `hoa-don/nhap-pdf/[pdfId]/invoice-pdf-check-panel.tsx`:
  - nhóm Chặn / Cần xác nhận / Cảnh báo; mỗi mục ghi số tiền chênh;
  - ô tick cho từng mục cần xác nhận, gồm K18 (sửa tổng in, hiện cả giá trị cũ và mới) và K19 (lần ghi PDF đầu tiên ở công trình);
  - link tới sổ đã lọc theo NCC và số HĐ, qua `hoaDonQuery` (`lib/du-an/dt-hd-tt/screen-links.ts:106`).

**Test**
- `test/unit/module-release-entrypoints.test.ts`: thêm 2 trang mới vào `PROJECT_PAGE_FILES`.

## Tasks & Steps

1. Làm trang danh sách và panel upload. Panel gọi `uploadInvoicePdf` rồi `extractInvoicePdf` lần lượt cho từng tệp.
2. Làm trang duyệt.
   - Server dựng bản nháp và dữ liệu DB.
   - Client giữ bản đang sửa trong state và chạy lại các phép kiểm thuần mỗi lần sửa. Phép kiểm `invoiceLineSchema` chỉ chạy ở server.
   - Cảnh báo khi rời trang mà chưa ghi, vì bản đang sửa chỉ nằm trong trình duyệt.
3. "Ghi vào sổ" gửi phần đầu, các dòng (không có `projectId`/`supplierId`), loại hóa đơn, tổng thanh toán gõ lại và các mã xác nhận.
   - Server trả lỗi thì hiện ngay trong panel kiểm.
   - Ghi xong thì dẫn về sổ, lọc theo số HĐ.
4. Thêm cột "Nguồn" và link vào Sổ hóa đơn. Cập nhật snapshot nếu hình dạng dòng thay đổi.
5. Mỗi file dưới 200 dòng. Mọi chữ trên giao diện bằng tiếng Việt.

## Verification

- `npx tsc --noEmit`, `npm run lint`, `npm test`. Gồm cả unit test cho reducer state phía client, nếu tách reducer ra riêng.
- Build: `next build` trong một worktree **ngoài OneDrive**, chạy ở cổng 3003 với bản sao dev ở 5434.
- Thử bằng tay với một khóa AI dev:
  - một PDF dạng số;
  - một PDF nhiều thuế suất;
  - một hóa đơn điều chỉnh;
  - một PDF có NCC chưa có MST;
  - một lô 5 tệp: trong lúc lô đang đọc, mở trang duyệt ở tab khác để kiểm nó không bị treo;
  - ghi, hoàn tác ngay, rồi ghi lại.
- Ghi kết quả vào `reports/`, chỉ bằng số đếm; không ghi tên NCC, số HĐ hay số tiền.

## Risk Assessment

- **Người duyệt tin dấu xanh khi AI đọc sai mà các số vẫn khớp nhau.** Vừa × vừa. Giảm thiểu: gõ lại tổng thanh toán; SL và đơn giá hiện cạnh thành tiền; cảnh báo `uncertain` nổi bật; tick K16 luôn bắt buộc.
- **Mất bản đang sửa khi tải lại trang.** Vừa × thấp. Có cảnh báo khi rời trang. Kết quả AI gốc vẫn còn, nên dựng lại được bản nháp.
- **Rollback:** gỡ link "Nhập từ PDF".
