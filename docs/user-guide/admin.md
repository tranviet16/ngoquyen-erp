# Hướng Dẫn Sử Dụng — Admin

**Vai trò:** Admin  
**Thời gian đọc ước tính:** 12–15 phút  
**Phiên bản:** 1.0

---

## 1. Tổng Quan Hệ Thống

Hệ thống ERP Ngô Quý Yên quản lý toàn bộ hoạt động xây dựng: dự án, vật tư, nhân công, tài chính. Admin có quyền cao nhất — có thể tạo/sửa/xóa mọi dữ liệu và quản lý người dùng.

**Các module chính:**
- **Danh Mục (Master Data):** Đơn vị, nhà cung cấp, nhà thầu, hạng mục, dự án
- **Dự Án:** Hợp đồng, dự toán, tiến độ, nghiệm thu, phát sinh, giao dịch
- **Vật Tư NCC:** Giao nhận vật tư theo ngày/tháng, đối chiếu
- **Công Nợ:** Vật tư và nhân công — sổ cái, báo cáo tháng
- **SL/DT:** Chỉ tiêu, tiến độ nộp tiền, báo cáo doanh thu
- **Tài Chính:** Khoản vay, nhật ký, phân loại chi phí, phải thu/trả
- **Admin > Import:** Nhập dữ liệu từ file Excel lịch sử

---

## 2. Đăng Nhập

1. Mở trình duyệt, truy cập `https://erp.ngoquyyen.vn`
2. Nhập email và mật khẩu
3. Click **Đăng nhập**

![Màn hình đăng nhập](../screenshots/login.png)

> Nếu quên mật khẩu, liên hệ Admin để đặt lại.

---

## 3. Quản Lý Người Dùng

Admin quản lý tài khoản người dùng qua trang quản trị.

### 3.1 Tạo người dùng mới

1. (Hiện tại dùng script seed hoặc cơ sở dữ liệu — chức năng UI quản lý user sẽ bổ sung Phase 2)
2. Chạy lệnh: `npm run db:seed` hoặc `tsx scripts/seed-admin.ts`

### 3.2 Các vai trò trong hệ thống

| Vai trò | Mô tả | Quyền |
|---------|-------|-------|
| `admin` | Quản trị viên | Toàn quyền |
| `ketoan` | Kế toán | Đọc + ghi tài chính, công nợ |
| `canbo_vt` | Cán bộ vật tư | Đọc + ghi vật tư NCC |
| `chihuy_ct` | Chỉ huy công trường | Đọc + ghi tiến độ, nghiệm thu |
| `viewer` | Xem báo cáo | Chỉ đọc |

---

## 4. Danh Mục (Master Data)

### 4.1 Đơn Vị (Entities)

1. Menu trái → **Danh Mục > Đơn Vị**
2. Click **Thêm** → nhập tên, mã số thuế, địa chỉ → **Lưu**
3. Click icon bút chì để sửa
4. Click icon thùng rác để xóa (xóa mềm)

![Danh sách đơn vị](../screenshots/master-entities.png)

### 4.2 Nhà Cung Cấp (Suppliers)

1. Menu → **Danh Mục > Nhà Cung Cấp**
2. Thêm/sửa/xóa tương tự Đơn Vị
3. Nhà cung cấp được liên kết với giao nhận vật tư và công nợ
4. **Loại** (Vật tư / Nhân công): chọn trong form Thêm / Sửa, hoặc bấm ô cột **Loại** trên lưới để đổi ngay. NCC mới, kể cả NCC tạo nhanh tại ô chọn ở màn khác, mặc định là **Vật tư**. Cột Loại lọc được như các cột khác.
   - Loại chỉ là nhãn phân loại. Đổi loại **không dời dòng sổ nào**: công nợ của NCC loại nhân công vẫn nằm ở sổ công nợ vật tư, cùng kỳ đối chiếu đã ký, khoá kỳ và mốc chuyển đổi. Tổng công nợ "Tất cả" không đổi khi đổi loại.
   - Loại dùng để lọc báo cáo công nợ vật tư (bộ lọc **Loại NCC**) và để gợi ý NCC trong đợt thanh toán (dòng Vật tư gợi ý NCC loại vật tư, dòng Nhân công gợi ý NCC loại nhân công).
   - Chỉ admin đổi được loại; mỗi lần đổi có dòng trong Audit Log.
   - Danh mục **Nhà Thầu** (tổ đội) và module Công Nợ Nhân Công không đổi.

### 4.3 Nhà Thầu (Contractors)

1. Menu → **Danh Mục > Nhà Thầu**
2. Thêm nhà thầu với tên + mã số thuế
3. Nhà thầu được liên kết với hợp đồng và công nợ nhân công

