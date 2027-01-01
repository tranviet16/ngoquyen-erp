# Hướng Dẫn Sử Dụng — Hộp Tệp AI

**Dành cho:** mọi nhân viên được cấp quyền tải tệp; chủ doanh nghiệp
**Vị trí:** menu **Vận hành → Hộp tệp AI** (`/hop-tep-ai`)

---

## 1. Tổng Quan

Hộp tệp AI là một chỗ cố định để gửi giấy tờ: hóa đơn, hợp đồng, phiếu giao hàng, biên bản nghiệm thu, dự toán, báo giá của nhà cung cấp, công văn… Nhân viên chỉ cần tải tệp lên. Chủ doanh nghiệp cho AI đọc, AI đề xuất tệp là loại gì, thuộc dự án nào, đối tác nào, kèm câu trích làm căn cứ. Chủ xác nhận từng tệp, rồi tệp được chuyển sang đúng nơi xử lý.

**AI chỉ đề xuất.** AI không tự ghi sổ hay sửa dữ liệu nền. Mọi con số vẫn qua bước duyệt của module đích (ví dụ trang duyệt hóa đơn ở Sổ hóa đơn).

Quyền:

| Việc | Ai làm được |
|---|---|
| Tải tệp lên, xem tệp mình đã tải | Người được cấp quyền **tạo** ở module Hộp tệp AI |
| Bỏ tệp của mình khi tệp chưa được xử lý | Người tải lên |
| Cho AI đọc, xem đề xuất, xác nhận, duyệt và ghi phiếu giao hàng / biên bản nghiệm thu / dự toán / báo giá nhà cung cấp, rà soát phiếu trùng và đánh dấu ảnh đã kiểm tra, lưu vào hồ sơ dự án, đối chiếu sổ ngân hàng và quản lý quy tắc diễn giải | Chỉ tài khoản chủ doanh nghiệp |

Module mới mở ở trạng thái **Đang phát triển**: chỉ admin vào được cho tới khi admin bật ở trang phát hành module. Sau đó admin cấp quyền cho từng người ở trang phân quyền.

---

## 2. Nhân Viên: Tải Tệp Lên

1. Chọn **Dự án (nếu biết)**: danh sách chỉ gồm dự án bạn được xem. Có thể bỏ trống.
2. Ghi **Ghi chú** ngắn nếu cần (tối đa 200 ký tự), ví dụ "hóa đơn xi măng tháng 11".
3. Bấm **Chọn tệp để tải lên** và chọn một hoặc nhiều tệp. Dự án và ghi chú áp cho cả đợt.

Tệp nhận: PDF, JPG, PNG hoặc Excel (.xlsx), mỗi tệp tối đa 20 MB. Tệp được tải lần lượt; đừng rời trang khi còn tệp đang tải.

- Tải lại đúng tệp mình đã tải (cùng nội dung) sẽ báo **Đã có**, không tạo bản thứ hai.
- Bảng bên dưới chỉ hiện tệp của bạn: tên tệp, thời gian, trạng thái (**Chờ xử lý**, **Đang đọc**, **Chờ chủ xác nhận**, **Đã chuyển**, **Đã bỏ**…). Bạn không thấy kết quả AI đọc.
- Bấm tên tệp để mở tệp ở tab mới. Bấm **Bỏ** để bỏ tệp khi tệp còn **Chờ xử lý**.
- Khi chưa ai đọc được tệp, đầu trang có dải báo màu vàng: "AI đọc tệp đang tắt…" hoặc "Chưa đặt tài khoản chủ AI…". Tệp vẫn được giữ, nhưng nằm ở **Chờ xử lý** cho tới khi AI được bật.
- Admin không phải tài khoản chủ AI (`AI_OWNER_USER_ID`) cũng chỉ thấy tệp mình tải lên, và dải báo nói rõ điều đó.

Chủ doanh nghiệp nhận một thông báo cho mỗi đợt tải (các tệp tải cách nhau không quá 10 phút tính là một đợt). Khi chưa đặt tài khoản chủ AI thì không ai nhận thông báo này.

---

## 3. Chủ Doanh Nghiệp: Cho AI Đọc

Trang của chủ có bốn tab:

| Tab | Gồm |
|---|---|
| **Chờ cho AI đọc** | Tệp mới tải và tệp đang chờ máy đọc |
| **Chờ xác nhận** | Tệp AI đã đọc xong, chờ chủ xác nhận |
| **Đã chuyển** | Tệp đã chuyển sang module đích, kèm link |
| **Chưa rõ** | AI không đọc được tài liệu, hoặc đã hết 3 lượt đọc |

Cuối hàng tab là link **Rà soát trùng (số tờ phiếu còn phải xét)**, mở trang gom các phiếu giao hàng có ở nhiều ảnh (xem §4b, mục Rà soát trùng).

Tệp hiện **Kẹt — chọn để đọc lại** (đang đọc mà quá 10 phút không còn việc ở máy đọc) chọn lại được ở tab **Chờ cho AI đọc**; lần đọc lại dùng thêm một lượt. Trang của chủ cũng tự nhận kết quả đọc của hóa đơn vừa chuyển sang Sổ hóa đơn, không cần mở trang Nhập từ PDF của từng dự án.

1. Ở tab **Chờ cho AI đọc**, tick các tệp cần đọc (tối đa 20 tệp mỗi lần), bấm **Cho AI đọc**.
2. Tệp chuyển sang **Đang chờ máy đọc**. Trang tự nhận kết quả 5 giây một lần; mỗi tệp thường xong trong vài phút.
3. Khi máy đọc tạm dừng (hết lượt của ghế, đăng xuất), trang báo **AI tạm dừng** và lượt đọc không bị trừ.

Ghi chú:

- AI chỉ đọc **5 trang đầu** của PDF để phân loại.
- Tệp Excel xem mục 4a: nhận diện mẫu trước, không tốn lượt AI.
- Sổ ngân hàng xuất từ phần mềm kế toán không bao giờ được gửi cho AI, kể cả khi chưa nhận diện (xem §4f).
- Hai người tải cùng một tệp: chủ thấy dòng **Trùng nội dung với #n**.
- Cùng một tờ phiếu giao hàng nằm ở nhiều ảnh: dưới tên tệp chờ duyệt có dòng **Có thể trùng**, ví dụ "phiếu 3, 4 đã ghi ở #12; phiếu 1 đang chờ ở #15" (xem §4b).
- AI chỉ chạy khi hệ thống ở chế độ máy đọc (`cli`). Ở chế độ khác, nút **Cho AI đọc** bị tắt và trang ghi lý do.

---

## 4a. Chủ Doanh Nghiệp: Bảng Excel

Tệp Excel (.xlsx) hiện **Chờ nhận diện mẫu**. Tick các tệp Excel ở tab **Chờ cho AI đọc** rồi bấm **Nhận diện mẫu Excel**. Hệ thống không dùng AI: nó kiểm tệp có an toàn để mở không, rồi so tên sheet và dòng tiêu đề với các mẫu của màn **Quản trị → Import**:

| Mẫu nhận diện được | Ghi chú |
|---|---|
| Đối chiếu DT-HĐ-TT (file Cân đối vật tư của đội) | Dự án chọn ở bước xem trước của màn import |
| Bảng cân đối vật tư (Dự toán + Hóa đơn) | Chỉ nhập cho công trình cố định MNTC-GD1 |
| Dự toán — Tổng hợp VT | Chỉ nhập cho công trình cố định MNTC-GD1 |
| Công nợ Nhân công | Có thể tạo đội, chủ thể hoặc công trình mới |
| Quản lý Dự án Xây dựng | Có thể tạo công trình mới; thẻ hiện mã công trình đọc trong tệp |
| Tài chính NQ 2025 | |
| SL - DT | |
| Sổ tiền gửi Ngân hàng / Sổ chi tiết TK (phần mềm kế toán, kể cả mã TCVN3) | Không phải mẫu import: tệp thành **Sổ ngân hàng (phần mềm kế toán)** và mở bảng đối chiếu chi NCC — xem §4f |

Kết quả:

- **Khớp một mẫu:** tệp sang tab **Chờ xác nhận**. Trên thẻ, loại tài liệu là **Bảng Excel theo mẫu import**; bấm **Xác nhận và tạo bản xem trước import**. Hệ thống tạo một bản xem trước ở màn import (chưa ghi dữ liệu nào) và tab **Đã chuyển** có link tới đó. Duyệt và ghi ở màn import như import tay.
- **Khớp nhiều mẫu:** thẻ hỏi chọn đúng mẫu, chỉ trong các mẫu đã khớp.
- **Mẫu chỉ nhập cho công trình cố định** (MNTC-GD1): thẻ hiện dòng "Công trình:" đọc trong tệp và cảnh báo nếu dự án người tải gợi ý khác. Phải tick **Tệp này đúng là của công trình MNTC-GD1** thì mới xác nhận được.
- **Không khớp mẫu nào:** tệp ở lại với ghi chú **Không khớp mẫu — cho AI đọc bản tóm tắt được**. Bấm **Cho AI đọc** để AI đọc bản tóm tắt (tối đa 10 sheet × 60 dòng đầu — chỉ để biết tệp là loại gì); AI chỉ xếp được tệp là **Báo giá nhà cung cấp** (xem §4e), **Văn bản khác** hoặc không đọc được.
- **Tệp hỏng hoặc bất thường** (nghi zip bomb, quá 500 mục, giải nén quá 50 MB): tệp sang tab **Chưa rõ** kèm lý do; bỏ tệp hoặc import tay.
- **Sổ ngân hàng:** tệp sang tab **Chờ xác nhận** với nút **Mở bảng đối chiếu** (§4f). Tệp giống sổ kế toán nhưng thiếu cột thì ở lại với ghi chú **Giống sổ kế toán nhưng thiếu cột: …** — xuất lại đủ cột; tệp này không gửi cho AI được.

Bảng Excel cũng có thể xác nhận là **Báo giá nhà cung cấp** hoặc **Văn bản khác** (chỉ giữ bản tóm tắt). Hồ sơ dự án chỉ nhận PDF, JPG, PNG, nên tệp Excel không có nút **Lưu vào hồ sơ dự án**.

## 4. Chủ Doanh Nghiệp: Xác Nhận Từng Tệp

Bấm tên tệp để mở trang của tệp. Bấm **Mở tệp ↗** để xem tài liệu ở tab mới và đối chiếu.

Phần trên là những gì AI đọc được: loại tài liệu, số và ngày tài liệu, tóm tắt, **căn cứ** (câu trích từ tài liệu) và cảnh báo. Phần dưới là **thẻ xác nhận**:

- **Loại tài liệu:** AI điền sẵn, chọn lại nếu sai.
- **Dự án:** luôn phải chọn, trừ khi dự án người tải gợi ý trùng với dự án AI đề xuất. Có tối đa 3 lựa chọn lấy từ ERP, kèm **Khác…** (tìm trong mọi dự án đang hoạt động) và **Không có trong danh sách**. AI tự nhận "độ tin cao" cũng không bỏ được câu hỏi này.
- **Chủ thể:** lấy theo dự án đã chọn. Nếu bên mua trên giấy có vẻ khác chủ thể của dự án, thẻ hiện cảnh báo màu vàng.
- **Đối tác trên giấy là:** nhà cung cấp, đội thi công, chủ đầu tư hay không có. AI chọn sẵn (ghi "AI đọc"); chọn lại nếu AI đọc nhầm vai trò.
- **Nhà cung cấp / Đội thi công:** điền sẵn khi khớp đúng một (NCC khớp MST trước, rồi khớp tên). Khớp nhiều hoặc không khớp thì thành câu hỏi. Đổi vai trò đối tác thì chọn trong cả danh sách bằng **Khác…**.

