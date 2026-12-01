# Debate candidate #3: "Nhập hóa đơn đầu vào từ PDF bằng AI" (owner-workflow lens)

Date 2026-12-01. Facts re-checked in the repo today; framework details I could not open (`node_modules/next/dist/docs` is hook-blocked) are tagged `[UNVERIFIED]`. No supplier names, invoice numbers or amounts appear here.

## 0. Outcome

The owner opens a project's Sổ hóa đơn, clicks **"Nhập từ PDF"**, and drops one or many PDFs. Each file is stored, read by Claude once, and split into one **draft per invoice** found in it. A review screen shows each draft beside a "Mở PDF" link, with the header (NCC, MST, ký hiệu, số, ngày, công trình), an editable line grid, and a check panel that recomputes on every keystroke. "Ghi vào sổ" writes ordinary `project_invoice_lines` through the same guarded, audited path as manual entry, and stamps each line with the draft it came from. "Hoàn tác" removes those lines again and reopens the draft. Every ledger line shows its source PDF, and every PDF lists its ledger lines.

## 1. Integration choice: (b) a project-level flow with its own draft tables

I rejected (a), an `/admin/import` adapter, for five verified reasons:
1. **Commit re-parses the stored source.** `readSourceFile` → `parseRunSource` (`lib/import/import-engine.ts:82-84`). An LLM inside `parse()` would run again at commit, which breaks the "AI reads once" rule. The only way around it is to feed the engine the AI's JSON as if it were the uploaded file, and that contortion defeats the engine's own file-hash dedupe (`import-engine.ts:67`).
2. **`apply()` bypasses audit.** It writes with `$executeRaw` by design (`lib/import/README.md:69-73`, `import-engine.ts:17-19`). Invoice entry is ongoing operational data rather than a one-shot historical load, so it should leave the same audit trail as manual entry (`lib/prisma.ts:158-172`).
3. **Wrong scope.** `/admin/import` is admin-only, but the book is a per-project screen with `create`/`edit` rights (`app/(app)/du-an/[id]/dt-hd-tt/hoa-don/page.tsx:28-34`).
4. **Wrong formats.** Bundles accept only `.xlsx`/`.csv` (`lib/import/README.md:53-56`).
5. **The book adapter is all-or-nothing per project.** It refuses a project that already has book rows (`lib/import/adapters/du-an-dt-hd-tt/import-plan.ts:72`), and its rollback deletes seven tables by `importRunId` (`lib/import/du-an-book-rollback.ts:161-204`). Invoices arrive a few at a time, so neither behaviour fits.

Option (b) reuses what already fits: the manual-entry write path (`invoice-service.ts:108-126`), the scan-upload pattern (`lib/du-an/contract-scan-service.ts:74-92`) and its GET route (`app/api/du-an/[id]/hop-dong/[contractId]/scan/[scanId]/route.ts`).

## 2. End-to-end data flow

1. **Upload.** The client sends up to 2 files at a time to `uploadInvoicePdf(formData)`. The action checks `create` on the project and that the AI key is configured. It then validates the file: PDF only, 1 B–20 MB, magic bytes via `validateMagicBytes` (`lib/task/file-signature.ts:35`). The 20 MB cap keeps the base64 body under the API's 32 MB request limit (25 MB × 4/3 would not fit).
2. **Store.** The service computes sha256 and calls `store.putFile("invoice-pdfs/<projectId>/<uuid>-<storedName>")` (`lib/storage/index.ts:9`, `storedName` from `contract-scan-service.ts:53`). It then creates an `invoice_pdf_uploads` row with `status='extracting'`. If the row insert fails, the file is deleted, as in `contract-scan-service.ts:83-91`. The client gets a warning, not a block, when the same sha256 was uploaded before.
3. **AI call.** The service calls `extractInvoicePdf(buffer)` with no DB transaction open. The result is either `{ok, parsed, meta}` or `{ok:false, message}`.
4. **Persist.**
   - On success, one transaction stores on the upload: `status='extracted'`, `extractionJson` (verbatim, never edited), `model`, `promptVersion`, `requestId`, `stopReason`, token counts and `extractedAt`. The same transaction creates one `input_invoices` row per invoice, holding `draftJson = draftFromExtraction(...)` (a pure function: normalisation, sign rule, supplier auto-match).
   - On failure, the service stores `status='failed'` and a fixed Vietnamese `errorMessage`.
   - `retryInvoicePdf` is allowed only for `failed` uploads, or `extracting` older than 15 min. It claims the row with a conditional `update where {id, status}`. A **successful** read is never repeated; to start over, the owner discards and re-uploads.
