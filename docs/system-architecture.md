# System Architecture

## Overview

This document describes the high-level architecture of the ngoquyyen-erp system, with emphasis on access control and the Vận hành (Operations) module structure.

## Access Control Architecture (ACL)

The system implements a **2-axis ACL model** layered on top of a **dynamic role foundation** (`Role` + `RolePermission` tables + UserDeptAccess). Roles are data-driven rows in the `roles` table — admins can create, edit, and delete roles and their per-module permission grants from the UI; there is no hardcoded role hierarchy or `rank` integer.

### Global Module Availability

Release state is an independent, global gate stored in `ModuleAvailability(moduleKey, status, updatedAt)`. The PostgreSQL migration backfills all 18 registered module keys to `ready`; `dashboard` and `admin.permissions` are protected core modules and cannot be changed to `development` or deleted through the admin UI, Server Action or database constraints/triggers.

The resolver bulk-loads availability once per request. Missing rows, invalid values and database errors resolve to `development` (fail closed). The compile-time module catalog remains the contract for keys, labels, axes and levels; the database stores only mutable rollout state.

Access is evaluated in this order:

1. Authenticate the user.
2. Resolve raw ACL entitlement through `canAccessEntitlement`; unauthorized users remain hidden or receive Forbidden.
3. Resolve rollout availability. An entitled user opening a development module is redirected to `/dang-phat-trien`.
4. For a ready module, continue with the existing resource-axis checks and business handler.

`canAccess`, shared role guards, project visibility, bespoke APIs and server actions all enforce rollout state. Project pages repeat their project-scoped guard locally because App Router layouts and child pages may render in parallel. Project Server Actions independently enforce project scope and bind ID mutations to the record's owning project. Active admins bypass both ACL entitlement and the development status (`requireReleasedModuleRequest`, `canAccess` and the page guards return early for `role = "admin"`; inactive users are denied first), so switching a module to `development` blocks only non-admin users — the go-live freeze of `vat-tu-ncc` / `cong-no-vt` / `thanh-toan.*` relies on admins staying out. The development page renders only an inert, synthetic blurred shell and never loads the destination component or business data.

Release-status writes are allowlisted, require an active admin, reject protected core modules, and write the availability change plus its before/after `AuditLog` entry atomically in one serializable interactive transaction. Stale multi-admin baselines are rejected, serialization conflicts receive one bounded retry, and revalidation occurs only after commit. Integration fault injection verifies that an audit insert failure rolls back the availability update.

### Axis 1: Module Access (Trục 1 — Module Permissions)

Gating mechanism for per-user visibility and route access at the module level.

- **Table:** `ModulePermission(userId, moduleKey, level)`
- **Composite Key:** `(userId, moduleKey)`
- **Levels:** `"read"`, `"comment"`, `"edit"`, `"admin"` (per-module valid sets; some modules have fewer options)
- **Semantics:** Determines whether a user can see a module on the sidebar and access routes within that module
- **Fallback:** If no `ModulePermission` row exists, the system falls back to the user's role grants in the `RolePermission` table, resolved by `lib/acl/role-permissions.ts`
- **Admin ACL Short-Circuit (D1):** Active users with `role = "admin"` bypass ACL entitlement checks and the global module availability gate

### Axis 2: Resource Access (Trục 2 — Per-Module Axis Dispatch)

Once module-level gate passes, per-module dispatch rules apply:

| Module | Axis Type | Table(s) | Behavior |
|--------|-----------|----------|----------|
| `du-an` (Projects) | Project-based | `ProjectPermission` + `ProjectGrantAll` | User-specific per-project grants + optional super-grant covering all projects |
| `cong-no-vt`, `cong-no-nc` (Supplier Debt) | Dept-based | `UserDeptAccess` (existing) | Scoped to user's department(s) |
| `vat-tu-ncc` (Supplier Material Ledger) | Dept-based | `UserDeptAccess` (existing) | Scoped to user's department(s); `chot-ky` writes need `edit` level; `kiem-tra-khop` also requires active admin |
| `task` (Tasks/Cộng Việc) | Dept-based | `UserDeptAccess` (existing) | Scoped to user's department(s) |
| `coordination` (Phiếu Phối Hợp) | Dept-based | `UserDeptAccess` (existing) | Scoped to user's department(s) |
| `hieu-suat` (Performance) | Role-based | AppRole + `isLeader` + `isDirector` | Role/director flags determine access |
| `sl-dt` (Material) | Admin-only | — | Admin users only |
| `admin/*` | Admin-only | — | Admin users only |
| `master-data` | Admin-only | — | Admin users only |

### Effective Check Logic

```
canAccess(userId, moduleKey, options) = 
  if moduleAvailability(moduleKey) !== "ready": return false;
  // canAccessEntitlement handles the existing D1 ACL short-circuit.
  moduleLevel = modulePermission(userId, moduleKey) ?? appRole_default(user.role, moduleKey);
  if moduleLevel < "read": return false;
  
  return axisCheck(userId, moduleKey, resource, options);
```

**Key Decision (D3):** For module `du-an`, `ProjectPermission` rows override `ProjectGrantAll` even when level is lower. Resolver priority:
1. If `ProjectPermission(userId, projectId)` exists → use that level
2. Else if `ProjectGrantAll(userId)` exists → use that level
3. Else → deny access

This enables granular exceptions: e.g., "edit all projects except P5 (read-only)".

## Nghĩa vụ với Nhà nước (State Obligations)

The State Obligations module provides tracking of Vietnamese tax and social insurance obligations with period-by-period reporting.

### Data Model

**StateObligationType (Catalog)**
- Company-wide obligation types (e.g., GTGT, BHXH)
- 8 seeded standard VN obligations (code, category, opening balance)
- Soft-deletable; supports custom additions

**StateObligationTxn (Ledger)**
- Per-obligation transaction log (date, kind, amount)
- `kind: "phai_tra"` (accrual) — ledger-only
- `kind: "da_nop"` (payment) — auto-creates linked JournalEntry (refModule="state_obligation", type="chi")
- journalEntryId field FK to JournalEntry (populated for da_nop only)

### JournalEntry Sync Strategy

**Decision: Single Source of Truth = StateObligationTxn**

- **da_nop (paid) txns:** Generate derived read-only JournalEntry (refModule="state_obligation")
  - JournalEntry cannot be edited/deleted independently (journal-service rejects with access check)
  - Deleting the StateObligationTxn cascades to JournalEntry
  - Cash account debit sourced from cashAccountId field

- **phai_tra (accrual) txns:** No JournalEntry created (accrual-only, no cash movement)

**Journal Integration (journal-service.ts):**
- Edit/delete of refModule="state_obligation" entries rejected upfront (user guided to update StateObligationTxn instead)
- Query filters include these entries in reports but mark as derived/read-only

### Routes

```
GET /tai-chinh/nghia-vu-nha-nuoc               Landing (navigation to sub-pages)
GET /tai-chinh/nghia-vu-nha-nuoc/danh-muc      Catalog grid (edit opening balances per obligation type)
GET /tai-chinh/nghia-vu-nha-nuoc/so-theo-doi   Ledger grid (CRUD transactions)
GET /tai-chinh/nghia-vu-nha-nuoc/bao-cao       Period report (opening + period accrue/pay + closing)

POST/PATCH /api/tai-chinh/state-obligation/txn  Server actions (create, update, delete with sync)
GET /api/tai-chinh/state-obligation/report       Period aggregation
```

### ACL

**Module Key:** `tai-chinh` (admin-only)
- All sub-pages protected by parent layout guard: `requireModuleAccess("tai-chinh", { scope: "module" })`
- No granular submodule keys (unlike payment or debt modules)

### Implementation Details

**lib/tai-chinh/state-obligation-service.ts (217 LOC)**
- `createTxn()`, `updateTxn()`, `deleteTxn()` — CRUD with JournalEntry sync
- `useServerAction` hooks for form integration
- Error handling + audit logging

**lib/tai-chinh/state-obligation-internal.ts (159 LOC)**
- `createTxnWithSync()`, `updateTxnWithSync()`, `deleteTxnWithSync()`
- Internal transaction helpers (used by service + tests)
- JournalEntry creation/deletion logic

**lib/tai-chinh/state-obligation-report.ts (104 LOC)**
- `getObligationReport(year, month)` — SQL aggregation
- Opens opening_balances balance by type + period transactions
- Returns: id, name, code, category, opening, period_inc, period_dec, closing per type

**lib/tai-chinh/__tests__/state-obligation-service.test.ts (14 tests)**
- Mocked Prisma $queryRaw for report aggregation
- JournalEntry sync helpers tested with fake tx client
- CRUD operation coverage

---

## Vật Tư NCC — Công nợ, Báo giá, Thanh toán, Chốt Kỳ (2026-10-06; phạm vi cặp 2026-11-06)

**Quy định cơ bản:**
- **Nguồn sự thật công nợ:** `ledger_transactions` (ledgerType="material") + `ledger_opening_balances` — `SupplierReconciliation` là snapshot dẫn xuất, chỉ đông cứng khi ký.
- **Phạm vi = cặp NCC × công trình:** biên kỳ, chốt, ký, gỡ ký, khoá kỳ, snapshot, khoá số dư ban đầu và đồng bộ đợt thanh toán đều nhận `(supplierId, projectId)`. Ký A×X không khoá A×Y.
- **Quy ước ngày sổ cái:** `date` = ngày nghiệp vụ (business day) tại múi giờ Asia/Bangkok, lưu tại UTC 00:00 (TIMESTAMP(3) không múi giờ). Truy vấn cửa sổ: `date >= from AND date < to + 1 ngày`.
- **Migration dữ liệu:** `20261006110000_normalize_ledger_dates_to_business_day` chuẩn hoá mọi `date` từ các nguồn cũ (đợt thanh toán ghi giờ đóng đợt, Excel import ghi nửa đêm → ngày nghiệp vụ Asia/Bangkok UTC 00:00). Có sao lưu DB trước chạy.

### Phạm vi cặp NCC × công trình (2026-11-06)

- **Bắt buộc công trình ở DB** (migration `20261106090000_vat_tu_pair_scope_and_import_review`):
  - `supplier_reconciliations.projectId` NOT NULL, FK `Restrict`, unique một phần `supplier_recon_pair_period_unique (supplierId, projectId, periodFrom, periodTo) WHERE deletedAt IS NULL`;
  - 3 CHECK kiểm ngay trên mọi dòng, kể cả dòng xoá mềm: `ledger_material_project_required`, `ledger_opening_material_project_required`, `supplier_delivery_project_required`;
  - migration dừng nếu còn bất kỳ kỳ đối chiếu cũ nào. Dữ liệu cũ được dọn và bù công trình trước bằng `scripts/vat-tu-cutover-cleanup.sql`, theo danh sách duyệt từ `scripts/vat-tu-cutover-inventory.sql` (runbook go-live trong `plans/261105-0848-cong-no-vat-tu-theo-cong-trinh/reports/`).
