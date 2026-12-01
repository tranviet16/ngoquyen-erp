# Code Standards & Conventions

## Table Sorting Contract

- Sortable data columns use one-column, three-state cycling: `default → ascending → descending → default`. The default state must restore the exact source/business order; equal values remain stable and nulls remain last in both directions.
- Compare the semantic value shown to users: Vietnamese-aware text, raw numeric/currency values, timestamps for dates, booleans, and display labels for select/status/foreign-key/computed columns. Do not sort by hidden IDs, codes, or formatted strings when they differ from the displayed meaning.
- Every sort column declares its `kind` (`text`, `number`, `currency`, `date`, `boolean`); `lib/table/semantic-compare.ts` never guesses. A value that does not parse under its kind sorts after valid values (before empties) and logs a development warning, so a wrong accessor shows up instead of producing a plausible wrong order. Date kind accepts `Date`, ISO `yyyy-MM-dd[...]`, `yyyy-MM`, `dd/MM/yyyy[ HH:mm[:ss]]`, `HH:mm dd/MM/yyyy` (`formatDateTime`) and `MM/yyyy`.
- A column that displays a formatted string sorts by its raw value: `sortAccessor` and/or `sortKind` on `DataGridColumn` (Glide cells keep `kind: "text"` for `dd/MM/yyyy`), raw values plus a formatter for HTML tables. `test/unit/data-grid-date-sort-guard.test.ts` fails when a grid field built from `formatDate(`/`isoToDmy(` has neither.
- Server-paginated or capped data must be sorted across the complete authorized result set, with an allowlisted sort key (`Object.hasOwn`, never a plain object lookup), deterministic tie-breaker, matching count/filter predicates, and page reset when sort changes. Never sort only the current page. Text, select and computed keys sort in memory through the shared helper in `lib/table/query-params.ts` (`buildListArgs` / `applyDisplayOrderPage`) so the order matches client tables; number/date keys stay in the database with `nulls: "last"` on nullable columns (`ResourceSpec.nullableSortKeys`).
- Grouped/tree reports use `sortGroupedRows` / `useGroupedSortableRows` with an explicit `groupOrder`. Groups are buckets, never contiguous runs. On number/currency columns, sibling groups move by their total (`groupAggregate: "sum"`, default); non-additive values (ratios, unit prices, quantities in mixed units) either move groups by their smallest/largest member (`groupAggregate: "extreme"`) or keep groups in place, never by a meaningless sum; rows sort inside the innermost group; text/date columns keep groups in place and sort rows inside them; a group-label column (`groupLevel`) orders those groups by name. Groups that follow a paper form or the team workbook stay fixed (`groupOrder: "fixed"`): the SL-DT reports and the hạng mục level of Dự toán, Dự toán điều chỉnh, Cân đối vật tư and Định mức. Subtotals, grand totals, footers and collapse identity stay with their group. Matrix and nested tables sort rows by an explicit leaf metric; dynamic column axes never reorder. Sort the complete nested source before applying any display slice.
- Keyboard "next row" actions in a sorted table (Enter in edit mode, "Lưu và sang dòng kế") follow the on-screen order.
- Native HTML headers use a real `<button>` inside `<th>`, keyboard activation, visible focus, at least a 44px touch target, state icon/label, and accurate `aria-sort`. Preserve horizontal overflow wrappers and table minimum widths on mobile.
- Glide Data Grid `6.0.4-alpha24` does not expose native `aria-sort` through its public header API. Provide the equivalent three-state visual label, tooltip/announcement, and keyboard interaction, but do not claim literal `aria-sort` compliance for Glide-rendered headers.

## Route Guards & Access Control

### Pattern: Module Access Guards

All routes must explicitly declare their module and required access level using the `requireModuleAccess` guard from `lib/acl/guards.ts`.

#### Signature

```typescript
export async function requireModuleAccess(
  moduleKey: string,
  opts: CanAccessOpts
): Promise<{ userId: string; user: User; [scope-fields] }>
```

Where `CanAccessOpts` is a discriminated union requiring explicit scope:

```typescript
type CanAccessOpts = 
  | { scope: "module" }  // Module-level check only
  | { scope: "any" }     // No resource scope (rare)
  | { kind: "dept"; deptId: string }  // Dept-scoped resource
  | { kind: "project"; projectId: number }  // Project-scoped resource
```