5. **Review.** The page `hoa-don/nhap-pdf/[uploadId]` loads the drafts plus DB context: candidate suppliers, committed duplicates, legacy duplicates, replacement targets, and the guard previews from section 7. The pure `checkDraft(draft, context)` runs on the server for the initial render and in the browser as the owner edits. "Lưu nháp" saves `draftJson` with an `updatedAt` optimistic check.
6. **Write.** `commitInvoiceDraft({invoiceId, draft, expectedUpdatedAt})`:
   - It re-runs `checkDraft` on the server.
   - If anything blocks, or a required ack is missing, it saves the draft and returns the issues.
   - Otherwise it runs one transaction (timeout 60 s) in the order given in section 7.
   - It then calls `revalidateEntryBook(projectId, "hoa-don")` (`entry-write-guards.ts:57-61`).
7. **Undo.** `undoInvoiceCommit(invoiceId)` needs `edit`, the same right as deleting a line (`invoice-service.ts:161`). Under the project lock it soft-deletes every live line with that `inputInvoiceId` (audited `update`), calls `syncDerivedTransactions` for those ids, and sets the draft back to `status='draft'`. That frees the dedupe slot, so the owner can, for example, switch the project and commit again. A supplier MST filled at commit stays, as with the workbook import (`apply-import.ts:34-35`).
8. **Trace.**
   - Ledger → PDF: the Sổ hóa đơn grid gets a read-only **"Nguồn"** column (`PDF #<uploadId> · <ký hiệu>`), fed by an `include` in `listInvoiceLines`.
   - PDF → ledger: each committed draft links to the book filtered by NCC and số HĐ, using the existing `hoaDonQuery({supplierId, invoiceNo})` (`lib/du-an/dt-hd-tt/screen-links.ts:106`).
   - The PDF opens through a new GET route that copies the scan route: `read` ACL, a `view`/`download` audit row (`route.ts:52`), and a strict CSP. It is not embedded in the page because the app sends `X-Frame-Options: DENY` everywhere (`next.config.ts:16`).

## 3. Schema and migration

Migration `prisma/migrations/20261202090000_hoa_don_dau_vao_pdf/` is additive only, with no backfill (policy: `docs/operations/migration-policy.md:5`).

**`InvoicePdfUpload` → `invoice_pdf_uploads`** (one row per file)
- Identity and file: `id`, `projectId` (→ projects, Restrict; the project it was uploaded from), `uploaderId` (→ users), `filename`, `storedPath @unique`, `sizeBytes`, `sha256`.
- State: `status` (`extracting|extracted|failed`).
- AI metadata: `model?`, `promptVersion?`, `requestId?`, `stopReason?`, `inputTokens?`, `outputTokens?`, `extractionJson Json?`, `errorMessage?`, `extractedAt?`.
- Housekeeping: `createdAt`, `updatedAt @updatedAt`. Index on `(projectId, createdAt)`.

**`InputInvoice` → `input_invoices`** (one row per invoice in a file; the draft and the dedupe anchor)
- Links and state: `id`, `uploadId` (→ uploads, Restrict), `seq`, `projectId` (target project, can change while a draft), `status` (`draft|committed|discarded`), `supplierId?` (→ suppliers, Restrict).
- Invoice identity: `sellerTaxCode?` (normalised 10/13 digits), `invoiceSymbol?`, `invoiceNo?` (digits, no leading zeros), `invoiceDate?`.
- Draft and commit: `draftJson Json`, `committedAt?`, `committedBy?`, `createdAt`, `updatedAt @updatedAt`.
- Constraints: `@@unique([uploadId, seq])`, index on `(projectId, status)`.

**`ProjectInvoiceLine`** gains `inputInvoiceId Int?` (→ input_invoices, Restrict) and an index on it. Back-relations are added on `Project`, `User` and `Supplier`.

