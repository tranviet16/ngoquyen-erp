# Triển khai Hộp tệp AI và nhập hóa đơn PDF lên production — 02/12/2026

Kết quả: từ 08:53 (giờ Bangkok), production trên VIETPC chạy `ngoquyen-erp-vietpc:c954258`, tức merge của PR #59. Từ 10:12 chạy `9f2efd2`, gồm thêm hai bản sửa #62 và #63 (xem "Đợt 2"). Từ 08:37 ngày 03/12 chạy `8260606`, gồm #68 và #69 (xem "Đợt 3"). Từ 16:17 cùng ngày chạy `993500c`, gồm #71 (xem "Đợt 4"). Từ 20:18 chạy `bf36964`, gồm #73 (xem "Đợt 5"). Từ 08:55 ngày 08/12 chạy `883329c`, gồm #75 (xem "Đợt 6"). Từ 08:54 ngày 15/12 chạy `d29ca1c`, gồm #77 và #78 (xem "Đợt 7"). Từ 21:59 cùng ngày chạy `04da819`, gồm #81 (xem "Đợt 8").

- Hai migration chỉ-thêm đã áp: `20261201100000_du_an_hoa_don_pdf` và `20261201120000_hop_tep_ai`.
- Lúc phát hành, AI vẫn tắt: env không có `AI_READ_MODE`, nên compose dùng mặc định `off`. AI bật ở chế độ `cli` lúc 14:13 cùng ngày (xem "Việc còn lại").
- Module `hop-tep-ai` ở trạng thái `development`, chỉ admin thấy.
- Dữ liệu cũ giống hệt trước triển khai.

Chủ doanh nghiệp chọn merge và phát hành trước cổng máy 1.0 và nghiệm thu với tài liệu thật ("Theo dõi toàn bộ CI, fix nếu cần, đạt thì merge sau đó rebuild bản mới nhất"). Chủ cũng đã chấp nhận rằng nút "Nhập từ PDF" hiện ngay với nhân viên có quyền `create` ở Dự án.

Repo công khai, nên báo cáo này chỉ ghi mã băm, số dòng và đường dẫn. Không ghi số tiền, tên hay giá trị biến môi trường.

## Phạm vi

`ff3faa4..c954258`:

- **#58:** mọi module `"use server"` đều là server action trong risk lane.
- **#46:** gồm cả chồng #52–#57, đã gộp từ trên xuống vào nhánh #46; merge vào `main` lúc 07:55 sau một vòng CI xanh.
- **#59:** sửa `.dockerignore`. Không có PR này, image production không build được (xem "Sự cố" bên dưới).

## Kiểm tra trước triển khai

Các truy vấn chạy với `default_transaction_read_only = on`, bằng `psql` trong container CSDL.

| Kiểm tra | Kết quả |
|---|---|
| Container | `ngoquyen-erp-vietpc:ff3faa4`; `/api/health` trả `{"status":"ok","db":"ok"}` |
| Migration | 63 đã áp, 0 lỗi. Repo ở bản phát hành có 65, nên đúng hai bản chờ. Checksum bản mới nhất đã áp khớp với nội dung LF trong repo. |
| Tệp env | `UPLOAD_HOST_DIR` đúng thư mục uploads production. Chưa có `AI_SPOOL_HOST_DIR`, `AI_READ_MODE` hay `AI_OWNER_USER_ID`. Người dùng duyệt từng lần đọc; không giá trị nào bị in ra. |

## Các bước

1. **Backup.** Chạy `scripts/backup-erp-vietpc.ps1 -UploadsDir C:\Users\tranv\.ngoquyen-prod\uploads` hai lần:
   - `erp-prod-20261202-0828.dump`, SHA-256 bắt đầu bằng `80D5AC6BF08A99EB`;
   - ngay trước migrate: `erp-prod-20261202-0848.dump`, 6,9 MB, SHA-256 bắt đầu bằng `7D405687F09B4B93`.

   Script đã kiểm `pg_restore -l` và ghi `UPLOADS OK`; thư mục uploads có 0 tệp.
2. **Dấu vân tay chỉ-đọc.** Lấy số dòng và md5 của 9 bảng:
   - `ledger_transactions`, `ledger_opening_balances`, `project_transactions`, `supplier_delivery_daily`;
   - `project_acceptances`, `project_estimates`, `project_contracts`, `module_availability`;
   - `project_invoice_lines`, với md5 tính trên `to_jsonb(dòng) - 'sourcePdfId'`.
3. **Spool và env.**
   - Tạo `C:\Users\tranv\.ngoquyen-prod\ai-spool`. Chưa cấp `icacls` vì tài khoản `nq-ai-worker` chưa có; việc này để tới cổng máy 1.0.
   - Thêm đúng một dòng `AI_SPOOL_HOST_DIR` vào tệp env production. Compose không khởi động nếu thiếu biến này.
4. **Build** `ngoquyen-erp-vietpc:c954258` (image `4dd11b7efaca`) từ worktree sạch ngoài OneDrive, `C:\Users\tranv\ngoquyen-prod-build`, detached ở `c954258`.
5. **Migrate** từ worktree đó, trỏ vào `127.0.0.1:5433`. Tệp env trỏ CSDL theo tên container, nên URL được đổi sang cổng loopback ngay trong tiến trình.
   - `migrate status` báo đúng hai bản chờ.
   - `migrate deploy` lúc 08:52:52 báo "All migrations have been successfully applied".
   - `migrate status` sau đó báo "Database schema is up to date".
6. **Thay container** bằng `docker compose -p ngoquyen-prod … up -d --no-build` với `RELEASE_TAG=c954258`, lúc 08:53:01. `/api/health` ok lúc 08:53:08.

Bước 3 đến 6 chạy trong một script, dừng ở lỗi đầu tiên: build hỏng thì chưa migrate, `migrate status` lệch thì chưa đụng CSDL.

## Kiểm tra sau triển khai

| Kiểm tra | Kết quả |
|---|---|
| Container | `ngoquyen-erp-vietpc:c954258`, đang chạy, 0 lần khởi động lại |
| Mount và cổng | `/data/uploads` ← thư mục uploads production; `/data/ai-spool` ← `C:/Users/tranv/.ngoquyen-prod/ai-spool`; chỉ mở `127.0.0.1:3001` |
| `/api/health` | `{"status":"ok","db":"ok"}` |
| `/login` | 200, cả trên loopback lẫn `http://vietpc:3001` qua tailnet |
| `/du-an`, `/hop-tep-ai`, `/cong-no-vt/chi-tiet` khi chưa đăng nhập | 307 (chuyển về trang đăng nhập) |
| Migration | 65 đã áp, 0 lỗi. Checksum hai bản mới (`acaa2c6cd843…`, `f9210d2b74ea…`) khớp nội dung LF trong repo. |
| `module_availability` | 19 dòng. Dòng mới duy nhất là `hop-tep-ai` = `development`; 18 dòng cũ có md5 trùng trước triển khai. |
| Bảng mới | `project_invoice_pdfs` 0 dòng, `ai_inbox_files` 0 dòng; không dòng hóa đơn nào có `sourcePdfId` |
| Dấu vân tay 8 bảng còn lại | Giống hệt trước triển khai |
| Log app từ lúc khởi động | Có 3 dòng `Failed to find Server Action`: tab trình duyệt còn mở từ bản cũ gọi action không còn tồn tại. Tải lại trang là hết. Không có lỗi nào khác. |

Chưa kiểm khi đã đăng nhập. Smoke test theo `docs/operations/deploy.md` (tải một PDF, AI đọc, bỏ) chờ cổng máy 1.0, vì AI đang tắt.

## Sự cố trong lúc triển khai

- **Image không build được từ `a3df9e8`.**
  - `next build` type-check mọi tệp `tsconfig` gồm vào. `.dockerignore` chỉ cho ba tệp risk manifest ghi đích danh vào build context, trong khi #58 thêm `test/risk-manifest-lib-server-actions.ts`.
  - Hậu quả: build dừng ở lỗi "Cannot find module". CI không build image nên không bắt được.
  - Đã sửa ở #59 bằng ngoại lệ `!test/risk-manifest*.ts`. Production chưa bị đụng tới.
  - Lần build hỏng đó đã thêm dòng `AI_SPOOL_HOST_DIR` vào env trước khi dừng; dòng này vô hại với image cũ.
- **Docker Desktop tự thoát lúc 08:44:17.**
  - Log của backend ghi `QuitDockerDesktop` ngay sau khi Docker Desktop ra khỏi Resource Saver. Phiên bản không đổi (4.99), và không có lệnh thoát nào từ phiên triển khai.
  - Docker Desktop tự khởi động lại lúc 08:45:08, container `unless-stopped` lên lại với `ff3faa4`, `/api/health` ok lúc 08:45:51.
  - Production ngừng khoảng 1,5 phút. Dữ liệu không đổi: dấu vân tay lúc 08:48 trùng lúc 08:29.
  - Lần build thử song song lúc đó bị đứt kết nối BuildKit.
  - Lúc 08:44:04, 13 giây trước lần thoát, tệp `C:\Users\tranv\.wslconfig` được tạo. Tệp giới hạn máy ảo ở `memory=6GB`, kèm `autoMemoryReclaim=dropCache`, và không do phiên triển khai tạo. Rất có thể lần thoát này là bước áp cấu hình đó.

## Đợt 2 — 10:12, `9f2efd2`

Từ 10:12:13, production chạy `ngoquyen-erp-vietpc:9f2efd2` (image `16428a66d7df`). Đợt này có hai bản sửa phát hiện khi chủ thử Hộp tệp AI:

- **#62:** khung nhìn người tải có dải báo khi AI chưa đọc được tệp: AI tắt, hoặc chưa đặt tài khoản chủ AI. Admin không phải chủ AI được giải thích vì sao chỉ thấy tệp của mình.
- **#63:** ngày giờ hiện theo giờ Việt Nam ở mọi trang. Trước đó, trang render ở server hiện giờ UTC: tệp tải lúc 09:09 hiện "02:09".

Không có migration và không đổi env. Các bước:

1. Backup `erp-prod-20261202-1003.dump`, 7 MB, SHA-256 bắt đầu bằng `2A7A19857584916B`; uploads 2 tệp.
2. Lấy dấu vân tay 9 bảng. Từ 08:53, nhân viên đã nhập thêm 17 dòng `ledger_transactions` và 17 dòng `supplier_delivery_daily`.
3. Build từ worktree sạch.
4. `migrate status` báo "Database schema is up to date".
5. Thay container.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `9f2efd2`, đang chạy, 0 lần khởi động lại; đủ hai mount |
| CSDL | 65/65 migration, 0 lỗi; 19 module; dấu vân tay 9 bảng giống hệt lúc 10:03 |
| Múi giờ trong image | `Intl` của Node trong container định dạng `2026-12-02T02:09:00Z` thành "09:09 02/12/2026" |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua tailnet; `/hop-tep-ai`, `/dashboard` 307 khi chưa đăng nhập |
| Log app | Không có lỗi |