- **Đợt thanh toán:** không có CHECK trên `payment_round_items`, và dòng `vat_tu` cũ ở đợt đã đóng được giữ nguyên. Service bắt buộc công trình khi tạo hoặc sửa dòng `vat_tu`. Duyệt, duyệt cả đợt, làm mới số dư và đóng đợt đều từ chối dòng `vat_tu` cũ thiếu công trình; từ chối dòng thì vẫn được.
- **Chủ thể suy từ công trình:** `resolveMaterialEntityId` (`lib/vat-tu-ncc/pair-scope.ts`) lấy `Project.entityId` cho mọi ghi vật tư (sổ, số dư, event từ phiếu, dòng đợt `vat_tu`, đồng bộ đợt). Công trình chưa có Chủ thể → `MaterialScopeError` mã `missing_entity`. Trong transaction ghi, công trình được đọc `FOR SHARE`. `patchProject` / `patchProjectEntity` (`lib/master-data/project-service.ts`) khoá dòng công trình `FOR UPDATE` rồi mới kiểm: gán Chủ thể lần đầu được, trừ khi công trình đã có dòng sổ / số dư vật tư mang Chủ thể khác; đổi hoặc bỏ Chủ thể bị từ chối khi công trình đã có sổ, phiếu, số dư hoặc kỳ vật tư.
- **Khoá advisory giữ theo NCC** (`lockSuppliers`). Khoá thô hơn phạm vi nghiệp vụ vẫn đúng, vì mọi đường ghi (kể cả commit import) theo quy ước "khoá rồi mới kiểm" (`docs/code-standards.md`).
- **Guard mốc chuyển đổi toàn cục** (`pair-scope.ts`):
  - `getMaterialCutoverDate` đọc run `vat-tu-chuyen-doi` mới nhất ở trạng thái `committed`, lấy mốc ở `reviewJson.expected.cutoverDate` (ngày bao gồm, ví dụ `2026-10-26`) bằng một câu SQL chỉ đọc đúng trường đó (không kéo cả `reviewJson`);
  - `assertAfterMaterialCutover` chặn mọi ghi vật tư có ngày ≤ mốc (`cutover_locked`), ở mọi cặp kể cả cặp mới, mọi loại kể cả `dieu_chinh`;
  - run đã commit mà thiếu mốc thì fail closed (`cutover_invalid`); chưa có run thì không chặn;
  - ghi của chính run import truyền `cutoverImportRunId`.
- **Marker kỳ chuyển đổi:** kỳ có `importRunId` khác NULL (`isCutoverMarker`) được ký ngay khi import. Gỡ ký, sửa, xoá đều bị từ chối (`CUTOVER_MARKER_LOCKED_MESSAGE`); chỉ hoàn tác import mới gỡ được. UI hiện "Kỳ chuyển đổi (khóa)". `freezeReconciliationSnapshot` (`reconciliation-compute.ts`) tính snapshot và 4 cột tổng trong transaction của caller (caller khoá NCC trước).
- **Dòng lũy kế 26/12/2025** (theo kế hoạch phase 7): cặp được duyệt lũy kế nhận 2 dòng `lay_hang` / `thanh_toan` ngày 26/12/2025, thay cho số dư ròng asOf 31/12/2025. Ngày 26/12 nằm ngoài Kỳ chuẩn T1/2026 (27/12→26/01), nên Đầu kỳ T1/2026 = Số Dư.
- **Giao diện:**
  - Đường vào theo công trình: `/vat-tu-ncc/cong-trinh` → `/vat-tu-ncc/cong-trinh/[projectId]` (`lib/vat-tu-ncc/project-overview-service.ts`) → trang NCC `?projectId=`.
  - Cột nợ ở trang công trình chỉ hiện khi `canAccess(…, "cong-no-vt", read)`.
  - Tab giữ `projectId` (`SupplierPairNav`, `components/vat-tu-ncc/pair-project-picker.tsx`). Tab theo cặp thiếu tham số thì hiện bộ chọn công trình; công trình không tồn tại → 404.
  - Lỗi khoá kỳ / mốc của lưới phiếu đi qua `lib/vat-tu-ncc/delivery-actions.ts` (trả `{ ok, message }`) để toast hiện đúng ở production.
- **Báo giá ↔ Thực nhập (2026-12-03):** mỗi báo giá NCC ghi từ Hộp tệp AI là một đơn đặt hàng của cặp NCC × công trình — `supplier_quote_documents` (ngày báo giá cùng quy ước UTC 00:00 với `effectiveFrom`, số báo giá, `inboxFileId` duy nhất, xoá mềm) + `supplier_quote_lines` (`lineIndex`, vật tư, `priceQuoteId`, tên / ĐVT in, `quantity` Decimal(18,3) NULL = không đọc được), migration `20261203170000_supplier_quote_documents` (chỉ thêm). Báo giá ghi trước đó được bù bằng `scripts/backfill-supplier-quote-documents.ts` (`lib/hop-tep-ai/quote-document-backfill.ts`, mặc định chạy thử, `--apply` để ghi; chỉ cần `DATABASE_URL`, client không extension nên tự ghi audit trong cùng transaction): ghép từng `quoteIds` với dòng của kết quả đọc qua tên in trong ghi chú (cắt 150 ký tự như lúc ghi), ngày chứng từ = `effectiveFrom` của các dòng giá; từ chối cả tệp khi thiếu công trình, dòng giá mất / đã xoá / khác NCC, tên khớp 0 hoặc nhiều dòng, hai giá cùng một dòng, ngày khác nhau.
  - Tab `/vat-tu-ncc/[NCC]/bao-gia-thuc-nhap?projectId=` (`quote-vs-delivery-service.ts`, phép tính thuần `quote-vs-delivery.ts`, quyền đọc vat-tu-ncc): đã nhập = Σ `qty` phiếu còn sống của cặp, cùng vật tư, ngày ≥ ngày báo giá, cùng `unitKey` với ĐVT in; khác ĐVT và công trình khác chỉ hiện theo ĐVT, không cộng; vật tư có ở chứng từ khác của cặp chỉ gắn cờ, không phân bổ; bảng phiếu của cặp có vật tư ngoài mọi dòng báo giá (từ ngày báo giá sớm nhất); ĐVT in khác ĐVT danh mục thì dòng ghi rõ (`catalogUnitDiffers`, không quy đổi). `ACTIVE_PAIRS_SQL` gồm cả cặp chỉ có chứng từ báo giá, nên công trình đó chọn được ngay.
  - "Đổi ngày báo giá" (`quote-document-date-actions.ts`, xem trước quyền đọc, đổi quyền sửa): một transaction dưới `lockSuppliers`, đổi `quoteDate` và `effectiveFrom` của từng dòng giá còn sống gắn qua `priceQuoteId` bằng `update` một dòng (có audit); giá tự tạo từ phiếu (`sourceDeliveryId`) không bao giờ gắn với chứng từ. Xem trước (`quote-document-date-preview.ts`, dùng lại dưới khóa) đếm dòng giá đổi ngày, phiếu ở mọi công trình của NCC sẽ tra ra giá của chứng từ (mong muốn) tách với phiếu chuyển sang giá báo khác / mất giá báo (tác dụng phụ), và liệt kê báo giá xen giữa — dòng giá khác của cùng NCC × vật tư có ngày trong [ngày cũ, ngày mới] (gồm hai đầu), đánh dấu báo giá tự tạo. Có báo giá xen giữa thì phải tick `quote:<id>`; dưới khóa tính lại, còn dòng chưa tick thì không ghi gì và trả bản xem trước mới. Giá đã ghi trên phiếu không đổi.
- **Điền giá theo báo giá (2026-12-03):** `lib/vat-tu-ncc/delivery-quote-fill.ts`, action `previewQuoteFillAction` (đọc) / `applyQuoteFillAction` (sửa, như sửa phiếu tay) ở `delivery-actions.ts`, nút ở tab Vật tư ngày của cặp (`components/vat-tu-ncc/quote-price-fill.tsx`). Chỉ phiếu còn sống `unitPrice IS NULL` của cặp (tùy chọn khoảng ngày); giá = `resolveQuote` của NCC × vật tư tại ngày phiếu chép nguyên Decimal, thành tiền = SL × giá. Bỏ qua và báo: kỳ đã ký / trước mốc (`lockedKindOf` ở chỗ của phiếu và của dòng công nợ nếu có), ĐVT phiếu khác ĐVT danh mục, không có báo giá. Một transaction dưới `lockSuppliers`, tính lại danh sách dưới khóa và chỉ ghi khi trùng đúng các cặp (phiếu, đơn giá) client gửi lại từ bản xem trước (khác thì không ghi gì, trả bản xem trước mới); từng phiếu: `update` một dòng (audit, điều kiện `unitPrice: null`) → `syncAutoQuote` (giá bằng mức hiệu lực nên không tạo báo giá) → `syncDeliveryLedger` (kỳ tháng tự tạo, `lay_hang`). Chạy lại không điền thêm.
- **Trang duyệt phiếu giao hàng của Hộp tệp AI** (`delivery-review-data.ts`, `delivery-quote-prefill.ts` thuần): dòng trống cả ô đơn giá lẫn ô thành tiền được điền sẵn giá báo giá đang dùng của NCC trên phiếu cho vật tư và ngày của dòng (`DraftLine.quotePrice`, nhãn "giá theo báo giá"), tra lại khi đổi NCC của phiếu / vật tư / ngày, thôi theo khi người duyệt gõ giá; `delivery-commit.ts` không tự điền — ghi đúng chữ đang hiện.
- **Tổng hợp theo công trình** `/cong-no-vt/tong-hop-cong-trinh` (`project-debt-pivot.ts`, `project-debt-summary-service.ts`):
  - pivot NCC → công trình hoặc Công trình → NCC, lọc Chủ thể, một lần `queryDetailReport`;
  - chế độ kỳ: Đầu kỳ / PS tăng / PS giảm / Cuối kỳ; không có cận dưới thì chế độ lũy kế: Số dư chuyển sang / LH lũy kế / Đã trả lũy kế / Còn nợ;
  - xuất Excel template `cong-no-cong-trinh`. Ma trận NCC × Chủ thể (`/cong-no-vt/tong-hop`) giữ nguyên.
