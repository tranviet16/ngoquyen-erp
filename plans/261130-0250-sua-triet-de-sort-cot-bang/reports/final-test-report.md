---
title: "Báo cáo kiểm thử cuối: sửa triệt để sort theo cột"
date: 2026-11-30
branch: fix/sua-triet-de-sort-cot-bang
status: passed
---

# Báo cáo kiểm thử cuối

Mọi cổng kiểm đều xanh và cả năm nhóm lỗi A–E đã được kiểm trên trình duyệt với DB bản sao dev. Chưa commit.

## Cổng kiểm

| Kiểm | Kết quả |
|---|---|
| `npx tsc --noEmit -p .` | sạch |
| `npx eslint app components lib test --quiet` | sạch. `npm run lint` toàn repo có lỗi, nhưng tất cả nằm trong các worktree cũ dưới `.claude/worktrees/`, không thuộc thay đổi này. |
| `npx vitest run --project unit` | 194 file, 2008 test pass, 8 skipped |
| `npm run test:integration` (Postgres tạm 127.0.0.1:5435, tmpfs, migrate deploy) | 205/206 pass, 3 skipped. `vat-tu-ncc-chot-ky-linh-hoat` hết thời gian 5 s khi máy đang build song song; chạy lại riêng trên DB mới thì 7/7 pass. Code chốt kỳ không import module nào bị sửa. |
| `next build` (worktree `C:\Users\tranv\ngoquyen-sort-build`, ngoài OneDrive) | pass, 39/39 trang tĩnh. Build ngay trong checkout OneDrive lỗi `EPERM rmdir .next/...` vì OneDrive khóa file, không phải do code. |

## Kiểm trên trình duyệt (127.0.0.1:3003, DB bản sao dev 5434)

| Nhóm | Màn | Kết quả |
|---|---|---|
| A. Ngày trong DataGrid | `/du-an/4/giao-dich`, Ngày giảm dần | PASS: 26/10/2026, 19/10, 16/10, 13/10, 01/10, 30/09… |
| B. Server sort | `/master-data/suppliers?sort=name:asc` qua 3 trang | PASS: 50 dòng duy nhất, khớp collator tiếng Việt (`Đ` sau `C`, `Ô` sau `N`), desc là đảo chính xác; `?sort=constructor:asc` và `__proto__:desc` trả 200 |
| B. Server sort | `/du-an?sort=name:asc`, `/master-data/projects?sort=categories._count:desc` | PASS |
| C. Báo cáo nhóm | `/cong-no-vt/chi-tiet`, Cuối kỳ TT giảm dần | PASS: NCC xếp theo tổng nhóm giảm dần, 30 nhóm đầu đơn điệu; Chủ thể và NCC có header sort |
| D. Không cắt đoạn | `/du-an/4/can-doi-vat-tu` chế độ Lấy hóa đơn, Hóa đơn đã lấy giảm dần | PASS: 139 dòng HM1-VL giảm đơn điệu, ô trống cuối |
| E. Bảng Dự án mới | `/du-an/4/cong-no`, Còn nợ TT giảm dần | PASS: 10 cột sort được, đơn điệu, footer không đổi; header không vỡ bố cục |

G4 (cột Chủ thể ở `/master-data/projects`) được sửa sau bản build dùng để kiểm trình duyệt. Hành vi của nó được chứng minh bằng test đi qua đúng đường parse URL → sort → cắt trang của trang (`lib/table/__tests__/derive-spec.test.ts`); chưa kiểm lại trên trình duyệt.

## Review độc lập

[code-review-full-diff.md](./code-review-full-diff.md): 1 lỗi quan trọng, 4 lỗi nhỏ, đã sửa hết.

1. Cân đối vật tư ngoài chế độ "Thi công vs DT" xếp theo khối vật tư vô hình. Giờ chỉ chế độ có dòng nhãn khối mới coi khối là đơn vị, và khối xếp theo dòng con đứng đầu trên mọi cột không cộng được.
2. Sổ chi phí tải toàn bộ bút toán khi sort cột chữ. Giờ quét các trường sort gọn, rồi chỉ tải đầy đủ các dòng của trang; `pageSize` bị giới hạn 1–200.
3. Bảng vượt dự toán ở Tổng quan giờ sort cả danh sách rồi mới cắt.
4. Bộ so sánh nhận thêm định dạng `HH:mm dd/MM/yyyy` của `formatDateTime`.
5. Dòng Phần I ở DT-TT giờ dùng key theo vị trí nguồn, không đổi khi sort.

## Còn lại

- Danh mục master-data sort chữ trong bộ nhớ, đọc toàn bộ danh mục mỗi lần xem (bản dev: items 135, suppliers 50). Chấp nhận được với kích thước hiện tại; nếu danh mục lên hàng chục nghìn dòng thì cần collation ICU trong DB.
- Release production chưa thuộc phạm vi việc này.
