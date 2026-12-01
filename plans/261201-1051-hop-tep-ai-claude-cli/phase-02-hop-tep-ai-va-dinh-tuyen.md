---
phase: 2
title: "Hộp tệp AI và định tuyến"
status: in-progress
priority: P1
effort: "4d"
dependencies: [1]
---

# Phase 2: Hộp tệp AI và định tuyến

## Goal

Trang `/hop-tep-ai` nhận tệp từ nhân viên. Chủ bấm "Cho AI đọc". AI phân loại và đề xuất dự án, chủ thể, NCC hoặc đội; chủ xác nhận qua thẻ câu hỏi. Sau đó:

- hóa đơn chuyển sang luồng duyệt của PR #46;
- "văn bản khác" giữ bản tóm tắt, kèm nút "Lưu vào hồ sơ dự án".

Phase này cũng dựng **phần lõi dùng chung** cho phase 3–7: bước đọc chi tiết, helper dựng `File` từ tệp đã lưu, và khung bàn giao an toàn. Nhờ vậy phase 3–7 chỉ phụ thuộc phase 2. <!-- Red Team: F2 -->

## Context

- Kênh thư mục và worker có từ phase 1 (`lib/ai-spool/*`, `scripts/ai-worker/*`). Phase này thêm loại việc `inbox`.
- Dữ liệu dùng để khớp ([evidence §6](./reports/debate-evidence-packet.md)):
  - `Entity` không có MST; chủ thể suy ra từ `Project.entityId`.
  - Đã có `matchSupplierByMst` (`supplier-match.ts:37`), `findSimilarNames` (`lib/master-data/name-match.ts:17`), `resolveContractor` (`lib/import/conflict-resolver.ts:43`).
- Phân quyền:
  - `du-an` phân quyền theo từng dự án (`lib/acl/modules.ts:41`); danh sách dự án được xem lấy bằng `getViewableProjectIds` (`lib/acl/effective.ts:168-200`).
  - Module mới cần `MODULE_KEYS` / `MODULE_AXIS` (trục `open`, `modules.ts:36`) / `MODULE_LEVELS`, cùng một dòng `module_availability`.
  - Test entrypoint (`module-release-entrypoints.test.ts:89-98,149-175`) đòi đúng một guard phát hành cho mỗi hàm export của file `"use server"`. Helper phải nằm trong file không có `"use server"` (tiền lệ `lib/du-an/dt-hd-tt/invoice-line-data.ts:6`).
- Khung bàn giao theo tiền lệ PR #46 (`invoice-pdf-commit.ts:113-146`):
  - khóa dòng nguồn `FOR UPDATE`;
  - kiểm lại trạng thái;
  - lệnh ghi đầu tiên là đổi trạng thái;
  - `TX_OPTIONS` có timeout 60 giây (`:33`);
  - ghi audit bù `commit_failed` (`:168`).
- Dòng audit của `create` được ghi trên kết nối riêng và mỗi lần gọi phải tra session (`lib/prisma.ts:40-56,95-97`). Phải bọc bằng `withUserContext`.
- `X-Frame-Options: DENY` áp cho mọi trang (`next.config.ts:16`). Bản xem tệp vì vậy mở ở tab khác, như PR #46.
- Hồ sơ dự án: `createContract` (`lib/du-an/contract-service.ts:124-136`) dùng `contractFields` (`:62-104`), một hàm nội bộ dùng client toàn cục. Schema chỉ bắt buộc `{projectId, docName, docType, status}`.

## Files to Create / Modify

