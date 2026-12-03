# Hướng Dẫn Sử Dụng — Cán Bộ Vật Tư

**Vai trò:** `canbo_vt`  
**Thời gian đọc ước tính:** 8–10 phút  
**Phiên bản:** 1.0

---

## 1. Tổng Quan

Cán bộ vật tư quản lý việc giao nhận vật tư từ nhà cung cấp, theo dõi theo ngày và tháng. Vai trò `canbo_vt` có quyền nhập liệu giao nhận và xem công nợ vật tư.

**Công việc chính:**
- Nhập phiếu giao nhận vật tư hàng ngày
- Xem tổng hợp tháng
- Đối chiếu với nhà cung cấp

---

## 2. Đăng Nhập

1. Truy cập `https://erp.ngoquyyen.vn`
2. Nhập email + mật khẩu
3. Menu trái hiển thị module được phép

---

## 3. Giao Nhận Vật Tư — Nhập Theo Ngày (Phiếu ngày)

Mọi phiếu, chốt kỳ và đối chiếu đều theo **cặp NCC × công trình**. Cách vào nhanh nhất là đi từ công trình.

### 3.1 Vào theo công trình

1. Menu → **Vật tư – Nhà cung cấp** → nút **Theo công trình →** (`/vat-tu-ncc/cong-trinh`)
2. Chọn công trình. Trang công trình liệt kê các NCC đã có phiếu, sổ, số dư, kỳ hoặc báo giá ở công trình đó.
   - Cột nợ chỉ hiện với người có quyền đọc **Công nợ vật tư**.
   - NCC chưa có ở công trình: dùng ô **Nhập phiếu cho NCC khác**.
3. Bấm một NCC để mở trang NCC đã chọn sẵn công trình (`?projectId=`). Thanh **NCC × Công trình** cho đổi công trình; các tab (Vật tư ngày, Vật tư tháng, Báo giá ↔ Thực nhập, Chốt kỳ, Đối chiếu công nợ, Thanh toán) giữ công trình đang chọn.
4. Vào từ trang NCC mà chưa chọn công trình: các tab Báo giá ↔ Thực nhập, Chốt kỳ, Đối chiếu, Thanh toán hiện bộ chọn công trình (có ô **Công trình khác** cho cặp mới).

### 3.2 Thêm phiếu giao nhận

1. Ở trang NCC × công trình → tab **Vật tư ngày**
2. Click **Thêm giao nhận**
3. Điền thông tin:

| Trường | Mô tả |
|--------|-------|
| Ngày | Ngày nhận hàng (ngày nghiệp vụ Asia/Bangkok) |
| Hạng mục | Chọn vật tư (Xi măng, Cát, Gạch...) |
| Số lượng | Khối lượng nhận |
| Đơn giá | *(để trống lúc nhập — sẽ gán khi chốt kỳ)* |
| Công trình | Bắt buộc. Khi vào từ công trình thì đã khoá sẵn |
| Ghi chú | Số phiếu cân, xe biển số... |

4. Click **Lưu**

![Thêm giao nhận vật tư](../screenshots/vat-tu-them-giao-nhan.png)

> **Lưu ý:**
> - Công trình bắt buộc; Chủ thể của công nợ lấy theo công trình. Công trình chưa gán Chủ thể thì báo lỗi, khi đó nhờ admin gán.
> - Đơn giá sẽ được gán tự động từ báo giá hiệu lực khi tạo phiếu, hoặc bạn ghi đè bằng tay
> - Phiếu rơi vào kỳ đã ký **của cặp** → bị từ chối và hiện thông báo lỗi (chênh lệch sửa bằng điều chỉnh kỳ sau)
> - Sau go-live, phiếu có ngày **≤ 26/10/2026** bị từ chối ở mọi công trình. Lịch sử tới ngày đó đã được nạp từ 23 file theo dõi.

### 3.3 Báo giá — Gợi ý giá khi nhập phiếu

Tab **Báo giá** (`/vat-tu-ncc/[NCC]/bao-gia`) quản lý mức giá hiệu lực theo thời gian.

