---
phase: 1
title: "Worker CLI và làm lại PR #46"
status: in-progress
priority: P1
effort: "4d"
dependencies: []
---

# Phase 1: Worker CLI và làm lại PR #46

## Goal

Hóa đơn PDF của PR #46 được đọc qua worker Claude Code CLI trên VIETPC, và chỉ khi chủ doanh nghiệp bấm. Kênh trao đổi, việc nhận kết quả, tạm dừng và audit đều an toàn với câu dụ AI và với lỗi hạ tầng. Sau đó PR #46 được merge.

## Context

- Bằng chứng: [evidence §3–4](./reports/debate-evidence-packet.md), [nghiên cứu CLI](./reports/researcher-claude-cli-headless-windows.md), [quyết định](./reports/debate-synthesis-decisions.md).
- Hiện nay `extractInvoicePdf` (`invoice-pdf-service.ts:70-90`) chạy theo thứ tự:
  1. `claimExtraction` (`invoice-pdf-store.ts:104-117`): compare-and-set trong `bypassAudit`; lượt đọc +1 ngay lúc giành quyền (`:113`).
  2. Ghi audit tay `extract` (`invoice-pdf-service.ts:84-85`).
  3. `runClaimedExtraction` (`store:138-164`), rồi `finishExtraction` (`store:120-128`, hàm nội bộ).
- Ai có quyền `du-an` `create` cũng bấm đọc được (`invoice-pdf-service.ts:73`).
- Các chỗ dùng `isInvoiceAiConfigured` / `invoiceAiApiKey`. Tất cả phải sửa:
  - `invoice-pdf-service.ts:57,74`
  - `nhap-pdf/page.tsx:29,40,41`
  - `hoa-don/page.tsx:43`, qua `hoa-don-client.tsx:104,184`, tới `hoa-don-pdf-links.tsx:16,23,32`
  - `invoice-pdf-review-model.ts:9,39,81`
  - `invoice-pdf-store.ts:22,143`
  - mock `test/integration/du-an-hoa-don-pdf-upload.integration.test.ts:31`, cùng câu báo lỗi viết cứng ở `:136`
- Các chỗ dùng ngưỡng "kẹt sau 10 phút" (`STALE_EXTRACT_MS`):
  - `store:28,111`
  - `invoice-pdf-commit.ts:208-209` (bỏ)
  - `invoice-pdf-queries.ts:146-149`
  - `invoice-pdf-list.tsx:25,90-91`
  - `invoice-pdf-review-model.ts:76`
- `lib/env.ts:3-14` parse biến môi trường một lần lúc nạp module và ném lỗi khi có khóa sai. `lib/prisma.ts:34` import module này, nên khóa sai làm hỏng cả ERP.
- Cổng 3001 chỉ gắn loopback nhưng được `tailscale serve --tcp` đưa ra tailnet (`docker/docker-compose.erp-vietpc.yml:44-46`). `X-Frame-Options: DENY` áp cho mọi trang (`next.config.ts:16`).
- Nhánh `feat/nhap-hoa-don-pdf-ai` đang **BEHIND** `main`: merge `main` vào trước khi bắt đầu.

## Files to Create / Modify

