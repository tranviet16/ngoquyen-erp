# Triển khai nhập hóa đơn PDF bằng AI — kết quả phase 1–5

Ngày 01/12/2026, nhánh `feat/nhap-hoa-don-pdf-ai` (chưa commit). Báo cáo chỉ có số đếm; không có tên NCC, số HĐ hay số tiền thật.

## Kết quả

Code của cả năm phase đã viết xong và qua kiểm tự động. Phần còn lại cần khóa API dev, PDF thật của chủ doanh nghiệp, hoặc chủ doanh nghiệp duyệt thao tác trên máy production.

| Phase | Trạng thái | Còn lại |
|---|---|---|
| 1. Schema và lõi thuần | Xong | — |
| 2. Upload và đọc AI | Code xong | Đo thật thời gian / token với hóa đơn 50 và 100 dòng (cần khóa dev) để chốt `MAX_LINES`, `MAX_INPUT_TOKENS` |
| 3. Ghi sổ, hoàn tác, bỏ | Xong | — |
| 4. Giao diện | Code xong, build xanh | Thử tay trên trình duyệt với khóa dev (5 tệp, điều chỉnh, nhiều thuế suất, NCC chưa có MST, ghi → hoàn tác → ghi lại) |
| 5. Nghiệm thu, sao lưu, phát hành | Script sao lưu và tài liệu xong | Nghiệm thu với ≥ 10 PDF thật + 1 PDF giả có chủ đích; chạy thử sao lưu trên VIETPC; phát hành |

## Bằng chứng kiểm

| Lệnh | Kết quả |
|---|---|
| `npx prisma validate`; `migrate deploy` trên Postgres tạm 127.0.0.1:5436 | Hợp lệ; migration áp được, không còn lệch schema cho bảng mới |
| `npx tsc --noEmit` | Không lỗi |
| `npx eslint . --ignore-pattern ".claude/**"` | Không lỗi. `npm run lint` báo lỗi chỉ ở các bản sao worktree cục bộ trong `.claude/worktrees/` (không thuộc repo) |
| `npm test` | 200 file, 2133 test xanh |
| `npm run risk:verify` | 14 route API, 21 file server action |
| `npx vitest run --project integration` trên 5436 | 35 file, 230 test xanh (gồm 3 file mới, 27 test) |
| Ghi hóa đơn 100 dòng (test tích hợp) | Khoảng 1 giây, dưới hạn 60 s của transaction |
| `scripts/backup-erp-vietpc.ps1 -UploadsDir` trên container tạm | Dump OK; thư mục tệp chép sang cả hai đích; tệp bị xóa ở nguồn vẫn còn ở bản sao; thiếu thư mục nguồn → `UPLOADS FAILED`, exit 2, dump vẫn OK |

## Chỗ làm khác kế hoạch

1. **Postgres tạm ở cổng 5436, không phải 5435.** Một phiên khác đang dùng container 5435 và đã dừng nó giữa chừng; hai phiên cùng `truncateAll()` một DB sẽ phá test của nhau. Ba file test mới tự từ chối chạy nếu `DATABASE_URL` không trỏ localhost / 127.0.0.1, hoặc trỏ cổng 5433 / 5434 (CI dùng service Postgres ở 5432). Không lần nào đụng 5433 / 5434.
2. **Server action trong `lib/` không ghi vào `test/risk-manifest-server-actions.ts`.** `scripts/verify-risk-manifest.ts` chỉ dò action trong `app/`, nên ghi vào đó sẽ báo "stale server action". Action trong `lib/du-an/dt-hd-tt/invoice-pdf-service.ts` được test "tracked lib server action" kiểm guard từng hàm, giống `invoice-service.ts`. Route GET mới có bản ghi P0 trong `test/risk-manifest.ts`.
3. **Spike chỉ kiểm được phần typings.** Máy không có khóa API. Đã kiểm trên SDK 1.9.0 đã cài: `zodOutputFormat` nhận schema zod 4; `beta.messages.stream` nhận `output_config.format`, `fallbacks: "default"` cùng beta `server-side-fallback-2026-07-01`; `countTokens` nhận khối PDF. Kết quả cuối được parse lại bằng `invoiceExtractionSchema.safeParse` nên không phụ thuộc `parsed_output`. Tạm đặt `MAX_LINES = 100` (mặc định của kế hoạch) và `MAX_INPUT_TOKENS = 60 000`.
4. **Thêm phụ thuộc `server-only@0.0.1`** (cho `import "server-only"` theo kế hoạch) và mock nó trong `vitest.setup.ts`. SDK ghim `1.9.0`, bản mới nhất đã phát hành từ hai tuần trở lên.
5. **K3 với ô AI chép mà không đọc ra số:** bản nháp để trống ô và ghi lại; ô bắt buộc (ngày, các tổng, thành tiền) bị chặn đến khi gõ; ô tùy chọn (SL, đơn giá, thuế suất) cũng bị chặn đến khi gõ lại hoặc xóa dòng. Dòng được nối với kết quả AI qua `srcIndex`.
6. **Cột "Nguồn" là chữ `PDF #id`.** Lưới không hiện link trong ô, nên link tới trang duyệt nằm ở dải "Dòng ghi từ PDF" ngay trên lưới.
7. **Lõi thuần chia nhỏ hơn kế hoạch** để mỗi file dưới khoảng 200 dòng: `draft-types`, `invoice-arithmetic-checks` (K6–K9), `invoice-db-checks` (K10–K15, K19), `draft-to-ledger-lines`, `commit-payload-schema`, `invoice-pdf-review-model`, `invoice-pdf-links`, `ai-config`.
8. **Thêm CHECK** `extractAttempts BETWEEN 0 AND 3` và hình dạng `fileSha256`, ngoài các CHECK kế hoạch yêu cầu.
9. **K12 xét dòng sổ cùng NCC, cùng số trên toàn công ty** (kế hoạch ghi "từ bất kỳ nguồn nào", không giới hạn công trình).