#### Usage in layout.tsx (Sidebar & Segment Guards)

Every segment route in `(app)/` directory includes a protected layout.tsx:

```typescript
// app/(app)/van-hanh/cong-viec/layout.tsx
import { requireModuleAccess } from "@/lib/acl/guards";

export default async function VanHanhCongViecLayout({ children }) {
  await requireModuleAccess("van-hanh.cong-viec", { scope: "module" });
  return children;
}
```

**Important:** `CanAccessOpts` requires an **explicit scope**. Do NOT pass `opts = {}` or rely on defaults. Every call must specify one of: `scope: "module"` | `scope: "any"` | resource scope.

#### Usage in Page Components

For data fetching that requires resource scope (e.g., loading a specific project):

```typescript
// app/(app)/du-an/[id]/page.tsx
import { requireModuleAccess } from "@/lib/acl/guards";

export default async function ProjectPage({ params }) {
  const projectId = parseInt(params.id);
  const { userId } = await requireModuleAccess("du-an", {
    kind: "project",
    projectId
  });
  
  // Now safe to load project data
  const project = await db.project.findUnique({ where: { id: projectId } });
}
```

### Fallback to AppRole Defaults

If no `ModulePermission` row exists for a user, the system falls back to `AppRole` defaults defined in `lib/acl/role-defaults.ts`. Do not hardcode role checks; always use `requireModuleAccess` to respect both explicit grants and role defaults.

## Module Keys & Level Constants

### Module Key Registry

Module keys are defined as string constants in `lib/acl/modules.ts`:

```typescript
export const MODULE_KEYS = {
  "du-an": "du-an",
  "van-hanh.cong-viec": "van-hanh.cong-viec",
  "van-hanh.phieu-phoi-hop": "van-hanh.phieu-phoi-hop",
  "cong-no-vt": "cong-no-vt",
  "task": "task",
  // ... etc
} as const;
```

Use the constant, not string literals:

```typescript
// Good
await requireModuleAccess(MODULE_KEYS["du-an"], { kind: "project", projectId });

// Avoid
await requireModuleAccess("du-an", { kind: "project", projectId });
```

### Per-Module Valid Levels

Each module has a set of valid access levels defined in `lib/acl/modules.ts`. Levels are NOT universal; e.g., admin-only modules only support `"admin"`.

```typescript
// In lib/acl/modules.ts
export const MODULE_CONFIG = {
  "du-an": {
    levels: ["read", "comment", "edit"] as const,
    axis: "project",
  },
  "van-hanh.cong-viec": {
    levels: ["read", "comment", "edit"] as const,
    axis: "dept",
  },
  "admin.permissions": {
    levels: ["admin"] as const,
    axis: "admin-only",
  },
};
```

When setting permissions via admin UI or API, only offer dropdowns from the module's valid level set.

## ACL Helper Functions

All access checks route through `lib/acl/effective.ts`, which implements the 2-axis logic:

- `canAccess(userId, moduleKey, opts)` → Returns boolean after 2-axis check
- `getViewableProjectIds(userId)` → Returns `{ kind: "all" | "subset" | "none"; projectIds?: number[] }`
- `getModulePermissionLevel(userId, moduleKey)` → Returns level string or undefined (falls back to AppRole)

### Example: Checking Access Before Query

```typescript
import { canAccess } from "@/lib/acl/effective";

async function fetchProjectData(userId: string, projectId: number) {
  const allowed = await canAccess(userId, "du-an", {
    kind: "project",
    projectId
  });
  
  if (!allowed) {
    throw new Error("Access denied");
  }
  
  return db.project.findUnique({ where: { id: projectId } });
}
```

### Example: Filtering List Results

```typescript
import { getViewableProjectIds } from "@/lib/acl/effective";

async function listProjects(userId: string) {
  const access = await getViewableProjectIds(userId);
  
  if (access.kind === "all") {
    return db.project.findMany(); // No filter needed
  } else if (access.kind === "subset") {
    return db.project.findMany({
      where: { id: { in: access.projectIds } }
    });
  } else {
    return []; // User has no project access
  }
}
```

