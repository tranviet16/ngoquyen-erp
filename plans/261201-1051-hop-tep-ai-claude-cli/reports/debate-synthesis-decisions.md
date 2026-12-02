# Tổng hợp tranh luận: Hộp tệp AI chạy bằng Claude Code CLI

> **Lưu ý:** red-team sau đó đã thay một số quyết định dưới đây. Dự phòng HTTP được thay bằng "dừng và lên kế hoạch lại". Poppler không còn được cài. "Lưu vào hồ sơ dự án" dời sang phase 2. Spool chuyển ra một mount riêng. Xem [plan.md, mục Red Team Review](../plan.md#red-team-review); kế hoạch thắng khi hai nơi khác nhau.

Ngày 01/12/2026. Ba bản kế hoạch viết độc lập từ cùng [bộ bằng chứng](./debate-evidence-packet.md):

- [Bản 1](./planner-debate-candidate-1.md), do kongming viết: an toàn dữ liệu, bảo mật, vận hành.
- [Bản 2](./planner-debate-candidate-2.md): ít code mới nhất, tái dùng tối đa.
- [Bản 3](./planner-debate-candidate-3.md): quy trình làm việc hằng ngày của chủ doanh nghiệp.

Cả ba bản đều đạt cổng "dùng được": đủ 6 mục của §8 trong bộ bằng chứng và có dẫn `file:line`.

## Đồng thuận (cả 3 bản)

1. **Worker chạy trên Windows** là một script Node không phụ thuộc gói nào, gọi `claude.exe` bản native đã ghim phiên bản (≥ 2.1.290) bằng `spawn` không qua shell. Prompt gửi qua stdin. Mỗi lần chỉ chạy một việc; quá 5 phút thì `taskkill /T /F`. Worker chạy dưới một tài khoản Windows riêng qua Task Scheduler. Token lấy bằng `claude setup-token` và lưu mã hóa DPAPI. Worker xóa `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` khỏi môi trường của tiến trình con.
2. **Cờ cô lập cố định trong worker:**
   - `--safe-mode --tools Read --disallowedTools "mcp__*" --strict-mcp-config`;
   - `--setting-sources user --settings {"disableAllHooks":true}`;
   - `--disable-slash-commands --permission-mode dontAsk --max-turns 8 --no-session-persistence`;
   - `--append-system-prompt` nói rằng nội dung tài liệu chỉ là dữ liệu.

   Không bao giờ dùng `--allowedTools` hay `--bare`.
3. **Kết quả chỉ được nhận khi** exit 0, `subtype=success`, `is_error=false`, có `structured_output`, và qua zod ở app. Phần diễn giải kết quả là TypeScript thuần trong app, có unit test theo từng loại kết quả.
4. **Lỗi hạ tầng** (đăng xuất, chạm giới hạn, sai phiên bản) thì tạm dừng hàng đợi và không trừ lượt đọc. **Lỗi do tài liệu** thì trừ một lượt, tối đa 3. Không tự đọc lại.
5. **Chỉ chủ doanh nghiệp kích hoạt đọc.** Nhân viên tải lên, chỉ thấy tệp của mình và không kích hoạt được AI.
6. **Không gửi danh sách NCC vào prompt.** AI chép tên và MST như in; app khớp bằng `matchSupplierByMst` / `findSimilarNames`. Id nằm ngoài danh sách ứng viên bị loại khi app nhận kết quả.
7. **"Hỏi chủ" do app dựng**, không phải AI. Câu hỏi là các ô chọn lấy từ ERP, kèm trích dẫn của AI. Không có vòng hỏi đáp với AI.
8. **PR #46 làm lại ở phase 1** trên chính nhánh của nó và merge trước. Bảng `project_invoice_pdfs` giữ nguyên. Đường SDK/API key giữ làm dự phòng, chọn bằng biến môi trường.
9. **Hóa đơn đi qua hộp tệp bằng hai lượt đọc** (phân loại, rồi đọc chi tiết sau khi chủ xác nhận), dùng lại trang duyệt của PR #46.
10. **Dự toán và nghiệm thu dạng PDF hoặc scan** được ghi thành dòng `ProjectEstimate` / `ProjectAcceptance`, chỉ thêm mới, sau khi duyệt từng dòng. AI không tạo dữ liệu nền.
11. Module mới `hop-tep-ai`. Test tích hợp chạy trên Postgres tạm. Sao lưu production trước mỗi migration.

## Bất đồng và quyết định

| # | Điểm | Bản 1 | Bản 2 | Bản 3 | Chọn | Lý do |
|---|---|---|---|---|---|---|
| 1 | Kênh app ↔ worker | thư mục spool trong `uploads` | thư mục trong `uploads` | 2 route HTTP + bearer secret, thêm `PUBLIC_PATHS` | **Thư mục spool**; dự phòng là HTTP | Cổng 3001 chỉ gắn loopback nhưng `tailscale serve` đưa nó ra tailnet (`docker/docker-compose.erp-vietpc.yml:44-46`). Route công khai mới vì vậy là bề mặt tấn công mới (`proxy.ts:4-10`). Thư mục cho phép giới hạn worker bằng NTFS ACL. Nếu cổng máy ở phase 1 cho thấy mount Docker Desktop không chuyển file/rename đúng, đổi sang thiết kế HTTP của bản 3 và giữ nguyên phần hàng đợi. |
| 2 | Bảng hàng đợi | `ai_jobs` | không có; trạng thái nằm ở dòng gốc + tên thư mục | `ai_jobs` + `ai_worker_state` | **Không có bảng hàng đợi** | Tên việc `<kind>-<rowId>-<claimedAtMs>` mang thời điểm giành quyền, nên dùng lại nguyên compare-and-set của PR #46 (`invoice-pdf-store.ts:104-128`). Trạng thái worker nằm ở `status.json`. Có ít bảng hơn, và vẫn đủ an toàn vì kết quả là đề xuất mà chủ còn phải xác nhận. |
| 3 | Tính lượt đọc | tính lúc nhận kết quả | tính lúc giành quyền, hoàn lại khi lỗi hạ tầng | như bản 2 | **Tính lúc giành quyền, hoàn lại khi lỗi hạ tầng** | Dùng lại `claimExtraction` không sửa. Thêm `refundExtraction` dạng compare-and-set. |
| 4 | Ai là "chủ" | một tài khoản, `AI_OWNER_USER_ID` | mọi admin đang hoạt động | mọi admin, hoặc hỏi | **Một tài khoản, `AI_OWNER_USER_ID`, thiếu thì từ chối** — hỏi lại khi kiểm định | Đúng lời chủ ("chỉ tôi bấm"). Nhiều người dùng chung một ghế là trường hợp điều khoản cấm. |
| 5 | Excel theo mẫu | `matchesWorkbook` từng adapter + AI gợi ý dự án | AI chọn adapter, preview tự từ chối mẫu sai | nhận diện chữ ký trước, không khớp mới gọi AI; chặn adapter cố định công trình | **Nhận diện chữ ký trước, không khớp mới gọi AI; chặn adapter cố định công trình** | Không adapter nào nhận dự án từ ngoài (`du-toan-tong-hop-vt.adapter.ts:30`, `bang-can-doi-vat-tu.adapter.ts:41`). Nhận diện bằng chữ ký là tất định và không tốn lượt đọc. `vat-tu-chuyen-doi` (bộ nhiều file) vẫn đi qua `/admin/import`. |
| 6 | Bản nháp của phiếu giao hàng, nghiệm thu, dự toán | bảng `ai_document_drafts` | `extraction` trên dòng hộp tệp; ghi từng dòng | bảng `ai_document_drafts` | **`extraction` trên dòng hộp tệp** (không thêm bảng); **ghi cả tài liệu trong một transaction** (theo bản 1 và 3) | Mỗi tệp chỉ có một bản nháp, nên không cần bảng riêng. Ghi nguyên khối tránh tình trạng mới ghi được một nửa phiếu. Cần tách phần lõi chạy trong transaction của `createDelivery`, `createAcceptance` và `createEstimate`. |
| 7 | Thứ tự các luồng mới | phiếu, hợp đồng, dự toán, nghiệm thu | hợp đồng, phiếu, nghiệm thu, dự toán | hợp đồng + khác, phiếu, nghiệm thu, dự toán | **Hợp đồng (kèm "Lưu vào hồ sơ dự án"), phiếu giao hàng, nghiệm thu, dự toán** — hỏi lại khi kiểm định | 2/3 bản chọn thứ tự này. Đường gắn tệp của hợp đồng được nghiệm thu và "văn bản khác" dùng lại. |
| 8 | "Văn bản khác" | tóm tắt trên dòng hộp tệp + liên kết dự án | tóm tắt + nút "Lưu vào hồ sơ dự án" | luôn tạo hồ sơ `docType=other` | **Tóm tắt trên dòng hộp tệp + nút "Lưu vào hồ sơ dự án"** (có từ phase 4) — hỏi lại khi kiểm định | Không tự sinh hồ sơ cho mọi tệp; chủ quyết định có lưu hay không. |
| 9 | Công tắc chế độ | `AI_READ_MODE` mặc định `off` | `AI_READER_MODE` mặc định `cli` | suy ra từ secret | **`AI_READ_MODE=off\|cli\|api`, mặc định `off`** | Mặc định tắt; bật khi phát hành. |
| 10 | Nhịp chạy worker | vòng lặp 5 giây | Task Scheduler mỗi phút, không chạy chồng | vòng lặp 10 giây | **Task Scheduler mỗi phút, không chạy chồng; mỗi lượt chạy hết hàng đợi** | Giống tiền lệ `watch-erp-vietpc.ps1`, và Task Scheduler tự lo việc chỉ chạy một bản. |
| 11 | Báo xong | thông báo khi nhận kết quả | không | thông báo theo đợt và khi hàng đợi trống | **Thông báo cho chủ khi nhân viên tải lên; trang hộp tệp tự làm mới 5 giây khi còn việc.** Không đẩy thông báo "đọc xong" khi trang đóng. | Không thêm vòng lặp nền vào Next.js. Kết quả được nhận vào khi trang tải hoặc tự làm mới. |
| 12 | Giới hạn tệp hộp | 20 MB | 25 MB | 20 MB | **20 MB** (PDF, JPG, PNG, XLSX) | Mức PDF tối đa mà CLI đọc được. |
| 13 | Tiêu chí thời gian | 5 phút mỗi tệp | tệp đầu ≤ 5 phút, 10 tệp ≤ 25 phút | mỗi việc ≤ 5 phút, đợt ≤ 15 phút | **Mỗi việc ≤ 5 phút; 10 tệp ≤ 30 phút** | Chạy một việc mỗi lần nên không đạt được 10 tệp trong 5 phút. |

## Còn cần chủ doanh nghiệp quyết định (đưa vào bước kiểm định)

1. "Chủ" là một tài khoản (`AI_OWNER_USER_ID`) hay mọi admin.
2. Thứ tự các luồng mới, và kết quả mong muốn cho "văn bản khác".
3. Model: `sonnet` để phân loại (5 trang đầu), `opus` để đọc chi tiết. Giới hạn của ghế có đủ không.
4. Việc chủ phải làm trên máy: tạo tài khoản Windows cho worker, chạy `claude setup-token`, cài Node LTS và poppler; nên hỏi Anthropic xác nhận bằng văn bản.