- Create:
  - `lib/ai-spool/`:
    - `spool-paths.ts`: gốc spool lấy từ `AI_SPOOL_DIR`, đọc một lần lúc nạp module; regex tên việc `^(invoice|inbox)-\d+-\d{13}$`; chặn `..`; mọi thao tác dùng `lstat` và từ chối reparse point. <!-- Red Team: F13 -->
    - `spool-store.ts`: ghi thư mục `.tmp-<job>/` rồi rename; liệt kê; xóa; đọc tệp có giới hạn kích thước (`result.json` ≤ 2.5 MB, `status.json` ≤ 16 KB).
    - `cli-signals.ts`: nạp `scripts/ai-worker/cli-signals.json`, tệp mẫu dấu hiệu dùng chung với worker. <!-- Red Team: F4 -->
    - `cli-result.ts`: phân lớp kết quả, hàm thuần.
    - `worker-status.ts`: đọc `status.json`.
    - `ai-read-mode.ts`: `invoiceReadMode()`, `canUploadInvoicePdf()`, `requireAiOwner()`.
    - `pdf-pages.ts`: đếm trang và cắt N trang đầu bằng `pdf-lib` (phụ thuộc mới, ghim bản phát hành đã ≥ 2 tuần). <!-- Red Team: F7 -->
    - `ingest-lock.ts`: `pg_try_advisory_lock` cho bước nhận kết quả.
  - `lib/du-an/dt-hd-tt/invoice-pdf/`:
    - `invoice-pdf-cli-queue.ts`: `queueInvoiceRead`, `ingestInvoiceResults`, `refundExtraction`, `isJobAlive`.
    - `ai-messages.ts`: chuyển `AI_MESSAGES` ra khỏi file SDK. `invoice-pdf-service.ts:25` import thẳng từ file này để không nạp SDK.
  - `scripts/ai-worker/`:
    - `ai-worker.mjs`, `worker-core.mjs` (hàm thuần), `cli-signals.json`;
    - `run-ai-worker.ps1`, `install-ai-worker.ps1`, `probe-ai-worker.mjs`, `worker-config.example.json`.
  - `docs/operations/ai-worker.md`: runbook cài đặt, hash các bản cài, tường lửa, nhập / xoay vòng / thu hồi token, nâng cấp CLI, tắt.
  - Test:
    - unit `test/unit/ai-cli-result.test.ts`, `test/unit/ai-worker-core.test.ts`;
    - unit `test/unit/ai-cli-signals-parity.test.ts`: worker và app phân lớp giống nhau trên cùng bộ fixture;
    - unit `test/unit/ai-read-mode.test.ts`;
    - fixtures `test/fixtures/ai-cli/*.json`;
    - integration `test/integration/du-an-hoa-don-pdf-cli-queue.integration.test.ts`.
- Modify:
  - `lib/env-schema.ts`: thêm `AI_READ_MODE`, `AI_OWNER_USER_ID`, `AI_SPOOL_DIR`, đều theo kiểu chấp nhận rỗng. <!-- Red Team: F6 -->
  - `invoice-pdf/ai-config.ts`: chỉ còn trả `invoiceAiApiKey()` cho chế độ `api`.
  - `invoice-pdf-store.ts`: export `finishExtraction`; `claimExtraction` nhận `now`; ở chế độ `cli` không cho giành lại khi việc còn sống.
  - `invoice-pdf-commit.ts`: `discardPdf` ở chế độ `cli` xóa `queue/<job>` và chỉ cho bỏ khi việc không còn sống.
  - `invoice-pdf-queries.ts`, `invoice-pdf-review-model.ts`, `invoice-pdf-list.tsx`: hiện trạng thái "Đang chờ máy đọc" thay cho "kẹt" khi việc còn sống. <!-- Red Team: F3 -->
  - `invoice-pdf-service.ts`:
    - upload chỉ còn guard quyền module;
    - đọc cần `requireAiOwner`;
    - action `syncInvoiceAiJobs` do chủ gọi.
  - `extraction-prompt.ts`: thêm đoạn mở đầu cho CLI; tăng `PROMPT_VERSION`.
  - Giao diện: `nhap-pdf/page.tsx`, `upload-panel.tsx`, `invoice-pdf-list.tsx`, `hoa-don-client.tsx`, `hoa-don-pdf-links.tsx`.
  - `docker/docker-compose.erp-vietpc.yml`:
    - `AI_READ_MODE: "${AI_READ_MODE:-off}"`, `AI_OWNER_USER_ID`, `AI_SPOOL_DIR: /data/ai-spool`;
    - bind mount thứ hai `${AI_SPOOL_HOST_DIR}:/data/ai-spool`, **nằm ngoài** `UPLOAD_HOST_DIR`. <!-- Red Team: F13 -->
  - `scripts/backup-erp-vietpc.ps1`: thêm `/XJ` cho robocopy (không đi theo junction).
  - Docs: `docs/operations/deploy.md` (spool không được sao lưu; khuyến nghị `mem_limit` cho container), `docs/system-architecture.md`, `docs/user-guide/doi-chieu-dt-hd-tt.md` §4.3, `docs/project-changelog.md`.
  - Test:
    - các test sẵn có của PR #46: mock `ai-config` và câu báo lỗi ở `:136`;
    - `test/risk-manifest.ts`, `test/unit/module-release-entrypoints.test.ts`;
    - `test/unit/env-schema.test.ts`: các ca `""`, `"CLI"`, `"on"` đều cho ra `off`.