## Admin-Only Short-Circuit (D1)

Users with `role = "admin"` automatically pass all `canAccess` checks. This eliminates the need for "min 1 admin" logic and prevents admins from locking themselves out. Do not add additional admin role checks downstream of `requireModuleAccess` or `canAccess`.

## Permission Grant/Revoke Pattern (D2)

### Revoke = Delete Row

Revoking a permission deletes the row from `ModulePermission`, `ProjectPermission`, or `ProjectGrantAll`. Do not store a `level = "none"` row.

When implementing revoke actions:

```typescript
// Grant
await bypassAudit(() =>
  db.modulePermission.upsert({
    where: { userId_moduleKey: { userId, moduleKey } },
    update: { level, grantedBy: adminId },
    create: { userId, moduleKey, level, grantedBy: adminId },
  }),
);

// Revoke (delete, then log)
await bypassAudit(() =>
  db.modulePermission.deleteMany({ where: { userId, moduleKey } }),
);
await writeAuditLog({
  tableName: "module_permissions",
  recordId: `${userId}:${moduleKey}`,
  action: "delete",
  before: { level: existing.level },
  userId: adminId,
});
```

**Audit Middleware Note:** the `$extends` audit extension (`lib/prisma.ts`) also audits single-row `create` / `update` / `delete` on tables without an `id` column. Its `recordId` is the key value, or the composite key values joined with `:` in `@@id` order (`lib/audit-record-id.ts`). The permission actions write their own audit row, so they use `upsert` / `deleteMany` inside `bypassAudit`, which the extension does not audit. A single-row `delete` there would add a second row, written outside any transaction.

`bypassAudit` only unlocks `createMany` / `updateMany` / `deleteMany` / `upsert`; single-row `create` / `update` / `delete` are audited even inside it. The automatic audit row is written on a separate connection: it survives a rollback of the caller's interactive transaction, and its before-image is the last committed state. Code that writes its own audit row inside a transaction must therefore write through the bulk forms (see `updateModuleAvailability`). Automatic rows carry the model name as `tableName` (`ModulePermission`); the permission actions' manual rows use the table name (`module_permissions`), so a history query over both must match both names.

## ProjectPermission Override Logic (D3)

For the `du-an` module, `ProjectPermission` rows take precedence over `ProjectGrantAll`. Example scenario:

- User has `ProjectGrantAll(edit)` → can edit all projects
- Admin grants `ProjectPermission(projectId=5, read)` → explicit row
- User now sees projectId=5 as read-only, all others as edit

Resolver implementation in `lib/acl/project-access.ts`:

```typescript
export async function resolveProjectLevel(userId: string, projectId: number) {
  // D3: Explicit row overrides super-grant
  const explicit = await db.projectPermission.findUnique({
    where: { userId_projectId: { userId, projectId } },
  });
  
  if (explicit) {
    return explicit.level;
  }
  
  const superGrant = await db.projectGrantAll.findUnique({
    where: { userId },
  });
  
  return superGrant?.level;
}
```

## Sidebar Rendering

The sidebar is a **server component** that queries `canAccess` per nav item and filters client-side rendering. No client-side ACL filtering; all visibility is server-determined.

Location: `components/sidebar.tsx` (server component)

Do not move ACL checks to client components or rely on CSS `display: none` for security.

## Vận hành Module Structure

### Route Organization

```
/van-hanh                    (moduleKey: "van-hanh")
  /cong-viec                 (moduleKey: "van-hanh.cong-viec")
  /phieu-phoi-hop            (moduleKey: "van-hanh.phieu-phoi-hop")
  /hieu-suat                 (moduleKey: "van-hanh.hieu-suat")
```

Old routes (`/cong-viec`, `/phieu-phoi-hop`) issue 307 redirects during cutover, later 308 after stabilization.

### Audit & Breaking Changes

When accessing task or coordination form URLs from notifications, audit comments, or stored links:

- Check `lib/task/*` and `lib/coordination-form/*` for hard-coded URL strings
- Replace with new `/van-hanh/` prefix
- Add migration script if DB contains legacy URLs in text columns

## Bulk Update Pattern (Permissions Matrix)

When bulk-editing multiple permissions (e.g., in `/admin/permissions/modules` matrix):