Raw SQL, following the precedent at `prisma/migrations/20261118120000_du_an_danh_muc_hop_dong/migration.sql:98-110`:
- CHECK constraints on `status` in both tables and on `sizeBytes BETWEEN 1 AND 20971520`.
- `input_invoices_committed_fields_check`: `status <> 'committed' OR (supplierId, sellerTaxCode, invoiceSymbol, invoiceNo) all NOT NULL`.
- **Dedupe:** `CREATE UNIQUE INDEX input_invoices_seller_symbol_no_committed_unique ON input_invoices ("sellerTaxCode","invoiceSymbol","invoiceNo") WHERE status = 'committed'`. This is global across projects, because one seller invoice must land once in the whole company.

**Where `invoiceSymbol` and the seller MST live.** Both live on `input_invoices`, not on `project_invoice_lines`. That keeps manual entry and `invoiceLineSchema` (`entry-schemas.ts:74-97`) unchanged. The MST also lives on `Supplier.taxCode` (`schema.prisma:240`) once it is attached (section 6). Lines reach the symbol through `inputInvoiceId`.

**Backup.** Before `prisma migrate deploy` on production, run `scripts/backup-erp-vietpc.ps1` by hand and confirm the new dump and its SHA-256 in `backup.log` (`docs/operations/deploy.md:27-29`). Deploy the migration to the 5435 throwaway database first.

## 4. AI call design

- **Package.** Add `@anthropic-ai/sdk`. Create `lib/ai/claude-client.ts`, a lazy singleton: `new Anthropic({ apiKey, timeout: 180_000, maxRetries: 2 })`. With no key it throws `"Chưa cấu hình AI — liên hệ quản trị"`.
- **Env.** Add `ANTHROPIC_API_KEY` to `lib/env.ts` as an **optional** field, with `""` treated as absent:
  - `lib/env.ts` is loaded at boot by `lib/prisma.ts:34`. A required key, or a `.min(1)` that rejects compose's `${ANTHROPIC_API_KEY:-}`, would stop the whole ERP from starting.
  - Add the variable to the explicit `environment:` list in `docker/docker-compose.erp-vietpc.yml:29-38`, and to its header comment.
  - An unset key is the kill switch: the upload button is disabled, and drafts, commit and undo keep working.
- **Model and request.**
  - Model `claude-opus-5-5`, `output_config.effort: "medium"` (thinking cannot be turned off on this model), `max_tokens: 16000`.
  - One user message: first `{type:"document", source:{type:"base64", media_type:"application/pdf", data}}`, then a text block.
  - Use `client.messages.parse({..., output_config:{format: zodOutputFormat(extractionSchema)}})`.
  - `[UNVERIFIED]` that the SDK zod helper accepts zod `^4.4.3`. Phase 2 step 1 checks the installed types. The fallback is `format: {type:"json_schema", schema: z.toJSONSchema(extractionSchema)}` plus our own `safeParse`.
- **Output schema** (`extraction-schema.ts`, pure zod). `{ invoices: Invoice[], notInvoiceReason: string|null }`. Each `Invoice` has:
  - Identity: `pages`, `kind: goc|dieu_chinh|thay_the`, `adjustDirection: tang|giam|thong_tin|null`, `ref: {symbol, number, date}|null`.
  - Parties: `sellerTaxCode`, `sellerName`, `sellerAddress`, `buyerTaxCode`, `buyerName`.
  - Document: `templateNo`, `symbol`, `number`, `issueDate` (YYYY-MM-DD), `currency`.
  - `lines: {name, unit, qty, unitPrice, amount, vatPct, vatExempt: KCT|KKKNT|null, isDiscount}[]`.
  - Totals: `vatByRate: {vatPct, vatExempt, taxable, vat}[]`, `subtotal`, `vatTotal`, `grandTotal`, `amountInWords`.
  - `uncertain: string[]`.
  - Every field is nullable; no business enums beyond those listed.