- Tab Công nợ của Dự án (`/du-an/[id]/cong-no`) giữ nguồn `project_transactions`, chỉ thêm liên kết sang trang công trình.

### Import chuyển đổi và vòng đời run (`/admin/import`)

- **Gói thư mục** (`lib/import/file-bundle.ts`, `bundle-path.ts`): adapter `acceptsBundle` nhận cả thư mục (.xlsx/.csv, ≤ 200 file, ≤ 20 MB; file ẩn, `~$…` và đuôi khác bị bỏ qua và liệt kê). `bundleHash` là `fileHash` của run. Nguồn lưu ở `import_runs.sourceFile`, để commit đọc lại đúng gói đã xem.
- **Vòng đời run:**
  - `preview`: `review` của adapter chạy thử trong transaction riêng đã khoá `lockScope` rồi rollback; kết quả lưu ở `reviewJson`, kèm `reviewVersion`.
  - `committed`: một transaction 300 s. Thứ tự: khoá dòng run `FOR UPDATE` → đúng `reviewVersion` → chống trùng hash → `lockSuppliers` → review lại dưới khoá → `apply` → đổi trạng thái cùng câu ghi `reviewJson.expected`.
  - `failed`: chỉ từ `preview`, khi lỗi thực thi. Lỗi điều kiện (`ImportPreconditionError`) giữ nguyên trạng thái.
  - `rolled_back`: hoàn tác giữ run làm dấu vết, `sourceFile = NULL`.
  - Run đã ghi không bị xoá.
- **Guard hoàn tác** (`lib/import/rollback-guards.ts`) từ chối khi một cặp của run có kỳ ký ngoài run, dòng sổ hoặc số dư vật tư mới không thuộc run (kể cả `dieu_chinh`), hoặc event trỏ tới phiếu của run.
- **Adapter đang đăng ký:** `bang-can-doi-vat-tu`, `du-toan-tong-hop-vt`, `cong-no-nhan-cong`, `du-an-xay-dung`, `tai-chinh-nq`, `sl-dt`. Đã gỡ `cong-no-vat-tu`, `gach-nam-huong`, `quang-minh` (ghi sổ / phiếu vật tư không có công trình, không chống trùng); run cũ của chúng vẫn hoàn tác được.
- **Adapter `vat-tu-chuyen-doi`** (theo kế hoạch phase 7, đang triển khai; parser thuần `parseCutoverBundle` đã có ở `lib/import/adapters/vat-tu-chuyen-doi/`):
  - nhận cả thư mục `Quản Lý Công Nợ`: file tổng, CSV "Tổng công nợ", 23 file theo dõi;
  - review gồm ánh xạ tên, tách CDC, duyệt từng cặp (lũy kế / ròng), ngày mơ hồ, ghép sau mốc, neo;
  - ghi trong một transaction: danh mục → số dư / lũy kế → Nhập Liệu ≤ mốc (cộng "Trả Nợ" sau mốc không khớp thanh toán ERP) → phiếu → marker 01/01→26/10/2026 đã ký cho mọi cặp có dữ liệu → đối soát V1–V4 bằng cùng đường mã với xem trước (V2–V4 lệch thì rollback);
  - phiếu lịch sử không gắn `deliveryId` và không sinh event;
  - "Lấy Hàng" sau mốc không bao giờ ghi thành dòng sổ, phải ghép được với phiếu;
  - đợt `vat_tu` còn mở (draft / submitted / approved): xác nhận từng đợt "chưa chi và chưa có trong Nhập Liệu"; đợt có dòng trùng số tiền (± 1 đồng) với "Trả Nợ" cùng NCC × công trình bị chặn tới khi chọn bỏ dòng Nhập Liệu hoặc giữ cả hai. Đợt đã đóng có ngày > mốc trùng "Trả Nợ" ≤ mốc vẫn đi qua kiểm khớp chéo mốc.

### Phân loại giao dịch sổ cái

`lib/ledger/transaction-classification.ts`: hằng + fragment SQL (không hàm TypeScript):
- **`lay_hang`** (lấy hàng): tăng nợ — phiếu giao nhận ngày
- **`thue_hd`** (thuế hoá đơn): tăng nợ ở cột TT — ghi qua tab Thanh toán (bắt buộc số hoá đơn, khác ngày HĐ)
- **`thanh_toan`** (thanh toán): giảm nợ — chuyển khoản
- **`dieu_chinh`** (điều chỉnh): dương → phát sinh, âm → trả; không bị khoá kỳ (lối thoát chuẩn)

SQL fragment `typeInSql(types[])`, `increaseSql(col)`, `decreaseSql(col)` dùng cho mọi truy vấn — thay `lay_hang`/`thue_hd`/`thanh_toan`/`dieu_chinh` từ fragment, không hardcode.

**Lỗ hổng đóng:** `patchMaterialTransaction(id, patch, client, authorized)` bỏ tham số `authorized`; dòng có `paymentRoundItemId` hoặc `deliveryId` (tự sinh) không sửa/xóa được qua action tay (guard server `AUTO_GENERATED_GUARD.assertManualEditable`).

### Cửa sổ báo cáo — Bộ chọn mốc dùng chung

`lib/ledger/report-period.ts`: đổi preset (Toàn bộ / Năm / Quý / Tháng / Tuần ISO / Kỳ chuẩn / Tuỳ chọn) thành cửa sổ `[from, to]` UTC 00:00 (cả hai đầu bao gồm, truy vấn: `date >= from AND date < to + 1 ngày`).

**Preset:**
- **`all`**: mọi giao dịch
- **`year`**: năm dương lịch (vd. 2026)
- **`quarter`**: quý Q1–Q4
- **`month`**: tháng (mặc định tháng hiện tại)
- **`week`**: tuần ISO theo chuẩn (Thứ 2 – CN); tuần 53 chỉ ở năm có 53 tuần
- **`ncc`**: "Kỳ chuẩn 27→26" — 27 tháng trước → 26 tháng chọn, áp dụng unifrom tất cả NCC
- **`custom`**: từ ngày → đến ngày (ISO format YYYY-MM-DD)

Dùng cho `/cong-no-vt/{bao-cao-thang, chi-tiet, tong-hop}` và `lib/export/templates/cong-no-monthly.ts`.

### Truy vấn cửa sổ — Bất biến toán học

`queryDebtMatrix(partyIds, window)` (hoặc `queryMaterialDetailReport` cho chi tiết) + tests chứng minh:
1. **LH = Đầu kỳ + Phát sinh**: Cuối kỳ(đến T) = Lũy kế(T)
2. **Tuần ISO tham gia tháng**: Tổng các tuần ISO trong tháng = Tháng (không lệch ngày biên)
3. **`dieu_chinh` bị loại khỏi `balance-service`** khi tính số dư dẫn xuất từ phiếu / thanh toán (chỉ dùng cho điều chỉnh ngoại lệ)

### Biên kỳ chốt — Tuỳ chọn, liền kề marker gần nhất, khoá advisory

`lib/vat-tu-ncc/period-bounds.ts` + `period-lock.ts`:

**Validate:** `validatePeriodBounds(range, context, selfId?)` (pure module):
1. `from ≤ to`
2. Không chồng kỳ đã ký
3. `from > mốc số dư ban đầu + 1` (phiếu tới mốc đó nằm trong opening balance)
4. Không chồng kỳ chưa ký; **liền kề marker gần nhất** — kỳ mới bắt đầu ngay sau marker muộn nhất, hoặc trùng khít marker chưa ký (tái chốt idempotent)

**Lock & assertPeriodOpen:**
- `lockSuppliers(tx, [supplierId1, supplierId2, ...])`: lấy advisory lock `pg_advisory_xact_lock(hashtext('vat-tu-ncc:' || id))` **trong transaction**, sắp xếp id tăng dần tránh deadlock
- Mọi đường ghi (phiếu ngày, sổ cái vật tư, số dư ban đầu, chốt kỳ, ký/gỡ ký, đồng bộ đợt thanh toán, commit import) dùng cùng khoá trên NCC → không check-then-write race với ký kỳ
- `assertPeriodOpen(supplierId, projectId, date, client, opts?)`: guard mốc chuyển đổi trước, rồi ném lỗi nếu `date` rơi vào kỳ ký **của cặp** → từ chối ghi, chênh lệch → `dieu_chinh` kỳ sau. `assertMaterialTypeWritable` cho `dieu_chinh` bỏ khoá kỳ nhưng vẫn qua guard mốc.

**Biên kỳ và gợi ý kỳ theo cặp:** `loadPeriodBoundsContext(supplierId, projectId)` → `validatePeriodBounds`; `suggestRangeForPair(supplierId, projectId, …)` dùng max(mốc opening + 1, ngày sau marker gần nhất của cặp, phiếu sớm nhất chưa có event) → cận từ, 26 cận đến. Sau import chuyển đổi, kỳ gợi ý đầu tiên là 27/10/2026→26/11/2026.

### Ký xác nhận & Snapshot

`signReconciliation(id)` (inside `$transaction` + khoá NCC; bảng chỉ gồm dòng của đúng cặp):
- **Bảng dẫn xuất trước ký**: A (opening = cuối kỳ trước), B (Σ lay_hang + thue_hd), C (Σ thanh_toan) — live query
- **Sau ký**: `openingBalance/totalIn/totalPaid/closingBalance` đông cứng (display-only), cộng full `signedSnapshotJson` (line items + subtotals = source of truth tái in)
- **`totalIn` = B** (không gộp thue_hd riêng), **thuế trong JSON** (phiếu mục lục)
- **Gỡ ký** (`unsignReconciliation(id)`): admin-only, từ chối nếu kỳ sau của cặp đã ký (break chain); marker chuyển đổi không gỡ được
- **Kỳ đã ký bất biến**; số dư ban đầu của cặp bị khoá sau ký đầu tiên (`assertPairOpeningEditable`)

### Dữ liệu & Migrations

**Bổ sung model:**
- `Project.entityId: Int? FK → Entity` — Chủ thể cho phiếu dùng dự án
- `SupplierDeliveryDaily.unitPrice/totalAmount: Decimal?` — null → gán khi chốt
- `LedgerTransaction.deliveryId/paymentRoundItemId: Int? FK` (partial-unique) — liên kết & snapshot
- `SupplierReconciliation`: 4 cột nullable (opened/in/out/closed) + `signedSnapshotJson: Json?`; `projectId Int` (NOT NULL, 2026-11-06); `importRunId` khác NULL = marker chuyển đổi
- `ImportRun` (2026-11-06): `sourceFile Bytes?`, `reviewJson Json?`, `reviewVersion Int`, `rolledBackAt DateTime?`; trạng thái thêm `rolled_back`