```typescript
await db.$transaction(
  permissionUpdates
    .reduce((acc, batch) => [
      ...acc,
      ...batch.slice(0, 100).map(update => 
        update.revoke 
          ? db.modulePermission.deleteMany({ where: { ... } })
          : db.modulePermission.upsert({ ... })
      ),
    ], []),
);
```

Chunk operations in batches of 100 to prevent timeout. Wrap entire batch in a single transaction for atomicity, run it inside `bypassAudit`, and write one `writeAuditLog` row per change afterwards.

## Ghi dữ liệu nghiệp vụ (vật tư, thanh toán, import)

### Khoá rồi mới kiểm

Mọi đường ghi sổ vật tư, phiếu ngày, số dư ban đầu, kỳ đối chiếu, đồng bộ đợt thanh toán và commit import chạy trong một `$transaction` theo đúng thứ tự:
1. Khoá: `lockSuppliers(tx, supplierIds)` (`lib/vat-tu-ncc/period-lock.ts`, `pg_advisory_xact_lock` theo NCC, id tăng dần chống deadlock).
2. Kiểm trên chính `tx`: kỳ đã ký của cặp, mốc chuyển đổi (`assertPeriodOpen` / `assertMaterialTypeWritable`), guard độc quyền hoặc guard hoàn tác.
3. Ghi.

Kiểm trước rồi mới khoá là lỗi check-then-write: một lần ký kỳ hay một import chen vào giữa sẽ lọt qua. Khoá giữ theo NCC (thô hơn phạm vi cặp nhưng đúng); không thêm khoá toàn cục.

Commit import khoá dòng run (`SELECT … FOR UPDATE`) trước, rồi khoá NCC theo `lockScope`, review lại dưới khoá, sau đó mới `apply` (`lib/import/import-engine.ts`).

### Adapter import

- **Fail-fast:** `apply` ném lỗi ngay khi gặp lỗi, không `try/catch` từng dòng bên trong transaction. Transaction Postgres đã hỏng mà vẫn được đánh `committed` là ghi một phần.
- **Có review:** adapter cần duyệt khai báo `review(data, mapping, db, { runId, phase })` → `{ payload, blocking, requiredAcks }`.
  - Pha `preview` được chạy thử ghi; engine sở hữu transaction và luôn rollback, nên adapter không tự mở `$transaction`.
  - Pha `commit` không được ghi gì.
  - Engine từ chối ghi khi còn `blocking`, hoặc còn mã `requiredAcks` chưa được xác nhận. Mã `ack` nên chứa giá trị được xác nhận, để số đổi thì phải xác nhận lại.
- **Một transaction:** mọi dòng của một run ghi trong transaction commit (300 s) và mang `importRunId`. Không tự ghi `import_runs`; trả `ImportSummary.expected` để engine lưu cùng câu đổi trạng thái `committed`.
- Ghi bằng `$executeRaw`, hoặc `updateMany` trong `bypassAudit`. `create` / `update` của Prisma đi qua audit extension, mà extension này ghi bằng kết nối riêng, không rollback theo transaction.
- Hợp đồng đầy đủ: `lib/import/README.md`, `lib/import/adapters/adapter-types.ts`.

### Server action trả `{ ok, … }`

Ở bản production, React Flight chỉ gửi `digest` của lỗi ném ra từ server action, nên thông điệp bị ẩn. Action có lỗi nghiệp vụ mà người dùng cần đọc (khoá kỳ, mốc chuyển đổi, thiếu công trình, lỗi chặn import…) phải **trả** kết quả thay vì ném:

```typescript
export type ActionResult<T extends object = object> = ({ ok: true } & T) | { ok: false; message: string };
```

- Guard module vẫn chạy trong action: `await requireReleasedModuleRequest(moduleKey, …)`, đúng một lần mỗi action.
- Trả nguyên văn lỗi nghiệp vụ đã biết: lớp lỗi riêng (`MaterialScopeError`, `ModuleRequestError`, `ImportError`…), `ZodError`, và `Error` thuần do guard ném (`err.constructor === Error`).
- Lỗi khác (Prisma, hạ tầng) chỉ ghi log ở server; trả một thông điệp chung để không lộ chi tiết nội bộ.
- Client kiểm `result.ok` rồi `toast.error(result.message)`.
- Mẫu: `lib/vat-tu-ncc/delivery-actions.ts`, `app/(app)/admin/import/import-actions.ts`, `patchProjectEntity` (`lib/master-data/project-service.ts`).

