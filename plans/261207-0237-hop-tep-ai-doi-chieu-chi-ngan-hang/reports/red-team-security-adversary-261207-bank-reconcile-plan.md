# Red team (Security Adversary, Fact Checker + Contract Verifier): bank-ledger reconciliation plan

Plan: `plans/261207-0237-hop-tep-ai-doi-chieu-chi-ngan-hang/` (plan.md, phases 1–4). I only read files. I made no DB connection and changed no code or plan file. Every finding below is checked against the repository at `a08388d`.

## Finding 1: The "residual character" check flags correct Vietnamese, so hand-off rejects every real ledger
- **Severity:** Critical
- **Location:** Phase 1, section "Các bước" step 7 ("Ký tự sót") and "Tiêu chí hoàn thành" (`oddCharRows = 0`). Phase 3, section "Tạo mới → handoff-bank-ledger.ts" ("`oddCharRows > 0` quá 5% dòng thì ném lỗi").
- **Flaw:** The plan defines a residual as "a character from the TCVN3 table, or any character in U+00A0–U+00FF, after decoding". Correctly decoded Vietnamese uses many characters in that range: à á â ã è é ê ì í ò ó ô õ ù ú ý Â Ê Ô are U+00C0–U+00FD. Most of them are also TCVN3 source codes (`research/tcvn3_prototype.py:2` lists á â ã è é ê ì í ò ó ô õ ù ú ý as source characters). The rule cannot tell a correct decode from a failed one.
- **Failure scenario:** I round-tripped text through the prototype table. "Thanh toán tiền vật tư công trình" decodes correctly, yet the rule flags U+00E1, U+00F4 and U+00EC. "…nhà lớp học…" flags U+00E0. Ordinary ledger words ("Thanh toán", "công trình", "nhà", "Hải Phòng") therefore push most rows over the 5% limit. Three things follow:
  - The phase 1 real-file gate (`oddCharRows = 0`) fails.
  - The planned reaction ("Bổ sung ký tự vào bảng") cannot fix it, because adding table entries makes the overlap worse.
  - In phase 3, `handOffBankLedger` throws on every real ledger, so the feature is dead at go-live. The easy way out is to delete the check, which removes the only guard against picking the wrong encoding.

  The same rule also flags Unicode-encoded files, which are never decoded at all.
- **Evidence:** Plan phase 1 step 7: "Đếm dòng có diễn giải còn ký tự trong bảng TCVN3 hoặc dải U+00A0–U+00FF sau giải mã". `tcvn3_prototype.py:2-3`. The table also has **74** entries, not 67: it includes ĂÂĐÊÔƠƯ, mapped from `¡¢§£¤¥¦`. The planned test "khứ hồi đủ 67 ký tự" is therefore written against the wrong count.
- **Suggested fix:** Define a residual as (TCVN3 source alphabet minus valid Vietnamese Unicode letters) plus C1 controls U+0080–U+009F. Add fixtures for "Thanh toán", "nhà" and "công trình" that must give `oddCharRows = 0` in both encodings. Correct the count to 74.

