import type { RiskManifestRecord } from "./risk-manifest-types";
import { action, defined } from "./risk-manifest-server-actions";

/**
 * `lib/` modules that declare `"use server"`: Next.js exposes every export as a callable server action, so they
 * carry the same manifest contract as `app/` actions. Every export also passes `requireReleasedModuleRequest` for
 * its module (pinned by test/unit/module-release-entrypoints.test.ts).
 *
 * Tiering follows docs/operations/risk-register.md: P0 when the module bulk-writes or bulk-deletes ledger rows
 * (the bulk-import criterion) or closes, signs, or reopens a supplier reconciliation period (the approval
 * criterion). Single-record entry and reports behind module access are P1, like the SL-DT and task actions.
 */
export const LIB_SERVER_ACTION_RISK_MANIFEST: readonly RiskManifestRecord[] = [
  // Công nợ nhân công
  action("lib-labor-ledger", "lib/cong-no-nc/labor-ledger-service.ts", "P0", "finance", defined("cong-no-nc module access by level (read, create, edit) including bulk upserts; administrator-only admin patch")),
  action("lib-labor-balance-report", "lib/cong-no-nc/balance-report-service.ts", "P1", "finance", defined("cong-no-nc module read access")),
  // Công nợ vật tư
  action("lib-material-ledger", "lib/cong-no-vt/material-ledger-service.ts", "P0", "finance", defined("cong-no-vt module access by level (read, create, edit) including bulk upserts; administrator-only single-row create, patch, and delete")),
  action("lib-material-ledger-actions", "lib/cong-no-vt/material-ledger-actions.ts", "P0", "finance", defined("cong-no-vt module access by level, then the material ledger service's own checks")),
  action("lib-supplier-invoice-actions", "lib/cong-no-vt/supplier-invoice-actions.ts", "P0", "finance", defined("cong-no-vt module access by level (read for the entry defaults, create, edit); writes one supplier invoice row at a time through LedgerService under the supplier lock, after the server lists every point the user must confirm; administrator-only override of signed periods, which are refrozen")),
  action("lib-material-detail-report", "lib/cong-no-vt/material-detail-report-service.ts", "P1", "finance", defined("cong-no-vt module read access")),
  action("lib-project-debt-summary", "lib/cong-no-vt/project-debt-summary-service.ts", "P1", "finance", defined("cong-no-vt module read access")),
  // Dự án
  action("lib-du-an-acceptance", "lib/du-an/acceptance-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project; administrator-only admin patch")),
  action("lib-du-an-can-doi", "lib/du-an/can-doi-service.ts", "P1", "operations", defined("du-an module access by level scoped to the requested project")),
  action("lib-du-an-cashflow", "lib/du-an/cashflow-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project; administrator-only admin patch")),
  action("lib-du-an-cdt-invoice", "lib/du-an/cdt-invoice-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project")),
  action("lib-du-an-change-order", "lib/du-an/change-order-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project; administrator-only admin patch")),
  action("lib-du-an-contract", "lib/du-an/contract-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project")),
  action("lib-du-an-dashboard", "lib/du-an/dashboard-service.ts", "P1", "operations", defined("du-an module read access scoped to the requested project")),
  action("lib-du-an-estimate", "lib/du-an/estimate-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project; administrator-only admin patch")),
  action("lib-du-an-material-group", "lib/du-an/material-group-service.ts", "P1", "operations", defined("du-an module access by level scoped to the requested project")),
  action("lib-du-an-norm", "lib/du-an/norm-service.ts", "P1", "operations", defined("du-an module read access scoped to the requested project")),
  action("lib-du-an-schedule", "lib/du-an/schedule-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project; administrator-only admin patch")),
  action("lib-du-an-settings", "lib/du-an/settings-service.ts", "P1", "operations", defined("du-an module access by level scoped to the requested project")),
  action("lib-du-an-transaction", "lib/du-an/transaction-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project; administrator-only admin patch")),
  action("lib-du-an-txn-cluster", "lib/du-an/txn-cluster-service.ts", "P1", "operations", defined("du-an module access by level scoped to the requested project")),
  // Dự án — Đối chiếu DT-HĐ-TT
  action("lib-dt-hd-tt-alias", "lib/du-an/dt-hd-tt/alias-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project")),
  action("lib-dt-hd-tt-counterparty", "lib/du-an/dt-hd-tt/counterparty-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project")),
  action("lib-dt-hd-tt-group-code", "lib/du-an/dt-hd-tt/group-code-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project")),
  action("lib-dt-hd-tt-invoice", "lib/du-an/dt-hd-tt/invoice-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project")),
  action("lib-dt-hd-tt-invoice-pdf", "lib/du-an/dt-hd-tt/invoice-pdf-service.ts", "P1", "operations", defined("du-an module access by level scoped to the PDF row's project: read to list, review and sync, create to upload, read with AI, commit and discard, edit to undo a committed invoice")),
  action("lib-dt-hd-tt-payment", "lib/du-an/dt-hd-tt/payment-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project")),
  action("lib-dt-hd-tt-receipt", "lib/du-an/dt-hd-tt/receipt-service.ts", "P1", "operations", defined("du-an module access by level scoped to the record's project")),
  action("lib-dt-hd-tt-report", "lib/du-an/dt-hd-tt/report-service.ts", "P1", "operations", defined("du-an module read access scoped to the requested project")),
  // Danh mục
  action("lib-master-contractor", "lib/master-data/contractor-service.ts", "P1", "administration", defined("master-data module read access; administrator-only writes")),
  action("lib-master-entity", "lib/master-data/entity-service.ts", "P1", "administration", defined("master-data module read access; administrator-only writes")),
  action("lib-master-item", "lib/master-data/item-service.ts", "P1", "administration", defined("master-data module read access; administrator-only writes")),
  action("lib-master-project", "lib/master-data/project-service.ts", "P1", "administration", defined("master-data module read access; administrator-only writes")),
  action("lib-master-quick-create", "lib/master-data/quick-create-actions.ts", "P1", "administration", defined("master-data module access; administrator-only quick create")),
  action("lib-master-supplier", "lib/master-data/supplier-service.ts", "P1", "administration", defined("master-data module read access; administrator-only writes")),
  // Hộp tệp AI
  action("lib-hop-tep-ai-inbox", "lib/hop-tep-ai/inbox-service.ts", "P1", "operations", defined("hop-tep-ai module create access to upload and read access to list; every AI read, confirm, hand-off, reopen and sync also requires the AI owner (AI_OWNER_USER_ID, an active administrator); recording supplier price quotes also requires the vat-tu-ncc module released with create access, and creating catalog items from a quote requires the master-data module released and the owner to be an active administrator; an uploader may discard only their own file")),
  action("lib-hop-tep-ai-duplicate-review", "lib/hop-tep-ai/duplicate-review-service.ts", "P0", "finance", defined("hop-tep-ai module read access and the AI owner (AI_OWNER_USER_ID, an active administrator) for every action; a verdict applies only to a group the server rebuilds under file and supplier locks and that still matches the fingerprint the page showed; it can soft-delete the delivery rows, debt entries and VAT entry of an extra copy recorded from the AI file box, never rows entered by hand, and can record a held slip through the same checks as a normal hand-off (vat-tu-ncc released, plus cong-no-vt for VAT); signed periods are always refused; marking a photo as checked writes no ledger row")),
  action("lib-hop-tep-ai-bank-reconcile", "lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions.ts", "P1", "operations", defined("hop-tep-ai module read access and the AI owner (AI_OWNER_USER_ID, an active administrator) for every action; writes only bank description rules and bank payee mappings (owner-kept, soft delete, audited), and the AI file box's own read and hand-off of a bank ledger, never supplier ledger rows or project cash payments")),
  action("lib-hop-tep-ai-bank-payment", "lib/hop-tep-ai/bank-reconcile/bank-payment-actions.ts", "P0", "finance", defined("hop-tep-ai module read access and the AI owner (AI_OWNER_USER_ID, an active administrator) for every action, plus the cong-no-vt module released; writes supplier payment rows (thanh_toan) to the material ledger in batches of at most 25 through LedgerService, only for bank transfers dated after the material cutover, after a server-recomputed preview token and exact acknowledgement lists; overrides signed periods only for the server-computed period list and refreezes them; undo soft-deletes the batch's ledger rows by batch id")),
  // Tài chính
  action("lib-finance-journal", "lib/tai-chinh/journal-service.ts", "P0", "finance", defined("tai-chinh module read access; administrator-only writes, bulk upserts, bulk deletes, and auto-labelling")),
  action("lib-finance-pr-adjustment", "lib/tai-chinh/pr-adjustment-service.ts", "P0", "finance", defined("tai-chinh module read access; administrator-only writes, including bulk delete of imported adjustments")),
  action("lib-finance-state-obligation", "lib/tai-chinh/state-obligation-service.ts", "P0", "finance", defined("tai-chinh module read access; administrator-only bulk upserts and deletes")),
  action("lib-finance-state-obligation-matrix", "lib/tai-chinh/state-obligation-matrix.ts", "P0", "finance", defined("tai-chinh module read access; administrator-only matrix save")),
  action("lib-finance-state-obligation-report", "lib/tai-chinh/state-obligation-report.ts", "P1", "finance", defined("tai-chinh module read access")),
  action("lib-finance-cash-account", "lib/tai-chinh/cash-account-service.ts", "P1", "finance", defined("tai-chinh module read access; administrator-only writes")),
  action("lib-finance-expense-category", "lib/tai-chinh/expense-category-service.ts", "P1", "finance", defined("tai-chinh module read access; administrator-only writes")),
  action("lib-finance-expense-classification", "lib/tai-chinh/expense-classification-service.ts", "P1", "finance", defined("tai-chinh module read access")),
  action("lib-finance-liquidity", "lib/tai-chinh/liquidity-service.ts", "P1", "finance", defined("tai-chinh module read access")),
  action("lib-finance-loan", "lib/tai-chinh/loan-service.ts", "P1", "finance", defined("tai-chinh module read access; administrator-only writes and loan payments")),
  // Vật tư NCC
  action("lib-supplier-period-close", "lib/vat-tu-ncc/period-close-service.ts", "P0", "finance", defined("vat-tu-ncc module read access to preview, edit access to commit a period close")),
  action("lib-supplier-period-close-actions", "lib/vat-tu-ncc/period-close-actions.ts", "P0", "finance", defined("vat-tu-ncc module read access to preview, edit access to commit a period close")),
  action("lib-supplier-reconciliation-derive", "lib/vat-tu-ncc/reconciliation-derive-service.ts", "P0", "finance", defined("vat-tu-ncc module read access to view, edit access to sign, administrator-only unsign")),
  action("lib-supplier-reconciliation-actions", "lib/vat-tu-ncc/reconciliation-actions.ts", "P0", "finance", defined("vat-tu-ncc module create or edit access, then the reconciliation services' own checks, including administrator-only unsign")),
  action("lib-supplier-reconciliation", "lib/vat-tu-ncc/reconciliation-service.ts", "P1", "finance", defined("vat-tu-ncc module access by level (read, create, edit)")),
  action("lib-supplier-period-recon-check", "lib/vat-tu-ncc/period-recon-check-service.ts", "P1", "finance", defined("administrator-only vat-tu-ncc consistency check")),
  action("lib-supplier-delivery", "lib/vat-tu-ncc/delivery-service.ts", "P1", "operations", defined("vat-tu-ncc module access by level (read, create, edit); administrator-only locked-period override")),
  action("lib-supplier-delivery-actions", "lib/vat-tu-ncc/delivery-actions.ts", "P1", "operations", defined("vat-tu-ncc module create or edit access, then the delivery service's own checks; read access to preview and edit access to fill missing slip prices from supplier quotes")),
  action("lib-supplier-price-quote", "lib/vat-tu-ncc/price-quote-service.ts", "P1", "operations", defined("vat-tu-ncc module access by level (read, create, edit)")),
  action("lib-supplier-quote-vs-delivery", "lib/vat-tu-ncc/quote-vs-delivery-service.ts", "P1", "operations", defined("vat-tu-ncc module read access")),
  action("lib-supplier-quote-document-date", "lib/vat-tu-ncc/quote-document-date-actions.ts", "P1", "operations", defined("vat-tu-ncc module read access to preview, edit access to move a supplier quote document and its linked price quotes to a new date")),
  action("lib-supplier-project-overview", "lib/vat-tu-ncc/project-overview-service.ts", "P1", "operations", defined("vat-tu-ncc module read access; debt figures also need cong-no-vt read access")),
];