- **Prompt rules** (`extraction-prompt.ts`, `PROMPT_VERSION = "hd-dau-vao-v1"`):
  1. Transcribe only. Never compute, infer or fill in a value that is not printed. If something is unreadable, return null and add the spot to `uncertain`.
  2. Read Vietnamese number format: `.` separates thousands and `,` marks decimals, unless the document clearly uses the other convention. Output plain JSON numbers in VND. A leading `-` or parentheses means a negative number.
  3. Return one entry per distinct ký hiệu + số. Repeated copies or pages of the same invoice count once.
  4. `symbol` is the ký hiệu only, without the mẫu số.
  5. Include every row of the goods table, including chiết khấu and fee rows (`isDiscount` marks chiết khấu). Skip subtotal and blank rows, and never merge rows.
  6. Put a VAT rate on each line when the table has a rate column. Otherwise use `vatByRate`, filled from "tổng hợp theo thuế suất" when present. Use KCT/KKKNT for exempt lines.
  7. For điều chỉnh / thay thế invoices, fill `kind`, the direction and the referenced invoice. Copy signs exactly as printed and **do not flip them**; the deterministic code decides the sign.
  8. Map `subtotal` = Cộng tiền hàng, `vatTotal` = Tiền thuế GTGT, `grandTotal` = Tổng tiền thanh toán.
  9. If the document is not an invoice, return `invoices: []` and a reason.
- **Outcome handling**, in this order. The detailed cause is logged server-side only; the stored message is always the fixed text.

  | Case | Stored message |
  |---|---|
  | `stop_reason === "refusal"` | "AI từ chối đọc tệp — nhập tay" |
  | `"max_tokens"` | "Tệp quá dài để đọc một lần — tách tệp" |
  | `parsed_output == null` or schema failure | "AI trả kết quả không đọc được — bấm Đọc lại" |
  | `Anthropic.AuthenticationError` / `PermissionDeniedError` | "Khóa AI không hợp lệ — liên hệ quản trị" |
  | `BadRequestError` | "AI không mở được tệp (PDF hỏng hoặc có mật khẩu?)" |
  | `RateLimitError`, `InternalServerError`, `APIConnectionError`, timeout | "Dịch vụ AI bận hoặc mất kết nối — bấm Đọc lại" |

  The SDK already retries 429/5xx twice.
- **Persisted:** `response.model`, `PROMPT_VERSION`, `_request_id`, `stop_reason`, `usage.input_tokens`/`output_tokens`, the parsed JSON verbatim, and `extractedAt`. Thinking blocks are not stored.

## 5. Deterministic checks (`invoice-checks.ts`, pure, integer-cent arithmetic, shared by client and server)

Classes:
- **CHẶN** blocks writing until fixed.
- **XÁC NHẬN** blocks until ticked. The ack code embeds the value, so a changed value needs a fresh ack, following `docs/code-standards.md:309`.
- **CẢNH BÁO** is shown only.

Every failed check shows the difference amount on screen.

| # | Check | Tolerance | Class |
|---|---|---|---|
| H1 | Seller MST normalises (`normalizeMst`, `read-mapping-sheets.ts:16-20`) to 10 or 13 digits | exact | CHẶN |
| H2 | Ký hiệu present / matches `^[1-9][CK]\d{2}[A-Z][A-Z0-9]{2}$` / its year digits match the invoice year | — | CHẶN / CẢNH BÁO / CẢNH BÁO |
| H3 | Số HĐ is 1–8 digits; stored without leading zeros | — | CHẶN |
| H4 | Ngày is a real date and not later than today | — | CHẶN |
| H5 | Currency is VND (null counts as VND) | — | CHẶN |
| H6 | An active NCC is chosen (`assertActiveSupplier` again at commit) | — | CHẶN |
| H7 | At least 1 line (an information-only adjustment has none → "Bỏ hóa đơn này") | — | CHẶN |
| L1 | Line has a name and an amount | — | CHẶN |
| L2 | If SL and đơn giá are both present: \|SL×ĐG − thành tiền\| ≤ max(1 đ, 0.5×\|SL\| đ), which absorbs a đơn giá printed rounded to whole đồng | see left | CHẶN; CẢNH BÁO when it cannot be checked |
| L3 | VAT rate ∈ {0, 5, 8, 10}, or KCT/KKKNT; missing with no invoice-level rate → CHẶN | — | CẢNH BÁO / CHẶN |
| T1 | \|Σ thành tiền − Cộng tiền hàng\| (missing subtotal → owner types it) | ≤ 1 đ | CHẶN |
| T2 | For each rate group r: \|VAT_r stated − Σamount_r × r\| | ≤ max(1, 0.5×n_r) đ | CHẶN |
| T3 | \|Σ VAT_r − Tiền thuế\| | ≤ 1 đ | CHẶN |
| T4 | \|Cộng tiền hàng + Tiền thuế − Tổng thanh toán\| | ≤ 1 đ | CHẶN |
| D1 | A committed draft already has the same MST + ký hiệu + số (any project) — link to it | exact | CHẶN |
| D2 | Another open draft has the same key | exact | CẢNH BÁO |
| D3 | Live legacy lines (`inputInvoiceId IS NULL`) with the same NCC and số HĐ, compared on digits without leading zeros, in any project | — | XÁC NHẬN |
| S2 | The chosen NCC already has a different MST | — | XÁC NHẬN |
| A1 | Điều chỉnh giảm printed with positive amounts → negate SL, thành tiền and VAT by default (đơn giá stays positive) | — | XÁC NHẬN |
| A2 | A thay thế invoice whose replaced invoice still has live lines (via D1/D3 lookups) — link to undo or delete it | — | CHẶN |
| A3 | Điều chỉnh / thay thế with no reference, or with a reference not found in the book | — | CẢNH BÁO |
| X1 | The AI listed `uncertain` spots | — | CẢNH BÁO |