## Review độc lập và các chỗ đã sửa

Một reviewer chỉ đọc code (không chạy test) báo 0 Critical, 2 High, 5 Medium, 14 Low. Đã sửa:

- **H1 — tiền nhỏ đi 1000 lần.** Hóa đơn viết dấu phẩy ngăn nghìn mà mọi số tiền dưới 1 triệu (`275,000`) được đọc kiểu Việt Nam thành 275 đồng; mọi phép kiểm số học vẫn khớp, kể cả gõ lại tổng. Nay ô tiền kiểu Việt Nam từ chối dạng `…,ddd` (cả lúc dựng bản nháp lẫn lúc người duyệt gõ), nên tài liệu đó được đọc kiểu Anh, còn tài liệu lẫn hai kiểu thì ô tiền bị để trống và K3 bắt gõ lại. Có test cho cả hai.
- **M1.** VAT in trên từng dòng phải khớp thành tiền × thuế suất của dòng (± 1 đ), không thì K8 chặn.
- **M2.** Sửa MST, ký hiệu hoặc số HĐ so với AI (so dạng chuẩn) phải xác nhận K18 gắn giá trị cũ và mới. Trang duyệt khớp NCC theo MST đang sửa, nên sửa MST đọc sai không còn kẹt ở NCC cũ. Không chặn cứng việc sửa định danh: người có quyền `create` vốn đã nhập tay được dòng hóa đơn với NCC và số bất kỳ, nên khóa NCC ở đây là chống nhầm, không phải ranh giới quyền.
- **M3.** Dòng audit của hoàn tác, bỏ và lưu MST nay ghi đủ nội dung (dòng bị xóa mềm, MST vừa gắn), không chỉ id.
- **M4.** Loại tiền: mọi cách viết VND / đồng đều nhận; mã ngoại tệ chặn; chữ lạ thì cần xác nhận thay vì chặn cứng.
- **Low đã sửa:** không gửi id PDF / công trình của bản trùng cho người không đọc được công trình kia; kiểm công trình trước khi dựng trang duyệt; danh sách chỉ lấy 3 trường của kết quả AI; khóa NCC bằng `FOR NO KEY UPDATE` (không chặn nhập tay ở công trình khác); admin đổi NCC đã khớp sang NCC chưa có MST vẫn phải xác nhận K13; ngày song ngữ "Ngày (Date) …"; lưu MST đúng số chữ số như in; hoàn tác xóa các trường của lần ghi; mỗi lượt đọc AI có một dòng audit `extract` kèm người bấm; sao lưu so cỡ tệp và chép lại bản hỏng; test "không gọi AI" kiểm sau mỗi test; ô số không tự làm tròn khi chỉ bấm vào rồi ra.
- **Chưa sửa, có lý do:** lỗi tạm thời (429, 5xx) vẫn tính một lượt đọc — đúng thiết kế trần 3 lượt; đổi loại dòng sang "Chiết khấu" trên giao diện không tự đổi dấu — K7 chặn nên không lọt tiền sai.
- **H2 (cổng phát hành):** đường gọi API thật chưa chạy lần nào. Nếu API không nhận tổ hợp tham số (stream + structured output + `fallbacks`), mọi lần đọc sẽ trả lỗi 400 và báo "PDF hỏng", tốn hết 3 lượt. Phải chạy phần đo của spike bằng khóa dev trước khi phát hành.

Sau khi sửa: `tsc` sạch; `npm test` 2141 test xanh; 4 file integration liên quan 37 test xanh trên 5436; `risk:verify` xanh; `next build` ngoài OneDrive xanh.

## Việc cần chủ doanh nghiệp

1. Một khóa API dev (đặt giới hạn chi tiêu) để chạy phần đo của spike và phần thử tay ở phase 4.
2. Ít nhất 10 PDF hóa đơn thật (để ngoài repo) cho nghiệm thu phase 5.
3. Duyệt chạy thử `scripts/backup-erp-vietpc.ps1 -UploadsDir <UPLOAD_HOST_DIR>` trên VIETPC, rồi sửa tác vụ Task Scheduler cho có `-UploadsDir`.
4. Phát hành: thêm `ANTHROPIC_API_KEY` vào tệp env production, đặt giới hạn chi tiêu trên Console, sao lưu tay, `migrate deploy`, build, `up -d --no-build`, smoke test bỏ PDF (xem `docs/operations/deploy.md`, mục "Input invoices from PDF").

## Câu hỏi còn mở

1. Mỗi tháng khoảng bao nhiêu hóa đơn đầu vào, và PDF chủ yếu là bản số hay bản scan? (từ kế hoạch; ảnh hưởng nghiệm thu)
2. Bao nhiêu NCC xuất hóa đơn từ MST chi nhánh? (từ kế hoạch; không chặn)