**Migrations:**
- `20260729160000_add_project_entity_and_delivery_pricing`
- `20260729161000_link_ledger_to_payment_item`
- `20260729162000_reconciliation_derived_snapshot`
- `20261006110000_normalize_ledger_dates_to_business_day` (phase 1)
- `20261106090000_vat_tu_pair_scope_and_import_review` (chỉ sửa tiến; chạy sau script dọn)

### Đã xử lý (2026-11-06)

- Ba importer cũ (`cong-no-vat-tu`, `gach-nam-huong`, `quang-minh`) ghi SQL thô không qua khoá kỳ và không có công trình đã được gỡ khỏi registry. Import chuyển đổi khoá NCC rồi mới kiểm và ghi.

---

## Nhập hóa đơn đầu vào từ PDF (2026-12-01)

Luồng "Nhập từ PDF" trong Sổ hóa đơn của từng công trình (`/du-an/[id]/dt-hd-tt/hoa-don/nhap-pdf`). Không đi qua engine `/admin/import` (engine parse lại tệp lúc commit, tức gọi AI lần hai, và ghi không qua audit).

- **Bảng:** `project_invoice_pdfs` — mỗi dòng một tệp PDF chứa đúng một hóa đơn. Trạng thái `pending → extracting → extracted → committed`, hoặc `discarded`; CHECK trạng thái, cỡ tệp ≤ 10 MB, hình dạng khóa. `project_invoice_lines.sourcePdfId` trỏ về PDF (CHECK: không vừa có `importRunId` vừa có `sourcePdfId`). Migration `20261201100000_du_an_hoa_don_pdf`, chỉ thêm.
- **AI đọc một lần:** `lib/du-an/dt-hd-tt/invoice-pdf/extract-invoice.ts` là nơi duy nhất import `@anthropic-ai/sdk` (`claude-opus-5-5`, streaming, structured output từ zod, `maxRetries: 0`, refusal fallback phía server). Đếm token trước (trần ~60k). Mỗi PDF tối đa 3 lần đọc; quyền đọc giành bằng compare-and-set (`bypassAudit(updateMany)`), kẹt quá 10 phút thì giành lại được, kết quả của lần đọc bị thu hồi bị bỏ. `extraction` chỉ ghi khi còn NULL. Duyệt, ghi, hoàn tác, bỏ không gọi AI. Khóa `ANTHROPIC_API_KEY` tùy chọn (`lib/env-schema.ts`); thiếu thì nút tải tắt.
- **AI chép, code kiểm:** mọi số và ngày là chuỗi như in; `parse-vn-number.ts` đọc kiểu Việt Nam (đổi sang kiểu Anh cho cả tài liệu chỉ khi kiểu đó qua hết phép kiểm số học). Phép kiểm K1–K20 trong `invoice-pdf-checks.ts` (thuần, chạy ở client khi sửa và ở server lúc ghi): CHẶN (số học từng dòng / tổng / VAT theo thuế suất / tổng thanh toán, tiền tệ, định danh, trùng đã ghi, gõ lại tổng thanh toán, hóa đơn thay thế khi bản gốc còn trong sổ), XÁC NHẬN (có mã gắn giá trị), CẢNH BÁO.
- **Khóa chuẩn chống trùng:** MST (`normalizeMst`, gốc 10/12/13 chữ số), ký hiệu 6 ký tự (bỏ chữ số mẫu số), số (bỏ số 0 đầu). Unique một phần toàn công ty `WHERE status = 'committed'`. Dòng sổ vẫn lưu số HĐ đúng như in.
- **Ghi sổ** (`invoice-pdf-commit.ts`): kiểm trước khi ghi, rồi trong transaction có `lockProjectDtHdTt` + `SELECT … FOR UPDATE` dòng PDF và NCC kiểm lại toàn bộ; lần ghi đầu là đổi PDF thành `committed` (vi phạm unique xảy ra trước mọi audit); các dòng ghi qua `lineData` của đường nhập tay, mỗi dòng một `create` có audit, chung một mốc `now`; rồi `syncDerivedTransactions`. Lỗi sau lần ghi đầu → audit bù `commit_failed`. Payload không mang `projectId` / `supplierId` của dòng — server tự gắn. Lưu MST vào NCC: chỉ admin, NCC chưa có MST, khóa advisory theo MST.
- **Hoàn tác:** xóa mềm các dòng (từ chối nếu có dòng `updatedAt > committedAt`), trả PDF về `extracted`.
- **Tệp:** `UPLOAD_DIR/invoice-pdfs/<projectId>/`; route GET `/api/du-an/[id]/hoa-don-pdf/[pdfId]` (quyền đọc, audit `view`, CSP chặt). Trang duyệt mở ở tab mới: app gửi `X-Frame-Options: DENY`, và server action chạy tuần tự cho mỗi tab.
- **Quyền:** xem `read`; tải, bỏ, ghi `create`; hoàn tác `edit`; công trình luôn lấy từ dòng PDF trong DB. **Cho AI đọc** cần thêm đúng tài khoản chủ `AI_OWNER_USER_ID` (admin đang hoạt động, kiểm mỗi lần dùng — `lib/ai-spool/ai-read-mode.ts`); tải lên chạy ở mọi chế độ.

### Chế độ AI đọc và máy đọc Claude Code CLI (2026-12-01)

`AI_READ_MODE=off|cli|api` (`lib/env-schema.ts`; giá trị rỗng hoặc lạ → `off`, không bao giờ làm hỏng khởi động). `api` là đường SDK ở trên. `cli` dùng máy đọc trên Windows của VIETPC (`scripts/ai-worker/`, runbook `docs/operations/ai-worker.md`) chạy Claude Code CLI bằng ghế Team/Enterprise của chủ.

- **Kênh:** thư mục spool (`AI_SPOOL_DIR` = `/data/ai-spool`, bind mount riêng ngoài `uploads`, không sao lưu). Không route HTTP mới (cổng 3001 được `tailscale serve` đưa ra tailnet), không secret, không bảng hàng đợi. Máy đọc chỉ có quyền NTFS trên spool, không có mật khẩu DB hay phiên ERP.
- **Việc:** tên `<kind>-<rowId>-<claimedAtMs>`; trạng thái nằm ở dòng gốc. Xếp việc (`invoice-pdf-cli-queue.ts`): `queue/.tmp-<job>` → giành quyền (`claimExtraction`, +1 lượt) → rename; bù khi hỏng. PDF > 10 trang (đếm bằng `pdf-lib`) bị từ chối trước khi trừ lượt. Máy đọc publish `done/.tmp-<job>` → `done/<job>` rồi mới xóa `queue/<job>`.
- **Nhận kết quả:** chỉ trong server action do chủ gọi (`syncInvoiceAiJobs`, trang tự gọi 5 giây khi còn việc), dưới `pg_try_advisory_xact_lock`, mỗi việc ghi bằng compare-and-set theo đúng mốc giành quyền. Phân lớp (`lib/ai-spool/cli-result.ts`) chỉ dựa vào trường có cấu trúc của JSON CLI và `cli-signals.json` dùng chung với máy đọc (test parity): `ok` → `extracted` (qua zod); `infra` (401/403/429, nhóm lỗi, hoặc thoát lỗi không JSON mà `claude auth status` hỏng) → hoàn lượt (`ai_refund`); `doc_failure` / `unknown` → ghi lỗi, lượt đã trừ. Audit: `extract` (xếp việc, kèm số lượt trước/sau), `ai_refund`, `ai_result` (lớp, sha256 của kết quả).
- **Việc còn sống** (= còn `queue/<job>` hoặc `done/<job>`): không bị gọi là kẹt, không bị giành lại (cả ở `api`); "Bỏ" rút `queue/<job>` trước, còn kết quả ở `done/` thì chờ nhận. Kẹt chỉ khi không còn việc và quá 10 phút.
- **Máy đọc:** Task Scheduler mỗi phút, không chạy chồng; nhịp tim `status.json` 30 giây (app coi là chết sau 7 phút, lệch giờ tối đa 2 phút); `claude.exe` ghim phiên bản, gọi không qua shell với `--tools Read --safe-mode --restricted --strict-mcp-config --permission-mode dontAsk --max-turns 8 --max-budget-usd 1 --no-session-persistence` và `blockReadsOutsideWorkingDirectories`; môi trường con lấy từ danh sách cho phép (không bao giờ có `ANTHROPIC_API_KEY`). Lỗi hạ tầng tạm dừng hàng đợi 30 phút, gấp đôi, tối đa 5 giờ; hết tạm dừng thì chạy một lệnh thử không kèm tài liệu.
- **Phần dùng chung:** `lib/ai-spool/queue-job.ts` (xếp việc `.tmp` → giành quyền → audit → rename, có hoàn lượt) và `lib/ai-spool/ingest-loop.ts` (dọn `.tmp` cũ, khóa theo loại việc, đọc `result.json` có giới hạn, bỏ ký tự NUL) dùng cho cả hóa đơn và Hộp tệp AI.

### Hộp tệp AI (`/hop-tep-ai`, 2026-12-01)

Module mới `hop-tep-ai` (trục `open`, mức `read` / `create`; migration `20261201120000_hop_tep_ai` thêm bảng `ai_inbox_files` và đặt module ở `development`). Nhân viên có `create` tải tệp lên (PDF, JPG, PNG, XLSX ≤ 20 MB; chống trùng theo từng người tải bằng unique một phần `(uploaderId, fileSha256) WHERE status <> 'discarded'`); Excel chỉ được lưu, không mở lúc tải. Mọi thao tác dính tới AI (cho đọc, xác nhận, đọc chi tiết, lưu hồ sơ, nhận kết quả) chỉ dành cho `AI_OWNER_USER_ID`, và chỉ ở chế độ `cli`.