- **Chiết khấu lines** printed positive are negated before T1.
- **Line VAT allocation:**
  - Each line gets `vatVnd = round_half_up(amount × r)`.
  - Each group's leftover, which T2 limits to a few đồng, goes to the line with the largest |amount|.
  - Σ line VAT therefore equals the printed VAT exactly. It is stored explicitly, so `resolveInvoiceAmounts` keeps it (`entry-schemas.ts:237-239`).
  - Exempt lines get `vatPct = null` and `vatVnd = 0`.
- **Notes.** Adjustment lines get the note "Điều chỉnh tăng/giảm cho HĐ <ký hiệu>-<số> ngày dd/mm/yyyy".

## 6. Unknown-MST flow and ACL

- **Matching** reuses the rule of `supplier-resolution.ts:49-90`, keyed on MST only:
  - Exactly one active supplier with that MST → auto-selected ("theo MST").
  - Several → the owner must pick one of them (CHẶN until picked).
  - None → the owner picks from the full active list. The match is recomputed deterministically each time the draft opens, so an MST an admin adds later is picked up without calling the AI again.
- **Supplier not in the catalogue.** The draft stays blocked with "Chưa có NCC — nhờ quản trị tạo ở Dữ liệu nền tảng". The extracted name, MST and address are shown in a copyable form. Suppliers are still not created here (`invoice-service.ts:99-102`).
- **Attaching the MST.** The checkbox "Lưu MST này vào NCC" defaults to on, and is offered **only** when the chosen supplier's `taxCode` is empty and no other active supplier has this MST. This copies the workbook import's rule (`apply-import.ts:34-41`).
  - At commit, under `pg_advisory_xact_lock(hashtext('supplier-taxcode:'||mst))`, the service re-checks both conditions and then runs an audited `tx.supplier.update`. It never overwrites an existing MST.
- **Who may attach it.** Proposed: anyone with project `create`, but fill-empty only. Overwriting or fixing an MST stays admin-only (`lib/master-data/supplier-service.ts:80-82`). This is open question 4. If the owner says "admin only", the checkbox is shown only to `requireActiveAdmin` users, and nothing else changes.

## 7. Interaction with existing guards

Commit runs one `prisma.$transaction(..., {timeout: 60_000, maxWait: 10_000})`, following "khoá rồi mới kiểm" (`docs/code-standards.md:292-299`):
1. `lockProjectDtHdTt(tx, [projectId])` (`project-lock.ts:14-20`).
2. Advisory lock on `input-invoice:<mst>|<ký hiệu>|<số>`, and on the MST lock when attaching an MST. The cross-project dedupe needs this because the project lock alone cannot cover it.
3. Re-read the draft: it must be `draft` with the expected `updatedAt`.
4. `assertProjectActive` (`entry-write-guards.ts:16`), `assertNoLegacyInvoiceTransactions` (`invoice-transaction-sync.ts:73`), `assertInvoiceCategories` (`:61`) and `assertActiveSupplier` (`entry-write-guards.ts:36`).
5. The DB checks D1, A2, D3 and S2 again, against the stored acks.