Không có nút "xác nhận nhanh": mỗi tệp xác nhận riêng, mọi câu hỏi phải được trả lời. Sau khi bấm:

| Loại đã chọn | Kết quả |
|---|---|
| **Hóa đơn đầu vào** (nút **Xác nhận và cho AI đọc chi tiết**) | Tệp sang **Nhập từ PDF** của Sổ hóa đơn dự án đã chọn và được xếp cho máy đọc. Duyệt và ghi sổ như hướng dẫn Đối chiếu DT-HĐ-TT §4.3. Hóa đơn phải là PDF ≤ 10 MB, ≤ 10 trang. Nếu PDF đó đã có ở Sổ hóa đơn và đã đọc, tệp được nối tới PDF có sẵn, không đọc lại. |
| **Hợp đồng** (nút **Xác nhận và gắn vào hồ sơ hợp đồng**) | Sau khi chọn dự án, thẻ hiện tối đa 3 hồ sơ hợp đồng của dự án khớp nhất (cùng NCC / đội, số hợp đồng, ngày ký), **Khác…** (mọi hồ sơ của dự án) và **Tạo hồ sơ mới** (tên, ngày ký, tên đối tác điền sẵn từ tài liệu; giá trị hợp đồng không lấy từ AI — nhập sau ở trang hợp đồng). Tệp được gắn làm bản scan; tab **Đã chuyển** có link tới trang hợp đồng. Nếu gắn tệp lỗi, trang của tệp có nút **Gắn tệp lại** — bấm lại không bao giờ tạo hồ sơ thứ hai. Chỉ nhận PDF, JPG, PNG. |
| **Phiếu giao hàng** (nút **Xác nhận và cho AI đọc chi tiết**) | Cần chọn dự án và **một NCC trong danh mục**; ảnh có nhiều phiếu thì đây là lựa chọn mặc định, đổi được từng phiếu ở trang duyệt. Máy đọc chép từng phiếu, từng dòng (PDF ≤ 10 trang, hoặc ảnh chụp); xong thì tệp hiện trang duyệt phiếu — xem §4b. |
| **Biên bản nghiệm thu** (nút **Xác nhận và cho AI đọc chi tiết**) | Cần chọn dự án. Máy đọc chép từng dòng của biên bản (PDF ≤ 10 trang, hoặc ảnh scan); xong thì tệp hiện trang duyệt biên bản — xem §4c. |
| **Dự toán** (nút **Xác nhận và cho AI đọc chi tiết**) | Cần chọn dự án. Máy đọc chép tối đa 300 dòng (PDF ≤ 10 trang, hoặc ảnh scan); xong thì tệp hiện trang duyệt dự toán — xem §4d. Dự toán dài hơn hoặc ở dạng Excel: nhập bằng workbook DT-HĐ-TT của đội ở **Quản trị → Import**. |
| **Báo giá nhà cung cấp** (nút **Xác nhận và cho AI đọc chi tiết**) | Cần chọn **một NCC trong danh mục** và **công trình đặt hàng** (bắt buộc): giá dùng cho mọi công trình của NCC, còn số lượng là đơn đặt hàng của công trình đã chọn, để so với thực nhập. Máy đọc chép từng dòng hàng (Excel cả workbook, PDF ≤ 10 trang, hoặc ảnh); xong thì tệp hiện trang duyệt báo giá — xem §4e. Báo giá của đội thi công không thuộc loại này (là văn bản khác). |
| **Các loại khác** | Tệp được giữ ở dạng **Chỉ tóm tắt** (tab **Đã chuyển**). |

Tệp **Chỉ tóm tắt** đã gắn dự án có nút **Lưu vào hồ sơ dự án**: hệ thống tạo một tài liệu loại "Khác" ở tab **Hợp Đồng** của dự án và gắn tệp làm bản scan. Nếu gắn tệp lỗi, bấm lại: hệ thống dùng lại tài liệu đã tạo, không tạo bản thứ hai.

**Mở lại.** Xác nhận nhầm loại (ví dụ ảnh phiếu giao hàng hay biên nhận ca máy bị để là **Văn bản khác**) thì mở trang của tệp **Chỉ tóm tắt** và bấm **Mở lại**: tệp về thẻ xác nhận, chọn lại loại, dự án, đối tác rồi xác nhận như lần đầu. Bấm Mở lại không tốn lượt đọc của AI. Nút không hiện khi tệp đã **Lưu vào hồ sơ dự án** (hồ sơ còn ở dự án), hoặc đã được đọc chi tiết rồi mới bấm **Không ghi dòng — chỉ giữ tóm tắt**; các tệp đó cần làm lại thì bấm **Bỏ** rồi tải lên lại.

## 4b. Chủ Doanh Nghiệp: Duyệt Phiếu Giao Hàng

Khi máy đọc xong, trang của tệp hiện **trang duyệt phiếu**. NCC và dự án chọn lúc xác nhận là lựa chọn mặc định, bấm **Đổi** để chọn lại. Trang này dùng cho phiếu giao hàng một ngày, **ảnh chụp nhiều phiếu**, và **bảng kê / biên bản đối chiếu công nợ** liệt kê hàng giao trong nhiều ngày (ví dụ "Biên bản đối chiếu công nợ từ 15/11 đến 23/11/2026").

### Ảnh có nhiều phiếu

Mỗi phiếu là một thẻ riêng, ghi rõ chỗ của nó trong ảnh (ví dụ "Phiếu 2/5 · hàng trên, bên phải · số 0072"). Đầu trang có dải tóm tắt; bấm một phiếu để tới thẻ của nó. Cả tệp được ghi bằng **một nút**, mỗi phiếu vào đúng NCC, công trình và ngày của nó.

- **Chụp ảnh:** tối đa khoảng 6 phiếu mỗi ảnh, không chồng lên nhau, thấy trọn từng phiếu.
- **Đếm phiếu:** AI thấy số phiếu khác số phiếu chép được thì trang báo, ví dụ "AI thấy 7 phiếu, chép được 6". Đếm lại trên ảnh rồi mới tick. Thiếu phiếu thì bấm **Đọc lại** (xem dưới); đọc lại vẫn thiếu thì nhập tay phiếu đó ở trang phiếu ngày của NCC.
- **NCC và dự án của từng phiếu:** mỗi thẻ có ô chọn riêng, bên dưới là bên giao và công trình in trên phiếu đó. Đổi NCC thì vật tư và giá điền sẵn được tra lại theo báo giá của NCC mới; vật tư bạn tự chọn giữ nguyên. Các phiếu in tên NCC hoặc công trình khác nhau mà để chung một lựa chọn thì phải tick đã kiểm.
- **Phiếu in tên một NCC khác có trong danh mục:** trang báo và đưa nút đổi một lần, ví dụ **Đổi phiếu 1, 2, 3 sang «…»**. Đúng là NCC đó thì bấm nút; vẫn giữ NCC đang chọn thì phải tick đã kiểm. Tệp một phiếu cũng được kiểm như vậy. Tên thương hiệu hoặc tên bãi không có trong danh mục NCC thì trang không báo được.
- **Phiếu có thể có cả ở tệp khác:** trang báo ngay khi mở, ở dải tóm tắt và trên thẻ của phiếu, kèm link mở tệp kia để so. Báo vì cùng số phiếu, hoặc vì cùng NCC, ngày, số lượng và tên hàng gần giống khi số phiếu không rõ. Phiếu kia có thể:
  - **đã ghi:** chắc chắn cùng tờ phiếu thì hệ thống tự giữ lại, không ghi lần hai (mục dưới); chưa chắc thì so ảnh, cùng tờ thì bỏ qua ở đây;
  - **đang chờ duyệt:** nếu là cùng tờ phiếu thì chỉ ghi ở một tệp, tệp kia bỏ qua;
  - **đã bỏ qua:** phiếu chưa được ghi từ tệp kia. Xem sổ đã có lần giao này chưa; chưa có thì ghi ở đây.

  Phiếu mà AI đọc sai cả số lẫn nội dung thì không báo được, nên vẫn cần so với giấy.
- **Phiếu chắc chắn trùng được giữ lại:** phiếu có **cùng NCC, cùng số phiếu (AI không nghi ngờ), cùng ngày và số lượng từng dòng** với một phiếu đã ghi từ ảnh khác thì thẻ hiện "Phiếu này trùng phiếu đã ghi nên sẽ được giữ lại, không vào sổ". Không phải tick hay điền nốt gì cho phiếu đó; các phiếu khác trong ảnh vẫn ghi như thường. Công nợ không bị cộng hai lần. Phiếu giữ lại chờ ở trang **Rà soát trùng**: xác nhận là cùng tờ, hoặc nếu thật ra là phiếu khác thì ghi bằng một lần bấm, với đúng số liệu đã duyệt.
- **Việc còn thiếu:** cạnh nút ghi là danh sách đủ mọi việc của từng phiếu; bấm số phiếu để tới thẻ.
- **Bỏ qua phiếu này:** chỉ bấm khi **đã so giấy** và đúng là tờ phiếu đã ghi rồi. Bấm ghi xong thì phiếu bỏ qua không ghi được từ tệp này nữa. Cần lấy lại thì nhập tay, hoặc bấm **Bỏ** tệp rồi tải ảnh lên lại: các dòng đã ghi vẫn còn trong sổ, lần duyệt sau hệ thống giữ lại hoặc báo trùng.
- **Thứ tự duyệt:** với một NCC ở một công trình **chưa có kỳ đối chiếu nào**, duyệt ảnh có phiếu tháng trước rồi mới tới ảnh tháng sau. Các phiếu trong cùng một ảnh thì hệ thống tự ghi theo thứ tự ngày.
- **Đọc lại:** nút ở đầu trang, dùng khi ảnh còn phiếu chưa có trên trang (tệp đọc từ thời AI chỉ chép một phiếu mỗi ảnh) hoặc AI chép sai nhiều. AI chép lại cả ảnh; kết quả cũ và những chỗ đang sửa dở **mất ngay khi bấm**, kể cả khi lần đọc mới không được; NCC và dự án đã xác nhận cho tệp giữ nguyên. Kết quả mới được nhận ở trang danh sách, thường sau vài phút. Lần đọc mới không được, hoặc kẹt quá 10 phút, thì trang có nút **Cho AI đọc chi tiết lại**. Tab nào còn mở kết quả cũ sẽ không ghi được, phải tải lại trang. Tệp **đã ghi vào sổ** không có nút này: phiếu còn thiếu thì nhập tay.

### Kiểm từng phiếu

- **Chỗ AI đọc chưa chắc:** ô ngày được **để trống**, bên dưới ghi cách AI đọc, ví dụ "AI đọc là 08/12/2026, chưa chắc: số 3 hay số 8". So với giấy rồi bấm **Dùng ngày này** hoặc tự chọn ngày. Các ô khác (số phiếu, SL, tên hàng…) vẫn được điền sẵn, kèm lời ghi màu vàng để bạn so lại.