## Finding 2: The block on AI reading targets a state that classification never sees, so the bank ledger can still go to the AI
- **Severity:** High
- **Location:** Phase 3, "Sửa" table, row `lib/hop-tep-ai/classify-queue.ts`. Phase 3, Test, "Nhận diện … 'Cho AI đọc' bị từ chối".
- **Flaw:** `classifyDocument(mimeType, storedPath)` (`classify-queue.ts:55`) never receives a proposal. `queueClassifyRead` only accepts `stage = classify` rows that are `uploaded` or `reading` (`classify-queue.ts:78`). `claimClassifyRead` also requires `proposal IS NULL` (`inbox-store.ts:47`). So a row whose `proposal.docType = bank_ledger` can never reach this code. The rows that do reach it are bank ledgers that were never detected, and those are the ones that leak.
- **Failure scenario:**
  - **Direct path:** The owner uploads the bank ledger. In "Chờ cho AI đọc", any `uploaded` row can be ticked (`inbox-tabs.tsx:27-28`) and "Cho AI đọc" is enabled for any selection (`:104`). The owner presses it without detecting first. The call chain is `requestInboxRead → queueClassifyRead → classifyDocument → inspectExcel`. The plan gives the new inspection kind no payload spec. If it carries the workbook, as `no_template` does (`excel-detect.ts:29`), execution falls through to `workbookToCsv` (`classify-queue.ts:60`). Sixty rows × 30 columns of company bank transactions then go to the CLI worker, against plan.md "sổ ngân hàng không gửi ra ngoài".
  - **Other routes to the same leak:**
    - Rows uploaded before this release that carry `EXCEL_NO_TEMPLATE` (phase 3 step 5).
    - Layout drift: one missing header makes `detectBankLedger` return `null` (phase 1 step 2: "Thiếu một tên thì null"; phase 1 risk row 3 expects this). The list then invites AI reading: "Không khớp mẫu — cho AI đọc bản tóm tắt được" (`inbox-list.tsx:49`).
  - **The planned test proves nothing:** it runs after detection, when the row is `proposed`. There `classify-queue.ts:78` already throws "Tệp này đã được AI đọc", so the test passes with no guard at all.
- **Evidence:** Plan text: "`classifyDocument` (:55) từ chối tệp có `proposal.docType = bank_ledger`". Code: `classify-queue.ts:55-62,78`, `inbox-store.ts:43-53`, `inbox-tabs.tsx:27-28,104`.
- **Suggested fix:**
  - In `classifyDocument`, throw on `inspection.kind === "bank_ledger"` before claiming the row, and keep the new kind free of any `workbook` field.
  - Add a looser title-only signature: the row-2 title, under either encoding, says "sổ tiền gửi ngân hàng" or "sổ chi tiết TK". It should block AI reading even when full header detection fails.
  - Test `requestInboxRead` on an undetected, `uploaded` bank fixture. Assert that no spool file appears and `readAttempts` stays the same.

## Finding 3: The full-workbook parse has no CPU bound and runs on the production request thread
- **Severity:** High
- **Location:** Phase 1, "Các bước" step 3 (`parseBankLedger`, "Trần 20.000 dòng; vượt thì lỗi"). Phase 3, `handoff-bank-ledger.ts` ("Ngoài khung: đọc tệp đã lưu → `checkXlsxZip` → `detectBankLedger` → `parseBankLedger`").
- **Flaw:** The plan does not say how rows are walked or which sheet is read. The only sheet reader in this module is `readWorkbookHead`. It calls `sheet_to_json(ws, { header: 1, defval: null })` over the declared `!ref` (`excel-signature.ts:53`). The repo already records the danger: a file of a few KB that declares A1:XFD10000 makes `sheet_to_json` walk 160 million cells (`excel-to-csv.ts:9-11`). The zip guard limits bytes and compression ratio, not the declared size of the sheet (`zip-guard.ts:17-21`). The 20,000-row cap is described as an error raised after reading, and the columns are never limited.
- **Failure scenario:** Any user with `create` on hop-tep-ai can upload (`inbox-service.ts:67`). They upload a 16 KB file with the bank title in row 2, the six header names, and `<dimension ref="A1:XFD20000">`. Detection passes, because it reads only 61 rows. The owner presses "Mở bảng đối chiếu". The full read then makes `sheet_to_json` walk 20,000 × 16,384 ≈ 327 million cells, synchronously, inside the production Next process. An earlier measurement in this repo gave about 79 s per 10,000 such rows, so this is about 2.5 minutes. Every ERP user stalls, and each retry repeats it. If `!ref` reaches row 1,048,576, a cap checked after reading fires only after hours. `docs/operations/deploy.md:58` still tells operators that SheetJS reads only the first 61 rows.
- **Evidence:** `excel-signature.ts:43-58`, `excel-to-csv.ts:9-11,47-81`, `zip-guard.ts:17-21`, `inbox-service.ts:67`, `deploy.md:58`.
- **Suggested fix:**
  - Read only the header-located columns (11 or fewer), cell by cell, up to the smaller of the last real row and 20,000. Alternatively, reuse the real-cell walk in `excel-to-csv.ts`.
  - Reject the file before iterating when the declared rows exceed 20,000.
  - Pin the sheet to the first one that carries the title.
  - Add a unit test: a tiny file that declares A1:XFD20000 must finish in under 1 s.
  - Update `deploy.md`.