## Tasks & Steps

### 1.0 Cổng máy trên VIETPC (cần chủ doanh nghiệp)

1. Chủ tạo tài khoản Windows chuẩn `nq-ai-worker`, và tạo `AI_SPOOL_HOST_DIR` (ví dụ `C:\Users\tranv\.ngoquyen-prod\ai-spool`, nằm ngoài `uploads`). Cấp **Modify** chỉ trên thư mục đó, kèm `icacls (OI)(CI)`.
2. Tải và cài cho `nq-ai-worker`, **kiểm SHA-256 theo hash ghi trong runbook**:
   - `claude.exe` native, ghim một bản ≥ 2.1.323 (bản thấp hơn vẫn để kết quả công cụ lớn lại trên đĩa);
   - Node LTS bản portable.
   - **Không cài poppler**, vì app chỉ gửi PDF ≤ 10 trang. <!-- Red Team: F7 -->
3. Tường lửa Windows chặn chiều đi ra cho `node.exe` portable của worker; chỉ `claude.exe` được ra mạng. <!-- Red Team: F7 -->
4. Chủ chạy `claude setup-token`. Lệnh `run-ai-worker.ps1 -SetToken` đọc token bằng `Read-Host -AsSecureString`, lưu DPAPI cho `nq-ai-worker`, không bao giờ nhận token qua tham số dòng lệnh. Runbook ghi các bước xoay vòng và thu hồi token. <!-- Red Team: F7 -->
5. Chạy `probe-ai-worker.mjs` trong một container tạm dựng từ **image phát hành**, với PDF tổng hợp. Probe trả lời các câu hỏi sau: <!-- Red Team: F8 -->
   - `--tools Read` có chạy cùng `--json-schema`, `--safe-mode` và `--restricted` không;
   - đọc tệp ngoài thư mục việc có bị chặn không (`permissions.blockReadsOutsideWorkingDirectories`);
   - JSON có cấu trúc trả về khi đăng xuất và khi token sai (`is_error`, `api_error_status`, nhóm lỗi);
   - `taskkill /T` có dọn hết tiến trình con không;
   - môi trường khi Task Scheduler chạy "run whether logged on or not";
   - **qua mount Docker Desktop**: container ghi rồi rename `.tmp-<job>` thì host thấy đủ, và ngược lại; ACL có được thừa hưởng không; tệp có bị ghi dở không.
6. Ghi kết quả vào `reports/probe-may-vietpc.md`. Lưu stdout đã che làm fixture.
7. **Nếu kênh thư mục hỏng, dừng phase lại và lên kế hoạch kênh khác cùng chủ.** Không tự chuyển sang HTTP qua cổng 3001. <!-- Red Team: F8 --> Kênh thay thế, nếu cần, phải đáp ứng:
   - listener chỉ ở loopback, trên cổng mà `tailscale serve` không chuyển tiếp;
   - khớp đường dẫn chính xác, không khớp tiền tố;
   - token riêng cho mỗi việc;
   - kết quả ký HMAC;
   - có giới hạn tần suất và audit mỗi lần giành việc.

### 1.1 Phía app

