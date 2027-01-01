import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { SERVER_ACTION_RISK_MANIFEST } from "@/test/risk-manifest-server-actions";

const ACTION_MODULES = {
  "app/(app)/thanh-toan/actions.ts": "thanh-toan.ke-hoach",
  "app/(app)/admin/import/import-actions.ts": "admin.import",
  "app/(app)/admin/permissions/actions.ts": "admin.permissions",
  "app/(app)/admin/permissions/modules/availability-actions.ts": "admin.permissions",
  "app/(app)/admin/permissions/roles/actions.ts": "admin.permissions",
  "app/(app)/admin/nguoi-dung/actions.ts": "admin.nguoi-dung",
  "app/(app)/tai-chinh/phai-thu-tra/actions.ts": "tai-chinh",
  "app/(app)/van-hanh/cong-viec/attachments-actions.ts": "van-hanh.cong-viec",
  "app/(app)/van-hanh/cong-viec/comments-actions.ts": "van-hanh.cong-viec",
  "app/(app)/van-hanh/cong-viec/subtasks-actions.ts": "van-hanh.cong-viec",
  "app/(app)/van-hanh/cong-viec/actions.ts": "van-hanh.cong-viec",
  "app/(app)/admin/phong-ban/actions.ts": "admin.phong-ban",
  "app/(app)/thong-bao/actions.ts": "thong-bao",
  "app/(app)/sl-dt/tien-do-nop-tien/actions.ts": "sl-dt",
  "app/(app)/sl-dt/nhap-thang-moi/actions.ts": "sl-dt",
  "app/(app)/van-hanh/phieu-phoi-hop/actions.ts": "van-hanh.phieu-phoi-hop",
  "app/(app)/sl-dt/chi-tieu/actions.ts": "sl-dt",
  "app/(app)/sl-dt/cau-hinh/actions.ts": "sl-dt",
  "app/(app)/sl-dt/danh-muc-lo/actions.ts": "sl-dt",
  "app/(app)/du-an/[id]/hop-dong/[contractId]/scan-actions.ts": "du-an",
} as const;

const API_MODULES = {
  "app/api/notifications/route.ts": "thong-bao",
  "app/api/notifications/stream/route.ts": "thong-bao",
  "app/api/tasks/[id]/attachments/[attId]/route.ts": "van-hanh.cong-viec",
  "app/api/du-an/[id]/hop-dong/[contractId]/scan/[scanId]/route.ts": "du-an",
  "app/api/du-an/[id]/hoa-don-pdf/[pdfId]/route.ts": "du-an",
  "app/api/hop-tep-ai/[itemId]/file/route.ts": "hop-tep-ai",
  "app/api/hop-tep-ai/[itemId]/bank-reconcile-export/route.ts": "hop-tep-ai",
} as const;

const PAYMENT_LAYOUT_MODULES = {
  "app/(app)/thanh-toan/ke-hoach/layout.tsx": "thanh-toan.ke-hoach",
  "app/(app)/thanh-toan/tong-hop/layout.tsx": "thanh-toan.tong-hop",
} as const;

const PROJECT_PAGE_FILES = [
  "app/(app)/du-an/[id]/page.tsx",
  "app/(app)/du-an/[id]/cai-dat/page.tsx",
  "app/(app)/du-an/[id]/cong-no/page.tsx",
  "app/(app)/du-an/[id]/dinh-muc/page.tsx",
  "app/(app)/du-an/[id]/dong-tien-3-ben/page.tsx",
  "app/(app)/du-an/[id]/du-toan/page.tsx",
  "app/(app)/du-an/[id]/du-toan-dieu-chinh/page.tsx",
  "app/(app)/du-an/[id]/giao-dich/page.tsx",
  "app/(app)/du-an/[id]/hop-dong/page.tsx",
  "app/(app)/du-an/[id]/hop-dong/hoa-don-cdt/page.tsx",
  "app/(app)/du-an/[id]/hop-dong/[contractId]/page.tsx",
  "app/(app)/du-an/[id]/nghiem-thu/page.tsx",
  "app/(app)/du-an/[id]/phat-sinh/page.tsx",
  "app/(app)/du-an/[id]/tien-do/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/dt-hd/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/dt-tt/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/hd-tt/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/hoa-don/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/hoa-don/nhap-pdf/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/hoa-don/nhap-pdf/[pdfId]/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/thuc-te-nhap/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/chi-thuc-te/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/anh-xa/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/dau-moi/page.tsx",
  "app/(app)/du-an/[id]/dt-hd-tt/ma-nhom/page.tsx",
] as const;