- **Trạng thái:** `uploaded → reading → proposed` (giai đoạn `classify`) rồi `proposed → extracting → extracted` (giai đoạn `extract`, phase 5–7) hoặc `handed_off`; `discarded` ở mọi bước. Hai đường quay lại, chỉ chủ: "Đọc lại" (`delivery-reread.ts`, `extracted → extracting`, chỉ phiếu giao hàng chưa ghi sổ) xóa `extraction` cùng lúc giành quyền, giữ `confirmed`, chép kết quả cũ vào audit trong cùng transaction và trả lại nếu xếp việc hỏng; "Mở lại" (`inbox-reopen.ts`, `handed_off` với `handoff` đúng bằng `{kind: "summary_only"}` và `extraction` NULL `→ proposed`) xóa bàn giao và lựa chọn đã xác nhận, đưa về giai đoạn `classify` với 0 lượt. Mọi lần đổi là compare-and-set theo `readStartedAt`; `readAttempts` tối đa 3, đặt lại khi sang `extract` và khi đọc lại; `proposal` / `extraction` chỉ ghi khi còn NULL. CHECK theo dòng: `proposed` cần `proposal`, `extracted` cần `extraction`, `handed_off` cần `handoffKind` và `confirmedAt`, `discarded` cần `discardedAt`.
- **Phân loại** (`classify-queue.ts`, `sonnet`): PDF cắt còn 5 trang đầu bằng `pdf-lib`, ảnh gửi nguyên. Prompt (`classify-prompt.ts`) chỉ gửi dự án đang hoạt động và chủ thể; gợi ý và ghi chú của người tải nằm trong khối trích dẫn gắn nhãn dữ liệu. Kết quả qua zod (`classify-schema.ts`, mọi chuỗi có giới hạn) rồi `proposal-resolve.ts`: id ngoài ứng viên bị loại và ghi lại; dự án luôn là câu hỏi trừ khi gợi ý của người tải trùng lựa chọn của AI và người tải xem được dự án; NCC khớp MST rồi tên, đội theo `resolveContractor`; chủ thể lấy theo dự án, chỉ cảnh báo khi khác.
- **Xác nhận và bàn giao:** thẻ của chủ, không có xác nhận nhanh. Mọi bàn giao đi qua `withInboxHandoff` (`handoff-tx.ts`): khóa dòng `FOR UPDATE`, kiểm trạng thái và `handoff IS NULL`, lệnh ghi đầu là `handed_off`, transaction 60 giây dưới `withUserContext(chủ)`, lỗi sau lần ghi đầu thì audit bù `commit_failed`. Hóa đơn: `saveInvoicePdf` (không đổi, chống trùng theo nội dung) ngoài khung, khung nối `handoff.invoicePdfId`, rồi xếp việc đọc chỉ khi PDF còn `pending`. Loại khác: `summary_only`; "Lưu vào hồ sơ dự án" (`handoff-record.ts`) tạo `ProjectContract` loại `other` trong transaction, rồi gắn tệp bằng `saveContractScan` dưới khóa dòng (thử lại được, nhận lại bản scan đã gắn cùng tên và cỡ). `stored-file.ts` là helper duy nhất dựng `File` từ tệp đã lưu (`lstat` qua `store.statPlain`, cỡ, chữ ký đầu tệp). Đọc chi tiết (`detail-read.ts`) có sổ đăng ký `DETAIL_READERS` (phiếu giao hàng, biên bản nghiệm thu, dự toán, báo giá NCC).
- **Excel theo mẫu import:** chỉ khi chủ bấm "Nhận diện mẫu" (`excel-detect.ts`), không bao giờ lúc tải lên. `zip-guard.ts` giải nén thật từng mục với trần bằng kích thước khai báo (≤ 50 MB, ≤ 500 mục, tỉ lệ nén ≤ 100, local header khớp central directory, không dữ liệu ẩn, không ZIP64, có `xl/workbook.xml`) trước khi SheetJS chạm vào tệp — tệp khai gian kích thước bị dừng ngay; rồi `excel-signature.ts` đọc một lần 61 dòng đầu mỗi sheet (`sheetRows`) để so chữ ký của 7 adapter một tệp. Bàn giao kiểm zip lại trước `previewImport`, khung bàn giao 330 giây (dài hơn transaction 300 giây của bước xem trước). Mẫu cố định công trình bắt chủ tick xác nhận công trình; tệp Excel không lưu được vào hồ sơ dự án. Khớp → đề xuất `import_excel` không tốn lượt AI; chủ xác nhận mẫu (mẫu cố định công trình chặn dự án khác) và `handoff-import.ts` gọi `previewImport` với byte gốc BÊN TRONG `withInboxHandoff` (một run cho hai lần xác nhận song song; run của lần bàn giao hỏng bị xóa), `handoff = {importRunId}`, mở `/admin/import/<runId>`. Không khớp → AI đọc bản tóm tắt CSV (`excel-to-csv.ts`, 10 sheet × 60 dòng × 30 cột, 200 KB), kết quả chỉ là `price_quote` / `other` / `unreadable`.
- **Hợp đồng:** sau khi chủ chọn dự án, `contract-rank.ts` xếp hạng hồ sơ của dự án (đối tác đã xác nhận / tên in, số hợp đồng trong tên hồ sơ, ngày ký); `handoff-contract.ts` chọn hồ sơ có sẵn hoặc tạo mới (`contractSchema` + `contractFields(tx, …)`, không lấy giá trị tiền từ AI) trong `withInboxHandoff` (`contract_scan`, `handoff = {contractId, projectId}`), rồi `inbox-scan-attach.ts` gắn bản scan dưới khóa dòng, thử lại được, dùng chung với "Lưu vào hồ sơ dự án".
- **Phiếu giao hàng:** xác nhận cần dự án và một NCC trong danh mục (mặc định cho mọi phiếu của tệp), rồi đọc chi tiết (`extract/delivery-extract-*.ts`, `opus`, PDF ≤ 10 trang hoặc ảnh; mọi giá trị chép như in dạng chuỗi có giới hạn, ≤ 100 dòng mỗi phiếu và mỗi lần ghi). Prompt v3 trả `{slipsSeen, slips[1..20], warnings}`: mỗi phiếu có vị trí trong ảnh, số, ngày, NCC và công trình in, dòng, tổng, thuế, và `unsure[]` nêu ô đọc chưa chắc. Schema nhận cả kết quả v2 (một phiếu ở gốc) đã lưu; `delivery-slip-set.ts` (thuần, dùng chung cho trang và server) đưa cả hai về một danh sách phiếu: ngày chưa chắc để trống; số phiếu thấy khác số phiếu chép, nhiều NCC / công trình in khác nhau dùng chung một lựa chọn, hoặc phiếu in đúng tên một NCC khác trong danh mục (`targetsWarning`, trang và server cùng gọi) thì phải tick. Trang duyệt (trạng thái thuần ở `delivery-slip-state.ts`, `delivery-photo-edits.ts` (chọn vật tư một lần cho mọi dòng cùng tên in và cùng NCC trong ảnh, đổi NCC nhiều phiếu), `delivery-slip-dates.ts`, `delivery-review-submit.ts`; "Tải lại danh mục" gọi `reloadDeliveryReview` thay vì tải lại trang để không mất bản đang sửa; trang giữ dấu của lần đọc `readTokenOf(readStartedAt)` và gửi kèm khi ghi, tải lại danh mục, đọc lại, "chỉ giữ tóm tắt" — tệp đã đọc lại thì từ chối, lúc ghi kiểm lại dưới khóa dòng) có một thẻ mỗi phiếu với NCC, công trình, ngày, thuế riêng và nút bỏ qua. Mỗi phiếu dựng bản nháp thuần (`delivery-draft.ts`: số kiểu Việt Nam, ô tiền nghiêm ngặt, gợi ý vật tư khi tên trùng gần đúng đúng một vật tư — trang duyệt chỉ điền sẵn khi NCC có báo giá cho vật tư đó hoặc không có báo giá cho vật tư tên gần giống (`delivery-item-suggest.ts`) —, cảnh báo số học và SL dễ lệch 1000 lần; ĐVT in khác ĐVT danh mục — sau khi coi các cách viết tương đương là một — chặn tới khi người duyệt tick đã đổi số; MST in khác MST của NCC cũng phải tick); bản đang sửa chỉ ở trình duyệt. Module `vat-tu-ncc` phải đã mở. `delivery-commit.ts` ghi mọi phiếu của tệp trong một `withInboxHandoff` (`deliveries`); mỗi phiếu đọc được phải nằm trong danh sách ghi, giữ lại hoặc bỏ qua, thiếu thì từ chối: khóa mọi NCC theo thứ tự id → công trình còn, NCC còn → `assertPeriodOpen` (không có đường admin) → vật tư còn (ĐVT theo danh mục) → tính lại cảnh báo trùng so với dấu đã tick → mọi dòng của tệp theo thứ tự ngày, rồi tới các dòng Thuế HĐ, để kỳ tháng tự tạo đi từ tháng cũ tới tháng mới; mỗi dòng qua `createDeliveryLineInTx` (`lib/vat-tu-ncc/delivery-lines-tx.ts`, tách từ `createDelivery`, dùng chung với nhập tay: sổ công nợ, báo giá tự tạo). Ghi chú dòng "Hộp tệp AI #id · phiếu số" (phiếu không số: "phiếu thứ n trong ảnh"). `handoff = {supplierId, projectId, date, slips[], held[], skipped[]}`: `held` là phiếu giữ lại vì trùng kèm dữ liệu đã duyệt; gốc là phiếu đầu tiên đã ghi, cho link `/vat-tu-ncc/<NCC>/ngay?projectId=`; mỗi phần tử `slips` có NCC, công trình, ngày, số phiếu, `deliveryIds`, `vatTransactionId`, `numberDoubted`, `statement`. Bàn giao cũ (một phiếu ở gốc) vẫn đọc được qua `recordedSlipsOf` (`delivery-recorded-slips.ts`). Trang của tệp đã chuyển đọc tình trạng sống từ sổ (`delivery-ledger-state.ts`), không tin bàn giao; lý do một dòng chưa vào công nợ lấy từ chính `monthsToCreate` của bước tự tạo kỳ, nên lời khuyên xóa kỳ sau chỉ hiện khi làm vậy có tác dụng.
- **Trùng phiếu giao hàng:** `delivery-duplicate-match.ts` là hàm thuần dùng chung cho trang và server; `delivery-duplicates.ts` nạp dữ liệu (mọi bàn giao `deliveries`, kể cả của tệp đã bỏ, nối với dòng sổ còn sống). Mỗi cảnh báo có khóa mang số thứ tự phiếu nên dấu tick của phiếu này không che phiếu khác: `slip:` phiếu đã ghi ở tệp khác (cùng NCC và cùng số, hoặc số không rõ mà trùng nội dung), `pair:` hai phiếu trong ảnh, `row:` dòng nhập tay / import trùng hệt, `sum:` dòng nhập tay / import đúng bằng tổng của các phiếu (`delivery-summed-rows.ts`, thuần; phiếu ở ảnh khác được kèm vào dòng sổ qua `LedgerRowForMatch.others`, lấy từ cùng nguồn phiếu với báo sớm và chỉ nạp khi sổ có dòng nhập tay ở đúng chỗ; thẻ phiếu báo sớm bằng `summedRows`, tính cả dòng bằng đúng phiếu một chuyến, và khi ô còn trống thì tạm so theo tên in và ngày AI đọc, còn phép kiểm lúc ghi chỉ dùng ô đã điền), `vat:` Thuế HĐ cùng tháng trong sổ, `vatpair:` hai phiếu trong ảnh cùng ghi một khoản thuế, `near:` dòng cùng NCC × ngày × vật tư chỉ để xem (không phải tick). Bảng kê (`delivery-statement.ts`: dòng ở nhiều ngày, hoặc liệt kê trọn từ hai phiếu khác) được so theo nội dung dù số phiếu khác. Chưa bắt được: bảng kê một ngày ghi trước, phiếu lẻ của nó tới sau ở từng ảnh riêng. Báo sớm giữa các tệp là phần riêng, chỉ để xem: `delivery-cross-file-match.ts` (thuần) so kết quả đọc với kết quả đọc, `delivery-cross-file.ts` nạp tệp chờ duyệt và 300 tệp đã ghi gần nhất (phiếu đã ghi còn dòng trong sổ, phiếu bị bỏ qua lúc ghi); kết quả ra câu "Có thể trùng" ở danh sách của chủ và ghi chú trên thẻ phiếu (`crossFileHints`), không tham gia phép kiểm lúc ghi.
- **Rà soát trùng** (`/hop-tep-ai/ra-soat-trung`, 2026-12-25; migration `20261225180000_hop_tep_ai_slip_duplicate_decisions`, chỉ thêm: bảng `ai_slip_duplicate_decisions`, cột `checkedAt` / `checkedById`): `delivery-slip-pool.ts` nạp mọi phiếu (chờ duyệt, đã ghi, giữ lại, bỏ qua); `delivery-duplicate-groups.ts` (thuần) gom thành từng tờ, hai mức. *Chắc chắn* (`delivery-certain-copy.ts`: cùng NCC, số giống hệt và AI không nghi ngờ, cùng các cặp ngày × số lượng, không bên nào là bảng kê) cũng là điều kiện để lúc ghi server giữ phiếu lại (`held`) thay vì ghi lần hai; mọi trường hợp khác là *cần xem*. Quyết định lưu theo cặp phiếu kèm dấu lần đọc của hai tệp (`same`, `listed` = phiếu lẻ nằm trong bảng kê, `different`), nên đọc lại tệp thì hết hiệu lực. `delivery-slip-relation.ts` nhận ra một cặp (cùng tờ, hay phiếu lẻ nằm trong bảng kê; phiếu đã duyệt thì so theo số đã duyệt, không theo số AI đọc). `delivery-duplicate-resolve.ts` gộp các quyết định thành từng tờ: bản nào vào sổ trước là bản được giữ, một phiếu chỉ được bỏ khi bản khác của nó đang nằm trong sổ, và mỗi dòng còn trong sổ của bảng kê chỉ tính cho một phiếu lẻ. Phiếu giống một phiếu lẻ đã tính vào bảng kê thì được hỏi có phải bản chụp lại của phiếu lẻ đó không (`listedCopy`; giống nhiều phiếu lẻ thì hỏi từng phiếu), không được so với dòng đã tính. `duplicate-review-apply.ts` chạy hai bước. Một transaction cho cả nhóm: khóa dòng các tệp theo id → khóa NCC → tính lại nhóm và so dấu với lúc mở trang (khác thì từ chối) → lưu / thu hồi quyết định → gỡ bản thừa (`delivery-delete-tx.ts`, dùng chung với xóa phiếu ngày; kỳ đã ký hoặc dòng đã chuyển NCC / công trình thì cả bước không đổi gì). Rồi mỗi phiếu giữ lại phải vào sổ được ghi trong một transaction riêng (`duplicate-slip-ledger.ts`, qua cùng bộ ghi `delivery-slip-writer.ts` và cùng phép kiểm trùng); không ghi được thì phiếu vẫn giữ lại và vẫn chờ xét. Sau đó `duplicate-review-close.ts` tự đóng các tệp chờ mà mọi phiếu đã có bản khác trong sổ. Không bao giờ gỡ dòng nhập tay hay import. Dấu «Đã kiểm tra và duyệt» (`photo-check.ts`) không phải trạng thái mới và không khóa sổ; mức của ảnh tính lại mỗi lần mở trang. Server action ở `duplicate-review-service.ts` (P0, finance; module `hop-tep-ai` + chủ AI).
- **Biên bản nghiệm thu:** xác nhận cần dự án, rồi đọc chi tiết (`extract/acceptance-extract-*.ts`, `opus`, ≤ 100 dòng, mọi giá trị chép như in). `acceptance-draft.ts` (thuần) parse tiền nghiêm ngặt, đưa kết luận về `pass` / `fail` / `partial`, đọc số lỗi, gợi ý hạng mục khi chữ in trùng mã hoặc tên của đúng một hạng mục; đối tác đã xác nhận là đội thì giá trị in là giá trị nội bộ và giá trị CĐT phải gõ; ô trống phải gõ. `acceptance-commit.ts` (cần module `du-an` đã mở) ghi cả biên bản trong `withInboxHandoff` (`acceptances`): mỗi dòng qua `acceptanceSchema` (dự án từ lựa chọn đã xác nhận, ngày có thật) → khóa advisory theo dự án → dự án còn, mọi hạng mục thuộc dự án và còn dùng → tính lại trùng (dự án × nội dung chuẩn hóa × giá trị CĐT ở mọi hạng mục, mọi nguồn) so với dấu đã tick → `tx.projectAcceptance.create({data: acceptanceCreateData(...)})` (`lib/du-an/acceptance-create-data.ts`, dùng chung với `createAcceptance`). Giá trị CĐT đi vào số CĐT ở trang chi tiết hợp đồng (`contract-detail/cdt-source.ts`); SL-DT không đọc bảng nghiệm thu. Không tự tạo hồ sơ; "Lưu vào hồ sơ dự án" (`handoff-record.ts`) nhận cả tệp `acceptances` / `estimates`, tạo hồ sơ loại `acceptance` / `other` và giữ loại bàn giao. Tệp đã đọc chi tiết nào cũng chuyển được thành "chỉ tóm tắt" (`keepExtractedAsSummary`) mà không ghi dòng. Link `/du-an/<id>/nghiem-thu`.
- **Dự toán:** xác nhận cần dự án, rồi đọc chi tiết (`extract/estimate-extract-*.ts`, `opus`, dòng gom theo nhóm in, tách VL / NC / MTC thành dòng riêng có `costKind`, ≤ 300 dòng, cờ `truncated` khi bảng dài hơn). Dự toán bị cắt, PDF quá 10 trang, hoặc lần đọc hết giờ / chạm trần chi phí đều báo `LONG_ESTIMATE_MESSAGE` (chỉ sang workbook import; `DetailReader.tooLongMessage`, `TOO_LONG_REASONS`). Phân loại (`classify-prompt.ts` v2) không coi báo giá của NCC / đội là dự toán. `estimate-draft.ts` (thuần) parse số kiểu Việt Nam, gợi ý hạng mục theo nhóm in rồi theo phần chi phí, mã gợi ý là mã in; KL × ĐG lệch thành tiền in quá mức làm tròn của số in thì chặn tới khi sửa số hoặc xóa thành tiền in. `estimate-commit.ts` (cần module `du-an` đã mở; từ chối dự toán bị cắt) ghi cả dự toán trong `withInboxHandoff` (`estimates`): mỗi dòng qua `estimateSchema` (dự án từ lựa chọn đã xác nhận) → khóa advisory theo dự án → dự án còn, mọi hạng mục thuộc dự án → tính lại dưới khóa: dấu "thêm, không thay thế" khi dự án đã có dòng, và dấu tick cho từng cặp (hạng mục, mã) lặp trong lô hoặc trùng dòng đang có (Định mức, Dự toán điều chỉnh, Cân đối VT nối theo khóa đó); thiếu thì rollback và trả lại để tick → `tx.projectEstimate.create({data: estimateCreateData(...)})` (`lib/du-an/estimate-create-data.ts`, dùng chung với `createEstimate`; thành tiền = KL × ĐG bằng Decimal). Không sửa hay thay dòng có sẵn. Link `/du-an/<id>/du-toan`.
- **Báo giá NCC** (`price_quote`, 2026-12-03): phân loại v3 nhận báo giá của nhà cung cấp vật tư (báo giá của đội vẫn là `other`), kể cả từ bản tóm tắt CSV của Excel không khớp mẫu. Xác nhận cần một NCC trong danh mục và (từ bản so báo giá ↔ thực nhập) công trình đặt hàng. Đọc chi tiết (`extract/price-quote-extract-*.ts`, `opus`, ≤ 300 dòng, mọi giá trị chép như in) nhận cả Excel: `DetailReader.readsExcel` chỉ bật cho báo giá, `queueDetailRead` kiểm zip rồi gửi CSV của cả workbook (`workbookBufferToDetailCsv`, 10 sheet × 320 dòng × 40 cột, 400 KB — hơi trên trần 300 dòng của kết quả để bảng dài hơn có cảnh báo; prompt bảo AI dừng ở dòng 300 và báo). CSV dựng từ các ô thật của sheet, không duyệt theo `!ref` khai trong tệp (một tệp vài KB khai A1:XFD10000 từng làm `sheet_to_json` chạy hàng chục giây); bị cắt chỉ khi có ô có chữ ngoài trần, và được ghi một lần vào audit `ai_read_request` lúc xếp việc (`excelTruncated`) để trang duyệt không đọc lại workbook. `price-quote-draft.ts` (thuần) chọn kiểu số của tài liệu, tính giá trước VAT sau chiết khấu = giá in × (1 − CK%) ÷ (1 + VAT%) (VAT do chủ chọn; giá chưa gồm VAT thì chỉ trừ CK) bằng số nguyên lớn, làm tròn nửa lên tới đồng; vật tư giống tên (`normVtName`) đúng một cái cùng ĐVT (`unitKey` dùng chung với phiếu giao hàng) thì chọn sẵn, có vật tư giống tên khác thì để trống kèm gợi ý, không có thì mặc định tạo mới; vật tư có sẵn khác ĐVT in phải tick đã đổi giá (`unitMismatch`, kiểm cả ở server). `price-quote-commit.ts` (cần `vat-tu-ncc` đã mở; tạo vật tư mới thì thêm `master-data` đã mở và chủ là admin đang hoạt động) ghi trong `withInboxHandoff` (`price_quotes`, migration `20261203120000_hop_tep_ai_price_quotes` nới CHECK `handoffKind`): khóa NCC → NCC, vật tư còn, ĐVT → tính lại báo giá cùng NCC × vật tư × ngày hiệu lực (`price-quote-duplicates.ts`, tick `quote:<id>`; có trường hợp mới thì rollback và trả danh sách mới) → vật tư mới (`itemSchema`, mã `VTBG-0001`… tính trong transaction, trùng mã thì báo thử lại) → từng dòng `supplier_price_quotes` qua `priceQuoteSchema`, ghi chú "Hộp tệp AI #id: tên in — giá in, CK, VAT" lấy từ kết quả đọc đã lưu → chứng từ báo giá `supplier_quote_documents` của cặp NCC × công trình (`inboxFileId` duy nhất) và một `supplier_quote_lines` mỗi dòng đã ghi (`quote-document-lines.ts`: `lineIndex`, vật tư, `priceQuoteId`, tên / ĐVT in, số lượng in đọc như trang duyệt, không đọc được → NULL). `handoff = {supplierId, projectId, effectiveFrom, documentId, quoteIds, lineIndexes, createdItemIds}` (bàn giao cũ không có `projectId`, `documentId`, `lineIndexes`), link `/vat-tu-ncc/<NCC>/bao-gia`.
- **Sổ ngân hàng — đối chiếu chi NCC** (`bank_ledger` → `bank_reconciliation`, 2026-12-07; mã ở `lib/hop-tep-ai/bank-reconcile/`): không dùng AI. "Nhận diện mẫu" kiểm `inspectBankLedgerHead` (`bank-ledger-layout.ts`) trước các mẫu import: mã chữ chọn một lần cho cả tệp theo ký tự chỉ TCVN3 mới có (`lib/text/tcvn3.ts`), loại sổ theo tiêu đề ("Sổ tiền gửi Ngân hàng" → `bank_all`, "Sổ chi tiết TK…" và "Sổ chi tiết tài khoản" → `account_detail`; cột theo bí danh: Tài khoản / TK đối ứng, Thu / PS nợ, Chi / PS có, cột tùy chọn Ông bà = người nhận). Sổ phủ mọi tài khoản ngân hàng (`wholeBook`): `bank_all` và "Sổ chi tiết tài khoản" không ghi số tài khoản. `bank_ledger` chỉ sinh từ chữ ký: không có trong enum gửi AI (`AI_DOC_TYPES`), `classifyDocument` từ chối cả tệp giống sổ kế toán mà thiếu cột, `confirmItem` từ chối xác nhận thành loại khác. "Mở bảng đối chiếu" (`handoff-bank-ledger.ts`) đọc cả tệp ngoài transaction (vùng sheet ≤ 20.000 dòng × 40 cột kiểm trước khi duyệt ô), kiểm tổng phát sinh khai báo và số dư (đầu kỳ + Thu − Chi = cuối kỳ, số dư từng ngày liền mạch), rồi trong `withInboxHandoff` ghi `extraction` = chỉ các dòng TK 331 (chi ≤ 2.000 dòng kèm người nhận và mã đối tượng sau TK 331; hoàn tiền / bút toán đảo ≤ 500 dòng; JSON ≤ 2 MB, `bankLedgerExtractionSchema` có trần mọi chuỗi) và các số kiểm tra; after-image của audit bị giới hạn nên dòng tiền không vào `audit_logs`. "Đọc lại tệp" thay bản đọc khi `BANK_LEDGER_PARSER_VERSION` đổi (audit `reread`); bỏ tệp đặt `extraction` về NULL. Báo cáo không lưu: `reconcile-data.ts` dựng lại mỗi lần mở từ bản đọc + sổ công nợ vật tư `thanh_toan` (kỳ của tệp ± 40 ngày) + trang Chi tiền Dự án + quy tắc, qua bộ khớp thuần tất định `reconcile-match.ts` (1:1 cùng công trình 0 → 3 → 10 ngày, rồi khác công trình ± 3 ngày khi số tiền lẻ hoặc "cùng họ"; N:1 trần 16 và 1:N trần 12 trong `reconcile-combo-passes.ts`; Chi tiền Dự án; còn lại "Chưa ghi nhận" hoặc "Sau ngày dữ liệu ERP" theo ngày cắt = khoản thanh toán vật tư mới nhất ≤ hôm nay), mỗi dòng ERP dùng một lần; chiều ngược với sổ `wholeBook`. Quy tắc diễn giải ở `bank_description_rules` + `bank_description_rule_projects` (migration `20261207120000_hop_tep_ai_bank_reconciliation`, cũng nới CHECK `handoffKind`): có thứ tự, quy tắc đầu tiên khớp thắng; `rule-service.ts` bắt xem trước trên mọi tệp đang mở và kiểm mã sha256 lúc lưu, ghi quy tắc và từng dòng dự án trong một transaction (audit khóa ghép `ruleId:projectId`), đổi chỗ đánh số lại vị trí, xóa mềm. Gán người nhận → NCC / "không phải NCC" ở `bank_payee_mappings` (migration `20261209100000_hop_tep_ai_bank_payee_mappings`, chỉ thêm; CHECK theo kết quả, unique một phần trên gán còn sống): chủ lưu qua `mapping-service.ts` dưới advisory lock `hop-tep-ai:bank-mappings`, lưu lại là `update` tại chỗ, xóa mềm, audit tự động; chỉ gán đã lưu có hiệu lực. Bảng `bank_object_code_mappings` (mã đối tượng → công trình) của cùng migration không còn được đọc hay ghi từ 2026-12-16 — một mã NCC trả cho nhiều công trình — và được giữ nguyên để bản cũ còn chạy được khi lùi phiên bản. Khu gán có hai bảng: nội dung → công trình (`content-groups.ts`: UNC gom theo quy tắc đã lưu, cụm đề xuất ở `content-phrase-seeds.ts`, rồi phần nội dung tự rút từ diễn giải, bỏ trống khi chỉ còn chữ chung như "vật tư", "đợt 2"; mỗi UNC ở đúng một nhóm hoặc phần đếm "tự xếp ngoài phạm vi"; lưu thành quy tắc diễn giải, nhiều quy tắc một lần, cùng đường xem trước + mã sha256) và mã đối tượng → NCC (`code-supplier-rows.ts`: mã của một NCC chọn một lần cho mọi cách viết người nhận, mã dùng chung chọn theo từng người nhận; lưu bằng gán người nhận). Ô gán chỉ điền sẵn, không tick sẵn: NCC theo độ khớp tên (`name-similarity.ts`: trùng tên → cùng tập token sau mở viết tắt và bỏ phần pháp lý → điểm có trọng số IDF, cụm ngành nghề / địa danh phổ biến nhẹ đi), hoặc theo cách viết khác của cùng công ty dưới cùng mã (`sameCompanyName`: cùng tập token lõi, không lệch dấu); mã có từ hai công ty trở lên luôn chọn theo từng người nhận. `reconcile-context.ts` nạp quy tắc, dự án, ngày cắt, lát ERP, gán và mốc chuyển đổi (`getMaterialCutoverDate`) cho báo cáo và xem trước quy tắc (xem trước nạp phần chung một lần cho mọi tệp). `payable-scope.ts` quyết phạm vi và công trình: quy tắc ngoài phạm vi → người nhận "không phải NCC" → điện nước (trừ khi đã gán NCC) → công trình theo quy tắc diễn giải, không theo mã đối tượng. Bộ khớp thử dòng sổ của NCC đã gán trước ở mỗi bước, không có thì khớp như cũ kèm cờ "khớp dòng của NCC khác"; không gán gì thì kết quả y hệt trước. View tách UNC chưa khớp có ngày ≤ mốc chuyển đổi thành mục "Trước mốc chuyển đổi" chỉ xem (trạng thái bộ khớp không đổi), chiều ngược chia trước / sau mốc. Server action ở `bank-reconcile-actions.ts` (module `hop-tep-ai` mức `read` + chủ AI, P1); không bao giờ ghi sổ công nợ hay Chi tiền Dự án. Trang: nhánh của `/hop-tep-ai/[itemId]` (`bank-reconcile/`), mục dựng bằng `reconcile-view.ts` (thuần, dùng chung với bản Excel).
- **Sổ ngân hàng — ghi thanh toán NCC theo lô** (2026-12-15; `lib/hop-tep-ai/bank-reconcile/bank-payment-*.ts`): chủ AI ghi UNC "Chưa ghi nhận" / "Sau ngày dữ liệu ERP" (sau mốc chuyển đổi, người nhận đã gán NCC) thành dòng `thanh_toan` chưa duyệt ở sổ công nợ vật tư, tối đa 25 dòng một lô. Khóa UNC không phụ thuộc tệp (`bank-payment-key.ts`: ngày | số tiền | băm diễn giải + người nhận + mã | thứ tự trong các dòng giống hệt) nên cùng UNC ở tệp khác không ghi lại được. Migration `20261214170943_hop_tep_ai_bank_payment_batches` (chỉ thêm): `bank_payment_batches` (người ghi, tệp nguồn, người tải, băm tệp, ghi phụ đã gây ra — kỳ tháng tạo mới, dòng lấy hàng của phiếu chờ, kỳ đông cứng lại —, hoàn tác) và `bank_payment_links` (khóa UNC ↔ dòng sổ, ảnh chụp lúc ghi, `releaseReason`; unique một phần trên liên kết còn sống). Bộ khớp coi UNC có liên kết sống mà dòng sổ còn y ảnh chụp là "Đã ghi sổ" (`bank_link`, "lô #N"); dòng bị sửa / gán đổi → `linkIssue`, không dùng liên kết; dòng bị xóa → liên kết được nhả lúc ghi lô sau, UNC ghi lại được. Ngày dữ liệu ERP bỏ qua dòng có liên kết. Kế hoạch ghi (`bank-payment-plan.ts`, phần thuần `bank-payment-plan-pure.ts`) dựng ngoài transaction từ đối chiếu hiện tại: lý do chặn theo dòng (đợt thanh toán mở / đã đóng cùng cặp, cùng NCC cùng số tiền ±10 ngày, NCC khác cùng công trình ±3 ngày, hoàn tiền / bút toán đảo trong tệp ±35 ngày, trước mốc, …), cảnh báo phải xác nhận, danh sách kỳ đã ký phải ghi đè (mọi kỳ đã ký của cặp từ ngày ghi trở đi), mã băm sha256. `bank-payment-write-service.ts`: so lại mã / xác nhận / ghi đè (đúng tập) rồi trong một `$transaction` (60 s): `lockSuppliers` → kiểm lại dưới khóa → nhả liên kết chết → lô → `LedgerService.create` từng dòng (instance ghi đè cho kỳ đã ký) → liên kết → `refreezeSignedPeriodsFrom` mỗi cặp có ghi đè; lỗi giữa chừng quay lui cả lô kèm dòng audit bù `write_rolled_back`; P2002 trên liên kết → "UNC vừa được ghi ở lô khác". Hoàn tác theo số lô (kể cả khi tệp nguồn đã bỏ): `FOR UPDATE` dòng lô → khóa NCC → dựng lại kế hoạch hoàn tác trong transaction → xóa mềm (hoặc chỉ nhả liên kết khi dòng đã bị xóa) → đông cứng lại; kỳ tháng và phiếu chờ lô đã tạo được giữ. Server action `bank-payment-actions.ts` (P0, finance): `requireReleasedModuleRequest("hop-tep-ai")` → `requireAiOwner` → `cong-no-vt` đã phát hành. UI: cột "Ghi" và bản xem trước trên báo cáo (`bank-payment-select.tsx`, `bank-payment-preview.tsx`), danh sách lô ở báo cáo và `/hop-tep-ai` (`bank-payment-batches.tsx`). Đo trên bản sao dev copy: lô 25 dòng giữ khóa NCC ~0,8 s.
- **Nhập tay lặp lại khoản ghi từ sổ ngân hàng** (2026-12-16): luật thuần `lib/cong-no-vt/bank-payment-repeat.ts` (cùng NCC ở mọi công trình, TT hoặc HĐ bằng nhau, ±10 ngày, chỉ so với dòng sổ có `bank_payment_links` còn sống) dùng chung cho cờ "nghi trùng" của báo cáo đối chiếu và cho `assertNoBankRepeat` (`bank-payment-repeat-guard.ts`) ở mọi đường ghi tay của `material-ledger-service.ts`: ghi mới, sửa một ô (lưới tạo dòng rỗng rồi sửa từng ô), cập nhật cả dòng, sửa tổng của admin, dán nhiều dòng. Chạy dưới khóa NCC và trước mọi lệnh ghi (audit tự động không quay lui theo transaction). Từ chối bằng `code: "bank_repeat"` kèm `bankLedgerIds`; mỗi lần chỉ gồm các khoản nêu trong câu hỏi (tối đa 10); client hỏi bằng hộp thoại mặc định "Không lưu" (`components/ledger-grid/bank-repeat-confirm.ts`, `use-bank-repeat-dialog.tsx`) rồi gửi lại `confirmedBankLedgerIds` cộng dồn; phần còn lại hay khoản ngân hàng xuất hiện thêm giữa chừng thì hỏi tiếp. Sửa chính dòng ngân hàng (kể cả dời ngày, đổi NCC) và dòng đã trùng từ trước không bị hỏi. Đóng đợt thanh toán không qua kiểm này.
- **Hiển thị:** nhân viên chỉ thấy tên tệp, thời gian, trạng thái của tệp mình; chủ thấy đề xuất, trích dẫn (chữ thường), ghi chú trùng nội dung với tệp của người khác, câu báo phiếu giao hàng có ở nhiều tệp, link trang đích lấy từ `handoff`. Route `GET /api/hop-tep-ai/[itemId]/file` (P0): chủ hoặc người tải, người khác 404, audit `view`. Thông báo `hop_tep_ai_upload`: tệp đầu của mỗi đợt tải (cách nhau ≤ 10 phút) báo chủ một lần.
- **Audit:** `ai_read_request` (xếp việc, giai đoạn, lượt trước / sau), `ai_refund`, `ai_result`, `confirm`, `discard`, `view`, `commit_failed`, cùng audit tự động của các lệnh ghi một dòng.