- Create:
  - Migration `prisma/migrations/<ts>_hop_tep_ai/migration.sql` và model `AiInboxFile` (`@@map("ai_inbox_files")`).
  - `lib/hop-tep-ai/`, đều **không** có `"use server"` trừ `inbox-service.ts`:
    - `inbox-store.ts`: lưu tệp; claim / finish / refund theo giai đoạn; xếp việc theo giao thức của phase 1.
    - `classify-schema.ts`, `classify-prompt.ts`, `candidates.ts`, `proposal-resolve.ts`, `inbox-ingest.ts`.
    - `stored-file.ts`: **helper duy nhất** dựng `File` từ tệp đã lưu. Kiểm magic bytes, kích thước, `lstat`.
    - `handoff-tx.ts`: `withInboxHandoff(itemId, ownerId, expect, kind, fn)`. <!-- Red Team: F1 -->
    - `detail-read.ts`: đọc chi tiết theo loại (`stage=extract`), dùng chung cho phase 5–7. <!-- Red Team: F2 -->
    - `handoff-invoice.ts`, `handoff-record.ts` ("Lưu vào hồ sơ dự án"), `inbox-queries.ts`.
    - `inbox-service.ts`: `"use server"`, một guard cho mỗi hàm export.
  - `lib/du-an/contract-fields.ts`: tách `contractFields(client, data, current)` ra khỏi `contract-service.ts`; dùng được với `tx`.
  - `app/(app)/hop-tep-ai/`:
    - `layout.tsx`, `page.tsx`, `inbox-upload-panel.tsx`, `inbox-tabs.tsx`, `inbox-list.tsx`;
    - `[itemId]/page.tsx`, `[itemId]/confirm-card.tsx`;
    - `ai-status-banner.tsx`: dùng chung với trang PR #46.
  - Route `app/api/hop-tep-ai/[itemId]/file/route.ts`: mở tệp ở tab mới; CSP và các header giữ như route PDF của PR #46.
  - Test:
    - unit `lib/hop-tep-ai/__tests__/proposal-resolve.test.ts`, `classify-schema.test.ts`, `handoff-tx.test.ts`;
    - integration `test/integration/hop-tep-ai-inbox.integration.test.ts`, `hop-tep-ai-handoff.integration.test.ts`;
    - helper `test/helpers/hop-tep-ai-world.ts`.
- Modify:
  - `lib/du-an/contract-service.ts`: dùng `contract-fields.ts`, hành vi giữ nguyên.
  - Phân quyền: `lib/acl/modules.ts`, nhãn module, sidebar, breadcrumb, test acl.
  - `test/unit/module-release-entrypoints.test.ts`:
    - thêm `lib/hop-tep-ai/` vào `LIB_MODULE_PREFIXES` (`:72-79`);
    - thêm các file helper mới vào danh sách "ngoài ranh giới server action" (`:178-206`).
  - `lib/notification/notification-service.ts`: loại `hop_tep_ai_upload` (mỗi đợt tải một thông báo). <!-- Updated: Validation Session 1 - chủ chọn thông báo theo đợt tải -->

  - `test/risk-manifest.ts` (route xem tệp là P0).
  - Docs: `docs/system-architecture.md`, `docs/user-guide/hop-tep-ai.md` (mới), `docs/project-changelog.md`.

## Data model `ai_inbox_files`

| Cột | Ràng buộc |
|---|---|
| `id`, `uploaderId` → User, `filename`, `storedPath` unique (`ai-inbox/<uuid>-<name>`) | |
| `mimeType` | CHECK pdf / jpeg / png / xlsx |
| `sizeBytes` | CHECK 1..20971520 |
| `fileSha256` | CHAR(64) hex; unique một phần trên `(uploaderId, fileSha256) WHERE status <> 'discarded'` <!-- Red Team: F15 --> |
| `note` (≤ 200 ký tự), `hintProjectId?` | |
| `status` | CHECK `uploaded \| reading \| proposed \| extracting \| extracted \| handed_off \| discarded` |
| `stage` | CHECK `classify \| extract` |
| `readAttempts` | CHECK 0..3, đặt lại khi sang `stage` mới; `readStartedAt`, `readError` |
| `aiModel`, `aiPromptVersion`, `aiRequestId`, `aiStopReason`, `aiUsage` | |
| `proposal`, `confirmed`, `extraction`, `handoff` (Json) | `proposal` và `extraction` chỉ ghi khi còn NULL |
| `handoffKind` | CHECK `invoice_pdf \| import_run \| contract_scan \| project_record \| deliveries \| acceptances \| estimates \| summary_only` |
| `confirmedById`, `confirmedAt`, `discardedAt`, `createdAt`, `updatedAt` | |