1. Chọn NCC → tab **Báo giá**
2. Chọn vật tư (hoặc tạo dòng báo giá mới) — danh sách gồm vật liệu và ca máy (vd. "Ca (máy xúc)")
3. Ghi giá hiệu lực từ ngày:
   - **Từ ngày**: ngày bắt đầu giá này có hiệu lực
   - **Giá**: đơn giá (VND/ĐVT)
   - Click **Thêm dòng báo giá** hoặc **Sửa** dòng cũ
4. Khi sửa giá cũ → hệ thống hiển thị **Tăng/Giảm** badge + chênh lệch so với dòng trước
5. Khi nhập phiếu ngày → form **tự điền đơn giá** theo báo giá hiệu lực tại ngày phiếu
   - Nếu không có báo giá hiệu lực → để trống (bắt buộc ghi đè bằng tay)
   - Khi sửa phiếu cũ → đơn giá không bị ghi đè (giữ giá cũ)
6. **Báo giá tự tạo từ phiếu**: khi lưu phiếu (thêm, sửa, sửa nhanh trên lưới) với đơn giá **khác** báo giá đang hiệu lực ở ngày phiếu, hệ thống tự thêm một dòng báo giá hiệu lực từ ngày phiếu, ghi chú «Tự tạo từ phiếu ngày #…». Lần sau nhập phiếu vật tư đó (từ ngày đó trở đi) form tự điền giá này, cho tới khi có giá mới.
   - Báo giá tính theo **NCC × vật tư** (không theo công trình): nếu hai công trình có giá khác nhau, giá gợi ý là giá nhập gần nhất.
   - Báo giá tự tạo **đi theo phiếu**: sửa đơn giá / ngày / vật tư của chính phiếu đó thì báo giá được sửa theo (không sinh thêm dòng); giá sửa về bằng báo giá đang hiệu lực, xoá giá hoặc xoá phiếu thì dòng báo giá đó bị xoá.
   - Sửa ghi chú, cán bộ, số lượng không đụng tới báo giá. Phiếu không có giá (hoặc giá 0) không tạo báo giá.
   - Sửa tay một dòng báo giá tự tạo ở tab Báo giá → dòng đó thôi đi theo phiếu và được giữ nguyên.
   - Giá điền lúc **Chốt kỳ** không tạo báo giá.

### 3.4 Sửa & Xóa phiếu giao nhận