**All checks come before the first write**, because audit rows are written over a separate connection and survive a rollback (`lib/prisma.ts:83-107`; the same reason is noted at `invoice-service.ts:115`).

Writes, in order:
1. The optional supplier MST fill.
2. One audited `tx.projectInvoiceLine.create` per line. The data comes from `lineData()`, which moves out of the `"use server"` file into `lib/du-an/dt-hd-tt/invoice-line-data.ts`; a `"use server"` module may only export async functions. Each line also gets `inputInvoiceId`.
3. The draft row set to `committed`, wrapped in `withUniqueMessage` (`entry-write-guards.ts:87`) as a backstop for the unique index.
4. `syncDerivedTransactions(tx, projectId, createdIds)` (`invoice-transaction-sync.ts:93`), so the old tabs stay consistent.

The review page runs `assertNoLegacyInvoiceTransactions` and `assertInvoiceCategories` read-only on load, so the owner sees "Công trình còn giao dịch HĐ cũ…" before fixing any numbers.

**Second-order effect.** Lines written from a PDF are "foreign rows" for the workbook path, exactly like manual lines:
- A later workbook import is refused (`import-plan.ts:72`).
- Rollback of the earlier workbook run is refused (`du-an-book-rollback.ts:117-120`).

So once a project starts taking PDF invoices, the Excel workbook path is closed for that project.

## 8. Phases (sequential; no two phases run in parallel, so file ownership never overlaps)

### Phase 1: data foundation and pure logic (5 h)

**Create:**
- The migration.
- `lib/text/normalize-mst.ts` (moved; `read-mapping-sheets.ts` re-exports it so the adapter is untouched).
- Under `lib/du-an/dt-hd-tt/pdf-import/`: `extraction-schema.ts`, `draft-schema.ts` (zod for client drafts; ≤ 500 lines, `MAX_MONEY` bounds), `draft-from-extraction.ts`, `supplier-match.ts` (pure), `invoice-checks.ts`, and their `__tests__/`.
- `lib/du-an/dt-hd-tt/invoice-line-data.ts`.

**Modify:**
- `prisma/schema.prisma`.
- `lib/du-an/dt-hd-tt/invoice-service.ts`: import `lineData`, and add `source` to `InvoiceLineRow` via an include on `WITH_SUPPLIER`.
- `lib/import/adapters/du-an-dt-hd-tt/read-mapping-sheets.ts`.

**Verify:**
- `npx prisma validate`.
- `npx prisma migrate deploy` on 127.0.0.1:5435.
- `npm run test -- lib/du-an/dt-hd-tt/pdf-import lib/import/adapters/du-an-dt-hd-tt`: tolerance edges for T1–T4, multi-rate allocation, KCT, chiết khấu, giảm sign flip, H1–H4 normalisation.
- `npx tsc --noEmit`.
- `npm run test:integration -- test/integration/du-an-dt-hd-tt-entry.integration.test.ts` (manual entry unchanged).

### Phase 2: PDF storage and AI extraction (6 h)

**Create:**
- `lib/ai/claude-client.ts`.
- `pdf-import/extraction-prompt.ts`, `pdf-import/extract-invoice-pdf.ts`, `pdf-import/pdf-upload-service.ts` (store, extract, persist, retry, open file; no ACL inside, as in `contract-scan-service.ts:2`).
- `app/api/du-an/[id]/hoa-don-pdf/[uploadId]/route.ts`.
- Unit test `extract-invoice-pdf.test.ts` with `vi.mock("@anthropic-ai/sdk")`, covering every row of the outcome table.

**Modify:**
- `package.json` and `package-lock.json`.
- `lib/env.ts`.
- `docker/docker-compose.erp-vietpc.yml`.
- `test/risk-manifest.ts`: P0 API record modelled on `:74-85`.
- `test/unit/module-release-entrypoints.test.ts`: `API_MODULES`, `:30-35`.

**Step 1** is a spike: confirm `messages.parse` + `zodOutputFormat` + zod 4 and the document block shape against the installed SDK typings. Pick the fallback from section 4 if needed.

**Verify:**
- Unit tests.
- `npm run risk:verify`.
- An integration test for the route: allow, deny, cross-project, audit, missing file, following `test/integration/du-an-contract-scan.integration.test.ts`.