## Finding 4: The stored extraction has no size limits, so one small upload can crash every open of the report
- **Severity:** High
- **Location:** Phase 1, "Tệp" (`bank-reconcile-types.ts`: zod fields listed with no limits). Phase 3, `handoff-bank-ledger.ts` ("ghi `extraction` = bản đọc"). Phase 4 sections 3 and 9 render every `desc` and pre-fill it into the rule form.
- **Flaw:** The AI outputs in this module put a length limit on every string and array; `classify-schema.ts:1-3` says so explicitly. The bank extraction has no `desc.max()`, no cap on payables except the 20,000-row total, and no byte cap. `ai_inbox_files.extraction` has no size CHECK either (`20261201120000_hop_tep_ai/migration.sql:30`).
- **Failure scenario:**
  - **The upload:** In xlsx, a cell refers to the shared-string table by index, at about 30 bytes of XML per cell however long the string is. 7,000 payable rows that all point to one 32 KB string yield about 230 MB of `desc` text from an upload under 1 MB. That upload passes the zip guard, whose ratio and 50 MB caps apply to XML bytes, not to the text the cells point to. The total-row check and `oddCharRows` also pass: the attacker writes a consistent "Tổng phát sinh" row, and ASCII has no flagged characters.
  - **The storage:** The jsonb value is stored; Postgres accepts up to about 256 MB.
  - **The crash:** Every open of the item page loads that value, parses it with JSON and zod, renders it, and serialises the pre-fill props into the RSC payload. The Node heap of the production container runs out each time the owner opens the item.
  - **The audit copy:** If the extraction is written through an audited `update` without `select`, `lib/prisma.ts:191-209` copies the whole payload into `audit_logs.afterJson`. `HANDOFF_AUDIT_SELECT` (`handoff-tx.ts:49-53`) exists precisely to prevent that.
- **Evidence:** Plan phase 1 field list for `bankLedgerExtractionSchema`; `classify-schema.ts:1-3`; migration line 30; `lib/prisma.ts:191-209`; `handoff-tx.ts:49-53`.
- **Suggested fix:**
  - Cut `desc` to about 300 characters at parse time.
  - Cap `payables` (for example at 2,000) and `accountSummary`.
  - Check the serialised size (for example 2 MB) before writing.
  - Write the extraction with `select: HANDOFF_AUDIT_SELECT`.
  - Read `periodTo` for the "newer file" banner from `handoff`, never by loading other rows' `extraction`.

## Finding 5: Adding `bank_ledger` silently widens consumers that `tsc` cannot see
- **Severity:** Medium
- **Location:** Phase 3, "Sửa" table, rows `inbox-types.ts` ("Sửa mọi `Record<DocType…>` … theo `tsc`") and `inbox-confirm.ts` ("payload tự dựng cũng bị chặn ở :137").
- **Flaw:** Several consumers build their lists from `DOC_TYPES` with a filter or an enum, not with a `Record` type, so `tsc` raises nothing for them:
  - `inbox-confirm.ts:29` builds `CONFIRMABLE`, which feeds the `confirmPayloadSchema` enum (`:40`). `"bank_ledger"` is accepted automatically.
  - The check at `:137` runs only when the item is Excel (`:136`).