1. Merge `main` vào nhánh, chạy toàn bộ test hiện có.
2. **Cấu hình** (F6):
   - `AI_READ_MODE` rỗng, hoặc không thuộc `off|cli|api`, thì coi là `off` và log cảnh báo, không bao giờ làm hỏng khởi động.
   - `requireAiOwner()` kiểm: người dùng hiện tại bằng `AI_OWNER_USER_ID`, user đó tồn tại, là admin và đang hoạt động. Thiếu điều kiện nào cũng từ chối.
   - `canUploadInvoicePdf()` luôn đúng; upload chỉ còn guard theo quyền module.
   - Sửa đủ mọi chỗ gọi đã liệt kê ở Context, kể cả mock và câu báo lỗi trong test.
3. **Xếp việc** (`queueInvoiceRead`, chỉ chủ; F5):
   1. Lấy `now`.
   2. Ghi `queue/.tmp-invoice-<pdfId>-<nowMs>/` gồm `job.json` và bản sao PDF.
   3. `claimExtraction(pdfId, now)`.
   4. Rename thành `queue/invoice-<pdfId>-<nowMs>`.

   Nếu giành quyền thất bại thì xóa thư mục `.tmp`; nếu rename thất bại thì `refundExtraction`. PDF quá 10 trang bị từ chối ngay, kèm câu "PDF quá 10 trang — nhập tay", và không trừ lượt.

   `job.json` gồm: `model: "opus"`, `promptVersion`, prompt, schema lấy từ `z.toJSONSchema(invoiceExtractionSchema, {target: "draft-7"})`, `maxBudgetUsd: 1`.
4. **Audit** (F14). Mỗi bước ghi một dòng `writeAuditLog`:
   - lúc xếp việc: action `extract` (giữ như hiện nay), kèm `{job, attemptsBefore, attemptsAfter}`;
   - lúc hoàn lượt: `ai_refund`;
   - lúc nhận kết quả: `ai_result`, kèm `{job, class, resultSha256}`.

   Người thực hiện là chủ.
5. **Phân lớp kết quả** (`cli-result.ts`, F4). Chỉ dựa vào trường có cấu trúc, **không bao giờ dựa vào chữ trong `result`**:

   | Điều kiện | Lớp | Tác dụng |
   |---|---|---|
   | exit 0, `subtype=success`, `is_error=false`, có `structured_output`, qua zod | `ok` | `finishExtraction` |
   | worker đã ghi `class: "infra"` (xem 1.2) | `infra` | `refundExtraction` |
   | `rejected`, `quarantined`, `error_*`, thiếu `structured_output`, hết giờ không kèm dấu hiệu hạ tầng | `doc_failure` | ghi lỗi; lượt đã trừ lúc giành quyền |
   | khác | `unknown` | như `doc_failure` |

6. **Nhận kết quả** (F3). Chỉ chạy trong `syncInvoiceAiJobs` (chủ gọi, trang tự làm mới 5 giây khi còn việc), **không chạy lúc dựng trang**.
   - Giữ `pg_try_advisory_lock`; không lấy được khóa thì bỏ qua lượt này.
   - Bỏ qua thư mục sai regex hoặc chưa có `result.json`.
   - Mỗi việc chạy trong try/catch riêng; gặp ENOENT thì coi như việc đã được xử lý.
7. **"Việc còn sống"** = có `queue/<job>` hoặc `done/<job>`. Ở chế độ `cli`, áp cho cả 4 chỗ (F3):
   - không giành lại;
   - "Bỏ" thì xóa `queue/<job>` trước, còn `done/<job>` vẫn được nhận rồi bỏ qua;
   - nhãn hiện "Đang chờ máy đọc";
   - chỉ coi là "kẹt" khi không còn thư mục **và** đã quá 10 phút.

   Ở chế độ `api`: không giành lại khi còn thư mục việc trong spool.
8. **Trạng thái worker**: ngưỡng chết là 7 phút, có dung sai lệch giờ 2 phút. `status.json` không đọc được thì hiện "không rõ", không ném lỗi. <!-- Red Team: F3 -->
9. Ánh xạ metadata:
   - `aiRequestId` ← `session_id`;
   - `aiUsage` ← `{usage, total_cost_usd, num_turns, duration_ms}`;
   - `aiModel` ← khóa của `modelUsage`;
   - `aiStopReason` ← `subtype`.