### 4.4 Hạng Mục (Items)

1. Menu → **Danh Mục > Hạng Mục**
2. Thêm vật tư/hạng mục với tên + đơn vị tính (m3, tấn, bao, cái...)

### 4.5 Dự Án (Projects)

1. Menu → **Dữ liệu nền tảng > Dự Án** (`/master-data/projects`)
2. Click **Thêm dự án** → nhập mã dự án, tên, chọn **Chủ thể** (bắt buộc), đơn vị chủ đầu tư → **Lưu**
3. Click vào dự án để xem chi tiết (hợp đồng, dự toán, tiến độ...)
4. Đổi thông tin dự án:
   - **Sửa nhanh trong bảng**: **nhấn đúp** vào ô **Mã DA**, **Tên dự án**, **Trạng thái** (cả ở trang `/du-an`) hoặc **Chủ thể**, sửa rồi Enter. Bấm một lần vào dòng là mở trang chi tiết.
   - **Nút Sửa** ở cuối dòng (ở trang `/du-an` và trong trang dự án là **Sửa thông tin**): mở form đầy đủ (mã, tên, chủ đầu tư, Chủ thể, giá trị hợp đồng, ngày khởi công/hoàn thành, trạng thái). Form điền sẵn số liệu hiện có, chỉ đổi ô bạn sửa.
   - Mã dự án không được trùng với dự án đang dùng khác; màn hình báo dự án đang giữ mã đó.
   - Mọi công nợ, phiếu, đối chiếu gắn với dự án theo mã số nội bộ, nên đổi tên hay mã thì các trang khác hiện tên mới ngay. Riêng bảng đối chiếu **đã ký** giữ tên lúc ký.
   - Nếu sau khi đổi tên/mã mà chạy lại các adapter import cũ (dự án xây dựng, bảng cân đối vật tư, công nợ nhân công…), adapter tìm dự án theo tên/mã cũ và có thể tạo trùng dự án. Import chuyển đổi vật tư dùng bảng ánh xạ nên không bị.
5. **Chủ thể** (cột trong bảng, hoặc ô Chủ thể trong form Thêm / Sửa): Chủ thể sở hữu công trình. Mọi công nợ vật tư của công trình (phiếu, sổ, số dư, dòng vật tư của đợt thanh toán) ghi theo Chủ thể này.
   - Dự án mới (nút **Thêm dự án** hoặc **+ Tạo mới…**) bắt buộc chọn Chủ thể.
   - Công trình chưa gán Chủ thể hiện chữ **Chưa gán** màu hổ phách; khi đó không ghi được công nợ vật tư, và import chuyển đổi báo lỗi chặn. Gán ở ô Chủ thể của form **Sửa** hoặc nhấn đúp vào ô trong bảng.
   - Gán lần đầu (từ trống) được, trừ khi công trình đã có dòng sổ / số dư vật tư mang Chủ thể khác; màn hình báo lý do.
   - Khi công trình đã có sổ, phiếu, số dư hoặc kỳ vật tư thì **không đổi sang Chủ thể khác hay bỏ gán được**; màn hình báo lý do.

### 4.6 Tạo danh mục ngay trong ô chọn

Khi nhập liệu mà chưa có NCC, đội thi công, chủ thể, vật tư hay dự án cần chọn, admin tạo luôn tại ô chọn, không phải sang trang Danh mục.

1. Mở ô chọn, chọn dòng cuối **+ Tạo mới…** (hoặc **+ Tạo công trình mới…**).
2. Điền form như ở trang Danh mục (vật tư cần mã, tên, đơn vị, loại; dự án cần mã, tên, Chủ thể) → **Lưu**.
3. Bản ghi mới được chọn ngay vào ô đó. Ở lưới, dòng được lưu với lựa chọn mới như khi chọn bình thường. Bấm đóng hộp thoại thì ô giữ nguyên.

Có ở:
- Lưới **Nhập liệu** và **Số dư ban đầu** của công nợ vật tư / nhân công (cột Chủ thể, NCC hoặc Đội thi công, Dự án, Hạng mục), và ô **Công trình cho dòng mới**.
- Form phiếu **Vật tư ngày** (Công trình, Vật tư), ô Vật tư ở **Báo giá**.
- Thanh chọn **NCC × Công trình**, ô **Nhập phiếu cho NCC khác** ở trang công trình.
- Cột **Chủ thể** ở trang Dự án.