- **Ngày của phiếu, số phiếu, người nhận hàng:** điền sẵn từ phiếu, sửa được. Ngày của phiếu là **ngày của chứng từ**: dòng thuế GTGT ghi vào ngày này, và dòng nào không in ngày riêng thì lấy ngày này. Người nhận hàng được ghi vào cột **CB vật tư** của phiếu ngày.
- **Cột Ngày (từng dòng):** mỗi dòng được ghi vào sổ phiếu ngày **đúng ngày ở cột Ngày**, sửa được. Hệ thống điền sẵn theo ô ngày in của dòng; bảng kê thường chỉ in ngày ở dòng đầu của mỗi ngày, nên ô trống lấy ngày của dòng trên (ví dụ dòng 1–3 ngày 15/11, dòng 4–6 ngày 17/11…); dòng đầu không in ngày thì lấy ngày của phiếu. Ngày in "15/11" (không có năm) lấy năm của phiếu. Dưới ô có ngày in ("In: 15/11") để so. Đổi ngày của phiếu thì các dòng đang lấy ngày của phiếu đổi theo; đổi sang **năm** khác thì các dòng in ngày không có năm cũng theo năm mới. Dòng in đủ năm và dòng bạn đã tự sửa ngày giữ nguyên. Dòng chưa có ngày bị chặn ghi; ngày dòng ở tương lai hoặc cách hôm nay hơn một năm có cảnh báo. Tệp đọc trước bản cập nhật này (AI chép ngày vào ghi chú dòng) được điền ngày dòng từ ngày trong ghi chú, kèm cảnh báo **"Ngày dòng … lấy từ ghi chú — kiểm lại"**.
- **Từng dòng:** bên trái là chữ **như in** (tên, ĐVT). Chọn **vật tư trong danh mục** cho mỗi dòng; hệ thống chọn sẵn khi tên in trùng đúng một vật tư («1×2», «1 x 2» và «1x2» là một). Nếu NCC **chưa có báo giá** cho vật tư trùng tên đó mà lại có báo giá cho một vật tư tên gần giống, ô được **để trống** và bên dưới có nút chọn nhanh, ghi rõ loại nào có báo giá. **Chỉ cần chọn một lần:** các dòng còn trống cùng tên in, cùng NCC ở mọi phiếu của ảnh được điền theo, có ghi chú bên dưới. Chọn nhầm thì sửa ở dòng bạn đã chọn, các dòng theo nó đổi cùng; dòng nào khác thật thì chọn riêng ở dòng đó. Dòng bạn đã chọn mà bị bỏ, hoặc phiếu của nó đã đổi sang NCC khác, thì các dòng kia giữ vật tư và phải sửa riêng từng dòng. AI không tạo vật tư mới: vật tư chưa có thì thêm ở **Danh mục → Vật tư** (mở ở tab khác), rồi quay lại bấm **Tải lại danh mục** ở đầu cột Vật tư. Bản đang sửa giữ nguyên.
- **SL, Đơn giá, Thành tiền:** luôn hiện và gõ kiểu Việt Nam (1.250.000; 12,5). Phiếu in số kiểu Anh (dấu phẩy ngăn nghìn, dấu chấm thập phân: "1,234.5", "320,000", "40.0") được đổi tự động sang kiểu Việt Nam ("1.234,5", "320.000", "40"), và trang hiện thông báo **"Số trên phiếu viết kiểu 1,234.5 — đã đổi sang kiểu Việt Nam; kiểm lại với phiếu"** — so lại vài dòng với phiếu giấy. Hệ thống chọn kiểu số theo các dòng của phiếu (ô đọc được, SL × ĐG khớp thành tiền), không theo tổng in. Ô không đổi được cho đúng (ví dụ tiền in 3 chữ số thập phân) giữ nguyên chữ in và báo đỏ — gõ lại. Khi tự gõ, ô tiền dạng "275,000" vẫn bị coi là không đọc được (không rõ là 275 nghìn hay 275 đồng). Có thành tiền thì phải có đơn giá; dòng chưa có giá được ghi và chờ giá như phiếu nhập tay.
- **Giá theo báo giá:** dòng **không in cả đơn giá lẫn thành tiền** được điền sẵn đơn giá theo **báo giá đang dùng của NCC** cho vật tư và **ngày của dòng** (trang Báo giá của NCC), dưới ô có nhãn **"giá theo báo giá từ dd/mm/yyyy"**. Sửa được: gõ giá khác thì thôi theo báo giá; xóa trống thì dòng được ghi chưa có giá. Dòng chưa có đơn giá có cảnh báo màu vàng, và cạnh nút ghi có tổng số dòng như vậy: vẫn ghi được, nhưng **chưa vào công nợ** cho tới khi có giá. Vừa thêm báo giá ở trang Báo giá của NCC thì bấm **Tải lại danh mục** để điền giá. Đổi vật tư hoặc ngày của dòng thì giá điền sẵn được tra lại (không có báo giá ở ngày đó thì ô về trống). Đơn giá in trên phiếu không bao giờ bị thay. Dòng **có thành tiền** (in hoặc gõ) mà không có đơn giá thì **không** được điền — vẫn bị chặn "có thành tiền nhưng chưa có đơn giá" cho tới khi bạn tự gõ đơn giá (thành tiền ghi vào phiếu, còn công nợ tính SL × giá, nên hai số phải khớp). Khi ghi, hệ thống ghi đúng giá đang hiện trên trang — giá bằng báo giá nên không sinh báo giá tự tạo. Phiếu đã ghi trước đó mà chưa có giá: dùng nút **Điền giá theo báo giá** ở tab Vật tư ngày (hướng dẫn Cán bộ vật tư §3.7).
- **ĐVT:** dòng được ghi theo **ĐVT của danh mục**, và đơn giá mới thành báo giá tự tạo của vật tư. Nếu ĐVT in khác ĐVT danh mục (ví dụ phiếu ghi "bao", danh mục là "tấn"), dòng bị chặn: đổi SL và ĐG về ĐVT danh mục rồi tick **Đã đổi SL / ĐG về …**. Cách viết khác của cùng một đơn vị ("m³", "m3", "khối") không bị chặn.
- **NCC:** trang hiện bên giao in trên phiếu. MST in khác MST của NCC đã chọn thì phải tick xác nhận phiếu đúng của NCC đó; nếu chọn nhầm NCC thì chọn lại ngay trên phiếu.
- Dưới ô SL có số hệ thống đọc được (ví dụ "= 1.500 tấn"). SL dạng "1.500" hay "12,500" có cảnh báo riêng vì dễ lệch 1000 lần — trừ khi dòng có đủ SL, ĐG, thành tiền và SL × ĐG khớp thành tiền (khi đó SL đã được xác nhận). Ngày ở tương lai hoặc cách hôm nay hơn một năm cũng được cảnh báo.
- **Tổng các dòng khác tổng in:** tài liệu in **tổng tiền hàng trước thuế** ("Tổng", "Cộng tiền hàng chưa thuế") thì tổng các dòng được so với số đó; không in thì so với tổng cộng in — khi phần chênh đúng bằng VAT 5 / 8 / 10 % của tổng các dòng, cảnh báo nói thêm "tổng in có thể gồm VAT 8% = …". Có đủ tổng tiền hàng, số thuế và tổng cộng thì hệ thống kiểm thêm tổng tiền hàng + thuế = tổng cộng. Lệch thì phải tick xác nhận đã kiểm với phiếu rồi mới ghi được (vẫn ghi theo các dòng). Sửa số làm câu cảnh báo đổi thì phải tick lại.
- **Cảnh báo màu vàng** (không chặn): SL × ĐG khác thành tiền in. **Lỗi màu đỏ** (chặn ghi): dòng chưa có ngày, chưa gán vật tư, ĐVT khác chưa tick, số không đọc được hoặc quá số chữ số thập phân (SL 4, tiền 2).
- Bấm **Bỏ** để bỏ một dòng AI chép thừa (dòng cộng, dòng trống).
- **Dòng thanh toán, số tiền còn lại** ("Ngày 14/11/2026 chuyển khoản 50,000,000", "Số tiền còn lại …") **không được ghi** từ đây: AI chỉ nêu chúng trong danh sách cảnh báo. Khoản thanh toán nhập tay ở **Công nợ** (tab **Thanh toán** của NCC); hệ thống không so "số tiền còn lại" in trên biên bản với số dư công nợ.

### Thuế GTGT

Tài liệu in thuế (ví dụ "Thuế VAT 8% 7,510,000") thì trang có phần **Thuế GTGT**; tài liệu không in thuế mà cần ghi thì bấm **Thêm thuế GTGT**.

- **Ghi thuế GTGT vào công nợ NCC:** tick sẵn khi đọc được số thuế lớn hơn 0. Tick thì lúc ghi phiếu có thêm **một dòng Thuế HĐ** ở công nợ vật tư của cặp NCC × công trình, vào **ngày của chứng từ** (ngày của phiếu), cùng một lần ghi với các dòng. Module **Công nợ vật tư** phải đã mở; chưa mở thì bỏ tick để chỉ ghi các dòng.
- **Số thuế:** gõ kiểu Việt Nam, phải lớn hơn 0; bên cạnh hiện thuế suất in trên tài liệu.
- **Số hóa đơn:** **bắt buộc** khi ghi thuế — hệ thống không tự điền. Biên bản đối chiếu thường chưa có hóa đơn GTGT: bấm nút gợi ý **Dùng «BBĐC dd/mm/yyyy»** (theo ngày của chứng từ) nếu muốn. Khi có hóa đơn GTGT thật, kế toán mở dòng này ở tab **Hóa đơn** của NCC, điền số hóa đơn, tiền hàng và VAT.

### Ghi và kiểm trùng

Bấm **Ghi … dòng vào sổ phiếu ngày** (nhiều phiếu thì nút ghi rõ, ví dụ **Ghi 5 phiếu (7 dòng) vào sổ phiếu ngày · bỏ qua 1**; thêm "và thuế GTGT" khi ghi thuế). Module **Vật tư – NCC** phải đã mở. Hệ thống kiểm trùng ở **mọi nguồn** (nhập tay, import, Hộp tệp AI) và giữa các phiếu trong ảnh. Các trường hợp sau phải tick mới ghi được:

- **Phiếu đã ghi từ tệp khác mà chưa đủ chắc chắn để tự giữ lại:** cùng NCC và cùng số phiếu, **ở bất kỳ ngày và công trình nào** (hai ảnh của cùng một phiếu có thể bị đọc ra hai ngày khác nhau). Phiếu không có số, hoặc số AI đọc chưa chắc, thì so theo nội dung: có dòng cùng ngày, vật tư và số lượng. Mở hai ảnh ra so; đúng là cùng một tờ giấy thì bỏ qua phiếu. Hai phiếu mang hai số khác hẳn nhau là hai lần giao, không bị báo.
- **Bảng kê công nợ:** bảng kê mang số riêng của nó, nên được so với các phiếu đã ghi theo ngày, vật tư và số lượng. Hệ thống coi một tờ là bảng kê khi nó có dòng ở nhiều ngày, hoặc liệt kê trọn ít nhất hai phiếu khác. **Chỗ hệ thống không báo được:** bảng kê của một ngày được ghi trước, các phiếu lẻ của nó tới sau, mỗi phiếu ở một ảnh. Gặp bảng kê một ngày thì giữ lại, so tay với các phiếu lẻ tới sau.
- **Hai phiếu trong cùng ảnh** có thể là một: cùng số, hoặc phiếu này nằm trọn trong phiếu kia (hai liên của một phiếu, bảng kê và phiếu lẻ của nó). Đúng vậy thì bỏ qua một phiếu.
- **Dòng nhập tay hoặc import** cùng NCC, công trình, **ngày của dòng**, vật tư và số lượng. Nếu là cùng lần giao đã nhập, bấm **Bỏ** dòng đó; chỉ tick khi chắc chắn là lần giao khác.
- **Dòng nhập tay hoặc import gộp nhiều phiếu:** dòng có số lượng **đúng bằng tổng** của một phiếu nhiều chuyến, hoặc của vài phiếu cùng NCC, công trình, ngày và vật tư. Phiếu góp vào tổng có thể nằm ở ảnh khác, kể cả ảnh chưa duyệt hay phiếu đã bỏ qua; câu báo nêu từng cách cộng. Thẻ phiếu báo ngay khi mở trang, kể cả khi ô vật tư hoặc ngày còn trống: lúc đó phần mềm tạm so theo tên in và ngày AI đọc, điền xong thì so lại theo ô đã điền. Dòng đúng bằng một phiếu chỉ có một chuyến cũng được báo sớm như vậy. Gán vật tư khác với vật tư của dòng nhập tay thì phần mềm không còn coi là trùng, kể cả lúc ghi, nên hãy nhìn câu báo trước khi gán. Dòng đó đã gồm phiếu nào thì bỏ qua phiếu đó; chỉ tick khi chắc chắn là lần giao khác. Hai phiếu khác nhau cũng có thể tình cờ cộng đúng bằng một dòng, nên phần mềm chỉ báo, không tự bỏ phiếu.
- **Thuế GTGT:** công nợ đã có thuế của cùng NCC, công trình, trong **cùng tháng** với ngày của chứng từ: dòng **Thuế HĐ**, hóa đơn đã cộng VAT vào nợ thực tế, hoặc phiếu ngày mặt hàng **Thuế GTGT** (có thể thuế này đã được nhập tay); hoặc hai phiếu trong ảnh cùng ghi thuế cho một NCC với cùng số hóa đơn, hay ở cùng công trình và cùng tháng. Nếu là cùng khoản thuế, bỏ tick ghi thuế.

Có trường hợp trùng thì **không ghi gì** và hiện danh sách; tick xác nhận **từng** trường hợp rồi bấm ghi lại. Sửa một phiếu sau khi đã hiện danh sách thì chỉ phiếu đó phải kiểm lại, và chỉ khi sửa thứ dùng để so trùng (NCC, công trình, ngày, số phiếu, vật tư, số lượng, số hóa đơn); dấu tick của các phiếu khác giữ nguyên.

**Sổ đã có — để so sánh:** dòng trong sổ cùng NCC, ngày và vật tư nhưng khác số lượng hoặc khác công trình được hiện để bạn nhìn, không phải tick. Ví dụ "sổ: 1 dòng, tổng 12 · ảnh này: 4 + 4 = 8": có thể người nhập đã gộp cả ngày mà ảnh này mới có hai chuyến, nên xem lại trước khi ghi. Phiếu đã ghi mang số khác hẳn không được tính vào mục này.

Mất mạng lúc bấm ghi thì trang báo **"Chưa nhận được kết quả, bản sửa còn nguyên — bấm ghi lại"**. Bấm lại là an toàn: tệp đã ghi rồi thì hệ thống không ghi lần thứ hai. Nếu trang báo **ứng dụng vừa được cập nhật** thì bấm lại không được: tải lại trang rồi duyệt lại tệp đó.

Cả tệp được ghi trong một lần: kỳ của cặp NCC × công trình đã được NCC ký mà phủ **bất kỳ ngày nào của các dòng** (hoặc ngày của chứng từ khi ghi thuế) thì báo lỗi kèm số thứ tự phiếu, không phiếu nào và không dòng thuế nào được ghi. Mỗi dòng mang ghi chú **"Hộp tệp AI #<số tệp> · phiếu <số phiếu>"**; dòng thuế mang nội dung **"Thuế GTGT theo chứng từ ngày dd/mm/yyyy — Hộp tệp AI #<số tệp>"**. Tab **Đã chuyển** có link tới trang phiếu ngày của NCC (lọc theo công trình). Sửa hay xóa dòng đã ghi ở trang phiếu ngày như phiếu nhập tay; sửa dòng thuế ở tab **Hóa đơn** của NCC.

**Sau khi ghi**, trang của tệp liệt kê từng phiếu đã ghi vào NCC, công trình, ngày nào, kèm link; còn bao nhiêu dòng trong sổ; dòng nào chưa có đơn giá; dòng nào có giá mà chưa vào công nợ và vì sao; các phiếu được giữ lại vì trùng, và các phiếu đã bỏ qua. Các con số được đọc từ sổ mỗi lần mở trang, nên đổi theo việc sửa, xóa và chốt kỳ sau đó.

### Rà soát trùng

Nhập hết một đợt ảnh rồi mở **Rà soát trùng**. Mỗi thẻ là một tờ phiếu có thể đã chụp nhiều lần, ghi rõ: chụp mấy lần, ở những tệp nào, chỗ nào trong ảnh, mỗi bản đang ở đâu (đã ghi sổ, giữ lại, chờ duyệt) và vì sao nghi. Bấm **So ảnh** để xem các ảnh cạnh nhau; chỗ tô vàng là chỗ khác bản được giữ. Tên NCC trong sổ khác tên in trên phiếu thì thẻ ghi cả hai, và chỉ tô vàng khi tên in trên hai phiếu khác nhau. Còn ảnh chưa duyệt thì đầu trang nhắc: ghi xong hết thì danh sách mới đủ.

- **Chắc chắn trùng:** cùng NCC, số phiếu, ngày và số lượng từng dòng, và không phải gỡ gì khỏi sổ. Các tờ được chọn sẵn; bấm **Xác nhận … tờ đã chọn** một lần cho tất cả. Bỏ dấu tờ nào muốn xem riêng.
- **Cần xem:** số không rõ, có chỗ đọc khác nhau, bản giữ lại có thứ mà bản trong sổ không có (đơn giá, thuế, công trình khác), hoặc phiếu **đã vào sổ hai lần**. Xét từng thẻ: chọn **Giữ bản này**, đánh dấu **Là phiếu khác** nếu trong thẻ có bản không thuộc tờ đó, đọc phần mềm sẽ làm gì, rồi bấm:
  - **Cùng một phiếu:** giữ một bản, các bản kia không được ghi. Bản thừa đang có trong sổ thì được gỡ, kèm công nợ và dòng thuế của nó; trước khi gỡ, trang hỏi lại và nêu thứ chỉ bản đó có. Kỳ đã ký, hoặc dòng của bản thừa đã bị sửa sang NCC / công trình khác, thì không gỡ và trang nêu lý do.
  - **Không phải trùng:** các phiếu là các lần giao khác nhau. Phiếu đang giữ lại được ghi ngay vào sổ; cặp này không bị báo lại nữa. Còn điều phải xác nhận (ví dụ sổ có dòng nhập tay giống hệt) thì thẻ hiện các câu phải tick rồi mới ghi được.
- **Các bản đều chưa duyệt:** xác nhận là cùng tờ thì tệp nào được ghi trước, phiếu vào sổ từ tệp đó. Tệp mà mọi phiếu đều là bản chụp lại thì tự đóng, không phải mở ra duyệt.
- **Thẻ có từ ba bản trở lên:** bản được giữ là một tờ riêng, còn các bản kia mới là chụp lại của nhau thì đánh dấu **Là phiếu khác** ở mọi bản kia rồi bấm **Tách phiếu …**; các bản kia được xét tiếp ở thẻ riêng.
- **Phiếu lẻ nằm trong bảng kê:** bảng kê được giữ, phiếu lẻ không ghi nữa. Nếu phiếu lẻ đã ghi mà bảng kê chưa, thẻ hướng dẫn bỏ các dòng đó khi duyệt bảng kê.
  - Mỗi dòng của bảng kê chỉ tính cho **một** phiếu lẻ. Hai chuyến cùng khối lượng trong một ngày thì bảng kê phải có đủ hai dòng trong sổ; chỉ có một dòng thì phiếu lẻ thứ hai vẫn phải được ghi.
  - Phiếu giống một phiếu lẻ đã tính vào bảng kê thì thẻ đặt nó cạnh phiếu lẻ đó và hỏi có phải bản chụp lại không.
  - Phiếu lẻ có đơn giá mà bảng kê còn dòng chưa có giá thì thẻ nhắc trước khi gỡ, vì gỡ phiếu lẻ có thể làm thiếu công nợ.
- **Có thể đã nhập tay vào sổ:** liệt kê các dòng nhập tay hoặc import đúng bằng một phiếu, hoặc bằng tổng vài phiếu, mà trong đó còn phiếu chờ duyệt hoặc đang giữ lại. Mỗi mục nêu từng cách cộng, kèm link tới trang phiếu ngày và các tệp. So với ảnh: cùng lần giao thì bỏ qua phiếu đó khi duyệt tệp; lần giao khác thì duyệt như thường. Mục này chỉ để xem và không tính vào số ở link **Rà soát trùng**. Dòng nhập tay hoặc import không bao giờ bị gỡ từ trang này.
- **Đã xử lý:** cuối trang liệt kê mọi quyết định. Bấm nhầm thì bấm **Xét lại**, các phiếu quay về danh sách. Phiếu đã bỏ qua trong một tệp đã ghi hoặc đã bỏ thì không xét lại được: nếu là phiếu khác thì nhập tay ở trang phiếu ngày của NCC. Bản trong sổ bị xóa sau đó thì quyết định được nêu là "không còn bản nào trong sổ" để bạn xét lại. **Đọc lại** một tệp thì các quyết định về tệp đó hết hiệu lực.

### Đánh dấu ảnh đã kiểm tra và duyệt

Cũng ở trang **Rà soát trùng**, mục **Đánh dấu ảnh đã kiểm tra** liệt kê các ảnh phiếu giao hàng đã ghi.

- Ảnh mà mọi phiếu đã có trong sổ, hoặc là bản chụp lại của phiếu đang có trong sổ: bấm **Đã kiểm tra và duyệt … ảnh đã đủ** để đánh dấu cả đợt, hoặc bấm ở từng ảnh.
- Ảnh có phiếu không vào sổ mà hệ thống không thấy bản nào khác: trang nêu lý do, đọc rồi đánh dấu riêng ảnh đó.
- Ảnh **còn phiếu chờ xét** thì chưa đánh dấu được.

Ảnh đã đánh dấu có nhãn ở danh sách tệp. Sổ thay đổi sau đó làm ảnh không còn đủ thì cạnh dấu hiện **Có thay đổi, cần xem lại**. Bấm **Bỏ dấu** để gỡ dấu. Dấu này không khóa sổ: sửa, xóa phiếu ngày vẫn như thường.

### Sửa khi đã ghi nhầm

- **Nhầm công trình:** ở trang phiếu ngày của NCC, sửa công trình của dòng rồi lưu.
- **Nhầm NCC:** ở NCC đã ghi nhầm, xóa các dòng ở trang phiếu ngày, xóa dòng Thuế HĐ ở tab **Hóa đơn** (nếu có), rồi ở tab **Đối chiếu** xóa kỳ mang ghi chú «Tự tạo khi có phát sinh trong tháng» nếu kỳ đó không còn phiếu nào. Sau đó ghi lại cho đúng NCC: nhập tay, hoặc bấm **Bỏ** tệp rồi tải ảnh lên lại.
- **Phiếu nằm trước một kỳ đối chiếu đã có** (đã ghi mà chưa vào công nợ; trang của tệp nêu cách sửa này khi nó có tác dụng): kỳ chỉ nối tiếp về sau, nên phiếu cũ hơn không tự có kỳ. Nếu trang báo có kỳ **đã ký** thì cần admin gỡ ký trước; nếu báo ngày của dòng **không sau ngày chốt số dư đầu kỳ** thì để nguyên, vì phiếu đó coi như đã nằm trong số dư.
  1. Ở tab **Đối chiếu** của cặp, xóa các kỳ nằm sau ngày của phiếu và nhớ lại từ ngày, tới ngày của chúng.
  2. Ở trang phiếu ngày, mở dòng cũ đó và lưu lại. Hệ thống tạo kỳ của tháng đó và đưa các dòng có giá vào công nợ.
  3. Quay lại tab **Đối chiếu**, bấm **Tạo kỳ đối chiếu** để thêm lại các kỳ vừa xóa, kỳ sớm trước.