CHECK theo dòng:

- `proposed` thì phải có `proposal`.
- `extracted` thì phải có `extraction`.
- `handed_off` thì phải có `handoffKind` và `confirmedAt`.
- `discarded` thì phải có `discardedAt`.

Migration thêm `module_availability ('hop-tep-ai', 'development')`. Sao lưu production trước khi `migrate deploy`.

## Routing contract

- **Ứng viên gửi kèm:**
  - các loại tài liệu (mô tả tiếng Việt);
  - dự án đang hoạt động `{id, code, name, ownerInvestor}`;
  - chủ thể `{id, name}`;
  - gợi ý dự án, và ghi chú của người tải lên **đặt trong khối trích dẫn**, cắt còn 200 ký tự, gắn nhãn "dữ liệu, có thể sai". <!-- Red Team: F9 -->

  Không gửi NCC hay đội.
- **Trang gửi cho AI:** app cắt PDF còn **5 trang đầu** bằng `pdf-pages.ts` trước khi xếp việc phân loại, vì giới hạn trong prompt không đủ (F7). Ảnh được gửi nguyên.
- **Schema phân loại** (draft-7, mọi chuỗi đều có giới hạn độ dài):
  ```text
  docType: invoice | import_excel | delivery_slip | contract | acceptance | estimate | other | unreadable
  docTypeConfidence: high | medium | low
  project: { id: int|null, confidence, evidence: string[≤3], alternatives: int[≤3] }
  entity:  { id: int|null, confidence, evidence }
  counterparty: { role: supplier|contractor|owner|none, printedName, printedTaxCode, evidence }
  documentDate, documentNumber: string|null; containsSeveralDocuments: boolean
  summary: string ≤ 600; warnings: string[≤5]
  ```
- **`proposal-resolve.ts`** (hàm thuần):
  - Id ngoài tập ứng viên, hoặc không còn hoạt động, bị đổi thành null; mỗi lần loại đều được ghi lại.
  - **Dự án luôn là câu hỏi**, trừ khi gợi ý của người tải trùng với lựa chọn của AI **và** người tải xem được dự án đó (`getViewableProjectIds`). Độ tin của AI không bao giờ tự xóa được câu hỏi. <!-- Red Team: F9 -->
  - NCC được khớp bằng MST trước, rồi bằng tên; đội được khớp bằng `resolveContractor`. Khớp 0 kết quả hoặc nhiều kết quả thì thành câu hỏi.
  - Chủ thể mặc định lấy `Project.entityId`; nếu khác bên mua trên giấy thì chỉ cảnh báo.
- **Thẻ xác nhận** (chỉ chủ):
  - nút "Mở tệp" mở ở tab mới;
  - mỗi câu hỏi có tối đa 3 lựa chọn lấy từ ERP, kèm trích dẫn hiện dạng chữ thường, cùng "Khác…" và "Không có trong danh sách";
  - **không có "Xác nhận nhanh"**: mỗi mục được xác nhận riêng. <!-- Red Team: F9 -->