Quy tắc:
- Chỉ **admin** thấy dòng **+ Tạo mới…**; người dùng khác chọn như cũ.
- **Tên gần trùng** (không phân biệt hoa thường, dấu, khoảng trắng thừa) với bản ghi đã có: hệ thống hỏi trước. Bấm **Dùng bản ghi này** để chọn bản ghi cũ, hoặc **Vẫn tạo mới** để tạo thêm.
- **Mã vật tư / mã dự án trùng** với bản ghi đang dùng: không tạo được, màn hình báo bản ghi đang giữ mã.
- Màn hình **thanh toán** (đợt thanh toán, tab Thanh toán của NCC) không có dòng này: chúng chỉ trả cho công nợ đã có.
- Hai bản ghi cùng tên làm các adapter import cũ (tìm theo tên) khó khớp — khi được hỏi trùng tên, nên dùng bản ghi cũ trừ khi chắc đó là đối tác khác.

---

## 5. Import Dữ Liệu Lịch Sử

### 5.1 Quy trình import

1. Menu → **Quản trị > Nhập dữ liệu** (`/admin/import`)
2. Chọn **Adapter (loại file)**
3. Chọn **File Excel (.xlsx)**, hoặc **Thư mục nguồn (.xlsx, .csv)** với adapter nhận cả thư mục. Với thư mục:
   - chỉ nhận `.xlsx` và `.csv`, tối đa 200 file và 20 MB;
   - file ẩn, file tạm `~$…` và file đuôi khác bị bỏ qua và được liệt kê.
4. Click **Tải lên và phân tích**. Hệ thống tạo một run ở trạng thái `preview`, lưu nguồn đã tải lên và mở trang run (`/admin/import/<id>`).
5. Ở trang run, panel **Duyệt** hiện:
   - "Phiên bản xem trước: vN";
   - lỗi chặn, xác nhận còn thiếu;
   - file trong gói và file bị bỏ qua.

   Adapter có màn duyệt riêng thì hiện thêm ở dưới. Sửa ánh xạ hoặc xác nhận xong thì bấm **Lưu & tính lại**; phiên bản tăng.
6. Khi hết lỗi chặn và đủ xác nhận → **Ghi dữ liệu**. Hệ thống ghi đúng phiên bản đang xem, từ nguồn đã lưu, trong một giao dịch. Run chuyển `committed`. Bấm Ghi lần hai không làm gì thêm.
7. **Hoàn tác** (danh sách `/admin/import`): xoá dữ liệu của run. Run chuyển `rolled_back` và được giữ làm dấu vết. Hoàn tác bị từ chối khi đã có dữ liệu ERP mới phụ thuộc run, ví dụ kỳ đã ký, bút toán điều chỉnh mới, hoặc chốt kỳ trên phiếu của run.
8. Xoá run: chỉ run `preview` hoặc `failed` không còn dữ liệu.

![Import Preview](../screenshots/import-preview.png)

### 5.2 Các adapter hỗ trợ

| Adapter | File nguồn |
|---------|-----------|
| Bảng cân đối vật tư (Dự toán + Hóa đơn) | Bảng cân đối vật tư theo HM |
| Dự toán — Tổng hợp VT | Sheet "Tổng hợp VT" của dự toán |
| Công nợ Nhân công | `Quản Lý Công Nợ Nhân Công.xlsx` |
| Quản lý Dự án Xây dựng | `Quản Lý Dự Án Xây Dựng.xlsx` |
| Tài chính NQ 2025 | `Hệ thống quản lý tài chính NQ.xlsx` |
| SL - DT | `SL - DT.xlsx` |
| Chuyển đổi công nợ vật tư từ Excel (cả thư mục) — *đang triển khai* | Thư mục `Quản Lý Công Nợ` (mục 5.3) |

> **Lưu ý:**
> - Hệ thống chặn ghi một nguồn trùng nội dung (cùng hash) với run đã ghi.
> - Các adapter cũ "Gạch Nam Hương", "Quang Minh", "Công Nợ Vật Tư" đã bị gỡ: chúng ghi công nợ vật tư không có công trình. Run cũ của chúng vẫn hoàn tác được.

### 5.3 Chuyển đổi công nợ vật tư (một lần, lúc go-live)

Làm theo runbook `plans/261105-0848-cong-no-vat-tu-theo-cong-trinh/reports/go-live-runbook.md` (đóng module, sao lưu, kiểm kê, dọn dữ liệu cũ, migrate, import, đối soát). Tóm tắt phần import (chi tiết màn duyệt theo kế hoạch, xác nhận lại khi chạy thử):