---

## Module Structure: Vận Hành (Operations)

### New Route Hierarchy

Routes reorganized under `/van-hanh` prefix:

```
/van-hanh
  /cong-viec           → Task management (moved from /cong-viec)
  /phieu-phoi-hop      → Coordination forms (moved from /phieu-phoi-hop)
  /hieu-suat           → Performance dashboard (new, placeholder; impl in Plan C)
```

**Migration:** Old routes (`/cong-viec`, `/phieu-phoi-hop`) issue 307 redirects to new paths during cutover window, later flipped to 308 (permanent).

### Sidebar Integration

Sidebar is a server component that filters navigation items per `canAccess` checks. "Vận hành" appears as a single top-level group with 3 sub-items, removing the previous split between "Cộng tác" entries.

## Data Models

### ModulePermission

```prisma
model ModulePermission {
  userId    String
  moduleKey String  // e.g., "du-an", "task", "cong-no-vt"
  level     String  // CHECK constraint: level IN ('read', 'comment', 'edit', ...)
  grantedAt DateTime
  grantedBy String?
  
  @@id([userId, moduleKey])
  @@index([userId])
}
```

**Postgres CHECK Constraint:** Validates that level is a valid string literal per module config.

### ProjectPermission

```prisma
model ProjectPermission {
  userId    String
  projectId Int
  level     String  // CHECK constraint: level IN ('read', 'comment', 'edit')
  grantedAt DateTime
  grantedBy String?
  
  @@id([userId, projectId])
  @@index([userId])
  @@index([projectId])
}
```

