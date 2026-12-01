# Debate evidence packet: nhập hóa đơn đầu vào từ PDF bằng AI

Shared input for every debate candidate. Facts below were checked in the repo on 2026-12-01 unless tagged `[UNVERIFIED]`.
The repo is public: never write supplier names, invoice numbers or money amounts into plan files; say `NCC #id`.

## 1. Request and accepted decisions (owner, brainstorm 2026-12-01)

- Owner wants AI in the product to cut manual data entry and to reconcile figures. First slice chosen by the owner: **input invoices (hóa đơn đầu vào) arrive only as PDF** (no XML); AI reads the PDF and fills the project's Sổ hóa đơn.
- Cloud AI is allowed (no contract forbids sending documents). Owner reviews every import personally; review time is not a concern.
- Volume: about 5 external files a month for debt statements; invoice count per month is unknown `[UNVERIFIED]`. Whether PDFs are digital originals (text layer) or scans of paper is unknown `[UNVERIFIED]`.
- Accepted rules:
  - AI reads the document once; its output is stored; every later step (review, commit) works on the stored output and never calls the AI again.
  - AI never writes to the ledger directly. A human confirms before anything is written.
  - Every extracted value must be checkable: per line qty × unit price ≈ amount; Σ lines = "Cộng tiền hàng"; VAT consistent with rate; tiền hàng + VAT = "Tổng thanh toán". A failed check blocks writing until the human fixes it.
  - Supplier is matched by MST (tax code), not by name. Dedupe by seller MST + ký hiệu + số hóa đơn.
- Non-goals for this plan: portal (hoadondientu.gdt.gov.vn) Excel cross-check (next plan), AI mapping of invoice lines to estimate lines (later plan), supplier debt statements, estimates, chatbot, email/Zalo auto-ingest, auto-commit without review, AI-based cleaning of dates/numbers, AI edits to master data.

## 2. Target data model and write path (verified)

- `ProjectInvoiceLine` (`prisma/schema.prisma:764-793`, table `project_invoice_lines`): projectId, supplierId, invoiceNo, invoiceDate (UTC 00:00), invoiceDateText, itemName, unit, itemKey, qty Decimal(18,4)?, unitPrice Decimal(18,2)?, amountVnd Decimal(18,2) (before VAT), vatPct Decimal(5,4)?, vatVnd Decimal(18,2), note, deletedAt, importRunId → ImportRun (SetNull). **No `invoiceSymbol` column and no dedupe constraint today.**
- `ProjectCdtInvoice` (output invoices to the project owner) already has `invoiceSymbol` (`prisma/schema.prisma:580`) and a raw-SQL partial unique `(projectId, invoiceSymbol, invoiceNo) NULLS NOT DISTINCT WHERE deletedAt IS NULL` (`prisma/schema.prisma:592`) — a precedent for the dedupe shape.
- Manual entry today: `lib/du-an/dt-hd-tt/invoice-service.ts` ("use server", "nhập tay"). `createInvoiceLine` (`invoice-service.ts:108`) validates with `invoiceLineSchema` (`lib/du-an/dt-hd-tt/entry-schemas.ts:74`), computes amounts server-side (`resolveInvoiceAmounts`, `entry-schemas.ts:232`), checks ACL `requireReleasedModuleRequest("du-an", {minLevel:"create", scope project})`, then in one transaction: `lockProjectDtHdTt` (`invoice-service.ts:113`), `assertProjectActive`, `assertNoLegacyInvoiceTransactions`, `assertInvoiceCategories`, `assertActiveSupplier`, create, `syncDerivedTransactions` (`invoice-service.ts:120`, regenerates derived `project_transactions` for old tabs). Writes go through the Prisma audit extension (normal path).
- `itemKeyOf(name, unit)` (`lib/du-an/dt-hd-tt/keys.ts:36`) builds the key used by `project_item_aliases`; an invoice line without an `hd` alias shows as "chưa gán" (`invoice-service.ts`, `hasAlias`).
- `lockProjectDtHdTt` (`lib/du-an/dt-hd-tt/project-lock.ts`) is the per-project advisory lock every DT-HĐ-TT write path takes (import commit, rollback, manual entry, alias screen).
- Supplier options for the book: every active supplier; "Không tạo NCC ở đây — NCC mới do quản trị tạo" (`invoice-service.ts:101`). `Supplier.taxCode String?` (`prisma/schema.prisma:240`).
- UI: `app/(app)/du-an/[id]/dt-hd-tt/hoa-don/` — `page.tsx` (40 lines; read needs du-an read, add needs `create`, edit/delete need `edit`), `hoa-don-client.tsx` (191), `hoa-don-add-form.tsx` (104).

## 3. Import engine (verified)