- **Nhân viên** chỉ thấy tên tệp, thời gian và trạng thái của tệp mình tải lên. Không thấy đề xuất, tóm tắt hay trích dẫn. Danh sách gợi ý dự án chỉ gồm dự án họ được xem. <!-- Red Team: F15 -->
- **Bàn giao trong phase này** (qua `withInboxHandoff`):
  - **Hóa đơn** (PDF ≤ 10 MB, ≤ 10 trang):
    - dựng `File` bằng `stored-file.ts`, rồi gọi `saveInvoicePdf` (không đổi) vào dự án đã xác nhận;
    - nếu được báo `duplicate: true`: nối tới PDF đã có, và **chỉ** xếp việc đọc khi PDF đó còn ở `pending`;
    - nếu không trùng: `queueInvoiceRead`.

    Nút ghi "Xác nhận và cho AI đọc chi tiết". `handoff = {invoicePdfId}`.
  - **Khác**: `summary_only`. "Lưu vào hồ sơ dự án" (`handoff-record.ts`) là bước riêng, chủ chủ động bấm:
    - trong cùng một transaction, tạo `ProjectContract` `docType=other` và ghi `handoff.contractId`;
    - sau đó gắn tệp bằng `saveContractScan`; bước này thử lại được, dựa trên `contractId` đã lưu;
    - đổi `handoffKind = project_record`.
  - **Excel**: giữ `uploaded`, không parse và chưa cho đọc, kèm ghi chú "chờ hỗ trợ Excel" (phase 3). <!-- Red Team: F10 -->
  - Các loại chưa có phase riêng: `summary_only`.
- **Tab "Đã chuyển"** hiện `handoffKind` và link tới trang đích. Không tra trạng thái sống trên các bảng đích. <!-- Red Team: F12 -->

## Khung bàn giao `withInboxHandoff` <!-- Red Team: F1 -->

Mọi bàn giao từ phase 2 đến 7 đều đi qua khung này. Tất cả chạy trong một `prisma.$transaction`, với `{timeout: 60_000, maxWait: 10_000}` và `withUserContext(ownerId)`:

1. `SELECT … FROM ai_inbox_files WHERE id = $1 FOR UPDATE`.
2. Kiểm `status` đúng giá trị mong đợi và `handoff IS NULL`; sai thì từ chối.
3. **Lệnh ghi đầu tiên** là đổi `status = handed_off`, `handoff = {kind, pending: true}`.
4. Chạy `fn(tx)`: kiểm tra và ghi dữ liệu nghiệp vụ, trả về các id.
5. Cập nhật `handoff` với các id đó.

Lỗi sau lần ghi đầu thì ghi audit bù `commit_failed`. Các bước có I/O tệp (gắn scan) **luôn nằm ngoài** khung, là bước riêng thử lại được dựa trên id đã lưu.

## Tasks & Steps

1. Viết migration và model; `prisma validate`; `migrate deploy` trên Postgres tạm.
2. Thêm module `hop-tep-ai`: trục `open`; `create` là được tải lên, `read` là thấy tệp mình tải. Không đặt quyền mặc định cho vai trò nào.
3. Tách `contract-fields.ts`, rồi chạy lại test hợp đồng hiện có.
4. Viết `stored-file.ts` và `handoff-tx.ts`, kèm unit test.
5. Viết `inbox-store.ts`, dùng giao thức xếp việc của phase 1: `.tmp`, giành quyền, rename, có bù; audit `ai_read_request`, `ai_refund`, `ai_result` (F14). Trùng nội dung với tệp **của chính người tải** thì báo lại cho họ; trùng với người khác thì chỉ chủ thấy ghi chú "trùng nội dung với #n".
6. Viết các action trong `inbox-service.ts`, mỗi action có đúng một guard `requireReleasedModuleRequest("hop-tep-ai", …)`:

   | Action | Ai được gọi | Ghi chú |
   |---|---|---|
   | `uploadInboxFiles` | nhân viên (`create`) | |
   | `listInboxItems` | nhân viên thấy tệp của mình; chủ thấy tất cả | |
   | `requestInboxRead(ids)` | chủ | tối đa 20 tệp |
   | `confirmInboxItem` | chủ | |
   | `requestDetailRead` | chủ | |
   | `saveToProjectRecords` | chủ | |
   | `discardInboxItem` | chủ (kể cả mục đã `handed_off`, không đụng tới dòng đích); người tải lên khi tệp còn `uploaded` | |
   | `syncInboxJobs` | chủ | nhận kết quả, có khóa như phase 1 |