Used only for `du-an` module. One row per unique (user, project) pair with explicit level override.

### ProjectGrantAll

```prisma
model ProjectGrantAll {
  userId    String  @id
  level     String  // CHECK constraint: level IN ('read', 'comment', 'edit')
  grantedAt DateTime
  grantedBy String?
}
```

Super-grant for a user across all projects within `du-an` module. One row per user max. Overridden by explicit `ProjectPermission` row if it exists (D3).

## Admin UI

### /admin/permissions/modules

Matrix editor for granting/revoking module access.

- **UI:** Excel-like grid with columns for each module, rows for each user
- **Interaction:** Select cells and bulk-edit level in batched transaction (per D5)
- **Validation:** Dropdown per cell shows valid levels for that module only
- **Scale:** No pagination/virtualization; assumes ≤20 users (D6)

### /admin/permissions/projects

Per-project and super-grant manager for `du-an` module.

- **Left Panel:** List all projects; click to edit
- **Right Panel (Per-Project):** Explicit `ProjectPermission` rows for selected project
- **Right Panel (Super-Grant):** Single row for `ProjectGrantAll`; visual indicator if user has both = exception case
- **D3 Clarity:** UI shows "Override" badge when explicit project row overrides super-grant

## Audit & Logging

**Decision (D2 — Revoke = Delete):** Revoking a permission deletes the row rather than storing `level = "none"`. The permission actions record every grant/revoke with an explicit `writeAuditLog` row (`tableName` such as `module_permissions`). They write through `upsert` / `deleteMany` inside `bypassAudit`, so the automatic audit extension adds no second row.