## 4c. Chủ Doanh Nghiệp: Duyệt Biên Bản Nghiệm Thu

Giá trị CĐT của nghiệm thu đi vào **số CĐT** ở trang chi tiết hợp đồng của dự án — kiểm kỹ trước khi ghi. Dự án và đối tác lấy theo lựa chọn lúc xác nhận.

- **Đối tác:** biên bản xác nhận với **đội thi công** thì giá trị in được điền vào **giá trị nội bộ** (tiền giao khoán cho đội) và giá trị CĐT để trống — gõ giá trị nghiệm thu với chủ đầu tư cho từng dòng. Biên bản với chủ đầu tư (hoặc không rõ đối tác) thì giá trị in là giá trị CĐT.
- **Ngày nghiệm thu, đợt, người nghiệm thu:** điền sẵn từ biên bản, sửa được; ghi cho mọi dòng. Ngày trống, ở tương lai hoặc cách hôm nay hơn một năm có cảnh báo.
- **Hạng mục:** chọn hạng mục của dự án cho mỗi dòng; hệ thống chọn sẵn khi chữ in trùng mã hoặc tên của đúng một hạng mục. Chưa chọn thì không ghi được. Hạng mục chưa có thì thêm ở **Danh mục → Dự án** rồi tải lại trang.
- **Giá trị CĐT, giá trị nội bộ:** gõ kiểu Việt Nam (125.500.000), tối đa 2 chữ số thập phân. Ô trống phải gõ trước khi ghi. Biên bản in tiền kiểu Anh ("125,500,000") được đổi tự động sang kiểu Việt Nam, kèm thông báo kiểm lại với tài liệu.
- **Kết luận:** Đạt / Không đạt / Đạt một phần (đọc từ chữ in; "Chưa đạt", "Ko đạt" là Không đạt; không hiểu thì để trống). **Số lỗi:** số nguyên, trống là 0. Khối lượng in trên biên bản được giữ ở ghi chú ("KL: …").
- AI bỏ sót dòng thì bấm **Thêm dòng**; dòng thừa thì bấm **Bỏ**. Cảnh báo màu vàng khi tổng giá trị CĐT các dòng khác tổng in.

Bấm **Ghi … dòng nghiệm thu** (module **Dự án** phải đã mở). Hệ thống kiểm trùng ở **mọi nguồn** (nhập tay, import, Hộp tệp AI): dòng cùng dự án, cùng nội dung (không phân biệt hoa thường, dấu cách thừa) và cùng giá trị CĐT, **ở bất kỳ hạng mục nào**. Có trường hợp trùng thì không ghi gì; tick xác nhận từng trường hợp rồi ghi lại.

Cả biên bản được ghi trong một lần; mỗi dòng mang ghi chú **"Hộp tệp AI #<số tệp>"**. Tab **Đã chuyển** có link tới tab **Nghiệm thu** của dự án. Hệ thống **không** tự lưu biên bản vào hồ sơ dự án: trang của tệp có nút **Lưu vào hồ sơ dự án** (tạo tài liệu loại "Nghiệm thu" ở tab Hợp Đồng và gắn tệp làm bản scan) — bấm nếu muốn giữ bản giấy.

Không muốn ghi dòng nào (biên bản không có số tiền, AI đọc sai cả biên bản): bấm **Không ghi dòng — chỉ giữ tóm tắt** ở trang duyệt, rồi **Lưu vào hồ sơ dự án** nếu cần. Nút này có ở mọi trang duyệt (phiếu giao hàng, nghiệm thu, dự toán).

## 4d. Chủ Doanh Nghiệp: Duyệt Dự Toán

Dòng dự toán đi vào các tab **Dự toán**, **Định mức**, **Dự toán điều chỉnh** và **Cân đối VT** của dự án. Dự án lấy theo lựa chọn lúc xác nhận.

- **Hạng mục:** chọn cho mỗi dòng; hệ thống chọn sẵn khi nhóm in phía trên dòng trùng mã hoặc tên của đúng một hạng mục. Bảng tách đơn giá **Vật liệu / Nhân công / Máy thi công** thì mỗi phần là một dòng riêng (ghi "phần VL / NC / MTC"); hệ thống chọn sẵn hạng mục của phần đó khi dự án chỉ có đúng một hạng mục như vậy (vd. "HM1-NC").
- **Mã:** điền sẵn mã hiệu in trên giấy; dòng không có mã thì gõ mã. **Tên, ĐVT** điền sẵn, sửa được.
- **Khối lượng, đơn giá:** gõ kiểu Việt Nam (12,345; 1.234.567); khối lượng tối đa 4, đơn giá tối đa 2 chữ số thập phân. Dự toán in số kiểu Anh ("1,234,567.00") được đổi tự động sang kiểu Việt Nam ("1.234.567,00", giữ nguyên số chữ số thập phân in), kèm thông báo kiểm lại với tài liệu. Dưới ô khối lượng có số hệ thống đọc được; dạng "1.500" có cảnh báo vì dễ lệch 1000 lần. Thành tiền ghi vào dự toán **luôn là KL × ĐG** do hệ thống tính (hiện dưới ô "Thành tiền in").
- **Thành tiền in** chỉ để kiểm: lệch KL × ĐG quá mức làm tròn của số in thì dòng bị chặn — sửa số, hoặc xóa ô thành tiền in.
- Bấm **Thêm dòng** / **Bỏ** để thêm dòng AI bỏ sót hoặc bỏ dòng thừa. Cảnh báo màu vàng khi tổng các dòng khác tổng in.
- Dự toán dài hơn 300 dòng (AI chỉ chép phần đầu), PDF quá 10 trang, hoặc lần đọc quá lâu / quá trần chi phí: **không ghi được** ở đây — nhập bằng workbook DT-HĐ-TT của đội ở **Quản trị → Import**.

Dự án **đã có dòng dự toán** thì phải tick **"Các dòng trên sẽ được thêm, không thay thế"**: hộp tệp không bao giờ sửa hay thay dòng có sẵn; dòng trùng phải xóa tay ở tab Dự toán.

**Trùng hạng mục và mã:** Định mức, Dự toán điều chỉnh và Cân đối VT nối số liệu thực tế / phát sinh vào dòng dự toán theo (hạng mục, mã), nên hai dòng cùng hạng mục và mã bị cộng hai lần. Bấm ghi mà có dòng trùng (trong chính dự toán này, hoặc với dòng đang có) thì hệ thống không ghi gì và hiện danh sách; sửa mã / hạng mục, bỏ dòng, hoặc tick xác nhận từng trường hợp rồi ghi lại. Nếu trong lúc duyệt có người vừa thêm dòng dự toán, bấm ghi cũng hỏi lại.

Báo giá không phải dự toán: báo giá của nhà cung cấp là loại **Báo giá nhà cung cấp** (§4e), báo giá của đội là văn bản khác.

Bấm **Thêm … dòng vào dự toán** (module **Dự án** phải đã mở). Cả dự toán được ghi trong một lần; mỗi dòng mang ghi chú **"Hộp tệp AI #<số tệp>"**. Tab **Đã chuyển** có link tới tab **Dự toán** của dự án. Hệ thống không tự lưu tệp vào hồ sơ dự án; bấm **Lưu vào hồ sơ dự án** ở trang của tệp nếu muốn giữ bản giấy.

## 4e. Chủ Doanh Nghiệp: Duyệt Báo Giá Nhà Cung Cấp

Báo giá đã nhận được coi là **giá đã thỏa thuận** và là **đơn đặt hàng** với NCC: các giá ghi từ đây vào trang **Vật tư NCC → <NCC> → Báo giá**, và từ **ngày hiệu lực** trở đi được **tự điền làm đơn giá** cho phiếu ngày của NCC đó (như báo giá nhập tay). **Số lượng** của từng dòng được giữ làm số lượng đặt của **cặp NCC × công trình đã chọn lúc xác nhận**, để so với phiếu nhập thực tế ở tab **Báo giá ↔ Thực nhập** của NCC (xem hướng dẫn Cán bộ vật tư §3.6). NCC và công trình lấy theo lựa chọn lúc xác nhận, không sửa ở đây. Tệp xác nhận trước bản cập nhật này mà chưa chọn công trình thì không ghi được: bấm **Bỏ** rồi tải tệp lên lại, chọn công trình khi xác nhận.

**Máy đọc chép gì.** Ngày, số báo giá, bên báo giá (tên, MST), câu về VAT ("Giá trên đã bao gồm VAT", "chưa VAT"…), thuế suất nếu in, tổng cộng, và **mọi dòng hàng** theo thứ tự: tên, ĐVT, SL, đơn giá in, thành tiền, %CK, thành tiền sau chiết khấu. Dòng tiêu đề, dòng tổng, dòng thuế, chữ ký bị bỏ. Máy đọc chép **tối đa 300 dòng hàng**; báo giá dài hơn thì nó dừng ở dòng 300 và trang có cảnh báo — nhập tay các dòng sau ở trang Báo giá của NCC. Báo giá dạng **Excel** được gửi cả workbook (tối đa 10 sheet × 320 dòng × 40 cột); bảng dài hơn thì trang có cảnh báo "các dòng sau bị cắt". Báo giá in số kiểu Anh ("95,148", "18.0") được đổi tự động sang kiểu Việt Nam, kèm thông báo kiểm lại.

**Giá ghi là giá trước VAT, sau chiết khấu:**

- Giá in **đã gồm VAT**: giá ghi = giá in × (1 − %CK) ÷ (1 + VAT%). Ví dụ giá in 95.148, CK 18 %, VAT 8 %: 95.148 × 0,82 ÷ 1,08 = **72.242**.
- Giá in **chưa gồm VAT**: giá ghi = giá in × (1 − %CK).
- Dòng không có cột chiết khấu thì %CK = 0. Giá làm tròn tới đồng.

Lý do: phiếu ngày lưu giá trước VAT (thuế ghi riêng), nên ghi giá đã gồm VAT vào Báo giá sẽ bị tính thuế hai lần.

Trên trang duyệt:

- **Ngày hiệu lực:** điền sẵn ngày của báo giá, sửa được; bắt buộc. Ngày ở tương lai hoặc cách hôm nay hơn một năm có cảnh báo.
- **Giá in trên báo giá:** chọn **Giá in đã gồm VAT** (rồi chọn thuế suất **0 / 5 / 8 / 10 %** — điền sẵn chỉ khi báo giá in thuế suất) hoặc **Giá in chưa gồm VAT**. Hệ thống chọn sẵn theo câu VAT in trên báo giá; báo giá không ghi rõ thì phải chọn. Đổi lựa chọn thì giá ghi của mọi dòng tính lại.
  - Phiếu ghi "đã gồm VAT" mà không in thuế suất: dưới lựa chọn có **băng vàng** "Báo giá không in thuế suất — chọn thuế suất để ra giá ghi", và nếu NCC này đã có báo giá ghi từ Hộp tệp AI thì kèm nút **Lần trước với NCC này: 8% (tệp #4, báo giá 23/11/2026)** — bấm một lần là chọn thuế suất đó. Hệ thống không bao giờ tự chọn; chọn xong thì băng biến mất.
  - Nút chỉ hiện khi dòng giá gần nhất của NCC thật sự được ghi từ tệp đó (có trong phần đã chuyển của tệp), **chưa sửa lần nào** sau khi ghi và giá lưu còn đúng bằng giá tính từ ghi chú. Dòng đó đã sửa ở trang Báo giá (sửa giá, ghi chú hay ngày — kể cả đổi ngày chứng từ), hoặc lúc duyệt đã gõ tay / chọn giá theo thành tiền, thì chỉ hiện chữ **"… kiểm lại thuế suất"**, không có nút. Dòng giá gần nhất không ghi từ Hộp tệp AI (nhập tay, ghi chú chép lại) hoặc lần trước "chưa gồm VAT" thì không hiện gì.
  - Lần trước là **8 %** mà ngày hiệu lực **sau 31/12/2026** (mức giảm còn 8 % chỉ áp dụng đến hết ngày đó): chỉ hiện chữ nhắc **hỏi lại NCC thuế suất**, không có nút; vẫn tự chọn 8 % trong danh sách được.
- **Từng dòng:** tick ở cột đầu (tick sẵn) để ghi; bỏ tick để không ghi dòng đó.
- **Cột Giá sau CK (như in):** ĐG × (1 − %CK), chưa trừ VAT — để so với giấy. Dưới số là **trạng thái đối chiếu** (bằng chữ): hệ thống tính SL × ĐG × (1 − CK) và so với **thành tiền sau chiết khấu in** (không in thì với **thành tiền in**):
  - **Khớp** — hai bên ra cùng đơn giá sau CK (lệch không quá 1 đồng, hoặc nửa đồng mỗi đơn vị khi NCC làm tròn đơn giá trước khi nhân). Phiếu chỉ in cột "Thành tiền" mà cột đó đã trừ CK cũng được nhận ra là Khớp;
  - **Khớp ĐG — %CK chưa đối chiếu** — thành tiền in khớp SL × ĐG, nhưng có %CK mà không có số nào để kiểm %CK;
  - **Không đối chiếu được: <lý do>** — thiếu số để so (không in SL, không in thành tiền, SL quá 6 chữ số thập phân…);
  - **Lệch** — số in không khớp. Thường là máy đọc chép nhầm một số, hoặc NCC làm tròn thành tiền tới trăm / nghìn.

  Phép so bắt được hầu hết lỗi chép số nhưng không phải mọi lỗi lệch 1 đồng ở đơn giá: khi SL rất nhỏ (như SL 1), hoặc %CK từ 50 % trở lên, sai 1 đồng vẫn nằm trong dung sai làm tròn.
- **Cột Giá ghi (trước VAT):** tính sẵn theo công thức trên cho dòng **Khớp**, **Khớp ĐG** và **Không đối chiếu được** (như trước). Chưa chọn VAT thì ô ghi "chọn VAT". Dòng **Lệch** để **trống** (ô ghi "chọn giá", lỗi đỏ "số in lệch — chọn giá"), dưới ô hiện **Tính X ≠ in Y** và hai nút:
  - **Theo ĐG × CK: …** — giá tính từ đơn giá in như dòng khớp;
  - **Theo thành tiền sau CK in ÷ SL: …** (hoặc **Theo thành tiền in × (1 − CK) ÷ SL: …** khi phiếu chỉ in thành tiền) — giá suy ra từ thành tiền in.

  Số đầu trên nút là **số như in** (chưa trừ VAT) để so với giấy; đã chọn thuế suất thì nút ghi thêm **"→ ghi 72.016"** — giá trước VAT sẽ lưu. Cả hai nút đều quy về giá trước VAT và đổi theo khi đổi thuế suất. Bấm lại nút kia để đổi.
- **Gõ đè giá:** gõ được ở mọi dòng (đồng nguyên, kiểu Việt Nam: 72.242). Giá gõ tay **thắng** mọi giá tính, **không đổi theo VAT**, và phải là **giá trước VAT** — đừng gõ số như in khi giá in đã gồm VAT. Bấm **Theo giá tính** để bỏ số đã gõ.
- **Tổng:** dưới các cảnh báo có một dòng so tổng sau chiết khấu các dòng với **TỔNG CỘNG** in: khớp (chữ xám), khác (chữ vàng), hoặc "Chưa so được với tổng in: dòng …" khi có dòng không tính được (kể tên tối đa 10 dòng). Dòng có thành tiền sau CK in, hoặc chỉ in cột "Thành tiền" đã trừ CK mà hiện **Khớp**, thì cộng đúng số in của dòng; dòng khác cộng SL × ĐG × (1 − CK). Dòng tổng chỉ để báo, không đổi trạng thái của dòng nào.
- **Vật tư:** hệ thống tìm vật tư trong danh mục có **tên giống tên in** (không phân biệt hoa thường, dấu, dấu câu, khoảng trắng):
  - đúng một vật tư giống tên **và** cùng ĐVT ("m³" = "m3" = "khối", "Cái" = "cái") → chọn sẵn vật tư đó;
  - có vật tư giống tên mà không chọn sẵn được (khác ĐVT, hoặc nhiều vật tư) → dòng **để trống**, dưới ô có nút **Giống tên: …** để chọn nhanh; bạn chọn một vật tư (nút hoặc ô tìm kiếm) hoặc tự tick **Tạo vật tư mới** — dòng này không bao giờ tự tạo vật tư mới;
  - không có vật tư nào giống tên → dòng tick sẵn **Tạo vật tư mới** với tên và ĐVT lấy từ báo giá, sửa được.

  Ô **Tạo vật tư mới cho dòng chưa chọn** ở đầu cột Vật tư tick một lần cho mọi dòng đang để trống; bỏ tick thì mọi dòng đang tạo mới về để trống. Chỉ dòng tick **Tạo vật tư mới** mới tạo vật tư: vật tư mới là loại vật liệu, mã tự cấp **VTBG-0001, VTBG-0002…**, xem và sửa ở **Danh mục → Vật tư**. Hai dòng tạo cùng một vật tư (trùng tên và ĐVT), hay hai dòng gán cùng một vật tư, bị chặn — mỗi vật tư một giá.
- **ĐVT khác:** vật tư có sẵn mà ĐVT khác ĐVT in (ví dụ báo giá theo kg, danh mục theo tấn) thì giá ghi là giá theo **ĐVT danh mục**: đổi số ở cột Giá ghi (ví dụ giá kg × 1.000) rồi tick **Đã đổi giá ghi về giá theo «tấn»**. Chưa tick thì không ghi được (server cũng kiểm lại). Đổi vật tư thì phải tick lại.
- **Cảnh báo màu vàng** (không chặn): SL × ĐG khác thành tiền in (khi dòng còn có thành tiền sau chiết khấu để đối chiếu); MST in khác MST của NCC đã chọn; số in không đọc được; dòng tạo mới mà danh mục đã có vật tư giống tên. SL × ĐG × (1 − CK) khác thành tiền sau chiết khấu in giờ là trạng thái **Lệch** của dòng, không còn là cảnh báo. **Lỗi màu đỏ** (chặn ghi): **số in lệch — chọn giá**, chưa có giá ghi, giá không phải đồng nguyên, chưa chọn vật tư, ĐVT khác chưa tick, vật tư mới thiếu tên / ĐVT.
- **NCC đã bị xóa** khỏi danh mục sau khi xác nhận: trang không hiện bảng duyệt mà báo rõ; giữ tệp dạng chỉ tóm tắt, hoặc bỏ tệp rồi tải lên lại với NCC đúng.

Bấm **Ghi vào Báo giá**. Module **Vật tư – NCC** phải đã mở; có dòng tạo vật tư mới thì module **Dữ liệu nền tảng** cũng phải đã mở (chỉ gán vật tư có sẵn thì không cần).

**Báo giá cùng ngày:** NCC đã có báo giá đang dùng cho **cùng vật tư, cùng ngày hiệu lực** (nhập tay, tự tạo từ phiếu, hay từ hộp tệp) thì hệ thống **không ghi gì** và hiện danh sách. Cùng ngày thì giá ghi sau **lặng lẽ thắng** khi tự điền phiếu, nên tick xác nhận **từng** trường hợp chỉ khi đúng là giá mới, rồi bấm ghi lại. Đổi ngày hiệu lực, vật tư hay dòng ghi sau khi đã hiện danh sách thì phải kiểm lại. Nếu đúng lúc bấm ghi có người vừa nhập báo giá cùng ngày, hệ thống cũng không ghi gì và hiện danh sách mới.

Cả báo giá được ghi trong một lần — vật tư mới, các giá, và **chứng từ báo giá** của cặp NCC × công trình (mỗi dòng đã ghi một dòng chứng từ: vật tư, tên và ĐVT in, **số lượng in**; số lượng không đọc được thì để trống và tab so sánh hiện "Không đọc được SL"): lỗi ở bất kỳ dòng nào thì không vật tư mới, không giá, không chứng từ nào được ghi. Mỗi giá mang ghi chú **"Hộp tệp AI #<số tệp>: <tên in> — giá in …, CK …%, đã gồm VAT …% / chưa gồm VAT"** để đối chiếu với báo giá giấy. Tab **Đã chuyển** có link tới trang **Báo giá** của NCC; sửa hay xóa giá ở đó như giá nhập tay. Không muốn ghi giá nào: bấm **Không ghi dòng — chỉ giữ tóm tắt**.

---

## 4f. Chủ Doanh Nghiệp: Sổ Ngân Hàng — Đối Chiếu Chi NCC

Mục đích: tìm khoản chi ngân hàng trả nhà cung cấp (TK 331) mà sổ công nợ vật tư chưa ghi, theo công trình. Hệ thống **không dùng AI** cho việc này: sổ ngân hàng không bao giờ được gửi cho máy đọc.

**Xuất tệp.** Ở phần mềm kế toán, xuất **Sổ chi tiết tài khoản** cho **toàn bộ TK 112** (không chọn riêng một tài khoản con) **từ đầu năm đến hiện tại**, dạng .xlsx (mã chữ TCVN3 của phần mềm cũ đọc được). Mẫu này có cột **Ông bà** (người nhận) và cột **TK đối ứng** kèm mã đối tượng (vd. `33105:MÃ`), nhờ đó trang khớp được theo đúng NCC. **Sổ tiền gửi Ngân hàng** vẫn đọc được nhưng không có người nhận. Không dùng sổ TK 331: bộ đọc chỉ lấy dòng chi ngân hàng trả TK 331, nên sổ 331 ra gần như 0 dòng. Mỗi lần tải tệp mới thì bỏ tệp cũ ở danh sách — trang tệp cũ cũng báo **đã có tệp sổ ngân hàng mới hơn**. **Sổ chi tiết TK** của một tài khoản (tiêu đề có số tài khoản) cũng đọc được, nhưng không có mục "ERP có, sổ ngân hàng không có": chỉ sổ phủ mọi tài khoản ngân hàng mới cho biết một khoản chắc chắn không đi qua ngân hàng. Vì vậy sổ chi tiết tài khoản không ghi số tài khoản được coi là toàn bộ TK 112 — đừng xuất nó cho một tài khoản con.

**Mở bảng đối chiếu.**

1. Tải tệp lên, tick tệp ở tab **Chờ cho AI đọc**, bấm **Nhận diện mẫu Excel**. Tệp được nhận là **Sổ ngân hàng (phần mềm kế toán)** và sang tab **Chờ xác nhận**. Tệp này không xác nhận thành loại khác được.
2. Mở tệp, bấm **Mở bảng đối chiếu**. Hệ thống đọc cả tệp và kiểm **tổng phát sinh** và **số dư** (đầu kỳ + Thu − Chi = cuối kỳ, số dư từng ngày liền mạch). Lệch thì báo lý do và không mở — xuất lại tệp.
3. Tệp sang tab **Đã chuyển**; trang của tệp từ đây là bảng đối chiếu. Mở bảng không ghi gì vào sổ công nợ hay trang Chi tiền Dự án — chỉ ghi khi chủ tick dòng và bấm **Ghi** (xem **Ghi vào sổ công nợ** dưới).

**Trang đối chiếu** tính lại mỗi lần mở với dữ liệu ERP lúc đó: nhập thêm khoản còn thiếu vào sổ công nợ thì lần mở sau dòng đó thành **Đã ghi sổ**, không cần thao tác gì thêm. Đầu trang ghi loại sổ, kỳ, số dòng chi TK 331, **số dư cuối kỳ** (để so với app ngân hàng), ngày dữ liệu ERP (khoản thanh toán vật tư mới nhất) và các cảnh báo (quy tắc không còn dự án, tệp mới hơn, dòng NCC hoàn tiền và dòng Chi âm TK 331 — bút toán đảo — không đối chiếu). Bảng **Tổng hợp theo công trình** cho số UNC và tổng tiền theo từng mục. Mỗi dòng chi TK 331 nằm ở đúng một mục:

| Mục | Nghĩa |
|---|---|
| **Chưa ghi nhận** | Không thấy ở sổ công nợ NCC lẫn trang Chi tiền Dự án — cần nhập. Nhóm theo công trình (sổ có người nhận: rồi theo NCC đã gán, nhóm **Chưa gán NCC** cuối); cột **Gợi ý** chỉ dòng ERP gần bằng để kiểm tay. Có mốc chuyển đổi thì chỉ gồm UNC sau mốc. |
| **Chi TK 331 chưa xếp loại** | Diễn giải không theo cách viết trả NCC và không quy tắc nào bắt. |
| **Có ở Chi tiền Dự án, chưa có ở sổ công nợ NCC** | Khoản có ở trang Chi tiền Dự án (UNC so cột chuyển khoản, PC so cột tiền mặt) nhưng sổ công nợ NCC chưa có. |
| **Sau ngày dữ liệu ERP** | Ngày UNC sau khoản thanh toán vật tư mới nhất trong ERP — có thể chỉ là chưa kịp nhập. |
| **Đã ghi sổ** (thu gọn) | UNC đã ghi từ trang này (lý do **ghi từ sổ ngân hàng, lô #N**), hoặc sổ công nợ có dòng thanh toán cùng công trình, bằng TT hoặc HĐ, gần ngày. Người nhận đã gán NCC thì dòng của đúng NCC đó được khớp trước; sổ không có người nhận thì mục này không khẳng định đúng NCC. Dòng tô màu (lệch nhiều ngày, khác công trình, khớp dòng của NCC khác, số tròn dễ nhầm) xếp đầu, nên liếc lại. |
| **ERP có, sổ ngân hàng không có** | Chỉ với sổ phủ mọi tài khoản ngân hàng (Sổ tiền gửi Ngân hàng, Sổ chi tiết tài khoản toàn bộ TK 112): khoản thanh toán NCC trong ERP, ngày trong kỳ của tệp, không khớp UNC nào — thường là đội trả tiền mặt hoặc ghi khác ngày. Nhóm theo Chủ thể rồi công trình; dòng trước mốc chuyển đổi tách ra phần thu gọn cuối mục. |
| **Trước mốc chuyển đổi** (thu gọn) | UNC chưa khớp có ngày tới hết mốc chuyển đổi công nợ vật tư: công nợ trước mốc đã chốt bằng số dư chuyển đổi, nên chỉ xem và đối chiếu tay, không nhập lại từng dòng. Chưa có mốc thì trang ghi **Chưa có mốc chuyển đổi công nợ vật tư** và không tách mục này. |
| **Ngoài phạm vi** (thu gọn) | Điện, nước, người nhận đã gán **Không phải NCC** và các nhóm do quy tắc "ngoài phạm vi" bắt; có tổng theo nhóm và xem được từng dòng. Dòng người nhận đã gán NCC mà quy tắc vẫn loại được tô màu và xếp đầu — kiểm lại quy tắc. |

**Gán công trình và NCC.** Khu này ở đầu trang, mở sẵn khi còn việc phải gán, gồm hai bảng riêng: **nội dung chuyển khoản → công trình** và **mã đối tượng → NCC**. Những gì đã lưu dùng chung cho mọi tệp sổ ngân hàng; mọi lần lưu, sửa, xóa được ghi nhật ký. Gợi ý chỉ điền sẵn vào ô chọn, **chưa tick và chưa có hiệu lực** cho tới khi lưu.

**Bảng 1. Nội dung → Công trình.** Mỗi dòng là một cụm từ trong diễn giải (vd. tên công trình viết tắt) và mọi UNC có cụm đó. Mã đối tượng không quyết định công trình: cùng một mã NCC có thể trả cho nhiều công trình.

- Cụm đã biết được điền sẵn công trình đề xuất. Cụm mà diễn giải không nói rõ công trình nào trong hai công trình thì đề xuất **A hoặc B (chọn khi ghi)**: UNC được đối chiếu với cả hai, và lúc ghi vào sổ công nợ phải chọn một ở từng dòng.
- Các dòng dưới tiêu đề **Chưa rõ công trình** chưa có đề xuất: tự chọn công trình, hoặc chọn **Không thuộc công trình (chi phí công ty)** để đưa ra ngoài phạm vi đối chiếu.
- Bấm vào diễn giải để xem từng UNC: ngày, chứng từ, số tiền, người nhận, mã, diễn giải đầy đủ. Dòng ghi **N UNC không theo cách viết trả NCC** thì mở xem trước khi nhận đề xuất.
- Tick các dòng đúng, bấm **Xem trước** rồi **Lưu N quy tắc**. Khi đã tick, các nút này nằm trên thanh nổi **Bảng 1** ở góc dưới phải màn hình, nút của bước kế tiếp tô đậm; kết quả xem trước hiện ngay dưới bảng. Mỗi dòng đã lưu thành một **quy tắc diễn giải** (xem dưới), nên sửa hay xóa ở bảng quy tắc cuối trang. Đổi lựa chọn sau khi xem trước thì phải xem trước lại. Cụm bắt nhiều hay ít hơn số UNC bảng đang xếp thì trang báo để kiểm lại.
- Quy tắc áp cho mọi UNC có cụm đó, kể cả ở các tệp sau. Cụm quá chung, hay chưa vừa ý, thì bấm **Dùng cụm khác** để tự viết quy tắc.
- Diễn giải chỉ ghi chung chung (vd. "Trả tiền vật tư đợt 2") thì trang ghi **diễn giải không nói công trình nào** và không cho lập quy tắc từ đó: chọn công trình ở từng dòng khi ghi vào sổ công nợ.
- Dưới ô chọn có dòng **khớp chéo cả dự án cùng họ** khi công trình có dự án khác cùng phần mã trước dấu "-": UNC đã ghi nhầm sang dự án đó trong sổ vẫn được nhận ra, có tô màu.

**Bảng 2. Mã đối tượng → NCC.** Chỉ có với sổ có cột **Ông bà** (người nhận).

- Mã chỉ có một công ty thì có một ô chọn cho cả mã, kể cả khi sổ viết tên người nhận theo nhiều cách (Cty / Công ty, có dấu / không dấu). Cần chọn riêng thì bấm **Tách, chọn theo từng người nhận**.
- **Mã chung** (từ hai công ty trở lên cùng một mã, dù một công ty chiếm gần hết tiền) và UNC không có mã thì chọn NCC theo từng người nhận. Một người nhận nằm ở nhiều mã chỉ phải chọn một lần (chữ **áp cho cả N mã**).
- Đích là một NCC hoặc **Không phải NCC** (lương, thuế, hoàn ứng…). Trang không bao giờ tự gợi ý **Không phải NCC**, và không điền một NCC cho cả mã dùng chung.
- Gợi ý theo độ khớp tên (bỏ dấu, mở viết tắt quen dùng như TM, XD, VLXD, bỏ "Công ty", "TNHH"…), kèm mức khớp: **trùng tên**, **khớp cao** (cùng các từ, cùng dấu), **khớp vừa** (khác dấu ở một từ — vd. "Hưng" / "Hùng" có thể là công ty khác — hay trùng nhiều từ hiếm), **theo cách viết khác của cùng mã**. Chưa đủ chắc thì không điền, chỉ hiện vài NCC gần giống để bấm chọn.
- Tick từng ô, hoặc bấm **Chọn mọi gợi ý Trùng tên / Cao đang hiện**; các mức còn lại phải tick từng dòng. Bấm **Lưu NCC đã chọn (N người nhận)** — khi đã tick, nút nằm trên thanh nổi **Bảng 2** ở góc dưới phải màn hình.
- **Xem các gán đã lưu**: sửa hay xóa từng gán. Sửa hay xóa gán chỉ đổi cách đối chiếu, không đụng dòng sổ công nợ nào.

Cả hai bảng có ô tìm chữ (không phân biệt dấu) và **Chỉ dòng còn phải gán** (mặc định bật). Dấu tick ở dòng đang bị lọc ẩn vẫn được giữ và vẫn được lưu; nút lưu ghi tổng số đang tick, cạnh đó ghi số ô đang bị lọc ẩn.

**Một UNC thuộc mục nào.** Trang xét lần lượt, điều đầu tiên đúng quyết định:

1. Quy tắc khớp đầu tiên là "ngoài phạm vi" → **Ngoài phạm vi**, kể cả khi người nhận đã gán NCC (dòng tô màu, xem bảng trên).
2. Người nhận gán **Không phải NCC** → **Ngoài phạm vi**, nhóm "Người nhận không phải NCC".
3. Diễn giải là điện, nước → **Ngoài phạm vi**, trừ khi người nhận đã gán NCC.
4. Công trình lấy theo **quy tắc diễn giải** đã lưu, không theo mã đối tượng. Quy tắc cho nhiều công trình thì dòng được đối chiếu với mọi công trình đó.
5. Không ra công trình nhưng người nhận đã gán NCC, hoặc diễn giải theo cách viết trả NCC → nhóm **Chưa rõ công trình** của mục Chưa ghi nhận.
6. Còn lại → **Chi TK 331 chưa xếp loại**.

Khi khớp với sổ công nợ, ở mỗi bước (cùng ngày, lệch đến 3 ngày, lệch đến 10 ngày…) dòng của đúng NCC đã gán được xét trước; không có thì mới xét dòng của NCC khác, và mục Đã ghi sổ ghi rõ đã khớp dòng của NCC nào để kiểm lại. Gán không bao giờ làm một dòng đang **Đã ghi sổ** thành **Chưa ghi nhận**.

**Quy tắc diễn giải.** Công trình của một UNC suy ra từ diễn giải theo bảng quy tắc ở cuối trang, dùng chung cho mọi tệp. Các dòng lưu ở bảng **Nội dung → Công trình** cũng nằm ở đây. Quy tắc xét từ trên xuống, **quy tắc đầu tiên khớp thắng**; so khớp không phân biệt hoa thường, giữ dấu.

- Một quy tắc gồm **Chứa một trong** (1–5 cụm, mỗi dòng một cụm), **Chứa thêm** (bắt buộc có, tối đa 3), **Không chứa** (tối đa 3), và kết quả: **Trả NCC cho công trình** (1–5 dự án, mọi trạng thái kể cả tạm dừng / đã xong; dự án đánh dấu **cùng họ** chỉ dùng để khớp chéo) hoặc **Ngoài phạm vi đối chiếu** (cần nhãn nhóm, mỗi cụm dài ít nhất 4 ký tự để không che khoản trả NCC thật).
- Lần đầu nên dùng bảng **Nội dung → Công trình**. Muốn tự viết cụm: ở nhóm **Chưa rõ công trình** của mục Chưa ghi nhận hay ở mục **Chưa xếp loại**, bấm **Thêm quy tắc** cạnh một dòng — diễn giải được điền vào form; rút gọn còn cụm đặc trưng (vd. tên công trình viết tắt).
- Bấm **Xem trước**: bảng hiện, ở **từng** tệp sổ ngân hàng đang mở, số dòng quy tắc bắt, tổng tiền và nhóm chuyển từ → sang. **Lưu quy tắc** chỉ bật sau khi xem trước; sửa form thì phải xem trước lại. Dữ liệu ERP hay quy tắc đổi giữa lúc xem và lúc lưu thì hệ thống báo **Số liệu đã đổi — xem trước lại**.
- **↑ / ↓** đổi thứ tự, **Xóa** bỏ quy tắc. Dự án chính của quy tắc bị xóa thì quy tắc bị bỏ qua và trang cảnh báo.

**Ghi vào sổ công nợ.** Với **Sổ chi tiết tài khoản** (có cột người nhận), khi đã có mốc chuyển đổi công nợ vật tư và sổ công nợ vật tư đã phát hành, chủ ghi được UNC còn thiếu thẳng vào sổ công nợ vật tư thay vì nhập tay. Thiếu một trong các điều kiện đó thì trang ghi lý do và chỉ đối chiếu.

1. Ở mục **Chưa ghi nhận** và **Sau ngày dữ liệu ERP**, cột **Ghi** có ô tick ở UNC ghi được: ngày sau mốc chuyển đổi, người nhận đã gán NCC, chưa ghi ở lô nào, không bị quy tắc "ngoài phạm vi" loại.
2. Tick dòng, chọn **phía**: **Cả TT và HĐ** (mặc định), **Chỉ TT** hay **Chỉ HĐ**. Dòng chưa rõ công trình hay có quy tắc cho nhiều công trình thì phải chọn công trình ở dòng. Mỗi lô tối đa **25 dòng**; thanh nổi **Ghi vào sổ công nợ** ở góc dưới phải màn hình đếm số dòng và tổng tiền. Nhiều thanh cùng hiện thì xếp chồng lên nhau.
3. Bấm **Xem trước** trên thanh nổi. Bản xem trước hiện ở cuối trang và trang tự cuộn tới; đã cuộn đi chỗ khác thì bấm **Tới nút Ghi ↓** trên thanh nổi. Bản xem trước gồm:
   - dòng sẽ ghi: ngày, NCC, công trình, Chủ thể (theo công trình), TT, HĐ, diễn giải;
   - dòng **Không ghi** kèm lý do: đã ghi ở lô khác, trước mốc chuyển đổi, người nhận chưa gán NCC, công trình đã xóa hay chưa gán Chủ thể, đợt thanh toán đang mở hoặc đã đóng có dòng cùng NCC × công trình (đóng đợt thay vì ghi từ ngân hàng), cùng NCC đã có thanh toán cùng số tiền trong 10 ngày, NCC khác cùng công trình có thanh toán cùng số tiền trong 3 ngày, hay trong tệp có hoàn tiền / bút toán đảo cùng số tiền trong 35 ngày. Khoản thật sự khác mà bị chặn vì trùng thì nhập tay ở sổ công nợ (trùng với dòng ghi từ sổ ngân hàng thì sổ công nợ hỏi xác nhận một lần nữa);
   - **cảnh báo** gom theo nhóm, mỗi nhóm một ô **Đã kiểm** phải tick: NCC × công trình chưa có phát sinh nào, ghi sẽ tạo kỳ đối chiếu tháng mới (và đưa phiếu chờ vào sổ), tệp do người khác tải lên, sổ nhân công có thanh toán cùng số tiền gần ngày, và UNC **sau ngày dữ liệu ERP** — đội chưa nhập tới ngày đó và vẫn có thể nhập tay, nên báo đội các khoản đã ghi để khỏi nhập lại;
   - **kỳ đã ký sẽ ghi đè**: dòng rơi vào kỳ đối chiếu đã ký với NCC thì được ghi đè và mọi kỳ đã ký từ ngày đó trở đi được đông cứng lại (số đã ký tính lại, giữ ngày ký). Mỗi kỳ một ô phải tick; mỗi lần đông cứng lại được ghi nhật ký.
4. Bấm **Ghi N dòng** (chỉ bật khi đã tick đủ các ô và lựa chọn chưa đổi từ lần xem trước). Mỗi dòng thành một khoản **thanh toán** chưa duyệt ở sổ công nợ vật tư, nội dung là diễn giải UNC, ghi chú **Ghi từ sổ ngân hàng — lô #N**. Cả lô ghi một lần: một dòng lỗi thì không dòng nào được ghi. Số liệu đổi giữa lúc xem và lúc ghi (ai đó vừa nhập, vừa ghi lô khác, sửa gán…) thì hệ thống báo **Số liệu đã đổi — xem trước lại** hay **UNC vừa được ghi ở lô khác — xem trước lại**.
5. Dòng đã ghi sang mục **Đã ghi sổ** với lý do **ghi từ sổ ngân hàng, lô #N**; tệp sổ ngân hàng khác có cùng UNC cũng nhận ra. Dòng ghi xong vẫn sửa, xóa được ở sổ công nợ như dòng nhập tay. Xóa dòng ở sổ công nợ thì UNC quay lại **Chưa ghi nhận** và ghi lại được. Sửa số tiền, NCC hay công trình của dòng thì trang thôi dùng liên kết và tô màu dòng để kiểm; chỉ sửa ngày thì UNC vẫn ở **Đã ghi sổ**.

**Đội nhập tay lại khoản đã ghi.** Ai nhập tay ở sổ công nợ vật tư một khoản thanh toán cùng NCC, cùng số tiền, lệch tới 10 ngày với dòng đã ghi từ đây thì hệ thống hiện dòng đó và phải xác nhận là khoản khác mới lưu được (xem [Kế toán](ke-toan.md), mục 3.3). Tab **Thanh toán** của NCC ghi nguồn **Sổ ngân hàng — lô #N** ở các dòng này.

**Các lô ghi từ sổ ngân hàng.** Bảng lô ở cuối trang đối chiếu và ở trang **Hộp tệp AI** (kể cả khi tệp nguồn đã bỏ): số lô, lúc ghi, người ghi, tệp nguồn, số dòng, tổng tiền, có ghi đè kỳ đã ký không, đã hoàn tác chưa. Bấm **Hoàn tác lô** để xem trước rồi hoàn tác:

- dòng sổ của lô bị xóa (xóa mềm, có nhật ký); dòng đã bị xóa tay trước đó chỉ được nhả liên kết;
- dòng đã sửa tay (ngày, số tiền, NCC, công trình) hay đã duyệt / đã trả sau khi ghi vẫn bị xóa — phải tick **Đã kiểm**;
- dòng nay thuộc kỳ đã ký thì hoàn tác ghi đè và đông cứng lại kỳ đó, mỗi kỳ một ô phải tick;
- kỳ đối chiếu tháng lô đã tạo và phiếu chờ đã đưa vào sổ được giữ lại.

UNC của lô đã hoàn tác quay lại **Chưa ghi nhận**.

**Tải Excel.** Nút **Tải Excel** ở đầu trang tải đúng số liệu trang đang hiện, tính lại lúc bấm: sheet Tổng hợp (có cột **Trước mốc** khi có mốc chuyển đổi), Chưa ghi nhận (kèm các nhóm chưa khớp khác và nhóm trước mốc, có cột trạng thái), Chưa xếp loại, Đã ghi sổ, ERP có — NH không có (chỉ với sổ phủ mọi tài khoản ngân hàng) và Cách đọc. Sổ có người nhận thêm cột **Người nhận**, **NCC (theo gán)** và **Mã**. Tệp có số tiền thật và diễn giải ngân hàng: chỉ gửi cho người nhập liệu cần nhập bổ sung, không chuyển tiếp rộng. Mỗi lần tải được ghi nhật ký.

**Đọc lại tệp.** Khi bộ đọc sổ được nâng cấp, trang báo bản đọc đã cũ và có nút **Đọc lại tệp**.

**Lưu giữ.** Tệp và bản đọc (chỉ các dòng TK 331 — chi, hoàn tiền, bút toán đảo — và các số kiểm tra, không phải cả sổ) được giữ như mọi tệp của Hộp tệp AI, kể cả bản sao lưu đêm 30 ngày. Bỏ tệp thì bản đọc bị xóa.

---

## 5. Bỏ Tệp

- Chủ bỏ được tệp ở mọi bước. Tệp đang chờ máy đọc thì việc đọc được rút lại; kết quả về muộn bị bỏ qua.
- Bỏ tệp đã chuyển chỉ gỡ khỏi Hộp tệp AI: hóa đơn ở Sổ hóa đơn, tài liệu ở tab Hợp Đồng, dòng ở sổ phiếu ngày, tab Nghiệm thu, tab Dự toán, giá ở trang Báo giá của NCC và vật tư đã tạo giữ nguyên.
- Bỏ tệp sổ ngân hàng đã mở thì xóa luôn bản đọc của tệp; quy tắc diễn giải giữ nguyên. Dòng đã ghi vào sổ công nợ từ tệp đó giữ nguyên; hộp hỏi lại nhắc số lô đã ghi, và hoàn tác lô vẫn làm được ở bảng lô của trang Hộp tệp AI.

---

## 6. Câu Hỏi Thường Gặp

**Vì sao dự án luôn phải chọn?** Tài liệu có thể chứa câu cố ý dẫn AI chọn sai dự án. Bắt chủ chọn dự án là cách chắc chắn nhất để tệp không vào nhầm sổ.

**AI đọc sai loại tài liệu thì sao?** Chọn lại loại đúng trên thẻ. Đã xác nhận nhầm và tệp thành **Chỉ tóm tắt** thì bấm **Mở lại** ở trang của tệp (§4). Nếu tệp không xử lý được, bấm **Bỏ** và nhập tay ở module tương ứng.

**Nhân viên có thấy AI đề xuất gì không?** Không. Nhân viên chỉ thấy trạng thái tệp của mình.

**Báo giá đã xác nhận trước đây chỉ thành "Chỉ tóm tắt", giá không vào đâu cả?** Trước khi có loại Báo giá nhà cung cấp, báo giá được giữ như văn bản khác. Mở trang của tệp, bấm **Mở lại** và xác nhận là **Báo giá nhà cung cấp**. Tệp đã lưu vào hồ sơ dự án thì không có nút này: bấm **Bỏ** rồi tải lên lại.