- **Failure scenario:**
  - **PDF or image item:** `confirmInboxItem(id, { docType: "bank_ledger", … })` passes zod, skips `:137` and `:138`, and reaches the `summary_only` hand-off at `:172` with `confirmed.docType = "bank_ledger"`. A file that is not a bank ledger is labelled as one for good. If a project was chosen, "Lưu vào hồ sơ dự án" then files it into the project records (`page.tsx:193-198`).
  - **`inbox-tabs.tsx:60`:** the `text` map is `Record<string, string>`, so a missing key displays "…: undefined".
  - **`page.tsx:169`:** "Mở nơi đã chuyển" shows for every kind except `summary_only`, so `bank_reconciliation` gets a link to its own page.
  - **`inbox-queries.ts:69`:** the default branch already returns `/hop-tep-ai/{id}`, so the planned `handoffHref` change does nothing.

  Only the owner can call this action, so it is not privilege escalation. It is a planned claim that is false, and no planned test covers it ("confirmInboxItem bị từ chối với mọi docType" covers only the bank file itself).
- **Evidence:** `inbox-confirm.ts:29,40,136-138,172`; `confirm-card.tsx:24,53`; `inbox-tabs.tsx:60`; `page.tsx:169,193-198`; `inbox-queries.ts:69`.
- **Suggested fix:**
  - Exclude `bank_ledger` at `inbox-confirm.ts:29` and at `confirm-card.tsx:24`.
  - Type the `text` map as `Record<DetectOutcome["result"], string>`.
  - Hide the self-link at `page.tsx:169`.
  - Add a test: a PDF item confirmed with `docType: "bank_ledger"` is rejected.

## Finding 6: Discarding a ledger neither clears the "newer ledger" banner nor removes the bank data
- **Severity:** Medium
- **Location:** Phase 3, `reconcile-data.ts` ("Thêm cờ 'có tệp sổ ngân hàng mới hơn' (tệp `bank_reconciliation` khác có `periodTo` lớn hơn)"). No phase has a retention or purge step.
- **Flaw:** Discard sets only `status` and `discardedAt` (`inbox-store.ts:125-129`). `handoffKind`, `handoff`, `extraction` and the stored file all remain. The banner rule does not filter on status. `getOwnerCard` hides discarded rows (`inbox-queries.ts:200`), so the banner points at a file the owner cannot open.
- **Failure scenario:**
  - **Stuck banner:** The owner hands off a wrong export (a test file with a stray 31/12/2027 row), notices, and discards it. Every genuine report now shows "có tệp sổ ngân hàng mới hơn", and no screen can clear it.
  - **Data kept:** The discarded ledger stays on disk under `UPLOAD_DIR/ai-inbox` and its extraction stays in the database. That xlsx holds all company cash flows. Both are copied each night to admin-pc and kept 30 days (`deploy.md:28,58`). "Bỏ" looks like removal but removes nothing.
- **Evidence:** `inbox-store.ts:107-133`, `inbox-queries.ts:198-206`, `deploy.md:28,58`.
- **Suggested fix:**
  - Limit the banner to `status = 'handed_off'` (and the same `bookKind`).
  - When a `bank_reconciliation` item is discarded, set `extraction` to NULL with a compare-and-set update.
  - Document how long bank ledger files are kept, or delete the stored file on discard.

## Finding 7: A doctored export uploaded by staff passes as "kiểm tổng khớp"
- **Severity:** Medium
- **Location:** Phase 1, "Các bước" step 4 (Kiểm tổng). Phase 4, "Bố cục báo cáo" item 1 ("kiểm tổng khớp"). plan.md, decision row "Kiểm tổng".
- **Flaw:** Any user with `create` can upload (`inbox-service.ts:67`). Neither detection nor hand-off compares `uploaderId` with the AI owner. The total check compares the rows with a total row in the same file, so it shows the file was read completely; it does not show the file is genuine. The export also carries a running "Số dư" column and opening and closing balance rows (evidence packet §2), which the plan ignores. The closing balance is the one figure the owner can check against the bank app.
- **Failure scenario:** The accountant is the person who exports the ledger, and also the person whose missing entries the report is meant to expose. They delete three UNC rows and lower the "Tổng phát sinh" Chi cell by the same amount. Detection and every check pass, and the report header says "kiểm tổng khớp". Those three payments never appear under "Chưa ghi nhận". The uploader's name appears only in the page subtitle (`page.tsx:61`).
- **Evidence:** `inbox-service.ts:67`, `page.tsx:61`, `inbox-list.tsx:96`, plan phase 4 header text, `reports/debate-evidence-packet.md` §2 (columns `Số dư`, opening and closing balance rows 6–8).
- **Suggested fix:**
  - Show the uploader prominently, with a warning when `uploaderId ≠ AI_OWNER_USER_ID`.
  - Check that opening balance + ΣThu − ΣChi = closing balance, and that the per-row "Số dư" values follow on from each other.
  - Show the closing balance with a prompt to compare it with the bank app.
  - Label the badge "đọc đủ dòng" (all rows read), not anything that sounds like proof the file is genuine.