### Phase 3: review, commit, undo (7 h)

**Create:**
- `pdf-import/input-invoice-queries.ts` (list, review model, DB context).
- `pdf-import/input-invoice-commit.ts` (transaction bodies for commit and undo).
- `app/(app)/du-an/[id]/dt-hd-tt/hoa-don/nhap-pdf/actions.ts` (`"use server"`): `uploadInvoicePdf`, `retryInvoicePdf`, `saveInvoiceDraft` (needs `create` on the old and the new project when the project changes), `discardInvoiceDraft`, `commitInvoiceDraft`, `undoInvoiceCommit`. Each calls `requireReleasedModuleRequest("du-an", …)` once and returns `ActionResult` through `runEntryAction` (`entry-action-result.ts:22`).
- `test/integration/du-an-hoa-don-pdf.integration.test.ts`.

**Modify:**
- `test/risk-manifest-server-actions.ts`: P0 record modelled on `:42`.
- `module-release-entrypoints.test.ts`: `ACTION_MODULES`.

**Verify** on 5435, with the SDK mocked:
- Commit writes lines, derived transactions and audit rows.
- D1 blocks across projects.
- Two concurrent commits of the same key: one wins.
- Undo soft-deletes lines, removes derived transactions and reopens the draft. Committing again works.
- ACL: `read` cannot write, `create` cannot undo, `edit` can.
- Legacy-transaction and missing-category projects are refused with no orphan line.
- MST fill-empty: fills when empty, never overwrites, skips when another supplier holds the MST.
- A1 and A2 behaviour.
- A spy asserts that no AI call happens on the save, commit or undo paths.

### Phase 4: UI (8 h)

**Create**, under `app/(app)/du-an/[id]/dt-hd-tt/hoa-don/nhap-pdf/`:
- `page.tsx`: upload panel plus a list of files. Each row shows the status, `n` invoices (nháp / đã ghi / bỏ) and a "Duyệt" link. The default filter is "Còn nháp". The list includes files uploaded here and invoices moved here.
- `pdf-upload-panel.tsx`: multi-file queue, 2 at a time, status per file, and "Đừng rời trang khi còn tệp đang chờ".
- `[uploadId]/page.tsx`, `[uploadId]/invoice-review-card.tsx` (header, project and NCC selects, MST checkbox, actions), `[uploadId]/review-lines-grid.tsx` (reuses `DataGrid` with client-side edits), `[uploadId]/check-panel.tsx`. Each file stays under 200 lines.

**Modify:**
- `hoa-don/page.tsx`: draft count and an "AI configured" flag.
- `hoa-don-client.tsx`: a "Nhập từ PDF (n nháp)" link beside the add form (`:177`), and the "Nguồn" column in `columns` (`:118-133`).
- `module-release-entrypoints.test.ts`: add the 2 new pages to `PROJECT_PAGE_FILES` (`:42-67`).

The sub-nav stays on "Hóa đơn" because `useSelectedLayoutSegment()` returns `hoa-don` for nested routes (`dt-hd-tt-sub-nav.tsx:92`; `[UNVERIFIED]` for Next 16 nested behaviour, so check it in the browser).

**Verify:**
- `npx tsc --noEmit`, `npm run lint`, `npm run test`.
- `next build` in a worktree outside OneDrive, served on 3003 against the dev copy at 5434.
- With a dev key, run 3 real PDFs: a digital invoice, a scan, and an adjustment invoice. Record the check results in `reports/`, with no names or amounts.

### Phase 5: release (2 h)

**Docs:**
- `docs/operations/deploy.md`: the key, and the backup before migrating.
- `docs/system-architecture.md`.
- `docs/project-changelog.md`.

**Production** (owner approves the env change):
1. Manual backup and verify.
2. `prisma migrate deploy`, then `migrate status`.
3. Add `ANTHROPIC_API_KEY` to the production env file.
4. `build` then `up -d --no-build` (`deploy.md:14-16`).
5. Smoke test: upload a single PDF, review it, then **discard** it. This proves outbound HTTPS from the container and the AI round trip without writing to the ledger.

**Total effort: about 28 h.**

### Risk per phase (likelihood × impact → mitigation)

