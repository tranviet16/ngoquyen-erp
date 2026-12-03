# Triển khai Hộp tệp AI và nhập hóa đơn PDF lên production — 02/12/2026

Kết quả: từ 08:53 (giờ Bangkok), production trên VIETPC chạy `ngoquyen-erp-vietpc:c954258`, tức merge của PR #59. Từ 10:12 chạy `9f2efd2`, gồm thêm hai bản sửa #62 và #63 (xem "Đợt 2"). Từ 08:37 ngày 03/12 chạy `8260606`, gồm #68 và #69 (xem "Đợt 3").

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

## Rollback (chưa cần dùng)

- **App:** chạy lệnh sau từ worktree build: `docker compose -p ngoquyen-prod -f docker/docker-compose.erp-vietpc.yml --env-file <prod env> up -d --no-build`. Chọn `RELEASE_TAG` tùy muốn quay về đâu:
  - `9f2efd2` bỏ đợt 3;
  - `c954258` bỏ đợt 2 và 3;
  - `ff3faa4` bỏ cả ba đợt.

  Cả ba image vẫn được giữ. Dòng `AI_SPOOL_HOST_DIR` giữ nguyên; image cũ chỉ thấy thêm một mount không dùng.
- **Quay về trước đợt 3:** bản cũ đọc kết quả phiếu giao bằng schema `.strict()`. Vì vậy, tệp đã đọc bằng lời nhắc v2 (có thêm `date`, `subtotal`, `vatRate`, `vatAmount`) sẽ không mở được trang duyệt cho tới khi lên lại `8260606`. Các dòng phiếu và bút toán `thue_hd` đã ghi vẫn là dòng bình thường với bản cũ.
- **CSDL:** giữ schema. Code cũ bỏ qua hai bảng và cột mới. Chỉ khôi phục bản dump 08:48 khi chính migration làm hỏng schema (`docs/operations/deploy.md`).

## Việc còn lại

- ~~**Cổng máy 1.0**~~: đạt. AI bật lúc 14:13 (`AI_READ_MODE=cli`, cùng image `9f2efd2`, không build lại). Xem [probe máy VIETPC](./probe-may-vietpc.md).
- **Nghiệm thu với tài liệu thật** cho từng phase. Đo một lần đọc dự toán 300 dòng.
- **Nghiệm thu đợt 3:**
  - Đọc một biên bản đối chiếu bằng lời nhắc v2.
  - Kiểm cột Ngày và khung Thuế GTGT trên trang duyệt, rồi ghi.
  - Sửa dữ liệu tệp #1 qua giao diện (xem "Đợt 3").
- **Docker Desktop / WSL trên máy production:**
  - Mọi thay đổi `.wslconfig`, cài đặt Docker Desktop hay tắt WSL đều làm production ngừng, nên làm ngoài giờ làm việc.
  - Cân nhắc tắt Resource Saver.
- ~~**Build image Docker trong CI**~~: PR #61 đã merge. `image-build` là check bắt buộc trên `main` từ 2026-12-02 (#65).