- `lib/import/README.md`: run lifecycle preview → committed → rolled_back; `ImportRun.sourceFile Bytes?`, `reviewJson`, `reviewVersion`, acks; commit in one `$transaction` (300 s); rollback deletes rows by `importRunId` with guards. `/admin/import` UI is admin-scoped (`app/(app)/admin/import/`).
- **Commit re-parses the stored source**: `readSourceFile` then `parseRunSource(adapter, source, run)` (`lib/import/import-engine.ts:82-84`). An adapter that called an LLM inside `parse()` would call it again at commit and could produce rows different from the reviewed ones.
- File dedupe is byte hash only (`lib/import/import-engine.ts:67`): a re-exported or re-scanned copy of the same invoice has a different hash.
- `apply()` writes with `$executeRaw`, bypassing the audit extension "on purpose for historical import" (`lib/import/README.md`, section Audit bypass).
- Bundles accept only `.xlsx` / `.csv` (`lib/import/file-bundle.ts`).
- An existing adapter already writes `project_invoice_lines` from the team workbook: `lib/import/adapters/du-an-dt-hd-tt/` (`apply-import.ts`, `import-plan.ts`) with `du-an-book-rollback.ts` guards.

## 4. File upload and storage precedents (verified)

- `lib/du-an/contract-scan-service.ts` (121 lines): PDF/JPEG/PNG scans for project contracts, max 25 MB (`:17`), magic-byte check via `lib/task/file-signature.ts`, stored with `lib/storage` (`LocalDiskStore` at `UPLOAD_DIR`), metadata row `ProjectContractAttachment` (`prisma/schema.prisma:556`, CHECK on mime and size). Storage errors surface as a fixed message; paths never reach the client. Production container mounts `UPLOAD_DIR` (must be kept on every recreate).
- `next.config.ts:42` server actions `bodySizeLimit: "26mb"`, `proxyClientMaxBodySize: "27mb"`.
- `lib/env.ts` validates env with zod (DATABASE_URL, BETTER_AUTH_*, …). No AI key today. No `@anthropic-ai/sdk` or PDF library in `package.json`; `zod` is `^4.4.3`.
- AGENTS.md: this Next.js (16.2.10) has breaking changes; read `node_modules/next/dist/docs/` before writing framework code.

## 5. Data facts (dev copy `ngoquyen-dev-pg`, read-only query 2026-12-01)

- Active suppliers: 50; with a non-empty taxCode: 28 (so about 44% have no MST yet — the first PDF from such a supplier needs a human to pick the supplier, and saving the MST onto the supplier is a master-data write).
- `project_invoice_lines`: 280 live rows, 1 project, 56 distinct invoice numbers (about 5 lines per invoice), all created 2026-11-17 by the workbook import.
- Production DB is `ngoquyen-bansao-pg` (never touch from dev tools); deploys are Docker images on an office Windows PC; env comes from a prod.env file the owner approves.

## 6. Claude API facts (from the bundled claude-api skill, cached 2026-11-03)

- TypeScript SDK `@anthropic-ai/sdk`; default model `claude-opus-5-5` ($4 / $20 per MTok). Thinking cannot be disabled on Opus 5.5; control depth with `output_config.effort` (default `medium`).
- PDF input: `{type:"document", source:{type:"base64", media_type:"application/pdf", data}}`, before the text block; limit 32 MB per request, 600 pages.
- Structured output: `client.messages.parse({..., output_config:{format: zodOutputFormat(schema)}})` from `@anthropic-ai/sdk/helpers/zod`; `parsed_output` may be null → guard. Citations are incompatible with structured output.
- Check `stop_reason` (`refusal`, `max_tokens`) before reading output. For `claude-opus-5-5` the skill recommends server-side refusal fallbacks (`betas:["server-side-fallback-2026-07-01"]`, `fallbacks:"default"`).
- Typed SDK errors (`Anthropic.RateLimitError`, `APIError`…); SDK retries 429/5xx twice by default.
- Cost per invoice PDF (1–3 pages) is cents; volume is tens per month.

## 7. Vietnamese e-invoice facts (secondary sources, `[UNVERIFIED]` against official text)

- E-invoices (Nghị định 123/2020) carry: seller MST, ký hiệu (e.g. `1C26TAA`, 6–7 chars), số hóa đơn, ngày, line items (tên, ĐVT, SL, đơn giá, thành tiền), thuế suất per line or per invoice (0/5/8/10 %, KCT, KKKNT), Cộng tiền hàng, Tiền thuế, Tổng thanh toán, amount in words. Invoices may be adjustment/replacement invoices (điều chỉnh / thay thế) with negative or reference lines.
- Vietnamese number format uses `.` for thousands and `,` for decimals.

## 8. Open questions to carry (owner)

1. How many input invoices a month, across how many projects?
2. Digital PDFs from the seller, or scans of paper?
3. One PDF may contain several invoices or one invoice may cover several projects — how common?
4. When the MST is new, may the reviewer (project `create` right) attach it to an existing supplier, or only an admin?