### Sự cố: production ngừng 09:33–10:02

- **Nguyên nhân trực tiếp:** máy ảo WSL tắt lúc 09:33; log Hyper-V ghi lúc 09:35 card mạng ảo bị gỡ. Distro `docker-desktop` nằm ở trạng thái Stopped, và Docker Desktop không tự dựng lại engine.
- **Ảnh hưởng:** production ngừng khoảng 30 phút. Dữ liệu không mất.
- **Phát hiện và khôi phục:**
  - Lúc 09:56, backup trước đợt 2 không kết nối được Docker.
  - `docker desktop start` báo "already running" nhưng không làm gì.
  - Lúc 10:02, `docker desktop restart` dựng lại engine. Container lên lại với `c954258`, `/api/health` ok lúc 10:03.
- **Nguyên nhân gốc (suy luận):** áp dụng `.wslconfig` mới cần tắt WSL. Phiên triển khai không chạy lệnh tắt WSL nào.

## Đợt 3 — 03/12/2026 08:37, `8260606`

Từ 08:37:14 ngày 03/12, production chạy `ngoquyen-erp-vietpc:8260606` (image `df7f99c18db1`). Đợt này có hai bản sửa, phát hiện khi chủ gửi biên bản đối chiếu công nợ nhà cung cấp đầu tiên qua Hộp tệp AI:

- **#68:** tài liệu in số kiểu Anh (`320,000`, `40.0`) giờ hiện kiểu Việt Nam trên trang duyệt, thay vì báo đỏ mọi ô. Nếu tổng các dòng lệch tổng in, chủ phải tick xác nhận; trang gợi ý phần lệch có thể là VAT 5/8/10 %.
- **#69:** lời nhắc đọc phiếu giao mới, `hop-tep-ai-delivery-v2`.
  - Mỗi dòng được ghi vào sổ phiếu ngày theo ngày của chính nó.
  - Thuế GTGT in trên chứng từ được ghi thành một bút toán `thue_hd` trong công nợ vật tư, trong cùng giao dịch với các dòng.