const LIB_MODULE_PREFIXES = {
  "lib/cong-no-nc/": "cong-no-nc",
  "lib/cong-no-vt/": "cong-no-vt",
  "lib/du-an/": "du-an",
  "lib/hop-tep-ai/": "hop-tep-ai",
  "lib/master-data/": "master-data",
  "lib/tai-chinh/": "tai-chinh",
  "lib/vat-tu-ncc/": "vat-tu-ncc",
} as const;

const EXCLUDED_ACTIONS = ["app/(app)/ho-so/actions.ts"] as const;
const RELEASE_IMPORT =
  /from\s+["']@\/lib\/acl(?:\/module-availability|\/released-module-request)?["'];/;

function source(path: string): string {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

function trackedLibServerActions(): string[] {
  return execFileSync("git", ["ls-files", "--", "lib/**/*.ts"], {
    cwd: process.cwd(),
    encoding: "utf8",
  })
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((path) => /^\s*["']use server["'];/.test(source(path)))
    .filter((path) => /export\s+async\s+function\s+/.test(source(path)));
}

function moduleForLibAction(path: string): string | undefined {
  const match = Object.entries(LIB_MODULE_PREFIXES).find(([prefix]) => path.startsWith(prefix));
  return match?.[1];
}

function exportedAsyncSegments(content: string): string[] {
  const matches = [...content.matchAll(/export\s+async\s+function\s+[A-Za-z0-9_]+/g)];
  return matches.map((match, index) =>
    content.slice(match.index, matches[index + 1]?.index ?? content.length));
}

describe("module release entrypoint contract", () => {
  it("maps every risk-manifest action except the out-of-catalog profile action", () => {
    const manifestPaths = SERVER_ACTION_RISK_MANIFEST.map(({ path }) => path).sort();
    const mappedPaths = [...Object.keys(ACTION_MODULES), ...EXCLUDED_ACTIONS].sort();

    expect(mappedPaths).toEqual(manifestPaths);
    expect(EXCLUDED_ACTIONS).toEqual(["app/(app)/ho-so/actions.ts"]);
  });

  it.each(Object.entries({ ...ACTION_MODULES, ...API_MODULES }))(
    "%s guards every exported async entrypoint with %s",
    (path, moduleKey) => {
      const content = source(path);
      const exportedEntrypoints = content.match(/export\s+async\s+function\s+/g) ?? [];
      const releaseGuards = content.match(
        new RegExp(
          "await\\s+(?:assertModuleReleased|requireReleasedModuleRequest)\\(",
          "g",
        ),
      ) ?? [];

      expect(content).toMatch(RELEASE_IMPORT);
      expect(content).toContain(`"${moduleKey}"`);
      expect(exportedEntrypoints.length).toBeGreaterThan(0);
      expect(releaseGuards).toHaveLength(exportedEntrypoints.length);
    },
  );

  it.each(Object.entries(PAYMENT_LAYOUT_MODULES))(
    "%s requires page access for %s",
    (path, moduleKey) => {
      const content = source(path);

      expect(content).toContain('import { requireModuleAccess } from "@/lib/acl/guards";');
      expect(content).toContain(`await requireModuleAccess("${moduleKey}", {`);
    },
  );

  it("discovers and rollout-guards every tracked lib server action", () => {
    const files = trackedLibServerActions();

    expect(files.length).toBeGreaterThan(0);
    for (const path of files) {
      const moduleKey = moduleForLibAction(path);
      expect(moduleKey, `Missing module mapping for ${path}`).toBeTruthy();
      const escapedKey = moduleKey!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const directGuard = new RegExp(
        `await\\s+(?:assertModuleReleased|requireReleasedModuleRequest)\\(\\s*["']${escapedKey}["']`,
      );
      const sharedGuard = new RegExp(
        `await\\s+requireRoleModuleAccess\\([^;]*["']${escapedKey}["']`,
        "s",
      );

      for (const segment of exportedAsyncSegments(source(path))) {
        const functionName = segment.match(/function\s+([A-Za-z0-9_]+)/)?.[1];
        const directMatch = segment.match(directGuard);
        expect(
          directMatch !== null || sharedGuard.test(segment),
          `Missing rollout guard in ${path}: ${functionName}`,
        ).toBe(true);
        // ID-based mutations may first load the target solely to derive its
        // immutable authorization scope before the rollout guard is invoked.
      }
    }
  });

  it("keeps cross-module query helpers outside the server-action trust boundary", () => {
    expect(source("lib/cong-no-vt/balance-report-service.ts")).not.toMatch(
      /^\s*["']use server["'];/,
    );
    expect(source("lib/master-data/project-query.ts")).not.toMatch(
      /^\s*["']use server["'];/,
    );
    // Nguồn số của màn chi tiết hợp đồng: hàm nội bộ của page / loader, không phải server action.
    for (const path of [
      "lib/du-an/contract-detail/ledger-source.ts",
      "lib/du-an/contract-detail/cdt-source.ts",
      "lib/du-an/contract-detail/contract-detail-loader.ts",
      // Sổ Công nợ vật tư theo công trình (tab Công Nợ NCC, Giao Dịch): cùng ranh giới.
      "lib/du-an/project-ledger/project-ledger-source.ts",
      "lib/du-an/project-ledger/supplier-balances.ts",
      "lib/du-an/project-ledger/project-ledger-loader.ts",
      "lib/du-an/project-ledger/transactions-source.ts",
      "lib/du-an/project-ledger/dashboard-cards.ts",
      // Nhập hóa đơn từ PDF: gọi AI, kho tệp, truy vấn, ghi sổ — chỉ server action trong
      // invoice-pdf-service.ts được lộ ra client (mỗi hàm có guard riêng).
      "lib/du-an/dt-hd-tt/invoice-pdf/extract-invoice.ts",
      "lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-store.ts",
      "lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-queries.ts",
      "lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-commit.ts",
      "lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-review-model.ts",
      "lib/du-an/dt-hd-tt/invoice-pdf/ai-config.ts",
      "lib/du-an/dt-hd-tt/invoice-pdf/ai-messages.ts",
      // Máy đọc Claude Code CLI: xếp việc, nhận kết quả, hoàn lượt — chỉ gọi từ server action có guard.
      "lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-cli-queue.ts",
      "lib/du-an/dt-hd-tt/invoice-line-data.ts",
      "lib/ai-spool/ai-read-mode.ts",
      "lib/ai-spool/cli-result.ts",
      "lib/ai-spool/cli-signals.ts",
      "lib/ai-spool/ingest-lock.ts",
      "lib/ai-spool/pdf-pages.ts",
      "lib/ai-spool/spool-paths.ts",
      "lib/ai-spool/spool-store.ts",
      "lib/ai-spool/worker-status.ts",
      "lib/ai-spool/queue-job.ts",
      "lib/ai-spool/ingest-loop.ts",
      // Hộp tệp AI: chỉ server action trong inbox-service.ts được lộ ra client (mỗi hàm một guard).
      "lib/du-an/contract-fields.ts",
      "lib/hop-tep-ai/inbox-types.ts",
      "lib/hop-tep-ai/inbox-action-support.ts",
      "lib/hop-tep-ai/inbox-upload.ts",
      "lib/hop-tep-ai/inbox-store.ts",
      "lib/hop-tep-ai/inbox-ingest.ts",
      "lib/hop-tep-ai/inbox-confirm.ts",
      "lib/hop-tep-ai/inbox-notify.ts",
      "lib/hop-tep-ai/inbox-queries.ts",
      "lib/hop-tep-ai/candidates.ts",
      "lib/hop-tep-ai/classify-schema.ts",
      "lib/hop-tep-ai/classify-prompt.ts",
      "lib/hop-tep-ai/classify-queue.ts",
      "lib/hop-tep-ai/proposal-resolve.ts",
      "lib/hop-tep-ai/detail-read.ts",
      "lib/hop-tep-ai/stored-file.ts",
      "lib/hop-tep-ai/handoff-tx.ts",
      "lib/hop-tep-ai/handoff-invoice.ts",
      "lib/hop-tep-ai/handoff-record.ts",
      // Excel theo mẫu import: nhận diện, kiểm zip, tóm tắt CSV, bàn giao sang màn import.
      "lib/hop-tep-ai/zip-guard.ts",
      "lib/hop-tep-ai/excel-signature.ts",
      "lib/hop-tep-ai/excel-to-csv.ts",
      "lib/hop-tep-ai/excel-proposal.ts",
      "lib/hop-tep-ai/excel-detect.ts",
      "lib/hop-tep-ai/handoff-import.ts",
      // Bản scan hợp đồng: xếp hạng hồ sơ, bàn giao, gắn tệp (dùng chung với "Lưu vào hồ sơ dự án").
      "lib/hop-tep-ai/contract-rank.ts",
      "lib/hop-tep-ai/handoff-contract.ts",
      "lib/hop-tep-ai/inbox-scan-attach.ts",
      // Phiếu giao hàng: đọc chi tiết, bản nháp, kiểm trùng, ghi cả phiếu; phần ghi dòng dùng chung với nhập tay.
      "lib/vat-tu-ncc/delivery-lines-tx.ts",
      "lib/hop-tep-ai/extract/delivery-extract-schema.ts",
      "lib/hop-tep-ai/extract/delivery-extract-prompt.ts",
      "lib/hop-tep-ai/delivery-draft.ts",
      "lib/hop-tep-ai/delivery-slip-set.ts",
      "lib/hop-tep-ai/delivery-slip-number.ts",
      "lib/hop-tep-ai/delivery-recorded-slips.ts",
      "lib/hop-tep-ai/delivery-statement.ts",
      "lib/hop-tep-ai/delivery-duplicate-match.ts",
      "lib/hop-tep-ai/delivery-duplicates.ts",
      "lib/hop-tep-ai/delivery-commit-schema.ts",
      "lib/hop-tep-ai/delivery-commit-checks.ts",
      "lib/hop-tep-ai/delivery-commit.ts",
      "lib/hop-tep-ai/delivery-slip-state.ts",
      "lib/hop-tep-ai/delivery-review-submit.ts",
      "lib/hop-tep-ai/delivery-review-data.ts",
      "lib/hop-tep-ai/delivery-ledger-state.ts",
      // Biên bản nghiệm thu: phần dựng dòng dùng chung với nhập tay.
      "lib/du-an/acceptance-create-data.ts",
      "lib/hop-tep-ai/extract/acceptance-extract-schema.ts",
      "lib/hop-tep-ai/extract/acceptance-extract-prompt.ts",
      "lib/hop-tep-ai/acceptance-draft.ts",
      "lib/hop-tep-ai/acceptance-commit.ts",
      "lib/hop-tep-ai/acceptance-review-data.ts",
      // Dự toán: phần dựng dòng dùng chung với nhập tay.
      "lib/du-an/estimate-create-data.ts",
      "lib/hop-tep-ai/extract/estimate-extract-schema.ts",
      "lib/hop-tep-ai/extract/estimate-extract-prompt.ts",
      "lib/hop-tep-ai/estimate-draft.ts",
      "lib/hop-tep-ai/estimate-commit.ts",
      "lib/hop-tep-ai/estimate-review-data.ts",
      // Đối chiếu chi NCC từ sổ ngân hàng: chỉ server action trong bank-reconcile-actions.ts được lộ ra client.
      "lib/text/tcvn3.ts",
      "lib/hop-tep-ai/bank-reconcile/bank-reconcile-types.ts",
      "lib/hop-tep-ai/bank-reconcile/bank-ledger-layout.ts",
      "lib/hop-tep-ai/bank-reconcile/bank-ledger-parse.ts",
      "lib/hop-tep-ai/bank-reconcile/scope-classify.ts",
      "lib/hop-tep-ai/bank-reconcile/description-rules.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-types.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-work.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-match.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-combo-passes.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-hints.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-explain.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-report-types.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-erp-source.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-data.ts",
      "lib/hop-tep-ai/bank-reconcile/handoff-bank-ledger.ts",
      "lib/hop-tep-ai/bank-reconcile/rule-service.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-view.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-view-party.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-view-totals.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-export-sheets.ts",
      "lib/hop-tep-ai/bank-reconcile/payee-normalize.ts",
      "lib/hop-tep-ai/bank-reconcile/payable-scope.ts",
      "lib/hop-tep-ai/bank-reconcile/mapping-service.ts",
      "lib/hop-tep-ai/bank-reconcile/reconcile-context.ts",
      "lib/hop-tep-ai/bank-reconcile/bank-payment-key.ts",
      "lib/hop-tep-ai/bank-reconcile/bank-payment-link-check.ts",
      "lib/hop-tep-ai/bank-reconcile/bank-payment-links.ts",
      // Ghi từ sổ ngân hàng: chỉ server action trong bank-payment-actions.ts được lộ ra client.
      "lib/hop-tep-ai/bank-reconcile/bank-payment-plan-pure.ts",
      "lib/hop-tep-ai/bank-reconcile/bank-payment-plan.ts",
      "lib/hop-tep-ai/bank-reconcile/bank-payment-write-service.ts",
      "lib/hop-tep-ai/bank-reconcile/bank-payment-batch-list.ts",
      "lib/cong-no-vt/material-ledger-paths.ts",
      // Hóa đơn NCC: chỉ server action trong supplier-invoice-actions.ts được lộ ra client.
      "lib/cong-no-vt/material-ledger-write-helpers.ts",
      "lib/cong-no-vt/supplier-invoice-form-state.ts",
      "lib/cong-no-vt/supplier-invoice-rules.ts",
      "lib/cong-no-vt/supplier-invoice-taxes.ts",
      "lib/cong-no-vt/supplier-invoice-writer.ts",
    ]) {
      expect(source(path), path).not.toMatch(/^\s*["']use server["'];/);
    }
    expect(source("lib/cong-no-vt/material-detail-report-service.ts")).toContain(
      'requireReleasedModuleRequest("cong-no-vt")',
    );
    expect(source("lib/cong-no-nc/balance-report-service.ts")).toContain(
      'requireReleasedModuleRequest("cong-no-nc")',
    );
    expect(source("lib/master-data/project-service.ts")).toContain(
      'requireReleasedModuleRequest("master-data")',
    );
    for (const path of [
      "lib/du-an/dashboard-service.ts",
      "app/(app)/du-an/[id]/layout.tsx",
      "app/(app)/du-an/[id]/du-toan/page.tsx",
      "app/(app)/du-an/[id]/tien-do/page.tsx",
      "app/(app)/du-an/[id]/phat-sinh/page.tsx",
      "app/(app)/du-an/[id]/nghiem-thu/page.tsx",
      "app/(app)/du-an/[id]/giao-dich/page.tsx",
    ]) {
      expect(source(path), path).toContain("queryProjectById(projectId)");
    }
  });

  it.each(PROJECT_PAGE_FILES)("%s checks project scope before loading business data", (path) => {
    const content = source(path);
    const guard = 'await requireModuleAccess("du-an", {';
    const projectScope = 'scope: { kind: "project", projectId }';

    expect(content).toContain(guard);
    expect(content).toContain(projectScope);
    expect(content.indexOf(guard)).toBeLessThan(content.indexOf(projectScope));
    expect(content.indexOf(projectScope)).toBeLessThan(content.indexOf("await ", content.indexOf(projectScope) + projectScope.length));
  });
});
