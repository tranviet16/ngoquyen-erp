# Cổng máy 1.0 trên VIETPC: probe và bật máy đọc

Ngày 2026-12-02. Máy VIETPC, Windows 11 Pro 10.0.26300, production chạy image `ngoquyen-erp-vietpc:9f2efd2`.

**Kết quả:** cổng 1.0 đạt. Máy đọc chạy mỗi phút dưới tài khoản `nq-ai-worker`, và production đã bật `AI_READ_MODE=cli` lúc 14:13. Bước còn lại là chủ đọc thử một PDF thật (smoke test) rồi nghiệm thu theo từng phase.

## Cài đặt trên máy

| Hạng mục | Giá trị |
|---|---|
| Tài khoản worker | `nq-ai-worker`, user chuẩn (nhóm Users), không phải admin |
| Spool | `C:\Users\tranv\.ngoquyen-prod\ai-spool`, `nq-ai-worker:(OI)(CI)M`, nằm ngoài `uploads` và OneDrive |
| Thư mục cài | `C:\nq-ai-worker`, worker chỉ đọc; binary nằm trong `C:\nq-ai-worker\bin` |
| `claude.exe` | 2.1.334, SHA-256 `2D475C75332DFEB351A5B3596AFDEF2D9C9A221364B8C975C52BF350A3F62886`, khớp checksum trong manifest của bản phát hành |
| Node | `node-v22.23.5-win-x64`, SHA-256 `247E9693D316DA9857E44990E5E11709F596F18112251B8026EC6EED80BDF38A`, khớp `SHASUMS256.txt` |
| Tường lửa | quy tắc "NgoQuyen AI worker - block node.exe outbound": chặn chiều ra của `node.exe` worker |
| `worker-config.json` | `expectedCliVersion` 2.1.334, `timeoutSec` 300, `maxBudgetUsd` 1, `maxTurns` 8, `useSafeMode` và `useRestricted` bật, `maxRunMinutes` 50 |
| Token | `claude setup-token` (ghế của chủ), lưu DPAPI ở `%LOCALAPPDATA%\nq-ai\token.dpapi` của `nq-ai-worker` |
| Task | "NgoQuyen AI Worker": mỗi phút, chạy cả khi không ai đăng nhập (đăng nhập bằng mật khẩu), RunLevel Limited |

## Probe

Job tổng hợp `invoice-999999999-1796186358429`, không có tài liệu thật. Container tạm dựng từ image phát hành `9f2efd2` ghi và đọc qua mount spool thật; probe phía host chạy dưới `nq-ai-worker`. Báo cáo lúc 04:42:47Z.

| Kiểm tra | Kết quả |
|---|---|
| Container ghi → host thấy đủ (994 byte), rename thấy được | Đạt |
| ACL thừa hưởng trên spool; worker ghi, rename, xóa được | Đạt |
| Phiên bản CLI | 2.1.334 |
| `claude auth status` | Đạt (exit 0) |
| `--json-schema` + `--tools Read` + `--safe-mode` + `--restricted` | Đạt: `is_error` false, có structured output, 3 lượt, 0,025 USD. Không cần bỏ cờ nào |
| Đọc tệp ngoài thư mục việc | Bị chặn: `permission_denials: ["Read"]` |
| Token sai | `is_error` true, `api_error_status` 401, `terminal_reason` `api_error`, exit 1 → lớp `infra`. Khớp `cli-signals.json`, không phải sửa |
| `taskkill /T` | Đạt, không còn tiến trình con |
| Publish kết quả, container đọc lại | Đạt; spool trống sau probe |

Bốn fixture đã che (chỉ trường có cấu trúc) nằm ở `C:\nq-ai-setup\probe`. Chúng không được thêm vào `test/fixtures/ai-cli/`, vì hình dạng JSON khớp với `auth-401.json` và `success.json` hiện có.

## Sự cố trong lúc cài

1. **Token bị cụt, probe lần đầu 401 ở mọi lệnh.** Token dài hơn một dòng console. Khi bôi đen để copy, console chèn dấu xuống dòng, nên token lưu vào bị hỏng. Script cài đặt lần hai đọc token từ clipboard, bỏ mọi khoảng trắng, kiểm định dạng `sk-ant-oat01-…` và độ dài, rồi mới lưu DPAPI. Lần probe thứ hai đạt. `run-ai-worker.ps1 -SetToken` khi đó dùng `Read-Host` nên cũng gặp lỗi này nếu dán token có xuống dòng. Sau đó `-SetToken` được sửa để đọc clipboard theo cùng cách, và runbook mô tả cách copy mới.
2. **Task không chạy lần nào (`0x41303`).** Task được đăng ký lúc 11:31, nhưng Task Scheduler không đăng nhập được `nq-ai-worker`:
   - Security 4625, logon type 4, status `0xC000015B`: tài khoản chưa có quyền "Log on as a batch job";
   - TaskScheduler/Operational báo 101/104, `LogonUserExEx`, `2147943785`.
   
   Lúc 14:08, quyền đó được cấp riêng cho `nq-ai-worker` (`secedit`, chỉ vùng USER_RIGHTS) và mật khẩu của task được nhập lại. Task chạy lúc 14:08:36, kết quả `0x0`, và `status.json` có nhịp mỗi phút từ đó.
3. Kiểm ACL ở bước 1 báo nhầm "worker ghi được thư mục cài", vì mặt nạ `Modify` chứa cả bit đọc và chạy. Kiểm lại chỉ bằng các bit ghi thì thấy worker không ghi được.

## Bật trên production

- 14:13:19: sao lưu `prod.env` thành `prod.env.bak-20261202-141319`, rồi thêm `AI_READ_MODE=cli` và `AI_OWNER_USER_ID` (System Administrator, admin duy nhất đang hoạt động).
- 14:13:26: container chạy lại trên `9f2efd2`, không build, không migrate. Health `ok`, `db` `ok`, `restarts=0`; env trong container là `cli`.
- Rollback: chép lại `prod.env.bak-20261202-141319` (hoặc đặt `AI_READ_MODE=off`), recreate container (`RELEASE_TAG=9f2efd2`), rồi tắt task.

## Lệch so với runbook

- Binary nằm ở `C:\nq-ai-worker\bin`, không ở `%USERPROFILE%\.local\bin` và `%LOCALAPPDATA%\nq-ai\node`. Worker không ghi đè được binary của chính nó.
- Token được lưu bằng script cài đặt đọc clipboard, không qua `-SetToken` (lý do ở sự cố 1). Định dạng lưu giống hệt nên `run-ai-worker.ps1` giải mã bình thường.
- Runbook đã được bổ sung quyền "Log on as a batch job" và bảng hash.

## Câu hỏi còn mở

- Token của lần đăng nhập đầu vẫn hợp lệ ở claude.ai: bản in ra màn hình không hỏng, chỉ bản lưu bị cụt. Chủ nên thu hồi token đó ở claude.ai. Token đang dùng là token tạo ngay trước lần probe đạt (11:42).
- Smoke test với một PDF thật chưa chạy.