1. Trước khi import: ở **Dữ liệu nền tảng > Dự Án**, có đủ công trình ("Tiên Lãng (Việt Úc)", "Tiên Lãng (SH)", "Tân Lộc CDC", "ĐVP-CDC"…) và **mọi** công trình sẽ được ánh xạ đã có Chủ thể.
2. Adapter **Chuyển đổi công nợ vật tư từ Excel (cả thư mục)** → **Thư mục nguồn** → chọn cả thư mục `Quản Lý Công Nợ` (file tổng, CSV "Tổng công nợ", thư mục `Theo Dõi Vật Tư`) → **Tải lên và phân tích**.
3. Trên trang run, lần lượt:
   - ánh xạ tên NCC, công trình, vật tư;
   - tách dòng "CDC" của Số Dư thành Tân Lộc CDC và ĐVP-CDC;
   - duyệt từng cặp: lũy kế hoặc ròng;
   - chọn ngày cho các ô ngày lỗi hoặc mơ hồ;
   - xem phần sau mốc (mọi "Lấy Hàng" sau 26/10 phải ghép được phiếu), neo đối soát;
   - đợt thanh toán vật tư còn mở: xác nhận từng đợt "chưa chi và chưa có trong Nhập Liệu"; đợt trùng số tiền với một dòng "Trả Nợ" thì chọn **Bỏ dòng Nhập Liệu** hoặc **Giữ cả hai** trước (đợt `approved` không hủy được trên UI, chỉ đóng được);
   - xác nhận các mục cần `ack`.

   Mỗi bước bấm **Lưu & tính lại**.
4. **Ghi dữ liệu**. Sau khi ghi:
   - mỗi cặp có "Kỳ chuyển đổi (khóa)" 01/01/2026 → 26/10/2026 đã ký;
   - mọi ghi vật tư có ngày ≤ 26/10/2026 bị chặn;
   - chỉ được có **một** run chuyển đổi đã ghi.
5. Số liệu sai: **Hoàn tác** khi chưa có kỳ ERP nào được ký hay chốt trên phiếu của run, sửa Excel hoặc ánh xạ, rồi import lại.

### 5.4 Đóng / mở module (trạng thái phát hành)

`/admin/permissions/modules` → thẻ **Trạng thái phát hành** → **Quản lý trạng thái** → chuyển module giữa **Phát hành** và **Đang phát triển** → **Lưu thay đổi** (đóng module cần **Xác nhận và lưu**).
- Mỗi thay đổi được ghi vào Audit Log.
- Module đang phát triển chặn mọi người dùng **không phải admin**. Admin đang hoạt động vẫn vào được, nên trong lúc đóng băng (ví dụ go-live chuyển đổi), các admin khác không thao tác trên module đó.
- "Bảng điều khiển" và "Phân quyền" luôn phát hành.

---

## 6. Audit Log

Mọi thao tác tạo/sửa/xóa được ghi vào Audit Log tự động, bao gồm:
- Người thực hiện
- Thời điểm
- Dữ liệu trước và sau thay đổi

> Hiện tại xem Audit Log qua Prisma Studio hoặc query trực tiếp DB. UI xem audit log sẽ bổ sung Phase 2.

---

## 7. Xử Lý Sự Cố

| Vấn đề | Giải pháp |
|--------|-----------|
| Không đăng nhập được | Kiểm tra email/mật khẩu. Liên hệ admin đặt lại mật khẩu |
| Import báo lỗi "Unknown supplier" | Vào Danh Mục > Nhà Cung Cấp, thêm NCC trước khi import |
| "Công trình chưa gán Chủ thể" khi ghi công nợ vật tư / import | Gán Chủ thể ở Dữ liệu nền tảng > Dự Án (cột Chủ thể) rồi thử lại / **Lưu & tính lại** |
| Ghi vật tư ngày ≤ 26/10/2026 bị từ chối | Đúng thiết kế sau import chuyển đổi; chênh lệch ghi bằng điều chỉnh có ngày sau 26/10/2026. Admin vẫn ghi được phiếu ngày, chuyển khoản (tab Thanh toán của NCC) và hóa đơn (tab Hóa đơn) sau khi xác nhận — bảng đối chiếu đã ký được tính lại |
| Dữ liệu không hiện sau khi lưu | Tải lại trang (F5). Nếu vẫn không hiện liên hệ admin |
| Lỗi 403 Forbidden | Tài khoản không đủ quyền. Liên hệ admin nâng cấp vai trò |
| Xuất Excel không tải được | Kiểm tra browser popup blocker. Cho phép download từ domain |

---

## 8. FAQ

**Q: Xóa nhầm dữ liệu thì sao?**  
A: Hệ thống xóa mềm (soft delete) — liên hệ admin khôi phục qua database.

**Q: Có thể sửa dữ liệu đã import không?**  
A: Có, sau khi import vào DB có thể sửa bình thường qua UI từng module.

**Q: Audit log lưu bao lâu?**  
A: Không giới hạn trong Phase 1. Sẽ có chính sách retention trong Phase 2.