## Build & Validation

### Pre-Commit Checks

- **Type Checking:** `npx tsc --noEmit` must pass before commit. Module keys and level enums are type-safe.
- **Linting:** Standard ESLint config; focus on no syntax errors, meaningful variable names, no unused imports.
- **Build:** `next build` must complete without errors
- **Unit Tests:** `npm run test` must pass (339 tests covering lib/ services)

### Automated Test Suite

**Running Tests:**

```bash
# Fast unit tests (no DB required) — ~3s
npm run test

# Integration + security + perf tests (requires test DB) — ~30s
npm run test:integration

# Coverage report (unit tests only)
npm run test:coverage

# E2E tests (requires `next dev` on :3333)
npm run test:e2e

# Load tests (on-demand; requires live server on :3333)
npm run test:load
```

**Test Structure:**
- `lib/**/*.test.ts` — Unit tests for individual services (payment, ACL, import, etc.)
- `test/integration/**/*.test.ts` — Integration tests with real DB
- `test/security/*.test.ts` — Security-focused integration tests (ACL enforcement)
- `test/performance/*.test.ts` — Performance tests (N+1 query counting; load is on-demand)
- `e2e/**/*.spec.ts` — Playwright E2E tests for Server-Action flows
- `e2e/security/**/*.spec.ts` — Security-specific E2E tests (auth bypass, IDOR, SSE)

**Key Test Guidelines:**
- Unit tests must NOT hit the database (use mocks from `test/helpers/`)
- Integration tests use `truncateAll()` from `test/helpers/test-db.ts` to clean test DB after each suite
- On Docker Desktop (Windows), run the throwaway test Postgres with `fsync` off; otherwise `TRUNCATE` of ~70 tables can exceed the 10 s hook timeout and cascade into lock waits/deadlocks across files. Example (credentials from `.env.test`): `docker run -d --name ngoquyen-erp-test-pg -e POSTGRES_USER=... -e POSTGRES_PASSWORD=... -e POSTGRES_DB=ngoquyyen_erp_test -p 5435:5432 --tmpfs /var/lib/postgresql/data:rw postgres:16-alpine -c fsync=off -c synchronous_commit=off -c full_page_writes=off`, then `npx prisma migrate deploy` with `DATABASE_URL` from `.env.test`. On VIETPC, host port 5433 is the production database and 5434 the dev copy, so the test database uses 5435. Never use these flags for a dev or production database.
- ACL tests verify both explicit grants and AppRole fallback paths
- New ACL helper tests in `lib/acl/__tests__/` must maintain 100% pass rate (40+ resolver + 32+ fixture cases)
- Security tests validate authorization matrix + auth bypass + IDOR + SSE isolation
- All service layer changes should add corresponding integration test coverage

## Common Pitfalls

1. **Hardcoding role checks** → Use `requireModuleAccess` instead; it respects both explicit grants and AppRole defaults
2. **Forgetting scope in CanAccessOpts** → Always specify one of the 4 scope variants; do not pass `{}`
3. **Client-side ACL filtering** → All visibility decisions are server-side. CSS `display: none` is not access control
4. **Storing `level = "none"`** → Always delete rows to revoke; fallback to AppRole defaults is automatic
5. **Module key typos** → Use constants from `MODULE_KEYS` instead of string literals
6. **Missing audit logs on permission delete** → Pair every delete with `writeAuditLog` call
7. **Assuming admin has permission** → D1 short-circuit handles it automatically; don't add extra checks

## References

- `lib/acl/guards.ts` — Route guard function `requireModuleAccess`
- `lib/acl/effective.ts` — Access check resolver + helper queries
- `lib/acl/modules.ts` — Module key registry + per-module config
- `lib/acl/module-access.ts` — Module-level axis logic
- `lib/acl/project-access.ts` — Project-level axis logic (du-an)
- `lib/acl/role-defaults.ts` — AppRole fallback defaults
- `system-architecture.md` — Conceptual overview of 2-axis model
