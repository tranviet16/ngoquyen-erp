# Triển khai "Sửa triệt để sort theo cột" lên production — 30/11/2026

Kết quả: từ 15:37 (giờ Bangkok), production trên VIETPC chạy `ngoquyen-erp-vietpc:2d97495`, tức merge của PR #44. Đợt này không có migration và không đổi trạng thái module. Dữ liệu trước và sau triển khai giống hệt nhau.

Người dùng chọn "Release đi" (30/11), sau khi PR #44 đã merge vào `main` với CI xanh.

Repo công khai, nên báo cáo này chỉ ghi mã băm và số dòng. Không ghi số tiền, tên hay giá trị biến môi trường.

## Phạm vi

`ad3583f..2d97495` gồm PR #43 (chỉ docs/plans) và PR #44 (sort theo cột).

Thay đổi chỉ nằm ở `app/`, `components/`, `lib/`, `test/`, `docs/` và `plans/`. Không đụng `prisma/`, `docker/`, `scripts/` hay package.

## Kiểm tra trước triển khai

Các truy vấn chạy với `default_transaction_read_only = on`, bằng `psql` trong container CSDL.

| Kiểm tra | Kết quả |
|---|---|
| Container | `ngoquyen-erp-vietpc:ad3583f`; `/api/health` trả `{"status":"ok","db":"ok"}` |
| Migration | Repo ở `2d97495` có 63, đã áp 63, không có bản lỗi hay rollback. Không cần `migrate deploy`. |

## Các bước

1. **Backup.** Tệp `C:\Users\tranv\ngoquyen-prod-backups\erp-prod-20261130-1522.dump`, tạo bằng `scripts/backup-erp-vietpc.ps1`.
   - Kích thước 7.250.091 byte.
   - `pg_restore -l` đọc được, có 108 mục dữ liệu bảng.
   - SHA-256 bắt đầu bằng `83599A56921DE6C7`; tệp `.sha256` nằm cạnh bản dump.
2. **Dấu vân tay chỉ-đọc.** Lấy số dòng và md5 của `ledger_transactions`, `ledger_opening_balances`, `project_transactions`, `supplier_delivery_daily`, `module_availability`, cùng số migration.
3. **Build** `ngoquyen-erp-vietpc:2d97495` (image `35325a3cca7c`) từ worktree sạch ngoài OneDrive: `C:\Users\tranv\ngoquyen-prod-build`, detached ở `2d97495`.
4. **Thay container** bằng `docker compose -p ngoquyen-prod … up -d --no-build` với `RELEASE_TAG=2d97495`. Lệnh này nằm cùng lệnh với bước 3 và chỉ chạy khi build thành công. Người dùng cho phép đọc tệp env production một lần; không giá trị nào bị in ra.

## Kiểm tra sau triển khai

| Kiểm tra | Kết quả |
|---|---|
| Container | `ngoquyen-erp-vietpc:2d97495`, đang chạy, 0 lần khởi động lại |
| Mount và cổng | `/data/uploads` vẫn bind ra thư mục uploads production; cổng `127.0.0.1:3001` |
| `/api/health` | `{"status":"ok","db":"ok"}` |
| `/login` | 200, cả trên loopback lẫn `http://vietpc:3001` qua tailnet |
| `/du-an/4/can-doi-vat-tu`, `/master-data/projects`, `/cong-no-vt/chi-tiet` khi chưa đăng nhập | 307 (chuyển về trang đăng nhập) |
| Dấu vân tay sau so với trước | Giống hệt: 63/0 migration; 1040, 31, 397, 545, 18 dòng; md5 trùng từng bảng |
| Log app từ lúc khởi động | Không có dòng lỗi |

Chưa kiểm sort trên production khi đã đăng nhập. Hành vi sort đã được kiểm trên bản sao dev cho cả năm nhóm lỗi A–E (xem [final-test-report.md](./final-test-report.md)).

## Rollback (chưa cần dùng)

- **App:** chạy từ worktree build `docker compose -p ngoquyen-prod -f docker/docker-compose.erp-vietpc.yml up -d --no-build` với `RELEASE_TAG=ad3583f`. Image `ad3583f` vẫn được giữ.
- **CSDL:** không cần khôi phục, vì đợt này không đổi schema hay dữ liệu. Bản dump ở bước 1 chỉ để dự phòng.