1. Tìm phiếu trong tab **Vật tư ngày**
2. Click icon bút chì → sửa số lượng/đơn giá → **Lưu** (Đơn giá, Thành tiền hiển thị dạng số tiền)
   - Phiếu trong kỳ đã ký hoặc trước mốc chuyển đổi → từ chối với người dùng thường (thêm, sửa, xoá)
   - **Admin**: hiện cảnh báo kỳ khoá; bấm OK để vẫn **thêm, sửa (mọi ô, kể cả ngày, công trình, vật tư) hoặc xoá** phiếu. Hệ thống gỡ tiền của phiếu ở chỗ cũ và ghi vào chỗ mới:
     - Kỳ NCC đã ký: dòng công nợ của phiếu đi theo phiếu (ngày, công trình, số tiền mới); xoá phiếu thì gỡ dòng đó. Phiếu trong kỳ đã ký phải có đơn giá.
     - Kỳ chuyển đổi từ Excel (công nợ tính từ Nhập Liệu): tiền của phiếu đi qua dòng **lấy hàng chênh lệch** (có thể âm, nội dung «Chênh lệch do admin sửa phiếu ngày #…») — trừ tiền cũ ở ngày / công trình cũ, cộng tiền mới ở ngày / công trình mới (cùng chỗ thì chỉ ghi phần chênh). Số này nằm ở cột **Cộng P/S** của bảng đối chiếu và cột lấy hàng của báo cáo, không vào cột Thuế/ĐC.
     - Dời phiếu ra sau mốc: như phiếu thường (mục 4 bên dưới) — tháng chưa có kỳ thì kỳ tháng được tự tạo và phiếu vào công nợ ngay.
     - Bảng đối chiếu đã ký của công trình cũ và công trình mới, từ kỳ bị đụng tới trở đi, được tính lại số, giữ ngày ký; hệ thống ghi lại người sửa và nội dung thay đổi.
   - Phiếu từ phiếu ngày đã chốt kỳ hoặc từ thanh toán → không sửa/xóa (dòng tự sinh)
3. Xóa: Click icon thùng rác → xác nhận
   - Người dùng thường chỉ xóa được phiếu ngoài kỳ đã ký / trước mốc chuyển đổi; admin xoá được sau khi xác nhận (như trên)
4. Phiếu vào công nợ lúc nào (thông báo sau khi lưu nói rõ):
   - **Kỳ đã chốt, chưa ký** và phiếu có đơn giá: thêm hoặc sửa phiếu (ngày, công trình, vật tư, số lượng, đơn giá) thì công nợ, bảng đối chiếu và báo cáo công nợ cập nhật **ngay**, không phải chốt lại kỳ.
   - **Kỳ đã chốt nhưng phiếu chưa có đơn giá**: chưa vào công nợ; nhập đơn giá cho phiếu (hoặc chốt lại kỳ) để vào.
   - **Tháng chưa có kỳ** (sau mốc chuyển đổi, tới hết tháng hiện tại): hệ thống **tự tạo kỳ tháng 27→26** của cặp ở trạng thái **Chưa ký** (ghi chú «Tự tạo khi có phát sinh trong tháng»), rồi ghi phiếu có đơn giá vào công nợ ngay — cùng mọi phiếu có giá đang chờ của tháng đó. Kỳ mới hiện ngay trên tab **Đối chiếu công nợ**. Tháng trống nằm giữa kỳ gần nhất và tháng của phiếu cũng được tạo để các kỳ liền nhau.
   - Không tự tạo (phiếu chờ kế toán chốt kỳ như trước) khi: phiếu ghi trước cho tháng sau tháng hiện tại, ngày nằm trước kỳ đầu tiên của cặp, hoặc công trình chưa gán Chủ thể.
   - Chuyển khoản, thuế HĐ, điều chỉnh sau mốc cũng tự tạo kỳ tháng của chúng theo cùng cách.
   - Sửa CB vật tư, CHCT, KT, ghi chú, ĐVT không đổi công nợ.

### 3.5 Phiếu đến từ Hộp tệp AI

Phiếu giao hàng chụp / scan gửi vào **Hộp tệp AI** được chủ doanh nghiệp duyệt rồi ghi thẳng vào tab **Vật tư ngày** (xem hướng dẫn Hộp tệp AI §4b). Các dòng đó:

- có ghi chú **"Hộp tệp AI #<số tệp> · phiếu <số phiếu>"**; tên người nhận hàng nằm ở cột **CB vật tư**;
- dòng phiếu không in đơn giá được điền sẵn **giá theo báo giá** của NCC ở ngày của dòng khi duyệt (chủ sửa được); phiếu đã ghi mà chưa có giá thì dùng nút ở mục 3.7;
- qua đúng các kiểm tra như phiếu nhập tay (kỳ đã ký thì cả phiếu bị từ chối) và vào công nợ, báo giá tự tạo như phiếu nhập tay;
- sửa, xóa như phiếu thường ở mục 3.4.

Trước khi ghi, hệ thống cảnh báo khi đã có dòng cùng NCC, công trình, ngày, vật tư và số lượng (kể cả dòng nhập tay). Nếu bạn đã nhập tay phiếu đó, báo chủ doanh nghiệp để không ghi hai lần.

### 3.6 Báo giá ↔ Thực nhập — Còn thiếu gì so với báo giá

Mỗi báo giá NCC ghi từ **Hộp tệp AI** là một **đơn đặt hàng của cặp NCC × công trình** (công trình chọn lúc xác nhận báo giá): giá vào tab **Báo giá**, còn **số lượng** từng dòng được giữ để so với hàng đã nhập. Tab **Báo giá ↔ Thực nhập** (`/vat-tu-ncc/[NCC]/bao-gia-thuc-nhap?projectId=…`) trả lời "nhập thực tế còn thiếu gì so với báo giá (chủng loại, số lượng)". Tab chỉ để xem; ai đọc được module Vật tư – NCC đều xem được. Công trình chỉ có báo giá (chưa có phiếu) vẫn nằm trong nhóm **Đã có hoạt động với NCC** của bộ chọn công trình.

**Bảng theo từng báo giá** (mới nhất trước; đầu bảng: ngày báo giá, số báo giá, link tới tệp ở Hộp tệp AI, số dòng theo trạng thái). Mỗi dòng báo giá:

| Cột | Ý nghĩa |
|-----|---------|
| Vật tư | Mã + tên vật tư đã gán; dòng "In: …" khi tên in trên báo giá khác tên danh mục |
| ĐVT | ĐVT in trên báo giá (không in thì ĐVT danh mục). Khác ĐVT danh mục thì có dòng "ĐVT báo giá «kg» khác danh mục «tấn»": phiếu ghi theo ĐVT danh mục nên nằm ở cột Khác ĐVT |
| SL báo giá | Số lượng đặt in trên báo giá |
| Đã nhập | Tổng SL phiếu **Vật tư ngày** của **công trình này**, **cùng vật tư**, **cùng ĐVT** ("m³" = "m3" = "khối"), có **ngày ≥ ngày báo giá**; phiếu đã xóa không tính |
| Còn thiếu | SL báo giá − Đã nhập (không âm) |
| Nhập vượt | Đã nhập − SL báo giá, khi nhập nhiều hơn |
| Khác ĐVT | Phiếu cùng vật tư nhưng khác ĐVT (ví dụ báo giá theo m, phiếu theo cây) — chỉ hiện theo từng ĐVT, **không cộng** (hệ thống không quy đổi đơn vị) |
| Ở công trình khác | Phiếu cùng NCC, cùng vật tư, từ ngày báo giá nhưng ở công trình khác — chỉ hiện, **không cộng** |
| Trạng thái | **Chưa nhập** / **Còn thiếu** / **Đủ** / **Nhập vượt** / **Không đọc được SL** (số lượng in không đọc được — so bằng mắt với báo giá giấy) |

- Một vật tư có ở **hai báo giá** của cùng cặp thì dòng có cờ **"vật tư có ở báo giá khác"**: hệ thống **không chia** số đã nhập giữa các báo giá — mỗi báo giá tính đủ số đã nhập từ ngày của nó.
- Chưa có phiếu nào: mọi dòng hiện **Chưa nhập**. Cặp chưa có báo giá: trang báo rõ và có link tới Hộp tệp AI.

**Bảng "Đã nhập nhưng không có trong báo giá":** phiếu của công trình này, từ ngày báo giá sớm nhất, có vật tư **không thuộc dòng nào** của các báo giá — gộp theo vật tư + ĐVT (tổng SL, số phiếu, từ ngày – đến ngày). Phiếu gán nhầm vật tư hiện ở đây.

> **Quan trọng:** phiếu phải gán **đúng vật tư của báo giá** thì mới được so. Báo giá tạo vật tư mới có mã **VTBG-0001, VTBG-0002…** — khi nhập phiếu (tay hoặc duyệt ở Hộp tệp AI) cho hàng của báo giá đó, chọn đúng mã VTBG-… thay vì một vật tư cũ trùng tên; ĐVT của phiếu cũng phải cùng ĐVT báo giá.

**Đổi ngày báo giá** (người có quyền sửa Vật tư – NCC, nút ở tab này): nút **Đổi ngày báo giá** ở đầu mỗi báo giá → chọn ngày mới → **Xem trước** → **Xác nhận đổi ngày**. Bản xem trước cho biết:

- bao nhiêu dòng giá ở tab Báo giá đổi ngày hiệu lực;
- phiếu Vật tư ngày ở **mọi công trình của NCC** (báo giá áp cho cả NCC): bao nhiêu phiếu sẽ tra ra **giá của báo giá này** (điều muốn đổi), và bao nhiêu phiếu sẽ tra ra **giá của một báo giá khác** hoặc không còn giá báo (tác dụng phụ), kèm số phiếu ở công trình khác;
- **báo giá xen giữa**: báo giá khác của cùng NCC, cùng vật tư, có ngày hiệu lực nằm giữa ngày cũ và ngày mới (gồm cả hai ngày — cùng ngày thì báo giá ghi sau thắng), ghi rõ báo giá tự tạo từ phiếu nào, ngày và giá. Ví dụ báo giá dời từ 23/11 về 20/11 mà có giá gõ ở một phiếu 21/11 (báo giá tự tạo 21/11), thì sau khi đổi, phiếu từ 21/11 trở đi lấy giá 21/11 đó chứ không lấy giá của báo giá này. Phải **tick từng báo giá xen giữa** mới xác nhận được; nếu lúc bấm có báo giá xen giữa mới, hệ thống không đổi gì và hiện danh sách mới để tick lại. Muốn phiếu lấy giá báo giá này thì sửa / xóa báo giá xen giữa ở tab Báo giá trước.

Ngày báo giá và ngày hiệu lực của mọi dòng giá thuộc báo giá đó cùng đổi (không thêm dòng giá mới, có lưu lịch sử sửa từng dòng). **Giá đã ghi trên phiếu không đổi** — ví dụ phiếu 21/11 chưa có giá, báo giá đổi từ 23/11 về 20/11 thì từ đó phiếu 21/11 mới tra ra giá báo; điền giá cho phiếu đó bằng nút ở mục 3.7.

### 3.7 Điền giá theo báo giá — Phiếu chưa có đơn giá

Phiếu ghi từ phiếu giao hàng viết tay (không in giá) hoặc nhập tay để trống giá thì **chưa vào công nợ**; báo giá ghi sau đó không tự đưa vào phiếu cũ. Ở tab **Vật tư ngày** của một cặp NCC × công trình (đã chọn công trình), người có quyền sửa phiếu thấy nút **Điền giá theo báo giá**:

1. Bấm nút; tùy chọn **Từ ngày / Đến ngày** (để trống = mọi phiếu chưa có giá của công trình này).
2. Bấm **Xem trước**: danh sách phiếu sẽ được điền (ngày, vật tư, SL × giá báo giá = thành tiền, báo giá từ ngày nào), **tổng tiền**, và các phiếu **bỏ qua** kèm lý do:
   - kỳ đã được NCC ký (hoặc trước mốc chuyển đổi) — như sửa tay, không điền được;
   - ĐVT của phiếu khác ĐVT danh mục của vật tư (giá báo giá theo ĐVT danh mục);
   - không có báo giá hiệu lực ở ngày phiếu (kiểm vật tư đã gán, hoặc ngày báo giá — xem §3.6 "Đổi ngày báo giá").
3. Bấm **Điền giá cho … phiếu**. Hệ thống chỉ điền **đúng các phiếu và giá đã hiện ở bản xem trước**: nếu từ lúc xem có phiếu chưa giá mới, phiếu vừa được nhập giá, kỳ vừa được ký hay báo giá vừa đổi giá, thì **không điền gì** và hiện bản xem trước mới — xem lại rồi bấm điền lần nữa. Mỗi phiếu nhận giá của báo giá hiệu lực tại ngày phiếu, thành tiền = SL × giá, rồi vào công nợ **như khi nhập giá bằng tay** (kỳ tháng chưa ký thì dòng lấy hàng được ghi / cập nhật ngay; tháng chưa có kỳ thì kỳ được tự tạo). Không sinh báo giá tự tạo (giá bằng báo giá đang hiệu lực). Lịch sử sửa của từng phiếu được ghi lại. Xong thì khung hiện **danh sách phiếu đã điền** (số phiếu, tổng tiền, từng phiếu) cùng các phiếu bỏ qua.

- **Không bao giờ đổi phiếu đã có giá.** Bấm lại lần nữa thì không còn phiếu nào để điền.
- Phiếu bị bỏ qua giữ nguyên, chưa có giá — xử lý tay ở lưới phiếu.

---

## 4. Chốt Kỳ — Gán Giá, Lấy Phiếu Vào Sổ Cái

Tab **Chốt kỳ** (`/vat-tu-ncc/[NCC]/chot-ky?projectId=…`) đóng dấu một kỳ công nợ của **một cặp NCC × công trình** và ghi sổ cái.

1. Mở trang NCC × công trình (mục 3.1) → tab **Chốt kỳ**
2. **Chọn kỳ** bằng ô **Từ ngày / Đến ngày**:
   - Mặc định gợi ý từ ngày sau kỳ gần nhất của cặp (sau go-live: 27/10/2026 → 26/11/2026)
   - **Quy tắc**: kỳ chốt **theo tháng** — từ ngày 27 tháng trước đến ngày 26 tháng sau; chọn "Từ ngày" thì "Đến ngày" tự nhảy về ngày 26 kế tiếp. Không gộp nhiều tháng vào một kỳ. Ngoại lệ duy nhất: kỳ lẻ đầu tiên ngay sau số dư ban đầu (vd. số dư 31/03 → kỳ 01/04 – 26/04)
   - Kỳ mới phải bắt đầu ngay **ngày hôm sau kỳ gần nhất của cặp** (ký hoặc chưa ký)
3. Xem **danh sách phiếu** trong kỳ:
   - Kiểm tra phiếu cần gán giá
   - Gán **đơn giá** (nếu để trống)
     - Form gợi ý từ báo giá hiệu lực
     - Có thể sửa → kiểm tra "Tăng/Giảm" badge
4. Click **Chốt kỳ**
   - Kiểm tra: mọi phiếu phải có sự kiện sổ cái
   - Nếu phiếu chưa có event (vd. bị lỗi chốt lại) → từ chối, yêu cầu ký trước
5. Kỳ chốt xong:
   - Phiếu không thể sửa/xóa nữa
   - Tab **Đối chiếu công nợ** hiển thị bảng kỳ chốt

---

## 5. Đối Chiếu Công Nợ — Ký Xác Nhận, Khoá Kỳ

Tab **Đối chiếu công nợ** (`/vat-tu-ncc/[NCC]/doi-chieu?projectId=…`) hiển thị bảng đối chiếu chính thức **của cặp NCC × công trình** và cho phép ký xác nhận. Một công trình là một bản đối chiếu, kể cả khi file Excel cũ gộp nhiều công trình.

1. Mở trang NCC × công trình → tab **Đối chiếu công nợ**
   - Danh sách luôn hiện **theo tháng** (27 → 26), bắt đầu từ tháng đầu tiên cặp có phát sinh (số dư, lấy hàng hoặc thanh toán); các tháng trống trước đó không hiện
   - Kỳ **"Kỳ chuyển đổi (khóa)"** 01/01/2026 → 26/10/2026 là số liệu nạp từ Excel lúc go-live: đã ký, không gỡ ký hay sửa được. Danh sách tách kỳ này thành từng tháng (01/01 – 26/01, 27/01 – 26/02, …); bấm vào một tháng để xem / in bảng đối chiếu của riêng tháng đó (số tính từ sổ, đầu tháng sau = cuối tháng trước)
2. **Lọc kỳ** (tuỳ chọn):
   - Mặc định: tất cả kỳ chưa ký
   - Hoặc: từ ngày → đến ngày
3. **Xem bảng đối chiếu per kỳ**:
   - **Đầu kỳ (A)**: số dư tại ngày 27 (hoặc ngày trước) = cuối kỳ trước
   - **Phát sinh (B)**: tổng phiếu ngày ghi sổ trong kỳ (Lấy hàng + Thuế hoá đơn)
   - **Đã trả (C)**: tổng thanh toán (Chuyển khoản + Thuế hoá đơn nếu có ghi qua thanh toán)
   - **Nợ cuối (= A + B − C)**: còn nợ tại ngày cuối kỳ
4. Click **In** → xem PDF để gửi NCC ký
   - **Excel label** (nếu xuất Excel): biên "26/5→26/6" → nhập hệ thống là **"27/5→26/6"** (chuẩn hoá 27)
5. Click **Ký** → kỳ của cặp **bị khoá** (các công trình khác của cùng NCC không bị ảnh hưởng)
   - Phiếu ngày mới của cặp rơi vào kỳ này → hệ thống từ chối và hiện thông báo lỗi
   - Chênh lệch (nếu có) → ghi bằng **Điều chỉnh (dieu_chinh)** kỳ sau
   - Số dư ban đầu của cặp → bị khoá (không sửa được)
6. **Gỡ ký** (admin): chỉ khi cần huỷ ký nếu phát hiện sai số
   - Chỉ gỡ được kỳ ký mới nhất của cặp; còn kỳ ký sau thì bị từ chối (giữ chuỗi số dư)
   - Không áp dụng cho "Kỳ chuyển đổi (khóa)"

---

## 6. Xem Công Nợ Vật Tư

1. Menu → **Công Nợ VT > Chi Tiết**
2. Chọn nhà cung cấp
3. Xem lịch sử: ngày, loại (nợ/trả), số tiền, số dư lũy kế
4. Bộ lọc **Loại NCC** (Tất cả / Vật tư / Nhân công) chỉ cộng NCC thuộc loại đã chọn. Ở trang **Vật tư theo NCC**, thẻ NCC loại nhân công có nhãn **Nhân công**.

> Cán bộ vật tư chỉ xem được, không nhập liệu công nợ (kế toán nhập).

> Sổ hóa đơn, thực tế nhập, chi thực tế và ánh xạ của từng công trình nhập ở tab **Đối chiếu DT-HĐ-TT**: xem [hướng dẫn riêng](doi-chieu-dt-hd-tt.md).

---

## 7. Tìm Kiếm Nhà Cung Cấp

1. Trang **Vật Tư NCC**
2. Gõ tên vào ô tìm kiếm
3. Danh sách lọc theo tên ngay lập tức

---

## 8. Xử Lý Sự Cố

| Vấn đề | Giải pháp |
|--------|-----------|
| Không tìm thấy hạng mục vật tư | Yêu cầu admin thêm vào Danh Mục > Hạng Mục |
| Không tìm thấy nhà cung cấp | Yêu cầu admin thêm vào Danh Mục > Nhà Cung Cấp |
| Không tìm thấy công trình trong dropdown | Yêu cầu admin kiểm tra công trình đã được tạo chưa |
| "Công trình chưa gán Chủ thể" | Yêu cầu admin gán Chủ thể ở Dữ liệu nền tảng > Dự Án |
| Phiếu ngày ≤ 26/10/2026 bị từ chối | Giai đoạn đó đã chuyển đổi từ Excel và bị khoá. Báo kế toán ghi điều chỉnh sau 26/10/2026 nếu cần |
| Nhập nhầm số lượng | Click Edit trên phiếu và sửa lại |
| Không lưu được phiếu | Kiểm tra đã chọn đủ các trường bắt buộc (ngày, hạng mục, SL, công trình) và đọc thông báo lỗi |

---

## 9. FAQ

**Q: Có thể nhập nhiều phiếu cùng ngày không?**  
A: Có, mỗi lần nhận hàng có thể thêm 1 phiếu riêng.

**Q: Hệ thống có tính thành tiền tự động không?**  
A: Có, Thành tiền = Số lượng × Đơn giá, tính tự động khi lưu.

**Q: Nhà cung cấp không có trong danh sách, làm sao thêm?**  
A: Liên hệ Admin hoặc kế toán thêm vào Danh Mục > Nhà Cung Cấp trước khi nhập phiếu.

**Q: Xuất Excel đối chiếu để làm gì?**  
A: Gửi cho nhà cung cấp ký xác nhận số lượng hàng đã giao, tránh tranh chấp.