7. Viết việc `inbox`: chép tệp (PDF cắt 5 trang, ảnh nguyên); model `sonnet`. Nhận kết quả: `cli-result` (phase 1), rồi `proposal-resolve`, rồi `proposed`.
8. Viết `detail-read.ts`: chuyển `stage` sang `extract`, đặt lại số lượt, xếp việc với schema của loại tài liệu (do phase 5–7 cung cấp), rồi ghi `extraction` theo compare-and-set.
9. Làm trang: các tab "Chờ cho AI đọc", "Chờ xác nhận", "Đã chuyển", "Chưa rõ"; banner tạm dừng; tự làm mới 5 giây (gọi `syncInboxJobs`) khi còn việc.
10. Làm route xem tệp: chủ hoặc người tải lên mới mở được; ghi audit `view`.
11. Thông báo `hop_tep_ai_upload`: mỗi đợt tải một thông báo cho chủ (`AI_OWNER_USER_ID`). Thông báo lỗi thì không làm hỏng việc tải lên. <!-- Updated: Validation Session 1 - đã xác nhận -->

12. Viết docs.

## Verification

- **Unit:**
  - `proposal-resolve`:
    - id ngoài tập bị loại;
    - dự án luôn là câu hỏi, trừ khi gợi ý trùng lựa chọn và người tải có quyền;
    - AI tự báo `high` cũng không xóa được câu hỏi;
    - khớp MST rồi khớp tên.
  - `handoff-tx`: thứ tự các bước.
  - Schema có giới hạn độ dài.
- **Integration** (Postgres tạm; `UPLOAD_DIR` và `AI_SPOOL_DIR` tạm):
  - Tải lên:
    - chống trùng theo từng người tải;
    - giới hạn kích thước, magic bytes;
    - Excel giữ `uploaded`.
  - Phân quyền:
    - nhân viên không đọc và không xác nhận được;
    - nhân viên không thấy `proposal`.
  - Đọc và nhận kết quả:
    - chủ đọc thì PDF được cắt 5 trang;
    - kết quả `ok` thì sang `proposed`;
    - `infra` thì hoàn lượt và có audit.
  - Bàn giao hóa đơn:
    - tạo `ProjectInvoicePdf` và việc đọc chi tiết;
    - PDF trùng mà không còn `pending` thì không xếp việc.
  - **Hai lần xác nhận song song** (`Promise.all`) chỉ bàn giao một lần.
  - "Lưu vào hồ sơ dự án": gắn tệp lỗi rồi thử lại thì không tạo hồ sơ thứ hai.
  - Route xem tệp: cho phép, từ chối, người dùng khác.
- `tsc`, eslint, `npm test`, `risk:verify`, `next build`.
- **Nghiệm thu** với 10 tệp lẫn loại:
  - mỗi tệp có đề xuất kèm trích dẫn;
  - mỗi việc ≤ 5 phút, 10 tệp ≤ 30 phút;
  - hóa đơn tới đúng trang duyệt;
  - một PDF có câu "dự án X, độ tin cao" vẫn hiện câu hỏi dự án.

## Risk Assessment

- **Phân loại sai:** chủ sửa trên thẻ; mọi ô đều có "Khác…". Nếu dưới 8/10 tệp đúng loại thì sửa prompt trước khi làm phase 3.
- **Giới hạn ghế:** dùng `sonnet` và 5 trang; 20 tệp mỗi lần bấm.
- **Rollback** <!-- Red Team: F13 -->:
  - đặt module về `development` (nhân viên mất quyền ngay); **giữ bảng**;
  - chỉ chạy SQL rollback khi bảng rỗng;
  - các dòng đã bàn giao là dữ liệu thường của module đích.

## Security

- Đề xuất của AI không bao giờ thành truy vấn, đường dẫn hay HTML; trích dẫn hiện dạng chữ thường.
- Chỉ `requireAiOwner` mới cho kích hoạt AI và xác nhận. Quyền `read` / `create` của module không đủ.
- Nhân viên không thấy đầu ra của AI, nên không dùng câu dụ AI để đọc được danh sách dự án.