So với `9f2efd2`, code ứng dụng chỉ đổi ở Hộp tệp AI. Phần còn lại là CI (#61, #65), tài liệu và kế hoạch (#51, #64, #66). Không có migration, không đổi env, và AI vẫn ở chế độ `cli`.

Các bước dưới đây chạy trong một script. Script dừng ở lỗi đầu tiên và tự quay về `9f2efd2` nếu health hỏng.

1. **Kiểm trước.** Hàng đợi AI trống (`queueLength` 0; hai tệp cũ đều `handed_off`) và worker ở trạng thái `idle`.
2. **Build** từ worktree sạch `C:\Users\tranv\ngoquyen-prod-build`, detached ở `8260606`, từ 08:32 đến 08:36.
3. **Migrate:** `migrate status` báo "Database schema is up to date", nên không có gì để áp.
4. **Thay container** lúc 08:37:03. `/api/health` ok lúc 08:37:14, nên ứng dụng ngừng khoảng 11 giây.

Đợt này không backup riêng và không lấy dấu vân tay, vì không có migration.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `8260606`, đang chạy, 0 lần khởi động lại |
| Env trong container | `AI_READ_MODE=cli`; `AI_OWNER_USER_ID` có giá trị; `AI_SPOOL_DIR=/data/ai-spool` |
| Worker AI | `status.json` ghi nhịp lúc 08:37:47 (sau lần thay container), trạng thái `idle` |
| CSDL | 65/65 migration, 0 lỗi; 19 module; chưa có bút toán `thue_hd` mới nào kể từ lúc deploy |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua tailnet; `/hop-tep-ai`, `/vat-tu-ncc` trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm khi đã đăng nhập, và chưa có lần đọc thật nào bằng lời nhắc v2.

Đợt này không sửa dữ liệu của biên bản đầu tiên (tệp #1 của Hộp tệp AI, các dòng `supplier_delivery_daily` 4452–4462):

- 9 dòng mang ngày của chứng từ thay vì ngày của từng dòng;
- bút toán thuế GTGT bị thiếu.

Chủ sửa phần này qua giao diện, không sửa bằng SQL.

## Đợt 4 — 03/12/2026 16:17, `993500c`

Từ 16:17:12 ngày 03/12, production chạy `ngoquyen-erp-vietpc:993500c` (image `2125ad692e21`). Đợt này có #71, tức loại tài liệu mới "Báo giá nhà cung cấp" (`price_quote`). Nó xuất phát từ phiếu báo giá Excel chủ gửi qua Hộp tệp AI lúc 14:08 (tệp #3).

Trước đợt này, tệp #3 bị xếp vào "văn bản khác", nên chỉ còn bản tóm tắt: không có giá nào vào ERP. Bản tóm tắt CSV dùng để phân loại cũng cắt ở dòng 60, nên AI không thấy dòng hàng cuối, tổng cộng và câu "Giá trên đã bao gồm VAT".

Chủ đã quyết ba điều:
- **Báo giá nhận được là giá đã thỏa thuận**, nên được ghi vào trang Báo giá của NCC.
- **Vật tư chưa có trong danh mục** được tạo ngay khi duyệt, và chỉ ở những dòng chủ tick.
- **Giá ghi là giá sau chiết khấu, trước VAT:** giá in × (1 − %CK) ÷ (1 + VAT%). Chủ chọn thuế suất trên trang duyệt.

Từ phân loại tới khi ghi, #71 làm những việc sau:
- **Phân loại:** báo giá của nhà cung cấp vật tư có loại riêng; tệp Excel cũng được xếp vào loại này.
- **Xác nhận:** bắt buộc chọn NCC trong danh mục; dự án không bắt buộc.
- **Đọc chi tiết** (lời nhắc `hop-tep-ai-price-quote-v1`): đọc cả workbook Excel, tối đa 320 dòng mỗi sheet. Bản CSV dựng từ các ô thật, nên tệp khai báo vùng dữ liệu rất lớn không làm treo máy chủ.
- **Trang duyệt:**
  - mỗi dòng có giá in, %CK và giá sẽ ghi (sửa được);
  - mỗi dòng gán với vật tư có sẵn, hoặc tick "Tạo vật tư mới" (mã `VTBG-0001…`);
  - đơn vị khác danh mục phải tick xác nhận;
  - báo giá cùng ngày của cùng NCC và vật tư cũng phải tick xác nhận.
- **Ghi:** vật tư mới, các dòng `supplier_price_quotes` và bàn giao `price_quotes` được ghi trong một transaction.

Migration `20261203120000_hop_tep_ai_price_quotes` dựng lại ràng buộc `ai_inbox_files_handoff_kind_check` với thêm `'price_quotes'`. Migration này chỉ thêm, không đổi dữ liệu nào.

Các bước:

1. **Kiểm trước.** CI của #71 xanh đủ 4 check bắt buộc, kể cả `image-build`. Hàng đợi AI trống và worker đang `idle`.
2. **Backup** bằng `scripts/backup-erp-vietpc.ps1 -UploadsDir`: tệp `erp-prod-20261203-1606.dump`, 7 MB, SHA-256 bắt đầu bằng `2A030AB89E0FCA17`. Uploads 3 tệp, `UPLOADS OK`.
3. **Build** từ worktree sạch `C:\Users\tranv\ngoquyen-prod-build`, detached ở `993500c`, từ 16:08 đến 16:16.
4. **Migrate.**
   - `migrate status` báo đúng một bản chờ.
   - `migrate deploy` lúc 16:16:48.
   - `migrate status` sau đó báo "Database schema is up to date".
5. **Thay container** lúc 16:16:56. `/api/health` ok lúc 16:17:12, nên ứng dụng ngừng khoảng 16 giây.

Các bước 3 đến 5 chạy trong một script. Script dừng ở lỗi đầu tiên và tự quay về `8260606` nếu có bước hỏng.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `993500c`, đang chạy, 0 lần khởi động lại |
| Env trong container | `AI_READ_MODE=cli`; `AI_OWNER_USER_ID` có giá trị; `AI_SPOOL_DIR=/data/ai-spool` |
| Worker AI | `status.json` ghi nhịp lúc 16:17:47 (sau lần thay container), trạng thái `idle` |
| CSDL | 66/66 migration, 0 lỗi; ràng buộc `handoffKind` có `price_quotes`; 24 báo giá và 142 vật tư như trước triển khai |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua tailnet; `/hop-tep-ai`, `/vat-tu-ncc` trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm:
- phiên đã đăng nhập;
- trang duyệt báo giá trên trình duyệt;
- một lần đọc thật bằng lời nhắc báo giá.

Trước khi phát hành, tệp báo giá thật (lấy từ uploads, chỉ đọc) đã được chạy qua bộ chuyển CSV mới. Kết quả: 52 ms, đủ 52 dòng hàng, có tổng cộng và câu về VAT, không bị cắt.

## Đợt 5 — 03/12/2026 20:18, `bf36964`

Từ 20:18:59 ngày 03/12, production chạy `ngoquyen-erp-vietpc:bf36964` (image `9ed782895975`). Đợt này có #73.

Sau đợt 4, báo giá ở tệp #4 đã được ghi: 52 mức giá của NCC #102, gắn công trình #23. Cùng NCC và công trình còn 56 phiếu Vật tư ngày chưa có giá, ghi ngày 21/11, 26/11 và 30/11. Chủ cần ba việc:
- so hàng đã nhập với báo giá, theo chủng loại và số lượng;
- dời ngày báo giá về 20/11/2026, vì có phiếu ngày 21/11, trước ngày báo giá 23/11;
- đưa giá báo giá vào các phiếu chưa có giá.

Chủ đã quyết:
- mỗi báo giá đã ghi là một đơn đặt hàng;
- so theo cặp NCC × công trình;
- không bao giờ ghi đè giá đã có trên phiếu;
- đổi ngày và điền giá làm qua giao diện, có nhật ký sửa, không sửa bằng SQL.

#73 làm những việc sau:
- **Chứng từ báo giá:** hai bảng mới `supplier_quote_documents` và `supplier_quote_lines` giữ số lượng đặt theo cặp NCC × công trình. Ghi báo giá từ Hộp tệp AI giờ bắt buộc chọn công trình.
- **Tab "Báo giá ↔ Thực nhập"** ở Vật tư NCC: mỗi dòng báo giá có SL báo giá, SL đã nhập từ ngày báo giá, còn thiếu và nhập vượt. Phiếu khác ĐVT hoặc ở công trình khác hiện riêng và không cộng.
- **"Đổi ngày báo giá"** trên từng chứng từ: dời ngày chứng từ và ngày hiệu lực các mức giá của nó, có bản xem trước. Báo giá khác chen giữa hai ngày phải tick xác nhận.
- **"Điền giá theo báo giá"** ở tab Vật tư ngày:
  - chỉ điền phiếu chưa có giá;
  - ghi bút toán `lay_hang` như khi nhập giá bằng tay;
  - chỉ ghi đúng các cặp (phiếu, giá) đã xem trước.
- **Script bù** `scripts/backfill-supplier-quote-documents.ts` tạo chứng từ cho báo giá đã ghi trước bản này.

Migration `20261203170000_supplier_quote_documents` chỉ thêm hai bảng, không đổi dữ liệu nào.

Các bước:

1. **Kiểm trước.**
   - CI của #73 xanh đủ 4 check bắt buộc.
   - Đọc production, chỉ đọc: tệp #4 đã gắn công trình #23, 52 tên hàng không trùng nhau. NCC #102 chỉ có 52 mức giá này. 56 phiếu đều cùng ĐVT với danh mục. Hai kỳ đối chiếu của NCC chưa ký.
2. **Backup:** `erp-prod-20261203-1952.dump`, 7 MB, SHA-256 bắt đầu bằng `2E010635381FEEE3`. Uploads 8 tệp, `UPLOADS OK`.
3. **Build** từ worktree build, detached ở `bf36964`, từ 20:13 đến 20:18.
   - Package không đổi so với `993500c`.
   - Prisma client của worktree được sinh lại cho schema mới, để script bù chạy được.
4. **Migrate.**
   - `migrate status` báo đúng một bản chờ.
   - `migrate deploy` lúc 20:18:35.
   - `migrate status` sau đó báo "Database schema is up to date".
5. **Thay container** lúc 20:18:43. `/api/health` ok lúc 20:18:59, nên ứng dụng ngừng khoảng 16 giây.
6. **Bù chứng từ.**
   - Chạy thử: 1 tệp sẽ ghi, 0 bị từ chối.
   - `--apply` lúc 20:19:14 ghi chứng từ #1 cho tệp #4: 52 dòng, cả 52 dòng có số lượng và gắn mức giá.

Các bước 3 đến 6 chạy trong một script. Nếu bước 3 đến 5 hỏng, script tự quay về `993500c`. Nếu chỉ bước 6 hỏng, bản mới vẫn chạy, vì app không cần chứng từ để hoạt động.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `bf36964`, đang chạy, 0 lần khởi động lại |
| Worker AI | `status.json` ghi nhịp lúc 20:19:46 (sau lần thay container), trạng thái `idle`, hàng đợi trống |
| CSDL | 67/67 migration, 0 lỗi; chứng từ #1 có 52 dòng |
| HTTP | `/api/health` ok; `/vat-tu-ncc/102/bao-gia-thuc-nhap` và `/vat-tu-ncc/102/ngay` trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

### Đổi ngày và điền giá

Chủ giao việc này cho Claude. Chủ đăng nhập tài khoản admin trên trình duyệt; Claude bấm các nút. Trước đó có một backup nữa: `erp-prod-20261203-2048.dump`, SHA-256 bắt đầu bằng `6B0422C9B220FDCB`.

1. **Đổi ngày báo giá** lúc 20:59:51: chứng từ #1 dời từ 23/11 sang 20/11/2026.
   - Bản xem trước: 52 mức giá đổi ngày, không thêm mức giá mới, không có báo giá chen giữa.
   - Bản xem trước báo 9 phiếu sẽ lấy giá báo giá này. Con số khớp với 9 phiếu ngày 21/11 trong CSDL.
   - Sau đó, tab "Báo giá ↔ Thực nhập" của công trình #23 báo 52/52 dòng đủ, 0 còn thiếu, 0 nhập vượt.
2. **Điền giá** từ 21:00:48 đến 21:00:52.
   - Bản xem trước có 56 phiếu, không phiếu nào bị bỏ qua.
   - Tổng tiền của bản xem trước khớp với tổng SL × giá báo giá tính thẳng từ CSDL.
   - Xem trước lần hai báo "Không có phiếu nào điền được giá".

Kết quả, kiểm chỉ đọc:

| Kiểm tra | Kết quả |
|---|---|
| Mức giá của NCC #102 | 52, cùng hiệu lực từ 20/11; không có mức giá mới |
| Phiếu Vật tư ngày của cặp | 56/56 có giá |
| Bút toán `lay_hang` | 56, khớp thành tiền từng phiếu (0 lệch) |
| Nhật ký sửa | 1 chứng từ, 52 mức giá, 56 phiếu, 56 bút toán |
| Kỳ đối chiếu | Hai kỳ của NCC vẫn chưa ký |

Chưa kiểm: nhãn "giá theo báo giá" trên trang duyệt phiếu giao của Hộp tệp AI. Việc này cần một phiếu giao không in giá.

## Đợt 6 — 08/12/2026 08:55, `883329c`

Từ 08:55:02 ngày 08/12, production chạy `ngoquyen-erp-vietpc:883329c` (image `e4f0f94dd1e1`). Đợt này có #75: Hộp tệp AI nhận sổ ngân hàng xuất từ phần mềm kế toán và đối chiếu chi trả NCC với sổ công nợ theo công trình, không gọi AI. Kế hoạch ở `plans/261207-0237-hop-tep-ai-doi-chieu-chi-ngan-hang/`.

#75 làm những việc sau:
- **Đọc sổ:** nhận "Sổ tiền gửi Ngân hàng" và "Sổ chi tiết TK" mã TCVN3. Sổ phải khớp tổng đầu kỳ, cuối kỳ và số dư từng dòng, không thì bị từ chối kèm lý do. Chỉ giữ dòng Chi đối ứng TK 331.
- **Báo cáo đối chiếu** ở trang tệp, chỉ chủ xem, dựng lại mỗi lần mở và không lưu. Các mục: "Chưa ghi nhận" theo công trình, "Chưa xếp loại", chỉ có ở trang chi công trình, sau ngày dữ liệu ERP, "Đã ghi sổ", ngoài phạm vi. Với sổ tiền gửi còn có chiều ngược: khoản ERP trong kỳ không có dòng ngân hàng.
- **Quy tắc diễn giải → công trình** do chủ quản lý. Quy tắc đầu tiên khớp được dùng. Mỗi lần lưu phải khớp bản xem trước do máy chủ kiểm.
- **Tải Excel** cùng các mục và tổng như trang. Mỗi lần tải ghi một dòng audit `export`.

Migration `20261207120000_hop_tep_ai_bank_reconciliation` mở rộng ràng buộc `ai_inbox_files_handoff_kind_check` thêm `'bank_reconciliation'` và thêm hai bảng quy tắc `bank_description_rules`, `bank_description_rule_projects`. Migration này chỉ thêm, không đổi dữ liệu nào.

Các bước:

1. **Kiểm trước.**
   - CI của #75 xanh đủ 11 check, kể cả `image-build`. Chủ cho merge; #75 vào `main` lúc 08:42:53 thành `883329c`.
   - Đọc production, chỉ đọc: 67/67 migration, 0 lỗi; hai bảng quy tắc chưa có; ràng buộc `handoffKind` chưa có `bank_reconciliation`; 8 tệp trong Hộp tệp AI.
   - Hàng đợi AI trống, worker `idle`.
2. **Backup:** `erp-prod-20261208-0844.dump`, 7 MB, SHA-256 bắt đầu bằng `FC9EE8667B2AC5AE`. Uploads 8 tệp, `UPLOADS OK`.
3. **Build** từ worktree build, detached ở `883329c`, từ 08:47 đến 08:54. Package không đổi so với `bf36964`, nên không chạy lại `npm ci`.
4. **Migrate.**
   - `migrate status` báo đúng một bản chờ.
   - `migrate deploy` lúc 08:54:46.
   - `migrate status` sau đó báo "Database schema is up to date".
5. **Thay container** lúc 08:54:52. Container khởi động lúc 08:55:02 và `/api/health` ok ở lần hỏi đầu tiên sau đó, nên ứng dụng ngừng chưa tới 20 giây.

Các bước 3 đến 5 chạy trong một script. Script dừng ở lỗi đầu tiên và tự quay về `bf36964` nếu có bước hỏng.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `883329c`, đang chạy, 0 lần khởi động lại |
| Worker AI | `status.json` ghi nhịp lúc 08:55:47 (sau lần thay container), trạng thái `idle`, hàng đợi trống |
| CSDL | 68/68 migration, 0 lỗi; có hai bảng quy tắc, 0 quy tắc; ràng buộc `handoffKind` có `bank_reconciliation`; 8 tệp như trước triển khai |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua `vietpc:3001`; `/hop-tep-ai`, `/hop-tep-ai/1` và route tải Excel trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm:
- phiên đã đăng nhập;
- trang đối chiếu, khung quy tắc và nút Tải Excel trên trình duyệt;
- tiêu chí "trang tệp khoảng 1.150 dòng mở dưới 2 giây trên VIETPC". Việc này cần sổ thật, nên đo khi nghiệm thu.

## Đợt 7 — 15/12/2026 08:54, `d29ca1c`

Từ 08:54 ngày 15/12, production chạy `ngoquyen-erp-vietpc:d29ca1c` (image `5060d046dede`). Đợt này gộp hai đợt của kế hoạch `plans/261208-0804-hop-tep-ai-ghi-thanh-toan-ngan-hang/` theo yêu cầu của chủ ("release wave 1 and wave 2"), cùng #76 (chỉ tài liệu):
- **#77 (đợt 1, chỉ xem):** đọc «Sổ chi tiết tài khoản» có người nhận và mã đối tượng; bảng gán người nhận → NCC và mã → công trình do chủ giữ; khớp ưu tiên NCC đã gán, công trình theo mã rồi quy tắc; mục "Trước mốc chuyển đổi".
- **#78 (đợt 2, ghi sổ):** chủ ghi UNC còn thiếu sau mốc chuyển đổi thành dòng `thanh_toan` chưa duyệt ở sổ công nợ vật tư, theo lô ≤ 25 dòng, có xem trước, chặn trùng, ghi đè kỳ đã ký kèm đông cứng lại, và hoàn tác lô.

Hai migration chỉ thêm bảng: `20261209100000_hop_tep_ai_bank_payee_mappings` (`bank_payee_mappings`, `bank_object_code_mappings`) và `20261214170943_hop_tep_ai_bank_payment_batches` (`bank_payment_batches`, `bank_payment_links`). Không bảng cũ nào tham chiếu tới chúng; không đổi dữ liệu nào.

Các bước:

1. **Kiểm trước** (chỉ đọc).
   - CI của #78 xanh đủ 11 check, kể cả `image-build`. Chủ cho merge; #78 vào `main` lúc 08:03 thành `d29ca1c`.
   - Production: 68/68 migration, 0 lỗi; bốn bảng mới chưa có; 9 tệp trong Hộp tệp AI (7 đã chuyển, 2 đã bỏ), không tệp nào đang đọc; tệp sổ ngân hàng duy nhất đã bỏ, nên không tệp nào giữ bản đọc phiên bản 1.
   - Hàng đợi AI trống, worker `idle`. 0 đợt thanh toán chưa đóng.
   - Mốc cho kiểm sau nghiệm thu: 205 dòng `thanh_toan` vật tư còn sống, 2.769 dòng audit. `cong-no-vt` ở `ready`, `hop-tep-ai` ở `development` (chỉ admin thấy).
   - Checksum migration đã áp khớp tệp LF trong worktree build.
2. **Build** từ worktree build, detached ở `d29ca1c`, từ 08:46:06 đến 08:53:03. Package không đổi so với `883329c`, nên không chạy lại `npm ci`.
3. **Backup** ngay trước migration: `erp-prod-20261215-0853.dump`, 7,1 MB, SHA-256 bắt đầu bằng `491251086841B143`, bản ngoài máy đã chép và kiểm. Uploads 9 tệp, `UPLOADS OK`.
4. **Migrate.**
   - `migrate status` báo đúng hai bản chờ là hai migration trên.
   - `migrate deploy` từ 08:53:27 đến 08:53:42.
   - `migrate status` sau đó báo "Database schema is up to date".
5. **Thay container** lúc 08:53:42. Container khởi động lúc 08:53:59; `/api/health` ok ở lần hỏi lúc 08:54:34. Ứng dụng ngừng tối đa khoảng 50 giây, quá mục tiêu 30 giây của kế hoạch.

Các bước 2 đến 5 chạy trong một script, đọc `prod.env` một lần với duyệt của chủ. Script dừng ở lỗi đầu tiên và tự quay về `883329c` nếu thay container hay kiểm health hỏng.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `d29ca1c`, đang chạy, 0 lần khởi động lại |
| Worker AI | `status.json` ghi nhịp lúc 08:54:46 (sau lần thay container), trạng thái `idle`, hàng đợi trống |
| CSDL | 70/70 migration, 0 lỗi; có bốn bảng mới, mỗi bảng có CHECK; unique một phần trên hai bảng gán và trên liên kết; 0 gán, 0 lô, 0 liên kết; 205 dòng `thanh_toan` vật tư và 2.769 dòng audit như trước; 9 tệp như trước |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua `vietpc:3001`; `/hop-tep-ai`, `/hop-tep-ai/1` và route tải Excel trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm:
- phiên đã đăng nhập, cột "Ghi", bản xem trước và danh sách lô trên trình duyệt;
- nghiệm thu với chủ trên sổ thật (xem "Việc còn lại").

## Đợt 8 — 15/12/2026 21:59, `04da819`

Từ 21:59 ngày 15/12, production chạy `ngoquyen-erp-vietpc:04da819` (image `361250621fe1`). Đợt này có #81. Khi nghiệm thu đợt 7 trên tệp #10, chủ trả lại khu "Gán người nhận và mã đối tượng": cần lọc và sắp theo cặp công trình / NCC, gợi ý theo độ khớp tên, và không hỏi công trình cho mã của chính NCC. Kế hoạch ở `plans/261215-1426-bank-mapping-pair-table/`.

#81 làm những việc sau:
- **Bảng cặp** mã đối tượng × người nhận thay cho hai bảng rời, đặt trên hai loại gán có sẵn. Lọc theo công trình, NCC, chữ và "chỉ dòng còn phải gán"; sắp theo mã, người nhận, số UNC hay tổng tiền.
- **Gợi ý** NCC và công trình theo độ khớp tên, kèm nhãn mức khớp. Gợi ý chỉ điền sẵn, không tick sẵn; chủ tick (từng dòng hoặc hàng loạt cho dòng đang hiện) rồi lưu.
- **Lớp mã:** mã của chính NCC không còn bị hỏi công trình.
- **Diễn giải:** mỗi cặp có một dòng diễn giải chuyển khoản; mở ra thấy từng UNC (ngày, chứng từ, số tiền, diễn giải). Ô tìm tìm cả trong diễn giải.

Không migration, không đổi env. Bộ khớp, khóa chống ghi trùng UNC và dịch vụ gán không đổi. So với `d29ca1c`, migration, schema, package và tệp Docker không đổi, nên không chạy lại `npm ci`.

Các bước:

1. **Kiểm trước** (chỉ đọc).
   - CI của #81 xanh đủ check bắt buộc, kể cả `image-build`. Chủ cho merge và phát hành; #81 tự merge vào `main` lúc 16:12 thành `04da819`.
   - Production: 70/70 migration, 0 lỗi; 0 gán người nhận, 0 gán mã, 0 lô, 0 liên kết; 10 tệp trong Hộp tệp AI (8 đã chuyển, 2 đã bỏ); 205 dòng `thanh_toan` vật tư còn sống, 2.774 dòng audit; `cong-no-vt` ở `ready`, `hop-tep-ai` ở `development`.
2. **Build** từ worktree build, detached ở `04da819`, từ 21:50:43 đến 21:57:12.
3. **Backup:** `erp-prod-20261215-2157.dump`, 7,1 MB, SHA-256 bắt đầu bằng `B2F04DA0D53B0EA0`, bản ngoài máy đã chép và kiểm. Uploads 10 tệp, `UPLOADS OK`.
4. **Migrate:** `migrate status` báo "Database schema is up to date", nên không có gì để áp.
5. **Thay container** lúc 21:58:39. Container khởi động lúc 21:58:50; `/api/health` ok ở lần hỏi lúc 21:59:21. Ứng dụng ngừng tối đa khoảng 40 giây.

Các bước 2 đến 5 chạy trong một script, đọc `prod.env` một lần với duyệt của chủ. Script dừng ở lỗi đầu tiên và tự quay về `d29ca1c` nếu thay container hay kiểm health hỏng.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `04da819`, đang chạy, 0 lần khởi động lại; đủ hai mount; chỉ mở `127.0.0.1:3001` |
| Worker AI | `status.json` ghi nhịp lúc 21:59:46 (sau lần thay container), trạng thái `idle`, hàng đợi trống |
| CSDL | 70/70 migration, 0 lỗi; 0 gán, 0 lô, 0 liên kết; 205 dòng `thanh_toan` vật tư và 2.774 dòng audit như trước; 10 tệp như trước |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua `vietpc:3001`; `/hop-tep-ai` và `/hop-tep-ai/10` trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm:
- phiên đã đăng nhập và bảng cặp trên production (đã xem tận mắt trên bản sao CSDL production, ngoài repo);
- nghiệm thu với chủ trên sổ thật (xem "Việc còn lại").

## Đợt 9 đến 12 — 16/12 đến 18/12/2026

Bốn đợt chạy cùng script như đợt 8: đọc `prod.env` một lần với duyệt của chủ, build, backup (cả uploads, bản ngoài máy đã chép và kiểm), `migrate status`, thay container, kiểm `/api/health`, và tự quay về bản trước nếu thay container hay health hỏng. Không đợt nào có migration hay đổi env. Từ `04da819`, schema chỉ thêm một chú thích, còn package và tệp Docker không đổi.

| Đợt | Bản | Nội dung | Build | Backup (SHA-256 đầu) | Thay container → health ok |
|---|---|---|---|---|---|
| 9 | `2e63e66` (image `dbe1318289ca`) | #83 | 16/12 16:45:41–16:52:10 | `erp-prod-20261216-1652.dump` (`638B97E4821D4040`) | 16:53:08 → 16:53:44 |
| 10 | `07dcb59` (image `b5c3d9d9b00e`) | #84 | 17/12 02:51:25–02:55:44 | `erp-prod-20261217-0255.dump` (`48A7B15EE02C07EA`) | 02:56:27 → 02:56:39 |
| 11 | `0c54268` (image `331406672de6`) | #85 | 18/12 00:47:10–00:50:27 | `erp-prod-20261218-0050.dump` (`AF32B080FA55BC7B`) | 00:50:48 → 00:51:01 |
| 12 | `cce3a6b` (image `dc805ae8858b`) | #86 | 18/12 00:54:31–00:57:28 | `erp-prod-20261218-0057.dump` (`72ADF4946F35880C`) | 00:57:35 → 00:57:44 |

Mỗi đợt làm gì:
- **Đợt 9 (#83).** Công trình của UNC lấy theo nội dung chuyển khoản, NCC lấy theo mã đối tượng, vì một mã NCC có thể trả cho nhiều công trình. Khu gán thành hai bảng riêng: **Nội dung → Công trình** (mỗi dòng lưu thành một quy tắc diễn giải) và **Mã đối tượng → NCC**. Bảng gán mã → công trình cũ (`bank_object_code_mappings`) chỉ được đánh dấu "không còn dùng" trong schema: giữ lại để lùi phiên bản, không đọc, không ghi.
- **Đợt 10 (#84).** Khi ai nhập tay ở sổ công nợ vật tư một khoản thanh toán cùng NCC, cùng số tiền, lệch tới 10 ngày với dòng đã ghi từ sổ ngân hàng, sổ hiện dòng đó và phải xác nhận mới lưu. Tab Thanh toán ghi nguồn «Sổ ngân hàng — lô #N».
- **Đợt 11 (#85).**
  - Sửa lỗi sập trang đối chiếu sau khi ghi một lô hoặc khi xem trước lại. Nguyên nhân: Chrome mới trả Promise từ `scrollIntoView()`; effect viết dạng biểu thức trả Promise đó ra, React coi nó là hàm dọn dẹp và gọi khi gỡ bản xem trước. Thêm test quét mọi effect trả về thứ không phải hàm.
  - Nút của hai bảng gán và thanh «Ghi vào sổ công nợ» nằm trên thanh nổi ở góc dưới phải màn hình; trước đó thanh ghi nằm tận cuối trang.
  - Trước khi phát hành đã thử trên bản sao CSDL production (ngoài repo): xem trước lại hai lần và ghi hai lô, không sập; ba thanh nổi xếp chồng, không đè nhau ở 1280×720.
- **Đợt 12 (#86).** Khung ứng dụng cao đúng một màn hình và `<main>` là hộp cuộn của trang, nên các phần tử `sticky` của trang (thanh nhảy mục DT-TT, thanh của trang duyệt nhập liệu) dính ngay dưới topbar. `<main>` về đầu khi chuyển trang; khi in, khung giãn ra đủ cả trang.

Kiểm sau đợt 11 và 12 (đăng nhập, trên production):

| Kiểm tra | Kết quả |
|---|---|
| Container | `cce3a6b`, đang chạy, 0 lần khởi động lại |
| Trang đối chiếu tệp #10 | mở được, không sập; có ô nổi; cửa sổ không cuộn, `<main>` cuộn |
| Ghi sau đợt 11 | lô #3 (1 dòng) ghi xong, trang không sập |
| DT-TT | khi cuộn, thanh nhảy mục dính ngay dưới topbar (cách đỉnh 64 px) |
| Chuyển trang | từ cuối trang đối chiếu sang trang khác, `<main>` về đầu |
| Console | chỉ có lỗi tải trang trong lúc thay container |

Kiểm sau đợt 9 và 10 không ghi lại ở đây.

## Đợt 13 — 22/12/2026 01:02, `fff275d`

Từ 01:02 ngày 22/12, production chạy `ngoquyen-erp-vietpc:fff275d` (image `4278f40c80ff`). Đợt này có #88. Kế hoạch ở `plans/261221-0932-hop-tep-ai-quote-net-price-verify/`, hướng dẫn ở §4e của `docs/user-guide/hop-tep-ai.md`.

#88 làm những việc sau trên trang duyệt báo giá NCC:
- **Đối chiếu từng dòng.** Cột Giá sau CK có trạng thái đối chiếu: hệ thống tính SL × ĐG × (1 − CK) và so với thành tiền sau CK in (không in thì với thành tiền in). Dòng khớp được điền giá như trước. Dòng **Lệch** để trống giá và chặn ghi, cho tới khi chủ chọn giá theo ĐG in, giá suy từ thành tiền in, hoặc gõ tay.
- **Tổng.** Một dòng so tổng sau CK của các dòng với TỔNG CỘNG in, và kể tên tối đa 10 dòng chưa tính được. Dòng này chỉ để báo.
- **Gợi ý thuế suất.** Phiếu ghi "đã gồm VAT" mà không in thuế suất thì hiện nút chọn thuế suất của lần báo giá trước với cùng NCC. Nút chỉ hiện khi dòng nguồn do Hộp tệp AI ghi và chưa sửa lần nào; trường hợp khác chỉ hiện chữ.

Không có migration, không đổi env. So với `cce3a6b`, schema, migration, package và tệp Docker không đổi, nên không chạy lại `npm ci`.

Các bước:

1. **Kiểm trước** (chỉ đọc).
   - CI của #88 xanh. Chủ cho merge, rồi cho phát hành. CI trên `main` ở `fff275d` xanh, kể cả `image-build`. Nội dung `fff275d` trùng với commit cuối của #88.
   - Production chạy `cce3a6b`, `/api/health` ok. Worker AI `idle`, hàng đợi trống.
2. **Build** từ worktree build, detached ở `fff275d`, từ 00:58:18 đến 01:01:53.
3. **Backup:** `erp-prod-20261222-0101.dump`, 7,1 MB, SHA-256 bắt đầu bằng `5C112CD08336115E`. Bản ngoài máy đã chép và kiểm. Uploads 13 tệp, `UPLOADS OK`.
4. **Migrate:** `migrate status` báo "Database schema is up to date".
5. **Thay container** lúc 01:02:23. `/api/health` ok lúc 01:02:37.

Các bước chạy bằng cùng script như đợt 8 đến 12: đọc `prod.env` một lần với duyệt của chủ, và tự quay về `cce3a6b` nếu thay container hay kiểm health hỏng.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `fff275d`, đang chạy, 0 lần khởi động lại; đủ hai mount; chỉ mở `127.0.0.1:3001` |
| Worker AI | `status.json` ghi nhịp lúc 01:02:46, sau lần thay container; trạng thái `idle`, hàng đợi trống |
| CSDL | 70/70 migration, 0 lỗi (kiểm chỉ đọc) |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua `vietpc:3001`; `/hop-tep-ai` và `/hop-tep-ai/10` trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm: phiên đã đăng nhập và trang duyệt báo giá trên production. Tính năng đã được xem trên CSDL thử, ngoài production.

## Đợt 14 — 23/12/2026 22:05, `2776bbf`

Từ 22:05 ngày 23/12, production chạy `ngoquyen-erp-vietpc:2776bbf` (image `f709ec1a43f8`). Đợt này có #90. Kế hoạch ở `plans/261222-0733-hop-tep-ai-multi-slip-deliveries/`, hướng dẫn ở §4b của `docs/user-guide/hop-tep-ai.md`.

#90 làm những việc sau với ảnh phiếu giao hàng:
- **Đọc đủ phiếu.** Máy đọc chép mọi phiếu trong ảnh, đếm số tờ thấy và nêu ô nào đọc không chắc. Trước đó mỗi ảnh chỉ giữ một phiếu. Kết quả dạng cũ vẫn mở và ghi được.
- **Duyệt từng phiếu.** Mỗi phiếu một thẻ với NCC, công trình, ngày, dòng hàng và VAT riêng. Phiếu nào cũng phải ghi hoặc bỏ qua. Ngày đọc không chắc thì để trống và chặn ghi.
- **Ghi một lần.** Cả ảnh ghi trong một transaction, có kiểm trùng với tệp khác, trong cùng ảnh, với dòng nhập tay và bút toán VAT.
- **Sau khi ghi.** Trang tệp hiện tình trạng từng phiếu trong sổ công nợ và cách sửa.

Không có migration, không đổi env. So với `fff275d`, schema, migration, package và tệp Docker không đổi, nên không chạy lại `npm ci`. Máy đọc trên VIETPC không phải cài lại, vì lời nhắc và schema đi theo từng việc.

Các bước:

1. **Kiểm trước** (chỉ đọc).
   - CI của #90 xanh. Chủ cho gộp và phát hành. CI trên `main` ở `2776bbf` xanh, kể cả `image-build`. Nội dung `2776bbf` trùng với commit cuối của #90.
   - Production chạy `fff275d`, `/api/health` ok. Worker AI `idle`, hàng đợi trống, không có tệp nào đang đọc.
2. **Build** từ worktree build, detached ở `2776bbf`, từ 22:00:26 đến 22:04:24.
3. **Backup:** `erp-prod-20261223-2204.dump`, 7,2 MB, SHA-256 bắt đầu bằng `D1A89533131948FB`. Bản ngoài máy đã chép và kiểm. Uploads 45 tệp, `UPLOADS OK`.
4. **Migrate:** `migrate status` báo "Database schema is up to date".
5. **Thay container** lúc 22:04:58. `/api/health` ok lúc 22:05:18.

Các bước chạy bằng cùng script như đợt 8 đến 13: đọc `prod.env` một lần với duyệt của chủ, và tự quay về `fff275d` nếu thay container hay kiểm health hỏng. Script thêm một bước: ngay trước khi thay container, chờ tới khi worker `idle`, hàng đợi trống và không còn tệp nào ở `reading` hay `extracting`.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `2776bbf`, đang chạy, 0 lần khởi động lại; đủ hai mount; chỉ mở `127.0.0.1:3001` |
| Bản máy đọc | Có `hop-tep-ai-delivery-v3` trong mã server của container |
| Worker AI | `status.json` ghi nhịp lúc 22:05:47, sau lần thay container; trạng thái `idle`, hàng đợi trống; app đọc được spool và ghi được vào hàng đợi |
| CSDL | 70/70 migration, 0 lỗi (kiểm chỉ đọc) |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua `vietpc:3001`; `/hop-tep-ai`, `/hop-tep-ai/10` và `/vat-tu-ncc` trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm: phiên đã đăng nhập, và một lần đọc rồi ghi ảnh nhiều phiếu trên production. Tính năng đã được xem trên CSDL thử với dữ liệu tự đặt, và lời nhắc đã thử trên bảy ảnh thật ngoài production.

Tệp phiếu giao hàng lúc phát hành (đếm chỉ đọc):
- 22 tệp chờ xác nhận loại. Các tệp này sẽ đọc bằng bản mới; bước nhận dạng báo 13 tệp có nhiều chứng từ.
- Tệp #45 đã đọc bằng bản cũ, chưa ghi, và được báo có nhiều chứng từ: phải **Bỏ**, tải lại rồi xác nhận lại.
- 11 tệp đã ghi từ trước; bước nhận dạng không báo tệp nào có nhiều chứng từ.

## Đợt 15 — 24/12/2026 14:27, `fbe3856`

Từ 14:27 ngày 24/12, production chạy `ngoquyen-erp-vietpc:fbe3856` (image `75f19272b960`). Đợt này có #92. Kế hoạch ở `plans/261224-0726-hop-tep-ai-giam-thao-tac-duyet-phieu/`, hướng dẫn ở §4b của `docs/user-guide/hop-tep-ai.md`.

#92 sửa trang duyệt phiếu giao hàng:
- **Chọn vật tư một lần** cho mọi dòng cùng tên in, cùng NCC trong ảnh.
- **Vật tư điền sẵn xét theo báo giá của NCC.** Dòng chưa có giá có cảnh báo và được đếm.
- **Cảnh báo phiếu in tên một NCC khác** có trong danh mục, kèm nút đổi một lần. Server cũng kiểm.
- **Báo sớm phiếu đã ghi ở tệp khác**, và nêu đủ việc còn thiếu của từng phiếu.

Không có migration, không đổi env, không đổi lời nhắc hay JSON schema của máy đọc. So với `2776bbf`, schema, package và tệp Docker không đổi, nên không chạy lại `npm ci`.

Các bước:

1. **Kiểm trước** (chỉ đọc). CI của #92 xanh. Chủ cho gộp và phát hành. CI trên `main` ở `fbe3856` xanh, kể cả `image-build`. Nội dung `fbe3856` trùng với commit cuối của #92.
2. **Build** từ worktree build, detached ở `fbe3856`, từ 14:23:07 đến 14:26:23.
3. **Backup:** `erp-prod-20261224-1426.dump`, 7,2 MB, SHA-256 bắt đầu bằng `4C715BA205472F30`. Bản ngoài máy đã chép và kiểm. Uploads 45 tệp, `UPLOADS OK`.
4. **Migrate:** `migrate status` báo "Database schema is up to date".
5. **Thay container** lúc 14:26:55. `/api/health` ok lúc 14:27:02.

Script như đợt 14: đọc `prod.env` một lần với duyệt của chủ, chờ máy đọc rảnh, và tự quay về `2776bbf` nếu thay container hay kiểm health hỏng.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `fbe3856`, đang chạy, 0 lần khởi động lại; đủ hai mount; chỉ mở `127.0.0.1:3001` |
| Mã mới | Có trong mã server và mã trang của container; image `2776bbf` không có |
| Worker AI | `status.json` ghi nhịp lúc 14:27:47, sau lần thay container; trạng thái `idle`, hàng đợi trống |
| CSDL | 70/70 migration, 0 lỗi (kiểm chỉ đọc) |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua `vietpc:3001`; `/hop-tep-ai`, trang một tệp chờ và `/vat-tu-ncc` trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm: phiên đã đăng nhập, và một lần duyệt rồi ghi trên production. Tính năng đã được xem trên CSDL thử với dữ liệu tự đặt; 13 tệp đang chờ đã được chạy thử quy tắc trong bộ nhớ, chỉ đọc.

## Đợt 16 — 25/12/2026 09:14, `e9d1a58`

Từ 09:14 ngày 25/12, production chạy `ngoquyen-erp-vietpc:e9d1a58` (image `2d083f64269f`). Đợt này có #94. Kế hoạch ở `plans/261225-0220-hop-tep-ai-doc-lai-mo-lai-tep/`, hướng dẫn ở §4 và §4b của `docs/user-guide/hop-tep-ai.md`.

#94 thêm cách sửa tệp đã đọc từ trước hoặc bị xếp nhầm loại:
- **Đọc lại:** tệp phiếu giao hàng chưa ghi sổ được gửi cho AI đọc lại. Kết quả cũ chuyển vào audit.
- **Mở lại:** tệp chỉ tóm tắt, chưa lưu hồ sơ và chưa đọc chi tiết, về lại bước xác nhận.
- **Trang mở với kết quả cũ** không ghi, đọc lại hay đóng được tệp đã đọc lại.
- **Việc đọc kẹt quá 10 phút** có nút đọc lại trên trang của tệp.

Không có migration, không đổi env, không đổi lời nhắc hay JSON schema của máy đọc. So với `fbe3856`, schema, package và tệp Docker không đổi, nên không chạy lại `npm ci`.

Các bước:

1. **Kiểm trước** (chỉ đọc). CI của #94 xanh. Chủ cho gộp và phát hành khi CI xanh. CI trên `main` ở `e9d1a58` xanh. Nội dung `e9d1a58` trùng với commit cuối của #94.
2. **Lần gọi đầu bị ngắt** lúc 08:40 vì ứng dụng điều khiển tắt. Kiểm lại lúc 09:09: chưa có image mới, chưa có bản sao lưu mới, container vẫn là `fbe3856`. Chạy lại từ đầu với một lần duyệt mới của chủ.
3. **Build** từ worktree build, detached ở `e9d1a58`, từ 09:10:19 đến 09:13:43.
4. **Backup:** `erp-prod-20261225-0913.dump`, 7,2 MB, SHA-256 bắt đầu bằng `1D018AD25F91F72F`. Bản ngoài máy đã chép và kiểm. Uploads 45 tệp, `UPLOADS OK`.
5. **Migrate:** `migrate status` báo "Database schema is up to date".
6. **Thay container** lúc 09:14:11. `/api/health` ok lúc 09:14:23.

Script như đợt 15, tự quay về `fbe3856` nếu thay container hay kiểm health hỏng.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `e9d1a58`, đang chạy, 0 lần khởi động lại; đủ hai mount; chỉ mở `127.0.0.1:3001` |
| Mã mới | Có trong mã server và mã trang của image; image `fbe3856` không có |
| Worker AI | `status.json` ghi nhịp lúc 09:14:46, sau lần thay container; trạng thái `idle`, hàng đợi trống |
| CSDL | 70/70 migration, 0 lỗi (kiểm chỉ đọc) |
| Bốn tệp vướng | #45 còn ở `extracted`; #27, #28, #30 đủ điều kiện mở lại (kiểm chỉ đọc) |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua `vietpc:3001`; `/hop-tep-ai`, trang hai tệp và `/vat-tu-ncc` trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm: phiên đã đăng nhập, và một lần Đọc lại bằng máy đọc thật.

## Đợt 17 — 25/12/2026 14:43, `9e829d6`

Từ 14:43 ngày 25/12, production chạy `ngoquyen-erp-vietpc:9e829d6` (image `22a21fe4194f`). Đợt này có #96. Kế hoạch ở `plans/261225-1154-hop-tep-ai-bao-trung-som/`, hướng dẫn ở §4b của `docs/user-guide/hop-tep-ai.md`.

#96 báo sớm phiếu giao hàng có thể nằm ở nhiều tệp:
- **Danh sách tệp:** tệp chờ duyệt có phiếu trùng thì có dòng "Có thể trùng", nêu phiếu nào đã ghi, đã bỏ qua hay đang chờ ở tệp nào.
- **Trang duyệt:** thẻ của phiếu nêu tệp kia, vì sao nghi trùng, kèm link mở ảnh để so.
- **Chỉ để báo:** không tự bỏ phiếu, không thêm tick, phép kiểm trùng lúc ghi giữ nguyên.

Không có migration, không đổi env, không đổi lời nhắc hay JSON schema của máy đọc. So với `e9d1a58`, schema, package và tệp Docker không đổi, nên không chạy lại `npm ci`.

Các bước:

1. **Kiểm trước** (chỉ đọc). CI của #96 xanh. Chủ cho gộp và phát hành. Nội dung `9e829d6` trùng với commit cuối của #96; CI trên `main` ở `9e829d6` cũng xanh, xong ngay sau khi phát hành.
2. **Build** từ worktree build, detached ở `9e829d6`, từ 14:38:41 đến 14:43:15.
3. **Backup:** `erp-prod-20261225-1443.dump`, 7,2 MB, SHA-256 bắt đầu bằng `A082486912AC2413`. Bản ngoài máy đã chép và kiểm. Uploads 45 tệp, `UPLOADS OK`.
4. **Migrate:** `migrate status` báo "Database schema is up to date".
5. **Thay container** lúc 14:43:42. `/api/health` ok lúc 14:43:54.

Script như đợt 16: đọc `prod.env` một lần với duyệt của chủ, chờ máy đọc rảnh, và tự quay về `e9d1a58` nếu thay container hay kiểm health hỏng.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `9e829d6`, đang chạy, 0 lần khởi động lại; đủ hai mount; chỉ mở `127.0.0.1:3001` |
| Mã mới | Có trong mã server và mã trang của image; image `e9d1a58` không có |
| Worker AI | `status.json` ghi nhịp lúc 14:44:46, sau lần thay container; trạng thái `idle`, hàng đợi trống |
| CSDL | 70/70 migration, 0 lỗi (kiểm chỉ đọc) |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua `vietpc:3001`; `/hop-tep-ai`, trang một tệp chờ và `/vat-tu-ncc` trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm: phiên đã đăng nhập trên production. Tính năng đã được xem trên CSDL thử với dữ liệu tự đặt; quy tắc đã chạy thử chỉ đọc trên 11 tệp đang chờ.

## Đợt 18 — 26/12/2026 08:07, `a9543f1`

Từ 08:07 ngày 26/12, production chạy `ngoquyen-erp-vietpc:a9543f1` (image `9f7dfdf098dc`). Đợt này có #98. Kế hoạch ở `plans/261225-1738-hop-tep-ai-ra-soat-trung/`, hướng dẫn ở `docs/user-guide/hop-tep-ai.md`.

#98 thêm chỗ rà soát phiếu trùng sau khi nhập hết một lượt ảnh:
- **Tab «Rà soát trùng»:** gom các bản chụp của cùng một tờ phiếu, nêu ảnh nào, mấy lần, vì sao nghi. Chủ xác nhận, phần mềm giữ một bản và xử lý bản thừa.
- **Lúc ghi:** phiếu chắc chắn trùng với phiếu đã ghi được giữ lại, không vào sổ và không phải tick.
- **Đánh dấu ảnh:** ảnh xong thì đánh dấu «Đã kiểm tra và duyệt».

Đợt này có một migration chỉ-thêm, `20261225180000_hop_tep_ai_slip_duplicate_decisions`: bảng `ai_slip_duplicate_decisions` và hai cột `checkedAt`, `checkedById` ở `ai_inbox_files`. Không đổi env, package, tệp Docker, lời nhắc hay JSON schema của máy đọc.

Các bước:

1. **Kiểm trước** (chỉ đọc). CI của #98 và CI trên `main` ở `a9543f1` đều xanh.
2. **Build** từ worktree build, detached ở `a9543f1`, từ 08:02:31 đến 08:06:55.
3. **Backup:** `erp-prod-20261226-0806.dump`, 7,2 MB, SHA-256 bắt đầu bằng `FC22115C5D98786C`. Bản ngoài máy đã chép và kiểm. Uploads 45 tệp, `UPLOADS OK`.
4. **Migrate:** `migrate deploy` áp đúng một migration nói trên, từ 08:07:30 đến 08:07:37.
5. **Thay container** lúc 08:07:37. `/api/health` ok lúc 08:07:48.

Kiểm sau triển khai: container chạy, 0 lần khởi động lại; log không có lỗi; worker AI có nhịp. Sau đó chủ đăng nhập và trang «Rà soát trùng» được xem với dữ liệu thật, chỉ đọc. Lần xem này thấy bốn chỗ cần sửa, làm ở #99.

## Đợt 19 — 27/12/2026 17:32, `c669420`

Từ 17:32 ngày 27/12, production chạy `ngoquyen-erp-vietpc:c669420` (image `a1c97b023041`). Đợt này có #99:
- **Dòng nhập tay gộp nhiều phiếu:** dòng nhập tay hoặc import có số lượng đúng bằng tổng của một phiếu nhiều chuyến, hoặc của vài phiếu, được nêu trên thẻ phiếu, phải tick lúc ghi, và có mục riêng ở «Rà soát trùng». Chỉ báo, không tự bỏ phiếu hay gỡ dòng.
- **Ba chỗ hiển thị ở «Rà soát trùng»:** không còn báo NCC khác nhau chỉ vì tên trong danh mục khác tên in; không còn báo thiếu dòng khi một bản không đọc được ngày; tên tệp dài tự xuống dòng.

Không có migration, không đổi env, package hay tệp Docker.

Các bước:

1. **Kiểm trước** (chỉ đọc). CI của #99 và CI trên `main` ở `c669420` đều xanh.
2. **Build** từ 17:28:12 đến 17:31:33.
3. **Backup:** `erp-prod-20261227-1731.dump`, 7,2 MB, SHA-256 bắt đầu bằng `559C90EA1EB9CFB5`. Bản ngoài máy đã chép và kiểm. Uploads 45 tệp, `UPLOADS OK`.
4. **Migrate:** `migrate status` báo schema đã mới nhất.
5. **Thay container** lúc 17:31:55. `/api/health` ok lúc 17:32:05.

Kiểm sau triển khai: container chạy, 0 lần khởi động lại; log không có lỗi. Trang thật được xem trong phiên của chủ, chỉ đọc: «Rà soát trùng» nêu cả hai tên NCC, không cuộn ngang ở bề rộng 640 px, mục mới liệt kê bốn dòng nhập tay. Kết nối đầu tiên tới `vietpc:3001` từ chính máy production mất khoảng 8 giây, các lần sau bình thường.

**Thiếu sót thấy sau khi phát hành:** thẻ phiếu chỉ báo khi ô vật tư và ngày đã điền, nên phiếu chưa gán vật tư mở ra không có câu báo. Sửa ở #100.

## Đợt 20 — 28/12/2026 00:41, `abaede8`

Từ 00:41 ngày 28/12, production chạy `ngoquyen-erp-vietpc:abaede8` (image `e4218c69d7c9`). Đợt này có #100: thẻ phiếu báo dòng nhập tay ngay khi mở trang, kể cả khi ô vật tư hoặc ngày còn trống. Lúc đó phần mềm tạm so theo tên in và ngày AI đọc, và nói rõ là đang tạm so. Phép kiểm lúc ghi giữ nguyên.

Không có migration, không đổi env, package hay tệp Docker.

Các bước:

1. **Kiểm trước** (chỉ đọc). CI của #100 và CI trên `main` ở `abaede8` đều xanh.
2. **Build** từ 00:37:19 đến 00:40:17.
3. **Backup:** `erp-prod-20261228-0040.dump`, 7,2 MB, SHA-256 bắt đầu bằng `6C6B887064BA02C0`. Bản ngoài máy đã chép và kiểm. Uploads 45 tệp, `UPLOADS OK`.
4. **Migrate:** `migrate status` báo schema đã mới nhất.
5. **Thay container** lúc 00:40:50. `/api/health` ok lúc 00:40:59.

Kiểm sau triển khai:

| Kiểm tra | Kết quả |
|---|---|
| Container | `abaede8`, đang chạy, 0 lần khởi động lại; đủ hai mount; chỉ mở `127.0.0.1:3001` |
| Trang thật | Ba tệp đang chờ có câu báo ngay khi mở, dù phiếu còn thiếu vật tư hoặc ngày (xem trong phiên của chủ, chỉ đọc) |
| Worker AI | Trạng thái `idle`, hàng đợi trống, có nhịp lúc 06:59 ngày 28/12 |
| CSDL | 71/71 migration, 0 lỗi (kiểm chỉ đọc) |
| HTTP | `/api/health` ok; `/login` 200 trên loopback và qua `vietpc:3001`; `/hop-tep-ai`, `/hop-tep-ai/ra-soat-trung` và `/vat-tu-ncc` trả 307 khi chưa đăng nhập |
| Log app | Không có lỗi từ lúc khởi động |

Chưa kiểm: một lần duyệt rồi ghi trên production, và một lần xác nhận ở «Rà soát trùng»; tới 07:00 ngày 28/12 chưa có quyết định nào được lưu.

**Ghi chú cho cả ba đợt:** script như đợt 17, riêng đợt 18 dùng bản có bước `migrate deploy`. Lượt duyệt đọc `prod.env` hết hạn 15 phút sau khi hỏi. Ở đợt 19 và 20, câu trả lời đầu tiên tới sau hạn nên phải hỏi lại; lần chạy bị chặn chưa làm gì trên máy.

## Rollback (chưa cần dùng)

- **App:** chạy lệnh sau từ worktree build: `docker compose -p ngoquyen-prod -f docker/docker-compose.erp-vietpc.yml --env-file <prod env> up -d --no-build`. Chọn `RELEASE_TAG` tùy muốn quay về đâu:
  - `c669420` bỏ đợt 20;
  - `a9543f1` bỏ đợt 19 và 20;
  - `9e829d6` bỏ đợt 18 đến 20;
  - `e9d1a58` bỏ đợt 17 đến 20;
  - `fbe3856` bỏ đợt 16 đến 20;
  - `2776bbf` bỏ đợt 15 đến 20;
  - `fff275d` bỏ đợt 14 đến 20 (đọc mục "Quay về trước đợt 14" trước khi làm);
  - `cce3a6b` bỏ đợt 13 đến 20;
  - `0c54268` bỏ đợt 12 đến 20;
  - `07dcb59` bỏ đợt 11 đến 20;
  - `2e63e66` bỏ đợt 10 đến 20;
  - `04da819` bỏ đợt 9 đến 20;
  - `d29ca1c` bỏ đợt 8 đến 20;
  - `883329c` bỏ đợt 7 đến 20;
  - `bf36964` bỏ đợt 6 đến 20;
  - `993500c` bỏ đợt 5 đến 20;
  - `8260606` bỏ đợt 4 đến 20;
  - `9f2efd2` bỏ đợt 3 đến 20;
  - `c954258` bỏ đợt 2 đến 20;
  - `ff3faa4` bỏ cả hai mươi đợt.

  Cả hai mươi image vẫn được giữ. Dòng `AI_SPOOL_HOST_DIR` giữ nguyên; image cũ chỉ thấy thêm một mount không dùng.
- **Quay về trước đợt 3:** bản cũ đọc kết quả phiếu giao bằng schema `.strict()`. Vì vậy, tệp đã đọc bằng lời nhắc v2 (có thêm `date`, `subtotal`, `vatRate`, `vatAmount`) sẽ không mở được trang duyệt cho tới khi lên lại `8260606`. Các dòng phiếu và bút toán `thue_hd` đã ghi vẫn là dòng bình thường với bản cũ.
- **Quay về trước đợt 4:** đây là kết quả đọc code của `8260606`, chưa chạy thử.
  - Bản cũ không biết loại `price_quote`. Tệp đã ở dạng báo giá sẽ hiện nhãn loại trống và không duyệt hay ghi được.
  - Kết quả AI trả về loại này, dù là phân loại hay đọc chi tiết, sẽ bị từ chối như một lần đọc hỏng.
  - Vật tư `VTBG-…` và các dòng `supplier_price_quotes` đã ghi vẫn là dòng bình thường với bản cũ.
- **Quay về trước đợt 5:** đây là kết quả đọc code của `993500c`, chưa chạy thử.
  - Bản cũ bỏ qua hai bảng chứng từ. Tab "Báo giá ↔ Thực nhập" và hai nút đổi ngày, điền giá biến mất.
  - Ngày báo giá đã đổi, giá đã điền và các bút toán `lay_hang` là dòng bình thường, giữ nguyên.
  - Báo giá ghi trong lúc chạy bản cũ không bắt buộc công trình và không có chứng từ.
- **Quay về trước đợt 6:** đây là kết quả đọc code của `bf36964`, chưa chạy thử.
  - Bản cũ đọc `handoffKind` mà không kiểm giá trị. Tệp đã mở đối chiếu hiện "Đã chuyển" với nhãn trống và không có báo cáo.
  - Hai bảng quy tắc bị bỏ qua; quy tắc chủ đã nhập vẫn còn khi lên lại `883329c`.
  - Lúc phát hành, production chưa có tệp sổ ngân hàng nào, nên quay về trước khi chủ tải sổ lên không ảnh hưởng tệp nào.
- **Quay về trước đợt 7:** theo phần rollback của phase 4 và phase 7 trong kế hoạch, chưa chạy thử.
  - Muốn gỡ dòng đã ghi từ sổ ngân hàng thì hoàn tác lô bằng chính tính năng **trước** khi quay code; bản cũ không có danh sách lô.
  - Dòng sổ đã ghi vẫn là dòng `thanh_toan` bình thường, sổ công nợ vẫn đúng; chỉ mất nút ghi và nhãn "lô #N". Bản cũ khớp lại các UNC đó bằng lượt cùng ngày, cùng số tiền; ngày dữ liệu ERP có thể nhảy tới ngày dòng đã ghi mới nhất (chỉ ảnh hưởng hiển thị).
  - Mẫu «Sổ chi tiết tài khoản» có cột người nhận do #77 thêm, nên tệp loại đó đã mở đối chiếu có thể không dựng lại được báo cáo trên bản cũ. Gán người nhận / mã còn nguyên khi lên lại `d29ca1c`.
- **Quay về trước đợt 8:** đợt 8 không đổi schema hay dữ liệu, nên chỉ cần quay container về `d29ca1c`. Gán lưu từ bảng cặp là dòng bình thường của hai bảng gán; bản cũ hiện lại chúng theo hai bảng rời.
- **Quay về trước đợt 9 đến 12:** các đợt này không đổi schema hay dữ liệu, nên chỉ cần quay container. Đây là kết quả đọc code, chưa chạy thử.
  - Trước đợt 9: bản cũ suy công trình theo gán mã → công trình trước, rồi mới theo quy tắc diễn giải, nên một số UNC có thể đổi mục. Quy tắc và gán người nhận đã lưu vẫn còn khi lên lại `2e63e66`.
  - Trước đợt 10: nhập tay trùng dòng ghi từ sổ ngân hàng không còn bị hỏi xác nhận.
  - Trước đợt 11: trang đối chiếu lại sập sau khi ghi hay khi xem trước lại trên Chrome mới, và thanh ghi về cuối trang.
  - Trước đợt 12: các thanh `sticky` của trang lại không dính; thanh nổi của trang đối chiếu không bị ảnh hưởng.
- **Quay về trước đợt 13:** đợt 13 không đổi schema hay dữ liệu, nên chỉ cần quay container về `cce3a6b`. Bản cũ điền giá mà không đối chiếu thành tiền in. Giá đã ghi lúc chạy `fff275d` là dòng `supplier_price_quotes` bình thường, giữ nguyên.
- **Quay về trước đợt 14:** đợt 14 không đổi schema. Đây là kết quả đọc code, chưa chạy thử.
  - **Nếu chỉ máy đọc kém:** revert riêng commit `98ac1f2` rồi phát hành lại. Ảnh mới đọc kiểu một phiếu, tệp đã đọc nhiều phiếu vẫn duyệt được.
  - **Nếu phải quay container về `fff275d`:** chờ không còn tệp nào `extracting`, nếu không bản cũ coi kết quả nhiều phiếu là hỏng, trừ lượt đọc và xóa kết quả.
  - Trên bản cũ, tệp nhiều phiếu chưa ghi báo không dựng được trang duyệt nhưng kết quả còn nguyên. Trong lúc đó không xác nhận phiếu mới, không bấm Đọc lại, Bỏ hay "chỉ giữ tóm tắt" trên các tệp đó.
  - Dòng đã ghi là dòng sổ bình thường, giữ nguyên.
- **Quay về trước đợt 15:** đợt 15 không đổi schema hay dữ liệu, nên chỉ cần quay container về `2776bbf`. Bản cũ không kiểm tên NCC in trên phiếu và không cảnh báo dòng chưa có giá. Dòng đã ghi giữ nguyên.
- **Quay về trước đợt 16:** đợt 16 không đổi schema hay dữ liệu, nên chỉ cần quay container về `fbe3856`. Đây là kết quả đọc code, chưa chạy thử. Tệp đã mở lại là tệp chờ xác nhận bình thường, tệp đang đọc lại nhận kết quả như một lần đọc thường. Bản cũ mất hai nút và không chặn tab còn mở kết quả cũ.
- **Quay về trước đợt 17:** đợt 17 không đổi schema hay dữ liệu, nên chỉ cần quay container về `e9d1a58`. Đây là kết quả đọc code, chưa chạy thử. Bản cũ chỉ mất câu báo trùng sớm; phép kiểm trùng lúc ghi vẫn như cũ.
- **Quay về trước đợt 18:** quay container về `9e829d6`, giữ nguyên schema. Đây là kết quả đọc code, chưa chạy thử. Bản cũ bỏ qua bảng quyết định, hai cột mới và các phiếu đang giữ lại, nên phiếu chắc chắn trùng lại phải tick khi ghi. Quyết định đã lưu còn nguyên khi lên lại `a9543f1`.
- **Quay về trước đợt 19 hoặc 20:** hai đợt này không đổi schema hay dữ liệu, nên chỉ cần quay container về `a9543f1` hoặc `c669420`. Đây là kết quả đọc code, chưa chạy thử. Trước đợt 19, dòng nhập tay gộp nhiều phiếu không còn được báo hay phải tick lúc ghi. Trước đợt 20, thẻ phiếu chỉ báo khi ô vật tư và ngày đã điền; lúc ghi vẫn kiểm.
- **CSDL:** giữ schema.
  - Code cũ bỏ qua hai bảng và cột mới của đợt 1, hai bảng của đợt 5, hai bảng quy tắc của đợt 6, bốn bảng của đợt 7, và một bảng cùng hai cột của đợt 18.
  - Ràng buộc mới của đợt 4 và đợt 6 mỗi đợt chỉ thêm một giá trị. Chỉ dựng lại ràng buộc cũ khi chưa có dòng nào mang giá trị mới (`price_quotes`, `bank_reconciliation`); cách làm ghi ở đầu migration.
  - Chỉ khôi phục bản dump (08:48 cho đợt 1, `erp-prod-20261203-1606.dump` cho đợt 4, `erp-prod-20261203-1952.dump` cho đợt 5, `erp-prod-20261208-0844.dump` cho đợt 6, `erp-prod-20261215-0853.dump` cho đợt 7, `erp-prod-20261226-0806.dump` cho đợt 18) khi chính migration làm hỏng schema (`docs/operations/deploy.md`).

## Việc còn lại

- ~~**Cổng máy 1.0**~~: đạt. AI bật lúc 14:13 (`AI_READ_MODE=cli`, cùng image `9f2efd2`, không build lại). Xem [probe máy VIETPC](./probe-may-vietpc.md).
- **Nghiệm thu với tài liệu thật** cho từng phase. Đo một lần đọc dự toán 300 dòng.
- **Nghiệm thu đợt 3:**
  - Đọc một biên bản đối chiếu bằng lời nhắc v2.
  - Kiểm cột Ngày và khung Thuế GTGT trên trang duyệt, rồi ghi.
  - Sửa dữ liệu tệp #1 qua giao diện (xem "Đợt 3").
- ~~**Nghiệm thu đợt 4**~~: tệp #3 đã bỏ. Phiếu báo giá được tải lại thành tệp #4, đọc và ghi với loại `price_quotes`: 52 mức giá, vật tư `VTBG-0001` đến `VTBG-0052`.
- **Nghiệm thu đợt 5:** đọc một phiếu giao không in giá và kiểm nhãn "giá theo báo giá" trên trang duyệt.
- **Nghiệm thu đợt 6:**
  - Chủ tải sổ ngân hàng thật lên và mở đối chiếu.
  - Chủ nhập các quy tắc ban đầu qua bản xem trước.
  - So danh sách "Chưa ghi nhận" theo công trình với hiểu biết của chủ, rồi tải Excel.
  - Đo thời gian mở trang tệp, mục tiêu dưới 2 giây.
  - Ghi số liệu nghiệm thu (chỉ số đếm) vào đây.
- **Nghiệm thu đợt 7** (chủ thao tác trên trình duyệt; các bước chi tiết ở phase 4 và phase 7 của `plans/261208-0804-hop-tep-ai-ghi-thanh-toan-ngan-hang/`):
  - ~~Tải sổ, mở đối chiếu, gán~~: xong trên tệp #10. Ngày 17/12, trên hai bảng của đợt 9, chủ lưu 57 gán người nhận → NCC và 17 quy tắc từ bảng Nội dung → Công trình. Ngày 18/12, hai người nhận tiền điện và tiền nước đổi sang «Không phải NCC». Còn: tải Excel, đo thời gian mở trang.
  - ~~Lô thử~~: ngày 17/12, lô #1 (2 dòng) ghi rồi hoàn tác; lô #2 ghi lại hai dòng đó.
  - **Ghi thật** ngày 18/12: lô #3 (1 dòng) sau đợt 11, rồi lô #4 (1 dòng) và lô #5 (5 dòng). Ngay trước lô #4 đã sao lưu `erp-prod-20261218-0117.dump`.
  - **Kiểm chỉ đọc** bằng `scripts/hop-tep-ai-bank-payment-acceptance-checks.sql` sau lô #5:
    - 9 dòng của các lô còn sống, 9 liên kết; 0 liên kết trên dòng đã xóa hay ở lô đã hoàn tác; 0 khóa trùng.
    - 0 dòng tới hết mốc chuyển đổi; 9 dòng chờ duyệt, 0 đã duyệt; 0 lô ghi đè kỳ đã ký.
    - Ngày dữ liệu ERP vẫn 26/11/2026; 0 khoản nhập tay từ lúc phát hành.
  - **Còn lại:**
    - Chủ duyệt 9 dòng ở sổ công nợ vật tư.
    - Chủ nhập giá trị nghiệm thu (lấy hàng) cho 4 cặp NCC × công trình mới chỉ có thanh toán.
    - Chủ kiểm lại 1 UNC; 3 UNC chờ chốt kỳ 26/12 rồi mở lại trang.
    - Báo đội các khoản đã ghi.
- **Nghiệm thu đợt 13:** chủ mở trang duyệt của một phiếu báo giá thật trên production. Kiểm trạng thái đối chiếu từng dòng, dòng tổng, và nút chọn giá ở dòng **Lệch** nếu có.
- **Nghiệm thu đợt 14** (các bước chi tiết ở phase 5 của kế hoạch):
  - Tải lại mọi tab trang duyệt mở từ trước 22:05 ngày 23/12.
  - Chủ đọc, duyệt và ghi một ảnh hai phiếu đã đếm tay, rồi so từng dòng trong sổ với giấy. Đạt mới làm các ảnh còn lại.
  - ~~Bỏ tệp #45, tải lại và xác nhận lại~~: từ đợt 16 dùng nút **Đọc lại**.
  - Sau khi ghi xong loạt ảnh, chạy lượt kiểm trùng chỉ đọc.
- **Nghiệm thu đợt 15:**
  - Tải lại mọi tab trang duyệt mở từ trước 14:27 ngày 24/12.
  - Chủ duyệt và ghi một tệp phiếu đang chờ, rồi so từng dòng trong sổ với giấy trước khi làm các tệp còn lại.
  - Sau khi ghi xong loạt ảnh, chạy lượt kiểm trùng chỉ đọc.
- **Nghiệm thu đợt 16:**
  - Tải lại mọi tab trang duyệt mở từ trước 09:14 ngày 25/12.
  - Chủ bấm **Đọc lại** ở tệp #45, so kết quả với ảnh, rồi duyệt và ghi.
  - Chủ bấm **Mở lại** ở #27, #28, #30 và xác nhận là Phiếu giao hàng. Ghi xong một tệp rồi mới mở tệp kế tiếp.
- **Nghiệm thu đợt 17:**
  - Tải lại mọi tab trang duyệt mở từ trước 14:43 ngày 25/12.
  - Chủ mở danh sách tệp, so các dòng "Có thể trùng" với ảnh, rồi bỏ qua phiếu đã ghi ở tệp khác khi duyệt.
- **Nghiệm thu đợt 18 đến 20:**
  - Tải lại mọi tab trang duyệt mở từ trước 00:41 ngày 28/12.
  - Chủ duyệt và ghi hết các tệp phiếu đang chờ. Đọc câu báo dòng nhập tay trước khi gán vật tư: gán vật tư khác với dòng nhập tay thì phần mềm không còn coi là trùng.
  - Chủ so bốn dòng nhập tay ở «Rà soát trùng» với ảnh.
  - Chủ xác nhận các nhóm trùng, rồi đánh dấu ảnh «Đã kiểm tra và duyệt».
- **Docker Desktop / WSL trên máy production:**
  - Mọi thay đổi `.wslconfig`, cài đặt Docker Desktop hay tắt WSL đều làm production ngừng, nên làm ngoài giờ làm việc.
  - Cân nhắc tắt Resource Saver.
- ~~**Build image Docker trong CI**~~: PR #61 đã merge. `image-build` là check bắt buộc trên `main` từ 2026-12-02 (#65).