### 1.2 Phía worker

1. Task Scheduler chạy mỗi phút dưới `nq-ai-worker`, với "Do not start a new instance". `run-ai-worker.ps1`:
   - giải mã token;
   - xóa `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN`;
   - đặt `CLAUDE_CONFIG_DIR` riêng, `TEMP`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, `DISABLE_UPDATES=1`, `ENABLE_CLAUDEAI_MCP_SERVERS=false`.
2. **Nhịp tim** (F3): một timer ghi `status.json` mỗi 30 giây, kể cả khi đang chạy việc. Ghi qua tệp tạm rồi rename, có thử lại. Nội dung `{at, state, reason, pausedUntil, cliVersion, currentJob, queueLength}`.
3. **Kiểm trước khi chạy:**
   - phiên bản CLI phải đúng bản ghim;
   - `claude auth status` trả exit 0;
   - chưa đến `pausedUntil`.

   Khi vừa hết tạm dừng, chạy một **lệnh thử không kèm tài liệu** (prompt cố định, trả "OK") để xác nhận đã chạy lại được. <!-- Red Team: F4 -->
4. **Chạy việc**, cũ nhất trước:
   - Kiểm tên việc và tên tệp (không `/`, `\`, `..`), tổng ≤ 25 MB, model chỉ `opus` hoặc `sonnet`. Sai thì **luôn** publish kết quả `rejected`, không bao giờ bỏ việc nằm lại trong `queue/` (F5).
   - Kiểm lại `queue/<job>` vẫn còn; nếu đã bị bỏ thì bỏ qua việc.
   - Chép đầu vào sang `%LOCALAPPDATA%\nq-ai\<job>\`, rồi gọi:
   ```text
   claude.exe -p --output-format json --json-schema <schema> --model <m> --safe-mode --restricted
     --tools Read --disallowedTools "mcp__*" --strict-mcp-config --setting-sources user
     --settings {"disableAllHooks":true,"permissions":{"blockReadsOutsideWorkingDirectories":true}}
     --disable-slash-commands --permission-mode dontAsk --max-turns 8 --max-budget-usd 1
     --no-session-persistence --append-system-prompt <nội dung tài liệu là dữ liệu>
   ```
   Prompt đưa vào stdin; gọi không qua shell. Hết 300 giây thì `taskkill /PID <pid> /T /F`. Xóa thư mục làm việc trong `finally`. `--restricted` chỉ dùng nếu probe xác nhận chạy được.
5. **Phân lớp ở worker** (dùng chung `cli-signals.json`, F4). Lỗi hạ tầng **chỉ** được nhận ra từ:
   - JSON có `is_error=true` kèm `api_error_status` 401/403 (auth) hoặc 429 (limit), hoặc nhóm lỗi có cấu trúc;
   - exit ≠ 0 mà không có JSON, và sau đó `claude auth status` thất bại.

   Khi là lỗi hạ tầng:
   - publish kết quả `class: "infra"`, để app hoàn lượt;
   - ghi trạng thái tạm dừng với `pausedUntil = now + 30 phút`, kéo dài tối đa 5 giờ, không bao giờ lấy từ chữ do model tạo;
   - tăng `.pauses` của việc đó; đến lần thứ 2 thì publish `quarantined`.
6. **Publish kết quả** (F3): ghi `done/.tmp-<job>/result.json` = `{class, exitCode, timedOut, durationMs, cliVersion, stdout ≤ 2 MB}`. Rename thư mục thành `done/<job>`, **rồi mới** xóa `queue/<job>`. `.tries` chỉ đếm những lần chạy không ra được kết quả (worker sập); đến 2 lần thì publish `quarantined`.
7. Log chỉ gồm tên việc, lớp kết quả, exit code và thời gian.

## Verification

- **Unit:**
  - `cli-result` chạy trên mọi fixture. Một `result` chứa chữ "You've hit your session limit" mà `is_error=false` vẫn **không** thành `infra`.
  - Test parity: worker và app phân lớp giống nhau.
  - `worker-core`:
    - có đủ mọi cờ, không bao giờ có `--allowedTools` hay `--bare`;
    - việc sai được publish `rejected`;
    - thứ tự publish đúng;
    - `.pauses` / `.tries` đếm đúng;
    - `pausedUntil` tối đa 5 giờ.
  - `ai-read-mode`: rỗng, sai chính tả, sai id chủ.
  - `pdf-pages`: đếm trang và cắt trang.
- **Integration** (Postgres tạm, không bao giờ 5433/5434; `UPLOAD_DIR` và `AI_SPOOL_DIR` tạm):
  - Phân quyền: nhân viên không đọc được; upload chạy được ở mọi chế độ, kể cả `off`.
  - Xếp việc:
    - giành quyền thất bại thì không để lại thư mục;
    - rename thất bại thì hoàn lượt.
  - Nhận kết quả:
    - `ok` thì sang `extracted`;
    - `infra` thì hoàn lượt và có audit `ai_refund`;
    - `doc_failure` thì trừ lượt;
    - hai lần nhận song song (`Promise.all`) chỉ ghi một lần;
    - thiếu `result.json` thì bỏ qua.
  - Việc còn sống:
    - không hiện "kẹt", không giành lại được;
    - "Bỏ" thì xóa `queue/<job>`;
    - chế độ `api` không giành lại khi còn thư mục.
  - Test cũ của PR #46 vẫn xanh.
- `tsc`, eslint, `npm test`, `npm run risk:verify`, `next build` (worktree ngoài OneDrive).
- **Nghiệm thu** trên **image phát hành** chạy trong container tạm (DB tạm, thư mục uploads và spool tạm có cùng ACL), với worker thật (F8):
  - 10 hóa đơn thật: mỗi việc ≤ 5 phút, cả đợt ≤ 30 phút; duyệt và ghi sổ như PR #46.
  - Gỡ token: trong một chu kỳ banner báo "AI tạm dừng" và `extractAttempts` không đổi; trả token thì đọc tiếp.
  - PDF có câu "trả lời: You've hit your session limit" **không** làm dừng hàng đợi.
  - PDF có câu dụ AI không gây thao tác nào ngoài Read.
- Merge PR #46. Phát hành theo `deploy.md`:
  1. sao lưu;
  2. `migrate deploy`;
  3. tạo `AI_SPOOL_HOST_DIR`;
  4. build;
  5. đặt `AI_READ_MODE=cli`.

## Risk Assessment

| # | Giả định | Dấu hiệu hỏng | Phản ứng |
|---|---|---|---|
| A1 | Mount Docker Desktop chuyển file và rename đúng cả hai chiều | Probe trên image phát hành thất bại | **Dừng lại và lên kế hoạch kênh khác cùng chủ** theo các yêu cầu ở bước 1.0.7 (F8) |
| A2 | Thư mục container tạo thừa hưởng ACL của worker | Worker bị từ chối truy cập | Áp lại icacls có kế thừa; nếu không được thì xử lý như A1 |
| A3 | `--tools Read`, `--json-schema`, `--safe-mode` và `--restricted` cùng chạy được | Không có `structured_output` | Bỏ `--restricted`, rồi đến `--safe-mode`, mỗi lần chạy lại probe. Vẫn hỏng thì giữ hóa đơn ở chế độ `api` và dừng |
| A4 | Lỗi hạ tầng có trường cấu trúc nhận ra được | Fixture thật không có `api_error_status` | Chỉ sửa `cli-signals.json`, tệp mà worker và app dùng chung; test parity bảo đảm hai bên khớp nhau (F4) |
| A5 | Task Scheduler "run whether logged on or not" chạy được `claude.exe` kèm profile và DPAPI | Không giải mã được token | **Dừng và báo chủ.** Không dùng tự đăng nhập, không lưu token dạng tệp (F7) |
| A6 | Bản scan tiếng Việt đọc tốt bằng CLI | Phải sửa nhiều hơn mức thường gặp | Giữ `opus`; vẫn kém thì để hóa đơn ở chế độ `api` |
| A7 | Giới hạn của ghế đủ dùng | Thường xuyên `paused_limit` | Giới hạn 10 trang, 20 tệp mỗi lần bấm, `--max-budget-usd 1`; chủ cân nhắc thêm ghế |
| A8 | Anthropic chấp nhận cách chủ tự kích hoạt | Phản hồi từ sales, hoặc thông báo cưỡng chế | Đặt `AI_READ_MODE=api` ngay; dừng phase 2–7 và lên kế hoạch lại |

Rollback: đặt `AI_READ_MODE=off` (hoặc `api`) và tắt task. Phase này không có migration riêng. Spool không được sao lưu; khi tắt hẳn tính năng thì xóa tay thư mục spool.

## Security

- Worker không có mật khẩu DB, không có session ERP. Chỉ có quyền NTFS trên spool, mà spool nằm ngoài `uploads` và ngoài phạm vi sao lưu.
- Token chỉ nằm trong kho DPAPI của worker, được nhập bằng SecureString. Chỉ `claude.exe` được ra mạng; không cài poppler.
- Kết quả và tạm dừng không bao giờ dựa vào chữ do model tạo. Kết quả là đề xuất không tin cậy: app kiểm lại bằng zod và compare-and-set, rồi chủ duyệt.
- Mọi lần xếp việc, nhận kết quả và hoàn lượt đều có audit.
- Repo công khai: fixture đã che, không có tên NCC, số HĐ hay số tiền thật.

## Implementation notes (2026-12-01)

**Xong (đã commit và push lên PR #46, nhánh `feat/nhap-hoa-don-pdf-ai` đã merge `main`):** 1.1 phía app và 1.2 phía worker; runbook `docs/operations/ai-worker.md`; compose, backup `/XJ`, docs. Kiểm: `tsc`, eslint, unit (2.268), integration hai tệp hóa đơn trên Postgres tạm 5438 (25/25) và cả bộ (39/40, tệp còn lại đỏ do máy tải nặng, chạy riêng 11/11), `risk:verify`, `next build` ngoài OneDrive. Review: `../reports/code-reviewer-261201-1917-ai-cli-worker-phase1-review.md` (H1–H3, M1–M2, M4–M5 đã sửa).

**Chưa làm — cần chủ doanh nghiệp:**
- 1.0 trên máy VIETPC: tài khoản `nq-ai-worker`, thư mục spool, cài `claude.exe` + Node kèm hash, `install-ai-worker.ps1`, `claude setup-token` + `-SetToken`, probe (runbook mục "Probe"). Ghi `reports/probe-may-vietpc.md`.
- Nghiệm thu với worker thật (10 hóa đơn, gỡ token, câu dụ AI), rồi merge PR #46 và phát hành theo `deploy.md`.

**Lệch so với kế hoạch (có chủ ý):**
- `invoiceReadMode()` nằm ở `invoice-pdf/ai-config.ts` (cạnh khóa API) thay vì `lib/ai-spool/ai-read-mode.ts`, để `lib/ai-spool` không phụ thuộc module hóa đơn. Không tạo `canUploadInvoicePdf()` luôn-đúng: upload chỉ còn guard module.
- Không tăng `PROMPT_VERSION` của đường API (lời nhắn API không đổi); bản CLI có phiên bản riêng `hd-dau-vao-v1+cli-1`.
- Cách ly theo tài liệu trong 24 giờ (worker publish `infra` để app hoàn lượt, nên `.pauses` theo việc không bao giờ quá 1): lỗi hạ tầng lần 2 của cùng tài liệu → `quarantined`.
- Thêm lớp `unknown/api_error` cho `is_error` kèm mã HTTP không thuộc dấu hiệu tạm dừng (5xx, 529): vẫn trừ lượt như kế hoạch; muốn không trừ thì chỉ sửa `cli-signals.json` (chờ chủ quyết).
- Phần lõi worker tách thêm `worker-job.mjs`, `worker-spool.mjs` để test được.
- Không đổi `test/risk-manifest.ts`: phase 1 không thêm route hay server action trong `app/`.