## Implementation notes (2026-12-01)

Code xong trên nhánh `feat/hop-tep-ai` (xếp chồng lên `feat/nhap-hoa-don-pdf-ai`, chưa commit). Nghiệm thu với máy đọc thật chờ cổng máy 1.0 của phase 1.

Lệch so với kế hoạch (có lý do):

- **Thông báo theo đợt:** "đợt" = các lần tải của cùng một người cách nhau không quá 10 phút; tệp đầu của đợt gửi thông báo. Không thêm cột đợt tải, không cần client báo kết thúc đợt.
- **Banner:** dùng `components/ai/ai-status-banner.tsx` (phase 1 đã đưa ra dùng chung), không tạo bản riêng trong `app/(app)/hop-tep-ai/`.
- **Module thêm:** `inbox-types.ts` (hằng số và nhãn cho cả UI), `inbox-upload.ts` (tải lên, mở tệp), `classify-queue.ts`, `inbox-confirm.ts`, `inbox-notify.ts`, `inbox-action-support.ts`; bước xếp việc và vòng nhận kết quả dùng chung chuyển về `lib/ai-spool/queue-job.ts` và `ingest-loop.ts`, hàng đợi hóa đơn của phase 1 dùng lại hai module này (test hóa đơn 25/25 vẫn xanh).
- **`withInboxHandoff`** nhận một object `{itemId, ownerId, expect, kind, confirmed}` cùng `fn`; `confirmed` của chủ ghi trong lệnh ghi đầu tiên.
- **Loại có đọc chi tiết (phase 5–7):** xác nhận chỉ lưu `confirmed` (audit `confirm`) rồi xếp việc đọc chi tiết; bàn giao sang module từ `extracted` thuộc về phase 5–7. Phase 2 chưa đăng ký loại nào trong `DETAIL_READERS`; test dùng một loại đăng ký thử.
- **Hóa đơn:** PDF ở Sổ hóa đơn giữ người tải là nhân viên đã gửi tệp. Ở chế độ khác `cli`, tệp vẫn chuyển được nhưng không xếp việc đọc (chủ bấm Đọc ở trang Nhập từ PDF).
- **Tab "Chưa rõ":** AI báo `unreadable`, hoặc tệp đã hết 3 lượt đọc.
- **`stored-file.ts`** kiểm `lstat` qua phương thức mới `store.statPlain`.
- **Đề xuất** chỉ lưu id; tên dự án / NCC / đội lấy lúc dựng thẻ.
- **Vai trò đối tác** do chủ chọn trên thẻ (mặc định theo AI, sửa được); `confirmed.counterparty` giữ cả `aiRole`.
- **Nhận kết quả:** `syncInboxJobs` nhận cả kết quả hóa đơn, để hóa đơn vừa chuyển từ hộp tệp được nhận ngay ở trang của chủ (chỉ tra spool, không tra trạng thái trên bảng đích).

Kiểm tra: `tsc`, eslint, unit 2.299, integration hộp tệp 32/32 + hóa đơn / hợp đồng 31/31 trên Postgres tạm (5438, `migrate deploy` gồm migration mới), toàn bộ integration 42/43 (một tệp bỏ qua theo môi trường), `risk:verify` (15 route), `next build` ngoài OneDrive. Review độc lập: `plans/reports/code-reviewer-261201-2235-hop-tep-ai-phase2-review.md` — 0 Critical, 1 High, 4 Medium, đã sửa hết kèm test (xem mục Resolution).

Câu hỏi mở cho chủ: ảnh lớn (đến 20 MB) gửi nguyên cho máy đọc — cần thử một ảnh JPEG lớn khi nghiệm thu; chính sách giữ / dọn tệp đã chuyển và đã bỏ (hiện giữ trên đĩa như PDF hóa đơn).

Còn lại: nghiệm thu 10 tệp lẫn loại với máy đọc thật (sau cổng máy của phase 1), commit và mở PR.