## Finding 8: The mandatory rule preview is enforced only in the browser and covers only the open file, but rules apply everywhere
- **Severity:** Medium
- **Location:** Phase 3, `rule-service.ts` (`previewRule(input, itemId)` and its validation list). Phase 4, `bank-rule-panel.tsx` ("Xem trước bắt buộc trước Lưu"). Phase 4 risk table, row 2.
- **Flaw:** `createRule` neither receives nor checks the preview. The phrase minimum is 2 characters. An `out_of_scope` rule "thắng mọi thứ khác" (phase 2 step 3). The preview counts only the item on screen, yet the rule tables have no item or period column, so every rule applies to every bank report. The codebase already binds a write to its preview on the server: commit `4b43960` (PR #73) ties the supplier price fill to its preview (risk manifest line 74).
- **Failure scenario:** The owner is looking at the cash-book item, which by design has 0 payables. They add `out_of_scope` "tam ung" or "ct". The preview shows "0 dòng, 0 đ", and the rule is saved. In every bank report, the matching payables now move from "Chưa ghi nhận" to "Ngoài phạm vi". Nothing records which rules shaped a given report. A direct call to the action skips the preview step entirely.
- **Evidence:** Plan phase 3 rule-service bullets; phase 2 step 3; `git show 4b43960` message; `test/risk-manifest-lib-server-actions.ts:74`.
- **Suggested fix:**
  - `createBankRule` takes the previewed count and total for every live `bank_reconciliation` item, recomputes them on the server, and refuses on any mismatch.
  - Require at least 4 characters for `out_of_scope` phrases.
  - Show the time of the last rule change in the report header.

## Fact check

**Phase 1**
- `excel-signature.ts` has `readWorkbookHead` and `HEAD_ROWS = 61`: VERIFIED (`excel-signature.ts:29,43`).
- `excel-utils.ts:56` is `normHeader`: VERIFIED (it removes accents and maps đ→d).
- `research/tcvn3_prototype.py` exists: VERIFIED.
- "Bảng 67 ký tự": FAILED. The table has 74 entries (`tcvn3_prototype.py:2-3`).
- The table maps `U+00AD → ư`: VERIFIED (it maps to U+01B0).
- "Repo chưa có code TCVN3": VERIFIED (`lib/text/` holds only `norm-vt-name.ts`).
- `matchTemplates` exists: VERIFIED (`excel-signature.ts:187`).
- `excel-signature.test.ts` builds workbooks with `aoa_to_sheet`: VERIFIED.
- The `oddCharRows` definition detects residual characters: FAILED. It flags correct letters (Finding 1).
- The real-file layout (rows 2/5/10, 154 rows on TK 331): UNVERIFIED (the file is outside the repo).

**Phase 2**
- Prototype `classify` at lines 18–42: VERIFIED.
- TT/HĐ merge at 67–84: VERIFIED (`:67`).
- `cross_ok` at 95–101: VERIFIED (`FAMILIES` at `:95`, `cross_ok` at `:97`).
- 1:1 matching at line 141, with windows 0/3/10 then cross-project ±3: VERIFIED (`:141`).
- TT-only/HĐ-only group branch at 122–131: VERIFIED (`:122`).
- N:1 at 153, 1:N at 174, cash page at 196, hints at 223, flags at 256: VERIFIED.
- `toBusinessDateUtc` at `business-date.ts:37`: VERIFIED.
- `classifyScope` "giữ đúng prototype": FAILED. The prototype matches `tạm ứng tiền theo hđ số 2606` (`reconcile_bank_prototype.py:23`); the plan's `tam ung tien theo hd` is broader.
- `LedgerTransaction` fields `ledgerType`, `transactionType`, `partyId`, `entityId`, `totalTt`, `totalHd`, `deletedAt`: VERIFIED (`schema.prisma`, model LedgerTransaction).
- `ProjectCashPayment.bankVnd`, `cashVnd`, nullable `date`: VERIFIED.

**Phase 3**
- `withInboxHandoff` at `handoff-tx.ts:81`: VERIFIED.
- `handoff-import.ts:59-92` with `checkXlsxZip` at `:71`: VERIFIED.
- `inbox-confirm.ts:132-173`: VERIFIED (`:132-174`).
- `excel-detect.ts:33,63`: VERIFIED.
- Migration `20261203120000` drops and recreates the CHECK: VERIFIED (`migration.sql:5-9`).
- `HANDOFF_KINDS` at `:12` and `DOC_TYPES` at `:18`: VERIFIED.
- `classify-schema.ts:16` docType enum: VERIFIED. No enum-vs-main test exists yet; it would be new.
- `Proposal` at `proposal-resolve.ts:47`: VERIFIED.
- `baseProposal` at `:18`, `EXCEL_DOC_TYPES` at `:14`, `EXCEL_AI_DOC_TYPES` at `:16`: VERIFIED.
- `classifyDocument` at `:55` rejects `proposal.docType = bank_ledger`: FAILED. The function has no proposal; see `classify-queue.ts:78` and `inbox-store.ts:47`.
- `:137` blocks self-built payloads: FAILED for non-Excel items (`inbox-confirm.ts:29,136`).
- `DetectOutcome.result` at `inbox-service.ts:130`: VERIFIED.
- `handoffHref` at `inbox-queries.ts:58`: VERIFIED, but the planned change is unnecessary (`:69`).
- Guard pattern at `inbox-service.ts:138-141`: VERIFIED.
- Risk manifest entry at `:54`: VERIFIED.
- "Not use server" list at `module-release-entrypoints.test.ts:219-271`: VERIFIED. The `use server` scan also discovers lib action files automatically through `git ls-files` (`:91-100,151-178`), so a new file is checked only once it is tracked.
- `test/helpers/hop-tep-ai-world.ts` exists: VERIFIED.

**Phase 4**
- `page.tsx`: owner check at `:40`, `OwnerBody` at `:78`, `proposed` branch at `:152`, `handed_off` branch at `:163`: VERIFIED. Detect button: VERIFIED (`canDetect` at `:207`, button at `:211`).
- `confirm-card.tsx:24,53`: VERIFIED.
- `inbox-tabs.tsx:60`: VERIFIED. It is a `Record<string, string>`, so `tsc` will not flag a missing key.
- `docs/user-guide/hop-tep-ai.md` §4a: VERIFIED (`:70`). The last existing section is 4e (`:189`).
- `docs/system-architecture.md` and `docs/project-changelog.md` exist: VERIFIED.
- `deploy.md` describes backing up `ngoquyen-bansao-pg`: VERIFIED (`:11,28,49`).
- "Nút 'Bỏ tệp' có sẵn" on the confirm card: FAILED. `DiscardButton` appears only in `inbox-list.tsx:38,106`, not on the item page.
- Index on `(ledgerType, transactionType, date)` "nếu thiếu": VERIFIED as missing. The only matching index is `@@index([ledgerType, entityId, partyId, projectId, date])`.

## Contract consumers

**DocType `bank_ledger`: 14 sites in 10 files**
1. `lib/hop-tep-ai/inbox-types.ts:36`: `DOC_TYPE_LABELS` (a `Record`, so `tsc` catches it).
2. `lib/hop-tep-ai/classify-schema.ts:16`: `z.enum(DOC_TYPES)`, which also produces the CLI JSON Schema (`:41`). Derived, so it widens silently; the plan covers it.
3. `lib/hop-tep-ai/inbox-confirm.ts:29`: `CONFIRMABLE`, used by `confirmPayloadSchema` at `:40`. Derived, so it widens silently; **the plan does not cover it**.
4. `lib/hop-tep-ai/inbox-confirm.ts:32`: `SUPPLIER_REQUIRED` (a `Partial`, so no change is needed).
5. `lib/hop-tep-ai/inbox-confirm.ts:137`: the `EXCEL_DOC_TYPES` check (Excel files only).
6. `lib/hop-tep-ai/excel-proposal.ts:14,16`: `EXCEL_DOC_TYPES` and `EXCEL_AI_DOC_TYPES` (must stay excluded; the plan covers it). `:51` reads the label.
7. `lib/hop-tep-ai/detail-read.ts:68,81`: `DETAIL_READERS` (`Partial`) and `confirmedDocType`. No change needed.
8. `lib/hop-tep-ai/inbox-queries.ts:92-96,125`: `ownerTab` and the docType taken from the proposal. A `proposed` bank_ledger lands in `to_confirm`, which is fine.
9. `lib/hop-tep-ai/proposal-resolve.ts:49`: the `Proposal.docType` type.
10. `app/(app)/hop-tep-ai/[itemId]/confirm-card.tsx:24,53,102,143`: derived option list and labels. The plan covers `:24` and `:53`.
11. Display only:
    - `app/(app)/hop-tep-ai/[itemId]/proposal-facts.tsx:24`: label.
    - `app/(app)/hop-tep-ai/inbox-list.tsx:101`: label.
    - `app/(app)/hop-tep-ai/[itemId]/page.tsx:152-153`: branch and cast.

No test pins the `DOC_TYPES` list.

**HandoffKind `bank_reconciliation`: 9 sites in 6 files plus the DB**
1. `lib/hop-tep-ai/inbox-types.ts:48`: `HANDOFF_KIND_LABELS` (a `Record`, so `tsc` catches it).
2. `lib/hop-tep-ai/handoff-tx.ts:67,95`: `InboxHandoffArgs.kind`, written to `handoffKind`.
3. DB CHECK `ai_inbox_files_handoff_kind_check` (`20261203120000_hop_tep_ai_price_quotes/migration.sql:5-9`). The plan covers it.
4. `lib/hop-tep-ai/inbox-queries.ts:58-70`: `handoffHref`; the default branch at `:69` already returns the item page.
5. `lib/hop-tep-ai/inbox-queries.ts:73-79`: `savedRecordHref` (unaffected).
6. `lib/hop-tep-ai/inbox-queries.ts:139,224`: casts.
7. `app/(app)/hop-tep-ai/inbox-list.tsx:54`: label.
8. `app/(app)/hop-tep-ai/[itemId]/page.tsx:168-169`: the label, plus the `!== "summary_only"` test that produces the self-link.
9. `lib/hop-tep-ai/quote-document-backfill.ts:153`: filters on `price_quotes`, so unaffected.

No test pins the `HANDOFF_KINDS` list.

**`ExcelInspection` / `ExcelDetectResult` kind `bank_ledger`: 5 sites**
- `lib/hop-tep-ai/classify-queue.ts:57-62`: the AI path. **This is the leak in Finding 2.**
- `lib/hop-tep-ai/excel-detect.ts:69-82`.
- `lib/hop-tep-ai/inbox-service.ts:130,147-148`.
- `app/(app)/hop-tep-ai/inbox-tabs.tsx:60`: untyped map.
- `app/(app)/hop-tep-ai/[itemId]/item-actions.tsx:76-79`.

Status: DONE
Summary: The plan has 8 findings: 1 Critical, 3 High and 4 Medium. The residual-character check rejects every real ledger at hand-off. The block on AI reading targets a state classification never sees, so an undetected bank ledger can still be sent to the AI. The full-workbook parse has no CPU or output-size limits. Discard keeps the bank data and leaves the "newer ledger" banner stuck.