The extension in `lib/prisma.ts` does cover tables without an `id` column: a single-row `create` / `update` / `delete` on `ModulePermission`, `ProjectPermission`, `ProjectGrantAll`, `RolePermission`, `ModuleAvailability` or `ProjectSettings` gets an automatic `AuditLog` row with `tableName` = the model name and `recordId` = the key values joined with `:` (`lib/audit-record-id.ts`).

## Dependencies & Constraints

- **Extends:** `lib/dept-access.ts` (UserDeptAccess), `lib/acl/role-permissions.ts` (dynamic `Role`/`RolePermission` resolution), `lib/rbac.ts` (`isAdmin` helper)
- **Non-Interfering:** ACL helpers are additive; no replacement of existing systems
- **Route Guards:** All 28 segment routes in `(app)` directory protected via `requireModuleAccess(moduleKey, opts)` from `lib/acl/guards.ts`
- **Type Safety:** Module keys and valid level sets are constants in `lib/acl/modules.ts`; invalid (moduleKey, level) pairs rejected at type-check time

## Performance Considerations

- **Sidebar Query Count:** Server component uses per-request `cache()` to deduplicate access checks; target ≤3 Prisma queries per page load
- **Route Guard Overhead:** Minimal; checks are synchronous after loader fills user/project context
- **Bulk Operations:** Chunked in 100-row batches within transactions to prevent timeout
- **Matrix Editor Debounce:** Client-side request queue per cell to prevent race conditions (max 1 in-flight request per `(userId, moduleKey)`)

## Testing & Validation

### Automated Test Suite (Comprehensive)

**Coverage:** 339 unit/integration tests + 6 E2E specs + security matrix + performance queries + load tests

**Test Layers:**
- **Unit Tests (lib/):** 40+ ACL resolver cases, 32+ golden fixtures (3 roles × 3 axes), payment service, import engine, balance-service
- **Integration Tests:** Real DB with `truncateAll()` cleanup per `*_test` guard
- **E2E Tests (Playwright):** 6 Server-Action workflows + 4 security specs (authz matrix, auth bypass, IDOR, SSE stream)
- **Security Tests:** ACL enforcement matrix + manual checklist (`SECURITY-MANUAL-REVIEW.md`)
- **Performance Tests:** N+1 query counter (0 N+1 found; baseline: dashboard 8, ledgerSummary 1, aggregateMonth 2, taskBoard 9) + load suite (on-demand)
- **CI Pipeline:** GitHub Actions with 3 jobs (unit/integration blocking, e2e blocking, perf informational)

**Key Metrics:**
- **Line Coverage (lib/):** 30.93% (1303/4212 lines) — 60% project threshold deferred (out-of-scope services documented)
- **ACL Test Coverage:** 40/40 resolver + 32/32 golden fixtures PASS
- **Route Guard Audit:** 28/28 segments protected ✓
- **Build & Type Check:** `next build` green, `tsc --noEmit` clean

## Next Steps (Unblocked Plans)

- **Plan B (Task Swimlane):** Builds on `canAccess("van-hanh.cong-viec", task)` + new route structure
- **Plan C (Performance MVP):** Uses `canAccess("van-hanh.hieu-suat", scope)` + role-based axis
- Both can run in parallel after this plan merges; no code conflicts
