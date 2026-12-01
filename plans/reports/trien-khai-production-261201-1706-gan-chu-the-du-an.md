# Triển khai "Gán Chủ thể trong form dự án" lên production — 01/12/2026

Kết quả: từ 17:07 (giờ Bangkok), production trên VIETPC chạy `ngoquyen-erp-vietpc:ff3faa4`, tức merge của PR #50. Đợt này không có migration và không đổi trạng thái module. Dữ liệu trước và sau triển khai giống hệt nhau.

Người dùng yêu cầu "Commit, mở PR rồi phát hành production" và chọn merge PR #50 rồi phát hành `main` (01/12). PR #50 được auto-merge sau khi CI xanh.

Repo công khai, nên báo cáo này chỉ ghi mã băm và số dòng. Không ghi số tiền, tên hay giá trị biến môi trường.

## Phạm vi

`2d97495..ff3faa4` gồm:

- PR #45: chỉ docs/plans.
- PR #47, #48, #49: sửa audit, gồm ghi before-image cho bản ghi khoá theo trường unique bất kỳ, audit cho model không có cột `id`, và cho lưới tiến độ nộp tiền cùng thao tác xoá dòng ở Sản lượng – Doanh thu ghi từng dòng qua audit. Có sửa `lib/prisma.ts`. Ba PR này đã merge vào `main` trước đợt này nhưng chưa lên production; người dùng đồng ý phát hành cùng.
- PR #50: ô Chủ thể trong form dự án (Thêm, Sửa, Sửa thông tin, Tạo nhanh), bắt buộc khi tạo; sửa Chủ thể qua cùng guard với ô sửa nhanh.

Không đụng `prisma/schema.prisma`, `prisma/migrations`, `docker/` hay package.

## Kiểm tra trước triển khai

Các truy vấn chạy với `default_transaction_read_only = on`, bằng `psql` trong container CSDL.

| Kiểm tra | Kết quả |
|---|---|
| Container | `ngoquyen-erp-vietpc:2d97495`; `/api/health` trả `{"status":"ok","db":"ok"}` |
| Migration | Repo ở `ff3faa4` có 63, đã áp 63, không có bản lỗi hay rollback. Không cần `migrate deploy`. |
| CI PR #50 | Xanh trước khi auto-merge |
| Kiểm trên bản sao dev (5434, cổng 3003) | Thêm dự án bắt buộc Chủ thể; Sửa điền sẵn và gán được; đổi Chủ thể công trình đã có dữ liệu bị chặn; tạo nhanh từ phiếu Vật tư ngày có Chủ thể. Dự án thử đã xoá mềm. |

## Các bước

1. **Backup.** Tệp `C:\Users\tranv\ngoquyen-prod-backups\erp-prod-20261201-1655.dump`, tạo bằng `scripts/backup-erp-vietpc.ps1`.
   - Kích thước 7.273.304 byte.
   - `pg_restore -l` đọc được (script kiểm trước khi chép ra).
   - SHA-256 bắt đầu bằng `6CD6518D37F8FF84`; tệp `.sha256` nằm cạnh bản dump.
2. **Dấu vân tay chỉ-đọc.** Số dòng và md5 của `ledger_transactions`, `ledger_opening_balances`, `project_transactions`, `supplier_delivery_daily`, `projects`, `module_availability`, cùng số migration.
3. **Build** từ worktree sạch ngoài OneDrive `C:\Users\tranv\ngoquyen-prod-build`, detached ở `b92ba87` (commit của PR #50) trong lúc CI chạy, image `6ab0143a7fc3`. Sau khi PR merge, cây của `ff3faa4` trùng hoàn toàn cây của `b92ba87` (`95bef1b…`), nên image được gắn thêm tag `ff3faa4` và worktree build chuyển sang `ff3faa4`.
4. **Thay container** bằng `docker compose -p ngoquyen-prod … up -d --no-build` với `RELEASE_TAG=ff3faa4`. Người dùng cho phép dùng tệp env production hai lần (build và up); không giá trị nào bị in ra.

## Kiểm tra sau triển khai

| Kiểm tra | Kết quả |
|---|---|
| Container | `ngoquyen-erp-vietpc:ff3faa4`, đang chạy, 0 lần khởi động lại |
| Mount và cổng | `/data/uploads` vẫn bind ra thư mục uploads production; cổng `127.0.0.1:3001` |
| `/api/health` | `{"status":"ok","db":"ok"}` |
| `/login` | 200, cả trên loopback lẫn `http://vietpc:3001` |
| `/master-data/projects`, `/du-an`, `/vat-tu-ncc/74/ngay` khi chưa đăng nhập | 307 (chuyển về trang đăng nhập) |
| Dấu vân tay sau so với trước | Giống hệt: 63/0 migration; 1160, 31, 397, 647, 16, 18 dòng; md5 trùng từng bảng |
| Log app từ lúc khởi động | Không có dòng lỗi |

Chưa kiểm form trên production khi đã đăng nhập.

## Việc còn lại cho người dùng

Production có 3 công trình đang dùng mà chưa gán Chủ thể. Phiếu vật tư của chúng sẽ báo "Công trình chưa gán Chủ thể" khi cần ghi sổ. Admin gán ở **Dữ liệu nền tảng > Dự án**, nút **Sửa** (ô Chủ thể) hoặc nhấn đúp ô "Chưa gán" màu hổ phách.

## Rollback (chưa cần dùng)

- **App:** chạy từ worktree build `docker compose -p ngoquyen-prod -f docker/docker-compose.erp-vietpc.yml up -d --no-build` với `RELEASE_TAG=2d97495`. Image `2d97495` vẫn được giữ.
- **CSDL:** không cần khôi phục, vì đợt này không đổi schema hay dữ liệu. Bản dump ở bước 1 chỉ để dự phòng.