| Phase | Risk | L×I | Mitigation |
|---|---|---|---|
| P1 | Moving `lineData` changes manual-entry behaviour | L×H | Pure move, plus the existing entry integration suite |
| P2 | SDK/zod-4 mismatch, or structured-output schema limits | M×M | Step 1 spike; `toJSONSchema` fallback |
| P2 | Optional key mis-parsed, so the app does not boot | L×H | `""` → undefined; unit test on `env` parse |
| P3 | Orphan audit rows or double counting under races | L×H | Checks before writes; advisory locks; unique index; concurrency test |
| P4 | Owner trusts green checks on a misread that is consistent with itself | M×M | Side-by-side "Mở PDF"; `uncertain` warnings; SL/ĐG shown next to amount |
| P5 | Container has no outbound HTTPS | L×M | Discard-only smoke test; the kill switch leaves the rest working |

### Rollback per phase

| Phase | Rollback |
|---|---|
| P1 | Revert the code. The down SQL (drop the FK column and both tables) is safe only while the tables are empty. Once data exists, roll back by hiding the UI instead. |
| P2 | Unset the key. |
| P3 | Per invoice, use "Hoàn tác". Reverting the code leaves the committed lines as ordinary book lines. |
| P4 | Remove the link. |
| P5 | Restore the pre-migration dump only if the additive migration somehow failed mid-way. |

## 9. Assumptions, failure modes, left out

**Load-bearing assumptions**
1. Most PDFs are digital e-invoices with a text layer (Q2).
2. The API shapes in the evidence packet hold for the installed SDK. The P2 spike verifies this.
3. The production container can reach `api.anthropic.com`.
4. One invoice belongs to one project.
5. Volume is tens per month, so a synchronous server action per file is enough and no job queue is needed. Production uses a TCP `tailscale serve` forward with no HTTP proxy timeout (`deploy.md:9`). `[UNVERIFIED]` that Next keeps a long action alive.
6. Legacy `invoiceNo` values compare correctly after reducing them to digits.

**First failure condition.** A seller prints line amounts that do not add up to "Cộng tiền hàng" (rounding or discount layout), so T1 blocks a correct invoice. The fix path: the owner edits the subtotal or a line to match the PDF, the screen shows the exact difference, and repeated cases tell us whether to widen T1.

**Worst plausible case.**
- **Misread that still balances.** The AI misreads SL and đơn giá in a way that keeps their product equal to the printed amount, or swaps two line names. Every check passes, and the book gets wrong quantities: money totals stay right, but DT-HĐ quantity comparisons go wrong. The only defence is the owner's review against the PDF.
- **Double count from a format mismatch.** A legacy invoice number formatted unlike the digits rule slips past D3. Mitigation: D3 compares digits-only values, and the first production upload per project is reviewed against the filtered book.

**Deliberately left out:**
- Splitting one invoice across projects (the schema allows it later through a per-line project).
- The portal Excel cross-check, and AI mapping to dự toán (non-goals).
- A buyer-MST check: the system holds no company MST.
- An amount-in-words parser: T4 already ties the total to the lines.
- The server-side refusal-fallback beta: a refusal falls back to manual entry.
- A job queue.
- Embedding the PDF in the page (`X-Frame-Options: DENY`).
- Purging files.
- Re-reading a successful extraction.
- Image uploads.
- Creating suppliers from this screen.
- Excluding single lines from an invoice.

## 10. Open questions for the owner

1. How many input invoices a month, across how many projects? This sets the upload concurrency and whether the list needs paging.
2. Are the PDFs digital originals from sellers, or scans of paper?
3. How often does one invoice cover several projects? This design assigns one project per invoice; splitting would add a project column per line.
4. When an MST is new, may a project `create` user save it onto a supplier whose MST is empty (my default), or only an admin?
5. How are số HĐ written in the current book, with or without leading zeros? This plan stores them without, to match the workbook lines `[UNVERIFIED]`; it can be checked read-only on the 5434 copy.
6. Should an điều chỉnh giảm invoice land as negative SL and thành tiền, like the CĐT book's convention (`schema.prisma:575`)?
7. For a hóa đơn thay thế, is "block until the replaced invoice is removed from the book" the behaviour you want?
8. Starting PDF import on a project permanently closes the Excel workbook import for that project. Is that acceptable?
